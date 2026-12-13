import { randomUUID } from "node:crypto";
import * as z from "zod/v4";
import { prisma } from "../lib/prisma.js";
import { applyChanges, changeSchema, prepareChanges, prepareHistoryRestore } from "./changes.js";
import { claimApprovedProposal, createProposal, finishProposal, getProposal, waitForDecision, type ProposalRecord } from "./proposals.js";
import { MCP_DOCUMENT_TYPES, resolveMcpUserId } from "./service.js";

/** Both SDK generations of McpServer register tools the same way; only this much is used here. */
type ToolServer = {
  registerTool(name: string, config: Record<string, unknown>, cb: (args: any) => Promise<any>): unknown;
  server: { getClientVersion(): { name?: string } | undefined };
};

/**
 * Who is writing and where. Desktop/CLI: the local user, no workspace choice, agent = reported client name.
 * Web App: the token's user, a workspace chosen per call and re-checked on every propose and apply, agent = OAuth client.
 */
export type WriteToolContext = {
  sessionId: string;
  userId(): Promise<string>;
  /** Present on the Web App: turns the agent's workspace argument into a Team ID (null = Personal), or fails as not found. */
  resolveWorkspace?(userId: string, workspace: string | undefined): Promise<string | null>;
  /** Runs fn inside the proposal's workspace after re-checking access and the features the changes touch. */
  inWorkspace<T>(userId: string, teamId: string | null, features: string[], fn: () => Promise<T>): Promise<T>;
  agent(): Promise<{ key: string | null; label: string | null }>;
  /** Web App: a proposal is applied only by the OAuth client that made it. */
  bindToAgent: boolean;
  /** Web App: the page where the user reviews one request, for an agent to share when the app is not open. */
  approvalUrl?(proposalId: string): string;
};

export function localWriteContext(server: ToolServer): WriteToolContext {
  // One MCP process is one agent session; proposals record it for the audit trail.
  const sessionId = randomUUID();
  return {
    sessionId,
    userId: resolveMcpUserId,
    inWorkspace: (_userId, _teamId, _features, fn) => fn(),
    agent: async () => ({ key: server.server.getClientVersion()?.name ?? null, label: null }),
    bindToAgent: false,
  };
}

/** The document types a set of changes touches, for workspace feature checks (Cloud plan capabilities). */
export function changeFeatures(changes: Array<{ op: string; type?: string }>) {
  const features = new Set<string>();
  for (const change of changes) {
    const type = change.op === "restore_history" ? change.type : change.op.replace(/^(create|update)_/, "");
    if (type === "note" || type === "notes") features.add("notes");
    else if (type === "flowchart" || type === "flowcharts") features.add("flowcharts");
    else features.add("erd");
  }
  return [...features];
}

const jsonResult = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] });
const writeHint = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;

export const WORKSPACE_CONVENTIONS = {
  approval: "Every create or edit is a proposal. The user approves it in the ERD Builder Pro app; you cannot approve it. After proposing, tell the user to review it in the app, then call workspace_apply_proposal.",
  erd: [
    "Write the schema as DBML.",
    "Table names are plural snake_case (users, order_items).",
    "Every table has a single bigint primary key named id, with increment.",
    "Foreign keys are <singular>_id with a ref to the parent's id.",
    "Add created_at and updated_at timestamps where the record changes over time.",
  ],
  flowchart: [
    "Start and end with an oval symbol.",
    "Use rectangle for steps, diamond for decisions, parallelogram for input/output, database for stored data, document for documents.",
    "Every decision has at least two labelled outgoing edges, for example Yes and No.",
    "Keep labels short, starting with a verb for steps.",
  ],
  notes: [
    "Write the body as Markdown; raw HTML is shown as text.",
    "Start with a short summary, then use headings, lists and tables.",
  ],
};

export function registerWriteTools(server: ToolServer, ctx: WriteToolContext = localWriteContext(server)) {
  const workspaceArg = ctx.resolveWorkspace
    ? { workspace: z.string().trim().min(1).max(100).optional().describe("\"personal\" (default) or a Team id from workspace_list_workspaces. Every change in the proposal goes to this workspace.") }
    : {};

  const propose = async (userId: string, teamId: string | null, summary: string, prepared: Awaited<ReturnType<typeof prepareChanges>>) => {
    const agent = await ctx.agent();
    const proposal = await createProposal({
      userId, sessionId: ctx.sessionId, clientName: agent.key, clientLabel: agent.label, teamId, summary,
      payload: prepared.prepared, preview: prepared.preview, scope: prepared.scope,
    });
    return {
      proposal_id: proposal.id,
      status: proposal.status,
      expires_at: proposal.expiresAt,
      changes: prepared.preview,
      ...(ctx.approvalUrl ? { approval_url: ctx.approvalUrl(proposal.id) } : {}),
      next_step: proposal.status === "approved"
        ? "The user set Always allow for this kind of change. Call workspace_apply_proposal now."
        : `Show the user these changes and warnings, ask them to approve the request in the ERD Builder Pro app${ctx.approvalUrl ? " (give them approval_url if the app is not open)" : ""}, then call workspace_apply_proposal. Do not claim it is done before that call succeeds.`,
    };
  };

  /** Resolves the workspace once, then prepares inside it so every lookup follows that workspace's rules. */
  const inChosenWorkspace = async <T>(workspace: string | undefined, features: string[], fn: (userId: string, teamId: string | null) => Promise<T>) => {
    const userId = await ctx.userId();
    const teamId = ctx.resolveWorkspace ? await ctx.resolveWorkspace(userId, workspace) : null;
    return ctx.inWorkspace(userId, teamId, features, () => fn(userId, teamId));
  };

  server.registerTool("workspace_get_rules", {
    description: "Read the design conventions and the user's own AI rules for ERDs, Flowcharts, and Notes. Call this before proposing new or changed content.",
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async () => {
    const userId = await ctx.userId();
    const rules = await prisma!.userAiRule.findMany({
      where: { userId, viewType: { in: ["erd", "flowchart", "notes"] }, isEnabled: true },
      select: { viewType: true, content: true },
    });
    const userRule = (view: string) => rules.find(rule => rule.viewType === view)?.content || null;
    return jsonResult({
      conventions: WORKSPACE_CONVENTIONS,
      user_rules: { erd: userRule("erd"), flowchart: userRule("flowchart"), notes: userRule("notes") },
      note: "The user's rules take precedence over the conventions when they disagree.",
    });
  });

  server.registerTool("workspace_propose_changes", {
    description: "Propose creating or editing Projects, Notes, Flowcharts, and ERDs, up to 20 changes at once. Nothing is written yet: the user must approve the proposal in the ERD Builder Pro app. Returns a preview with best-practice warnings. There is no delete.",
    inputSchema: z.object({
      ...workspaceArg,
      summary: z.string().trim().min(1).max(300).describe("One sentence telling the user what this proposal does and why."),
      changes: z.array(changeSchema).min(1).max(20),
    }),
    annotations: writeHint,
  }, async ({ workspace, summary, changes }) => jsonResult(await inChosenWorkspace(workspace, changeFeatures(changes), async (userId, teamId) =>
    propose(userId, teamId, summary, await prepareChanges(userId, changes)))));

  server.registerTool("history_restore_propose", {
    description: "Propose restoring an earlier version of a Note, Flowchart, or ERD. The user must approve it in the ERD Builder Pro app every time; then call workspace_apply_proposal.",
    inputSchema: z.object({ ...workspaceArg, type: z.enum(MCP_DOCUMENT_TYPES), uid: z.string().min(1), revision_id: z.string().min(1) }),
    annotations: writeHint,
  }, async ({ workspace, type, uid, revision_id }) => {
    const input = { op: "restore_history" as const, type, uid, revision_id };
    return jsonResult(await inChosenWorkspace(workspace, changeFeatures([input]), async (userId, teamId) =>
      propose(userId, teamId, "Restore an earlier version", await prepareHistoryRestore(userId, input))));
  });

  const decided = (proposal: ProposalRecord) => jsonResult({ status: proposal.status, result: proposal.result ? JSON.parse(proposal.result) : null });

  server.registerTool("workspace_apply_proposal", {
    description: "Wait for the user's decision on a proposal and apply it once approved in the ERD Builder Pro app. Waits up to wait_seconds; if the user has not decided yet, it returns status pending and you may call it again. Approval cannot be given through this tool.",
    inputSchema: z.object({
      proposal_id: z.string().uuid(),
      wait_seconds: z.number().int().min(0).max(55).default(45),
    }),
    annotations: { ...writeHint, destructiveHint: true },
  }, async ({ proposal_id, wait_seconds }) => {
    const userId = await ctx.userId();
    const owned = await getProposal(proposal_id, userId);
    // Another OAuth client's proposal reads as missing, like any resource outside the caller's reach.
    if (!owned || (ctx.bindToAgent && owned.client_name !== (await ctx.agent()).key)) throw new Error("Proposal not found");
    const proposal = await waitForDecision(proposal_id, userId, wait_seconds * 1000);
    if (!proposal) throw new Error("Proposal not found");
    switch (proposal.status) {
      case "pending":
        return jsonResult({ status: "pending", message: "The user has not decided yet. Remind them to review the request in the ERD Builder Pro app, then call this tool again." });
      case "rejected":
        return jsonResult({ status: "rejected", message: "The user rejected this proposal. Nothing was changed. Ask what they want instead." });
      case "expired":
        return jsonResult({ status: "expired", message: "The proposal expired after 10 minutes without a decision. Propose it again if the user still wants it." });
      case "applying":
      case "applied":
      case "failed":
        return decided(proposal);
    }
    const changes = JSON.parse(proposal.payload);
    // Access is checked again at apply time: a Team locked or a membership removed after approval stops the write.
    return jsonResult(await ctx.inWorkspace(userId, proposal.team_id ?? null, changeFeatures(changes), async () => {
      if (!(await claimApprovedProposal(proposal.id, userId))) {
        const latest = await getProposal(proposal.id, userId);
        return { status: latest?.status ?? "unknown", result: latest?.result ? JSON.parse(latest.result) : null };
      }
      const outcome = await applyChanges(userId, changes);
      await finishProposal(proposal.id, outcome.ok ? "applied" : "failed", outcome);
      return { status: outcome.ok ? "applied" : "failed", approved_by: proposal.approved_by, ...outcome };
    }));
  });
}

import { randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod/v4";
import { prisma } from "../lib/prisma.js";
import { applyChanges, changeSchema, prepareChanges, prepareHistoryRestore } from "./changes.js";
import { claimApprovedProposal, createProposal, finishProposal, getProposal, waitForDecision } from "./proposals.js";
import { MCP_DOCUMENT_TYPES, resolveMcpUserId } from "./service.js";

// One MCP process is one agent session; "Allow for this session" in the app is tied to this id.
const SESSION_ID = randomUUID();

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

export function registerWriteTools(server: McpServer) {
  const clientName = () => server.server.getClientVersion()?.name ?? null;

  const propose = async (userId: string, summary: string, prepared: Awaited<ReturnType<typeof prepareChanges>>) => {
    const proposal = await createProposal({
      userId, sessionId: SESSION_ID, clientName: clientName(), summary,
      payload: prepared.prepared, preview: prepared.preview, alwaysAsk: prepared.alwaysAsk,
    });
    return {
      proposal_id: proposal.id,
      status: proposal.status,
      expires_at: proposal.expiresAt,
      changes: prepared.preview,
      next_step: proposal.status === "approved"
        ? "Already allowed for this session. Call workspace_apply_proposal now."
        : "Show the user these changes and warnings, ask them to approve the request in the ERD Builder Pro app, then call workspace_apply_proposal. Do not claim it is done before that call succeeds.",
    };
  };

  server.registerTool("workspace_get_rules", {
    description: "Read the design conventions and the user's own AI rules for ERDs, Flowcharts, and Notes. Call this before proposing new or changed content.",
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, async () => {
    const userId = await resolveMcpUserId();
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
    inputSchema: {
      summary: z.string().trim().min(1).max(300).describe("One sentence telling the user what this proposal does and why."),
      changes: z.array(changeSchema).min(1).max(20),
    },
    annotations: writeHint,
  }, async ({ summary, changes }) => {
    const userId = await resolveMcpUserId();
    return jsonResult(await propose(userId, summary, await prepareChanges(userId, changes)));
  });

  server.registerTool("history_restore_propose", {
    description: "Propose restoring an earlier version of a Note, Flowchart, or ERD. The user must approve it in the ERD Builder Pro app every time; then call workspace_apply_proposal.",
    inputSchema: { type: z.enum(MCP_DOCUMENT_TYPES), uid: z.string().min(1), revision_id: z.string().min(1) },
    annotations: writeHint,
  }, async ({ type, uid, revision_id }) => {
    const userId = await resolveMcpUserId();
    const prepared = await prepareHistoryRestore(userId, { op: "restore_history", type, uid, revision_id });
    return jsonResult(await propose(userId, "Restore an earlier version", prepared));
  });

  server.registerTool("workspace_apply_proposal", {
    description: "Wait for the user's decision on a proposal and apply it once approved in the ERD Builder Pro app. Waits up to wait_seconds; if the user has not decided yet, it returns status pending and you may call it again. Approval cannot be given through this tool.",
    inputSchema: {
      proposal_id: z.string().uuid(),
      wait_seconds: z.number().int().min(0).max(55).default(45),
    },
    annotations: { ...writeHint, destructiveHint: true },
  }, async ({ proposal_id, wait_seconds }) => {
    const userId = await resolveMcpUserId();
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
        return jsonResult({ status: proposal.status, result: proposal.result ? JSON.parse(proposal.result) : null });
    }
    if (!(await claimApprovedProposal(proposal.id, userId))) {
      const latest = await getProposal(proposal.id, userId);
      return jsonResult({ status: latest?.status ?? "unknown", result: latest?.result ? JSON.parse(latest.result) : null });
    }
    const outcome = await applyChanges(userId, JSON.parse(proposal.payload));
    await finishProposal(proposal.id, outcome.ok ? "applied" : "failed", outcome);
    return jsonResult({ status: outcome.ok ? "applied" : "failed", approved_by: proposal.approved_by, ...outcome });
  });
}

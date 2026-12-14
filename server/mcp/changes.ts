import { randomUUID } from "node:crypto";
import { Marked } from "marked";
import * as z from "zod/v4";
import { prisma } from "../lib/prisma.js";
import { publishFileChange } from "../lib/file-live-sync.js";
import { canAddFilesTo } from "../lib/project-access.js";
import { currentTeamScope, editableFileIdentifierWhere, projectScopeWhere } from "../lib/team-scope.js";
import { loadDbmlCore } from "../../src/lib/dbml-core.js";
import { applyToErdContent } from "../../src/components/ai/actions/erdActions.js";
import { edgeToRelationship } from "../../src/lib/diagram-payload.js";
import { previewFlowchartContent } from "../../src/components/ai/actions/flowchartActions.js";
import { createProject } from "../routes/projects/service.js";
import { createNote, getNote, updateNote } from "../routes/notes/service.js";
import { createFlowchart, getFlowchart, updateFlowchart } from "../routes/flowcharts/service.js";
import { createDiagram, getDiagram, updateDiagram } from "../routes/diagrams/service.js";
import { saveDiagram } from "../routes/diagrams/save-service.js";
import { readHistoryRevision, restoreHistoryRevision, listHistory } from "../routes/entity-changes/service.js";

const title = z.string().trim().min(1).max(200);
const projectTarget = {
  project_uid: z.string().min(1).optional().describe("Existing Project UID or ID."),
  project_name: z.string().trim().min(1).max(200).optional().describe("Name of a Project created by a create_project change in the same proposal."),
};
const flowchartInput = z.object({
  nodes: z.array(z.object({
    id: z.union([z.string(), z.number()]),
    label: z.string().min(1).max(500),
    shape: z.enum(["oval", "rectangle", "diamond", "parallelogram", "database", "document", "cloud", "circle"]).optional(),
    color: z.string().max(32).optional(),
  })).min(1).max(60),
  edges: z.array(z.object({
    source: z.union([z.string(), z.number()]),
    target: z.union([z.string(), z.number()]),
    label: z.string().max(200).optional(),
  })).max(120).default([]),
});

export const changeSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("create_project"), name: title }),
  z.object({ op: z.literal("create_note"), title, markdown: z.string().max(200_000).default(""), ...projectTarget }),
  z.object({
    op: z.literal("update_note"), uid: z.string().min(1), title: title.optional(),
    markdown: z.string().max(200_000).optional(),
    mode: z.enum(["append", "replace"]).default("append").describe("append adds the Markdown after the current content; replace swaps the whole body."),
  }),
  z.object({ op: z.literal("create_flowchart"), title, flowchart: flowchartInput, ...projectTarget }),
  z.object({ op: z.literal("update_flowchart"), uid: z.string().min(1), title: title.optional(), flowchart: flowchartInput.optional() }),
  z.object({ op: z.literal("create_erd"), name: title, dbml: z.string().min(1).max(200_000), ...projectTarget }),
  z.object({ op: z.literal("update_erd"), uid: z.string().min(1), name: title.optional(), dbml: z.string().min(1).max(200_000).optional() }),
]);
export type ChangeInput = z.infer<typeof changeSchema>;

export type HistoryRestoreInput = { op: "restore_history"; type: "notes" | "flowcharts" | "diagrams"; uid: string; revision_id: string };

type PreparedChange = Record<string, any> & { op: string };
/** removes: content the change takes away. onceOnly: other reasons the request may only be allowed once. */
type PreviewItem = { op: string; label: string; detail: string; excerpt?: string; warnings: string[]; removes?: string[]; onceOnly?: string[] };
export type ApprovalCategory = "projects" | "files";

/** What the user is asked to approve: the categories "Always allow" can cover, or why only "Allow once" is offered. */
export type ApprovalScope = { categories: ApprovalCategory[]; onceOnly: string[]; changeCount: number };

function approvalScope(prepared: PreparedChange[], preview: PreviewItem[]): ApprovalScope {
  const categories = new Set<ApprovalCategory>();
  for (const change of prepared) {
    if (change.op === "create_project") categories.add("projects");
    // Files created inside a Project made by the same request belong to that Project's approval.
    else if (!(change.op.startsWith("create_") && change.project_name)) categories.add("files");
  }
  const onceOnly = preview.flatMap(item => item.op === "restore_history" ? [item.label] : [...item.removes ?? [], ...item.onceOnly ?? []]);
  return { categories: [...categories], onceOnly, changeCount: prepared.length };
}

const listNames = (names: string[], max = 6) => names.length > max ? `${names.slice(0, max).join(", ")} and ${names.length - max} more` : names.join(", ");

const markdown = new Marked({ gfm: true, breaks: true });
const escapeHtml = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
// Agent Markdown never carries raw HTML into a Note: it is shown as text.
markdown.use({
  renderer: {
    html: ({ text }) => escapeHtml(text),
    // Only web, mail and in-page links keep their href; anything else (javascript:, data:) becomes plain text.
    link(token) {
      return /^(https?:|mailto:|#)/i.test(token.href.trim()) ? false : this.parser.parseInline(token.tokens);
    },
  },
});

export function markdownToNoteHtml(text: string) {
  return text.trim() ? String(markdown.parse(text)) : "";
}

const plainExcerpt = (value: string, max = 600) => value.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

function db() {
  if (!prisma) throw new Error("Local database is not available");
  return prisma;
}

const inTeam = () => currentTeamScope()?.mode === "team";

/** A Project of the current workspace the user may add files to; a Team Viewer's Project reads as missing (COL-004). */
async function targetProject(userId: string, uid: string) {
  const project = await db().project.findFirst({
    where: { ...projectScopeWhere(userId), isDeleted: false, OR: [{ uid }, ...(/^\d+$/.test(uid) ? [{ id: Number(uid) }] : [])] },
    select: { id: true, uid: true, name: true },
  });
  if (!project || (inTeam() && !(await canAddFilesTo(project.id, userId)))) throw new Error(`Project ${uid} not found`);
  return project;
}

/** The app's own edit rule: the creator, Team Managers, or an Editor grant on the Project (COL-004, COL-007). */
async function canEdit(model: "note" | "flowchart" | "diagram", uid: string, userId: string) {
  return await (db() as any)[model].count({ where: editableFileIdentifierWhere(uid, userId) }) > 0;
}

/** In a Team, "Always allow" covers only the user's own files: editing a teammate's file asks every time. */
function teammateFile(row: { userId: string }, userId: string, label: string) {
  return inTeam() && row.userId !== userId ? [`${label} was created by another Team member.`] : [];
}

const isSnakeCase = (name: string) => /^[a-z][a-z0-9_]*$/.test(name);
const looksPlural = (name: string) => /(s|data|media|people|children|staff|info)$/i.test(name);

/** Best-practice checks from erd-design.md. Warnings never block a proposal; the user sees them before approving. */
export function checkErd(entities: any[], relationshipCount: number) {
  const warnings: string[] = [];
  for (const entity of entities) {
    const name = String(entity.name ?? "");
    const columns: any[] = Array.isArray(entity.columns) ? entity.columns : [];
    if (!isSnakeCase(name)) warnings.push(`Table "${name}" should use snake_case.`);
    if (!looksPlural(name)) warnings.push(`Table "${name}" should use a plural name.`);
    const keys = columns.filter(column => column.is_pk);
    if (keys.length === 0) warnings.push(`Table "${name}" has no primary key.`);
    for (const key of keys) {
      if (keys.length === 1 && !/^bigint/i.test(String(key.type ?? ""))) {
        warnings.push(`Primary key ${name}.${key.name} should be bigint.`);
      }
    }
    for (const column of columns) {
      if (!isSnakeCase(String(column.name ?? ""))) warnings.push(`Column ${name}.${column.name} should use snake_case.`);
    }
  }
  if (entities.length > 1 && relationshipCount === 0) warnings.push("The tables have no relationships.");
  return warnings;
}

export function checkFlowchart(nodes: any[], edges: any[]) {
  const warnings: string[] = [];
  const shapes = nodes.map(node => node.data?.shape);
  if (!shapes.includes("oval")) warnings.push("The Flowchart has no start or end symbol (oval).");
  const connected = new Set(edges.flatMap(edge => [edge.source, edge.target]));
  const loose = nodes.filter(node => !connected.has(node.id));
  if (nodes.length > 1 && loose.length) warnings.push(`Not connected: ${loose.map(node => `"${node.data?.label}"`).join(", ")}.`);
  for (const node of nodes.filter(item => item.data?.shape === "diamond")) {
    const outgoing = edges.filter(edge => edge.source === node.id).length;
    if (outgoing < 2) warnings.push(`Decision "${node.data?.label}" should have at least two outgoing paths.`);
  }
  return warnings;
}

async function prepareErd(dbml: string) {
  await loadDbmlCore();
  let result: ReturnType<typeof applyToErdContent> = null;
  try {
    result = applyToErdContent([], [], "erd-generate-sql", dbml);
  } catch (error) {
    throw new Error(`Invalid DBML: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!result?.nodes.length) throw new Error("Invalid DBML: no tables were found");
  const entities = result.nodes.map(node => ({ ...node.data, x: node.position.x, y: node.position.y }));
  const relationships = result.edges.map(edgeToRelationship);
  return { entities, relationships, warnings: checkErd(entities, relationships.length) };
}

function prepareFlowchart(input: z.infer<typeof flowchartInput>) {
  const result = previewFlowchartContent(JSON.stringify(input));
  if (!result?.nodes.length) throw new Error("Invalid Flowchart: nodes or edges could not be read");
  return { data: JSON.stringify({ nodes: result.nodes, edges: result.edges }), warnings: checkFlowchart(result.nodes, result.edges) };
}

function projectLabel(project?: { name: string } | null, newName?: string) {
  if (newName) return ` in new Project "${newName}"`;
  return project ? ` in Project "${project.name}"` : "";
}

/** Validates every change and stores what will be written, so the user approves exactly what is applied. */
export async function prepareChanges(userId: string, changes: ChangeInput[]) {
  const prepared: PreparedChange[] = [];
  const preview: PreviewItem[] = [];
  const newProjects = new Set(changes.filter(change => change.op === "create_project").map(change => (change as any).name.toLowerCase()));

  for (const change of changes) {
    if ("project_uid" in change || "project_name" in change) {
      const target = change as { project_uid?: string; project_name?: string };
      if (target.project_uid && target.project_name) throw new Error("Give project_uid or project_name, not both");
      if (target.project_name && !newProjects.has(target.project_name.toLowerCase())) {
        throw new Error(`project_name "${target.project_name}" must match a create_project change in this proposal`);
      }
    }
    const project = "project_uid" in change && change.project_uid ? await targetProject(userId, change.project_uid) : null;
    // The Web App puts every new file in a Project (COL-008); Desktop and CLI keep files without one.
    if (change.op.startsWith("create_") && change.op !== "create_project" && currentTeamScope() && !("project_uid" in change && change.project_uid) && !("project_name" in change && change.project_name)) {
      throw new Error(`${change.op} needs project_uid or project_name`);
    }
    const newProject = "project_name" in change ? change.project_name : undefined;
    const where = projectLabel(project, newProject);

    switch (change.op) {
      case "create_project": {
        if (change.name.toLowerCase() === "uncategorized") throw new Error("Uncategorized is reserved by the system");
        prepared.push({ op: change.op, name: change.name });
        preview.push({ op: change.op, label: `Create Project "${change.name}"`, detail: inTeam() ? "New Team Project" : "New Project", warnings: [], onceOnly: inTeam() ? [`Creates Team Project "${change.name}", which every Team member sees.`] : [] });
        break;
      }
      case "create_note": {
        const html = markdownToNoteHtml(change.markdown);
        prepared.push({ op: change.op, title: change.title, html, project_id: project?.id ?? null, project_name: newProject ?? null });
        preview.push({ op: change.op, label: `Create Note "${change.title}"${where}`, detail: `${change.markdown.length} characters`, excerpt: plainExcerpt(html), warnings: html ? [] : ["The Note is empty."] });
        break;
      }
      case "update_note": {
        if (change.title === undefined && change.markdown === undefined) throw new Error("update_note needs a title or markdown");
        const note = await getNote(change.uid, userId);
        if (!note || note.isDeleted || !(await canEdit("note", change.uid, userId))) throw new Error(`Note ${change.uid} not found`);
        const current = note.content ?? "";
        const addition = change.markdown === undefined ? undefined : markdownToNoteHtml(change.markdown);
        const html = addition === undefined ? undefined : change.mode === "replace" ? addition : `${current}${addition}`;
        prepared.push({ op: change.op, uid: note.uid ?? String(note.id), title: change.title, html, expected_content: current });
        const what = [change.title !== undefined ? `rename to "${change.title}"` : null, addition !== undefined ? (change.mode === "replace" ? "replace the content" : "append content") : null].filter(Boolean).join(", ");
        const replacesText = change.mode === "replace" && addition !== undefined && plainExcerpt(current, 1) !== "";
        preview.push({ op: change.op, label: `Edit Note "${note.title}"`, detail: what, excerpt: addition === undefined ? undefined : plainExcerpt(addition), warnings: [], removes: replacesText ? [`Replaces the current content of Note "${note.title}". A version is saved in history first.`] : [], onceOnly: teammateFile(note, userId, `Note "${note.title}"`) });
        break;
      }
      case "create_flowchart": {
        const flow = prepareFlowchart(change.flowchart);
        prepared.push({ op: change.op, title: change.title, data: flow.data, project_id: project?.id ?? null, project_name: newProject ?? null });
        preview.push({ op: change.op, label: `Create Flowchart "${change.title}"${where}`, detail: `${change.flowchart.nodes.length} symbols, ${change.flowchart.edges.length} connections`, excerpt: change.flowchart.nodes.map(node => node.label).join(" → ").slice(0, 600), warnings: flow.warnings });
        break;
      }
      case "update_flowchart": {
        if (change.title === undefined && change.flowchart === undefined) throw new Error("update_flowchart needs a title or flowchart");
        const flowchart = await getFlowchart(change.uid, userId);
        if (!flowchart || flowchart.isDeleted || !(await canEdit("flowchart", change.uid, userId))) throw new Error(`Flowchart ${change.uid} not found`);
        const flow = change.flowchart ? prepareFlowchart(change.flowchart) : null;
        const removedSymbols = flow ? removedFlowchartParts(flowchart.data, change.flowchart!) : [];
        prepared.push({ op: change.op, uid: flowchart.uid ?? String(flowchart.id), title: change.title, data: flow?.data, expected_version: flowchart.version ?? 0 });
        preview.push({ op: change.op, label: `Edit Flowchart "${flowchart.title}"`, detail: [change.title !== undefined ? `rename to "${change.title}"` : null, change.flowchart ? `replace with ${change.flowchart.nodes.length} symbols` : null].filter(Boolean).join(", "), excerpt: change.flowchart?.nodes.map(node => node.label).join(" → ").slice(0, 600), warnings: flow?.warnings ?? [], removes: removedSymbols.length ? [`Removes from Flowchart "${flowchart.title}": ${listNames(removedSymbols)}.`] : [], onceOnly: teammateFile(flowchart, userId, `Flowchart "${flowchart.title}"`) });
        break;
      }
      case "create_erd": {
        const erd = await prepareErd(change.dbml);
        prepared.push({ op: change.op, name: change.name, dbml: change.dbml, entities: erd.entities, relationships: erd.relationships, project_id: project?.id ?? null, project_name: newProject ?? null });
        preview.push({ op: change.op, label: `Create ERD "${change.name}"${where}`, detail: `${erd.entities.length} tables, ${erd.relationships.length} relationships`, excerpt: change.dbml.slice(0, 600), warnings: erd.warnings });
        break;
      }
      case "update_erd": {
        if (change.name === undefined && change.dbml === undefined) throw new Error("update_erd needs a name or dbml");
        const diagram = await getDiagram(change.uid, userId);
        if (!diagram || diagram.isDeleted || diagram.sourceType === "production_db" || !(await canEdit("diagram", change.uid, userId))) throw new Error(`ERD ${change.uid} not found`);
        const erd = change.dbml ? await prepareErd(change.dbml) : null;
        const removed = erd ? await removedErdParts(diagram.id, erd.entities) : [];
        prepared.push({ op: change.op, uid: diagram.uid ?? String(diagram.id), name: change.name, dbml: change.dbml, entities: erd?.entities, relationships: erd?.relationships, expected_version: diagram.version ?? 0 });
        preview.push({ op: change.op, label: `Edit ERD "${diagram.name}"`, detail: [change.name !== undefined ? `rename to "${change.name}"` : null, erd ? `replace with ${erd.entities.length} tables, ${erd.relationships.length} relationships` : null].filter(Boolean).join(", "), excerpt: change.dbml?.slice(0, 600), warnings: erd?.warnings ?? [], removes: removed.length ? [`Removes from ERD "${diagram.name}": ${listNames(removed)}.`] : [], onceOnly: teammateFile(diagram, userId, `ERD "${diagram.name}"`) });
        break;
      }
    }
  }
  return { prepared, preview, scope: approvalScope(prepared, preview) };
}

/** Symbols and connections of the stored Flowchart that the new one no longer has, matched by label. */
function removedFlowchartParts(currentData: string | null | undefined, next: z.infer<typeof flowchartInput>) {
  let stored: { nodes?: any[]; edges?: any[] } = {};
  try {
    stored = JSON.parse(currentData || "{}");
  } catch {
    return [];
  }
  const key = (value: unknown) => String(value ?? "").trim().toLowerCase();
  const nextLabels = new Map(next.nodes.map(node => [String(node.id), key(node.label)]));
  const keepSymbols = new Set(nextLabels.values());
  const keepEdges = new Set(next.edges.map(edge => `${nextLabels.get(String(edge.source))}>${nextLabels.get(String(edge.target))}`));
  const labelOf = new Map((stored.nodes ?? []).map(node => [node?.id, String(node?.data?.label ?? "").trim()]));
  const removed = [...labelOf.values()].filter(label => label && !keepSymbols.has(key(label))).map(label => `symbol "${label}"`);
  for (const edge of stored.edges ?? []) {
    const from = labelOf.get(edge?.source);
    const to = labelOf.get(edge?.target);
    if (!from || !to || !keepSymbols.has(key(from)) || !keepSymbols.has(key(to))) continue;
    if (!keepEdges.has(`${key(from)}>${key(to)}`)) removed.push(`connection "${from}" → "${to}"`);
  }
  return removed;
}

/** Tables and columns of the stored ERD that the new DBML no longer has. The new layout keeps positions of kept tables. */
async function removedErdParts(diagramId: number, nextEntities: any[]) {
  const current = await db().entity.findMany({ where: { diagramId }, select: { name: true, x: true, y: true, columns: { select: { name: true } } } });
  const next = new Map(nextEntities.map(entity => [String(entity.name).toLowerCase(), entity]));
  const removed: string[] = [];
  for (const table of current) {
    const kept = next.get(table.name.toLowerCase());
    if (!kept) {
      removed.push(`table ${table.name}`);
      continue;
    }
    kept.x = table.x;
    kept.y = table.y;
    const keptColumns = new Set((kept.columns ?? []).map((column: any) => String(column.name).toLowerCase()));
    for (const column of table.columns) {
      if (!keptColumns.has(column.name.toLowerCase())) removed.push(`column ${table.name}.${column.name}`);
    }
  }
  return removed;
}

export async function prepareHistoryRestore(userId: string, input: HistoryRestoreInput) {
  const [history, revision] = await Promise.all([
    listHistory(input.type, input.uid, userId, 100),
    readHistoryRevision(input.type, input.uid, userId, input.revision_id),
  ]);
  if (!history || !revision) throw new Error("Document or history revision not found");
  const snapshot: any = revision.snapshot;
  const name = String(snapshot?.title ?? snapshot?.name ?? "Untitled");
  return {
    prepared: [{ op: input.op, type: input.type, uid: input.uid, revision_id: input.revision_id, expected_updated_at: history.current_updated_at }],
    preview: [{ op: input.op, label: `Restore an earlier version of "${name}"`, detail: `Version from ${revision.created_at}`, warnings: ["The current content is saved in history before the restore."] }] as PreviewItem[],
    scope: { categories: ["files"], onceOnly: [`Restore an earlier version of "${name}"`], changeCount: 1 } as ApprovalScope,
  };
}

/**
 * Live-sync actor for an applied change. It matches no user, so open editors of the file get the same signal as after
 * a save, the approving user's own editor included: the agent wrote the change, not that editor (BUG-116).
 */
export const MCP_ACTOR_ID = "mcp:agent";

const fileRef = (type: string, row: any) => ({ type, uid: String(row?.uid ?? row?.id), name: row?.title ?? row?.name });

/**
 * Applies an approved proposal in order. A failure stops the run; earlier steps stay applied and are reported. Each
 * edit is signalled to open editors of its file as soon as it is written, so a later failure leaves it signalled.
 */
export async function applyChanges(userId: string, changes: PreparedChange[]) {
  const applied: any[] = [];
  const createdProjects = new Map<string, number>();
  const projectId = (change: PreparedChange) => change.project_name ? createdProjects.get(change.project_name.toLowerCase()) ?? null : change.project_id ?? null;
  try {
    for (const change of changes) {
      switch (change.op) {
        case "create_project": {
          const project = await createProject(change.name, userId);
          if (!project) throw new Error("Project could not be created");
          createdProjects.set(change.name.toLowerCase(), project.id);
          applied.push({ op: change.op, ...fileRef("projects", project) });
          break;
        }
        case "create_note": {
          const note = await createNote({ title: change.title, content: change.html, projectId: projectId(change), userId });
          applied.push({ op: change.op, ...fileRef("notes", note) });
          break;
        }
        case "update_note": {
          const result: any = await updateNote(change.uid, userId, { title: change.title, content: change.html, historySource: "mcp", expectedContent: change.expected_content });
          if (!result) throw new Error(`Note ${change.uid} not found`);
          if (result.conflict) throw new Error(`Conflict: Note ${change.uid} changed after the proposal was made`);
          publishFileChange("note", change.uid, MCP_ACTOR_ID);
          applied.push({ op: change.op, type: "notes", uid: change.uid });
          break;
        }
        case "create_flowchart": {
          const flowchart = await createFlowchart({ title: change.title, fcData: change.data, projectId: projectId(change), userId, uid: randomUUID() });
          applied.push({ op: change.op, ...fileRef("flowcharts", flowchart) });
          break;
        }
        case "update_flowchart": {
          const result: any = await updateFlowchart(change.uid, userId, { title: change.title, fcData: change.data, expectedVersion: change.expected_version });
          if (!result) throw new Error(`Flowchart ${change.uid} not found`);
          if (result.conflict) throw new Error(`Conflict: Flowchart ${change.uid} changed after the proposal was made`);
          publishFileChange("flowchart", change.uid, MCP_ACTOR_ID);
          applied.push({ op: change.op, type: "flowcharts", uid: change.uid });
          break;
        }
        case "create_erd": {
          const diagram: any = await createDiagram({ name: change.name, projectId: projectId(change), userId, uid: randomUUID() });
          const uid = String(diagram?.uid ?? diagram?.id);
          const saved: any = await saveDiagram(uid, userId, { entities: change.entities, relationships: change.relationships, viewport: { x: 0, y: 0, zoom: 1 }, data: null, dbmlSource: change.dbml });
          if (!saved?.success) throw new Error(`ERD "${change.name}" was created but its tables could not be saved`);
          applied.push({ op: change.op, ...fileRef("diagrams", diagram) });
          break;
        }
        case "update_erd": {
          if (change.entities) {
            const saved: any = await saveDiagram(change.uid, userId, { entities: change.entities, relationships: change.relationships, viewport: { x: 0, y: 0, zoom: 1 }, data: null, dbmlSource: change.dbml, expectedVersion: change.expected_version });
            if (!saved) throw new Error(`ERD ${change.uid} not found`);
            if (saved.conflict) throw new Error(`Conflict: ERD ${change.uid} changed after the proposal was made`);
          }
          if (change.name !== undefined) await updateDiagram(change.uid, userId, { name: change.name });
          // A rename alone is signalled too, like PUT /diagrams/:uid.
          publishFileChange("diagram", change.uid, MCP_ACTOR_ID);
          applied.push({ op: change.op, type: "diagrams", uid: change.uid });
          break;
        }
        case "restore_history": {
          const result: any = await restoreHistoryRevision({ entityType: change.type, uid: change.uid, userId, revisionId: change.revision_id, expectedUpdatedAt: change.expected_updated_at });
          if (result.status === "not_found" || result.status === "revision_not_found") throw new Error("Document or history revision not found");
          if (result.status === "conflict") throw new Error("Conflict: the document changed after the restore was proposed");
          publishFileChange(change.type.slice(0, -1), change.uid, MCP_ACTOR_ID);
          applied.push({ op: change.op, type: change.type, uid: change.uid });
          break;
        }
        default:
          throw new Error(`Unknown change ${change.op}`);
      }
    }
    return { ok: true as const, applied };
  } catch (error) {
    return { ok: false as const, applied, error: error instanceof Error ? error.message : String(error) };
  }
}

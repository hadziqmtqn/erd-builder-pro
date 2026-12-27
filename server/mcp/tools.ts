import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod/v4";
import {
  MCP_DOCUMENT_TYPES,
  historyList,
  historyRead,
  listDbCatalogs,
  listWorkspaceFiles,
  readDbSchema,
  readDocument,
  resolveMcpUserId,
  runReadOnlyQuery,
  resolveRepositoryWorkspace,
  searchWorkspace,
} from "./service.js";
import { WORKSPACE_SEARCH_TYPES } from "./workspace-search.js";
import { registerWriteTools } from "./write-tools.js";

const documentType = z.enum(MCP_DOCUMENT_TYPES);
const readOnly = { readOnlyHint: true, openWorldHint: false } as const;
const externalReadOnly = { readOnlyHint: true, openWorldHint: true } as const;
const textResult = (text: string) => ({ content: [{ type: "text" as const, text }] });
const jsonResult = (value: unknown) => textResult(JSON.stringify(value, null, 2));

export function registerTools(server: McpServer) {
  server.registerTool("workspace_list_files", {
    description: "List ERD Builder Pro projects, Notes, Flowcharts, and ERD diagrams owned by the local user. Drawings are intentionally excluded.",
    inputSchema: { project_uid: z.string().optional() }, annotations: readOnly,
  }, async ({ project_uid }) => jsonResult(await listWorkspaceFiles(await resolveMcpUserId(), project_uid)));

  server.registerTool("workspace_search", {
    description: "Find a workspace project or file by semantic path, project name, feature, or title, for example 'Test > Notes > Test saja'. Use document_read with the returned type and uid to read its content.",
    inputSchema: {
      query: z.string().min(1).max(500),
      type: z.enum(WORKSPACE_SEARCH_TYPES).optional(),
      limit: z.number().int().min(1).max(50).default(20),
    },
    annotations: readOnly,
  }, async ({ query, type, limit }) => jsonResult(await searchWorkspace(await resolveMcpUserId(), query, type, limit)));

  server.registerTool("workspace_resolve_repository", {
    description: "Resolve the ERD Builder Pro workspace linked to the coding agent's current repository or a nested working directory. Pass the agent workspace path automatically; do not ask the user to repeat it.",
    inputSchema: { repository_path: z.string().trim().min(1).max(4096) },
    annotations: readOnly,
  }, async ({ repository_path }) => jsonResult(await resolveRepositoryWorkspace(await resolveMcpUserId(), repository_path)));

  server.registerTool("document_read", {
    description: "Read one local Note, Flowchart, or ERD diagram by UUID or numeric ID.",
    inputSchema: { type: documentType, uid: z.string().min(1) }, annotations: readOnly,
  }, async ({ type, uid }) => jsonResult(await readDocument(await resolveMcpUserId(), type, uid)));

  server.registerTool("history_list", {
    description: "List snapshot versions for a local Note, Flowchart, or ERD diagram.",
    inputSchema: { type: documentType, uid: z.string().min(1), limit: z.number().int().min(1).max(100).default(20) }, annotations: readOnly,
  }, async ({ type, uid, limit }) => jsonResult(await historyList(await resolveMcpUserId(), type, uid, limit)));

  server.registerTool("history_read", {
    description: "Read one snapshot version without restoring it.",
    inputSchema: { type: documentType, uid: z.string().min(1), revision_id: z.string().min(1) }, annotations: readOnly,
  }, async ({ type, uid, revision_id }) => jsonResult(await historyRead(await resolveMcpUserId(), type, uid, revision_id)));

  server.registerTool("db_list_catalogs", {
    description: "List configured DB Client catalogs and non-secret connection metadata. Passwords and TLS keys are never returned.",
    annotations: readOnly,
  }, async () => jsonResult(await listDbCatalogs(await resolveMcpUserId())));

  server.registerTool("db_read_schema", {
    description: "Read tables, columns, indexes, checks, and foreign keys from one DB Client catalog. The column_name of an index lists its columns. An index with a definition is more than that: its column_name holds every part, such as an expression or a WHERE condition, and its definition is its full SQL.",
    inputSchema: { catalog_id: z.number().int().positive() }, annotations: externalReadOnly,
  }, async ({ catalog_id }) => jsonResult(await readDbSchema(await resolveMcpUserId(), catalog_id)));

  server.registerTool("db_query_read_only", {
    description: "Run one SELECT/CTE against a PostgreSQL or MySQL DB Client catalog in a forced read-only session. Dates, times and large numbers come back as the text that the database gives, and binary values as hex text. A MySQL TIMESTAMP is in the time zone of the database server.",
    inputSchema: { catalog_id: z.number().int().positive(), sql: z.string().min(1).max(100_000), max_rows: z.number().int().min(1).max(500).default(100) }, annotations: externalReadOnly,
  }, async ({ catalog_id, sql, max_rows }) => textResult(await runReadOnlyQuery(await resolveMcpUserId(), catalog_id, sql, max_rows)));

  registerWriteTools(server);
}

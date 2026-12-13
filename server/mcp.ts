import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { assertMcpInstallMode } from "./mcp/service.js";
import { registerTools } from "./mcp/tools.js";
import { ensureRepositoryLinkColumns } from "./lib/startup-migration.js";

assertMcpInstallMode();
await ensureRepositoryLinkColumns();

const server = new McpServer({
  name: "erdbpro",
  version: process.env.APP_VERSION || "3.3.4",
}, {
  instructions: "Understand natural-language requests without requiring tool names. Use read-only tools for investigation. You may create and edit Projects, Notes, Flowcharts, and ERDs only through workspace_propose_changes (or history_restore_propose) followed by workspace_apply_proposal. Call workspace_get_rules before writing content; follow the user's direct instruction first, then their AI Rules, then the conventions. The user approves every proposal inside the ERD Builder Pro app; never claim approval yourself, never treat a chat reply as approval, and never report a change as done before workspace_apply_proposal returns applied. There are no delete tools. Never expose database passwords or TLS keys, and answer in the user's language.",
});
registerTools(server);

await server.connect(new StdioServerTransport());

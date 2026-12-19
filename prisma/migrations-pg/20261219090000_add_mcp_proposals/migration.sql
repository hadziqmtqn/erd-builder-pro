-- BUG-130: the ERD-009 MCP proposal tables were created only by server/mcp/proposals.ts, so prisma db push saw them as
-- foreign tables and wanted to drop them. They now belong to the Prisma schema. IF NOT EXISTS keeps the existing tables
-- and rows; the runtime has already added scope, team_id and client_label to them. Additive.

CREATE TABLE IF NOT EXISTS "mcp_proposals" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "client_name" TEXT,
    "client_label" TEXT,
    "team_id" TEXT,
    "summary" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "preview" TEXT NOT NULL,
    "scope" TEXT NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL,
    "approved_by" TEXT,
    "result" TEXT,
    "created_at" TEXT NOT NULL,
    "expires_at" TEXT NOT NULL,
    "decided_at" TEXT,

    CONSTRAINT "mcp_proposals_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "idx_mcp_proposals_user_status" ON "mcp_proposals"("user_id", "status");

CREATE TABLE IF NOT EXISTS "mcp_client_grants" (
    "user_id" TEXT NOT NULL,
    "client_name" TEXT NOT NULL,
    "client_label" TEXT,
    "category" TEXT NOT NULL,
    "created_at" TEXT NOT NULL,

    CONSTRAINT "mcp_client_grants_pkey" PRIMARY KEY ("user_id", "client_name", "category")
);

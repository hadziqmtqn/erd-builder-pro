-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "password" TEXT NOT NULL,
    "is_super_admin" BOOLEAN,
    "must_change_password" BOOLEAN NOT NULL DEFAULT false,
    "login_failed_attempts" INTEGER NOT NULL DEFAULT 0,
    "login_locked_until" DATETIME,
    "sso_subject" TEXT,
    "sso_email" TEXT,
    "cloud_personal_entitlement" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "token" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "teams" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'team',
    "created_by" TEXT,
    "sso_organization_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "cloud_entitlement" TEXT,
    "provisioning_signature" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "teams_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "team_members" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "team_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'staff',
    "status" TEXT NOT NULL DEFAULT 'active',
    "joined_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "provisioning_signature" TEXT,
    CONSTRAINT "team_members_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams" ("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "team_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "team_invitations" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "team_id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" DATETIME NOT NULL,
    "accepted_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "team_invitations_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "team_audit_events" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "team_id" TEXT,
    "actor_id" TEXT,
    "action" TEXT NOT NULL,
    "target_type" TEXT,
    "target_id" TEXT,
    "metadata" TEXT NOT NULL DEFAULT '{}',
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "team_audit_events_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams" ("id") ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "team_audit_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "projects" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "uid" TEXT,
    "name" TEXT NOT NULL,
    "user_id" TEXT,
    "team_id" TEXT,
    "color" TEXT DEFAULT '#6366f1',
    "is_deleted" BOOLEAN DEFAULT false,
    "deleted_at" DATETIME,
    "created_at" DATETIME DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME DEFAULT CURRENT_TIMESTAMP,
    "_version" INTEGER DEFAULT 0,
    CONSTRAINT "projects_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "projects_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams" ("id") ON DELETE SET NULL ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "project_access_grants" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "project_id" INTEGER NOT NULL,
    "user_id" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "granted_by" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "project_access_grants_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "storage_objects" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "scope_type" TEXT NOT NULL,
    "scope_id" TEXT NOT NULL,
    "uploaded_by" TEXT,
    "feature" TEXT NOT NULL,
    "document_uid" TEXT,
    "mime_type" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "unreferenced_since" DATETIME,
    "deleted_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "storage_usage" (
    "scope_type" TEXT NOT NULL,
    "scope_id" TEXT NOT NULL,
    "document_bytes" BIGINT NOT NULL DEFAULT 0,
    "revision_bytes" BIGINT NOT NULL DEFAULT 0,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY ("scope_type", "scope_id")
);

-- CreateTable
CREATE TABLE "diagrams" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "uid" TEXT,
    "name" TEXT NOT NULL,
    "user_id" TEXT,
    "project_id" INTEGER,
    "is_deleted" BOOLEAN DEFAULT false,
    "deleted_at" DATETIME,
    "created_at" DATETIME DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME DEFAULT CURRENT_TIMESTAMP,
    "viewport_x" REAL DEFAULT 0,
    "viewport_y" REAL DEFAULT 0,
    "viewport_zoom" REAL DEFAULT 1.0,
    "_version" INTEGER DEFAULT 0,
    "last_save" TEXT,
    "is_public" BOOLEAN DEFAULT false,
    "public_access" TEXT NOT NULL DEFAULT 'off',
    "share_token" TEXT,
    "share_token_hash" TEXT,
    "expiry_date" DATETIME,
    "share_expires_at" DATETIME,
    "published_at" DATETIME,
    "source_type" TEXT DEFAULT 'blank',
    "source_connection_id" INTEGER,
    "data" TEXT,
    "dbml_source" TEXT,
    "repository_path" TEXT,
    "repository_ref" TEXT,
    "repository_source_id" TEXT,
    CONSTRAINT "diagrams_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "diagrams_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects" ("id") ON DELETE SET NULL ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "sql_queries" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "uid" TEXT,
    "diagram_id" INTEGER NOT NULL,
    "group_name" TEXT NOT NULL DEFAULT 'Ungrouped',
    "name" TEXT NOT NULL,
    "script" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "sql_queries_diagram_id_fkey" FOREIGN KEY ("diagram_id") REFERENCES "diagrams" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "db_clients" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "uid" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "project_id" INTEGER,
    "catalog_id" INTEGER,
    "legacy_diagram_id" INTEGER,
    "is_deleted" BOOLEAN NOT NULL DEFAULT false,
    "deleted_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    "_version" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "db_clients_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects" ("id") ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "db_clients_catalog_id_fkey" FOREIGN KEY ("catalog_id") REFERENCES "db_catalogs" ("id") ON DELETE SET NULL ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "db_client_layouts" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "db_client_id" INTEGER NOT NULL,
    "data" TEXT NOT NULL DEFAULT '{"nodes":{},"viewport":{"x":0,"y":0,"zoom":1}}',
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "db_client_layouts_db_client_id_fkey" FOREIGN KEY ("db_client_id") REFERENCES "db_clients" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "db_client_queries" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "uid" TEXT NOT NULL,
    "db_client_id" INTEGER NOT NULL,
    "legacy_query_id" INTEGER,
    "group_name" TEXT NOT NULL DEFAULT 'Ungrouped',
    "name" TEXT NOT NULL,
    "script" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "db_client_queries_db_client_id_fkey" FOREIGN KEY ("db_client_id") REFERENCES "db_clients" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "notes" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "uid" TEXT,
    "title" TEXT NOT NULL,
    "content" TEXT DEFAULT '',
    "user_id" TEXT,
    "project_id" INTEGER,
    "is_deleted" BOOLEAN DEFAULT false,
    "deleted_at" DATETIME,
    "created_at" DATETIME DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME DEFAULT CURRENT_TIMESTAMP,
    "_version" INTEGER DEFAULT 0,
    "last_save" TEXT,
    "is_public" BOOLEAN DEFAULT false,
    "public_access" TEXT NOT NULL DEFAULT 'off',
    "share_token" TEXT,
    "share_token_hash" TEXT,
    "expiry_date" DATETIME,
    "share_expires_at" DATETIME,
    "published_at" DATETIME,
    CONSTRAINT "notes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "notes_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects" ("id") ON DELETE SET NULL ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "drawings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "uid" TEXT,
    "title" TEXT NOT NULL,
    "data" TEXT DEFAULT '[]',
    "user_id" TEXT,
    "project_id" INTEGER,
    "is_deleted" BOOLEAN DEFAULT false,
    "deleted_at" DATETIME,
    "created_at" DATETIME DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME DEFAULT CURRENT_TIMESTAMP,
    "_version" INTEGER DEFAULT 0,
    "last_save" TEXT,
    "is_public" BOOLEAN DEFAULT false,
    "public_access" TEXT NOT NULL DEFAULT 'off',
    "share_token" TEXT,
    "share_token_hash" TEXT,
    "expiry_date" DATETIME,
    "share_expires_at" DATETIME,
    "published_at" DATETIME,
    CONSTRAINT "drawings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "drawings_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects" ("id") ON DELETE SET NULL ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "flowcharts" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "uid" TEXT,
    "title" TEXT NOT NULL,
    "data" TEXT DEFAULT '{"nodes":[], "edges":[]}',
    "user_id" TEXT,
    "project_id" INTEGER,
    "is_deleted" BOOLEAN DEFAULT false,
    "deleted_at" DATETIME,
    "created_at" DATETIME DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME DEFAULT CURRENT_TIMESTAMP,
    "_version" INTEGER DEFAULT 0,
    "last_save" TEXT,
    "is_public" BOOLEAN DEFAULT false,
    "public_access" TEXT NOT NULL DEFAULT 'off',
    "share_token" TEXT,
    "share_token_hash" TEXT,
    "expiry_date" DATETIME,
    "share_expires_at" DATETIME,
    "published_at" DATETIME,
    CONSTRAINT "flowcharts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "flowcharts_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects" ("id") ON DELETE SET NULL ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "entities" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "diagram_id" INTEGER,
    "name" TEXT NOT NULL,
    "x" REAL NOT NULL,
    "y" REAL NOT NULL,
    "color" TEXT DEFAULT '#6366f1',
    "comment" TEXT,
    "created_at" DATETIME DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "entities_diagram_id_fkey" FOREIGN KEY ("diagram_id") REFERENCES "diagrams" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "columns" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "entity_id" TEXT,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "is_pk" BOOLEAN DEFAULT false,
    "is_nullable" BOOLEAN DEFAULT true,
    "is_unique" BOOLEAN DEFAULT false,
    "default_value" TEXT,
    "enum_values" TEXT,
    "comment" TEXT,
    "max_length" INTEGER,
    "numeric_precision" INTEGER,
    "numeric_scale" INTEGER,
    "sort_order" INTEGER DEFAULT 0,
    "created_at" DATETIME DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "columns_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "relationships" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "diagram_id" INTEGER,
    "source_entity_id" TEXT,
    "target_entity_id" TEXT,
    "source_column_id" TEXT,
    "target_column_id" TEXT,
    "type" TEXT DEFAULT 'one-to-many',
    "source_handle" TEXT,
    "target_handle" TEXT,
    "label" TEXT,
    "on_delete" TEXT,
    "on_update" TEXT,
    "constraint_name" TEXT,
    "created_at" DATETIME DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "relationships_diagram_id_fkey" FOREIGN KEY ("diagram_id") REFERENCES "diagrams" ("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "relationships_source_entity_id_fkey" FOREIGN KEY ("source_entity_id") REFERENCES "entities" ("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "relationships_target_entity_id_fkey" FOREIGN KEY ("target_entity_id") REFERENCES "entities" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "table_constraints" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "entity_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT,
    "column_ids" TEXT,
    "expression" TEXT,
    "created_at" DATETIME DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "table_constraints_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "table_indexes" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "entity_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "column_ids" TEXT NOT NULL,
    "is_unique" BOOLEAN DEFAULT false,
    "algorithm" TEXT,
    "created_at" DATETIME DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "table_indexes_entity_id_fkey" FOREIGN KEY ("entity_id") REFERENCES "entities" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "entity_changes" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "user_id" TEXT,
    "changes" TEXT DEFAULT '{}',
    "change_type" TEXT DEFAULT 'update',
    "created_at" DATETIME DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "entity_changes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "backups" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "user_id" TEXT,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "file_path" TEXT,
    "file_size" INTEGER,
    "destinations" TEXT,
    "created_at" DATETIME DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "backups_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "ai_providers" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "base_url" TEXT,
    "is_active" BOOLEAN DEFAULT true,
    "created_at" DATETIME DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "ai_models" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "provider_id" INTEGER,
    "model_identifier" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "context_window" INTEGER,
    "is_active" BOOLEAN DEFAULT true,
    "created_at" DATETIME DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ai_models_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "ai_providers" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "user_ai_configs" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "user_id" TEXT NOT NULL,
    "provider_id" INTEGER,
    "selected_model_id" INTEGER,
    "api_key" TEXT,
    "is_enabled" BOOLEAN DEFAULT true,
    "updated_at" DATETIME DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "user_ai_configs_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "ai_providers" ("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "user_ai_configs_selected_model_id_fkey" FOREIGN KEY ("selected_model_id") REFERENCES "ai_models" ("id") ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "user_ai_configs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "ai_chat_sessions" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "uid" TEXT,
    "user_id" TEXT,
    "project_id" INTEGER,
    "title" TEXT DEFAULT 'New Conversation',
    "created_at" DATETIME DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME DEFAULT CURRENT_TIMESTAMP,
    "entity_uid" TEXT,
    "entity_type" TEXT,
    CONSTRAINT "ai_chat_sessions_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects" ("id") ON DELETE SET NULL ON UPDATE NO ACTION,
    CONSTRAINT "ai_chat_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "ai_chat_messages" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "session_id" INTEGER NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "selection_text" TEXT,
    "client_message_id" TEXT,
    "is_trusted_assistant" BOOLEAN NOT NULL DEFAULT false,
    "created_at" DATETIME DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ai_chat_messages_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "ai_chat_sessions" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "ai_system_prompts" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'custom',
    "is_default" BOOLEAN DEFAULT false,
    "is_built_in" BOOLEAN DEFAULT false,
    "user_id" TEXT,
    "created_at" DATETIME DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ai_system_prompts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "user_ai_rules" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "user_id" TEXT NOT NULL,
    "view_type" TEXT NOT NULL,
    "content" TEXT NOT NULL DEFAULT '',
    "is_enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "user_ai_rules_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "cloud_ai_runtime_configs" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "revision" INTEGER NOT NULL,
    "ciphertext" TEXT NOT NULL,
    "iv" TEXT NOT NULL,
    "auth_tag" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "expires_at" TEXT,
    "received_at" TEXT NOT NULL,
    "updated_at" TEXT NOT NULL,
    "last_error_code" TEXT
);

-- CreateTable
CREATE TABLE "cloud_ai_usage_periods" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "team_id" TEXT NOT NULL,
    "period_start" TEXT NOT NULL,
    "period_end" TEXT,
    "limit_credits" INTEGER NOT NULL,
    "consumed_credits" INTEGER NOT NULL DEFAULT 0,
    "reserved_credits" INTEGER NOT NULL DEFAULT 0,
    "entitlement_revision" TEXT NOT NULL,
    "created_at" TEXT NOT NULL,
    "updated_at" TEXT NOT NULL
);

-- CreateTable
CREATE TABLE "cloud_ai_usage_requests" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "request_id" TEXT NOT NULL,
    "team_id" TEXT NOT NULL,
    "period_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "credits" INTEGER NOT NULL DEFAULT 1,
    "state" TEXT NOT NULL,
    "provider_code" TEXT,
    "model_identifier" TEXT,
    "error_code" TEXT,
    "created_at" TEXT NOT NULL,
    "updated_at" TEXT NOT NULL
);

-- CreateTable
CREATE TABLE "discussion_threads" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "project_id" INTEGER,
    "team_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "created_by" TEXT NOT NULL,
    "resolved_by" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "discussion_contexts" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "thread_id" TEXT NOT NULL,
    "feature_type" TEXT NOT NULL,
    "file_id" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "discussion_messages" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "thread_id" TEXT NOT NULL,
    "author_id" TEXT NOT NULL,
    "author_name" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "discussion_reads" (
    "thread_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "last_read_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY ("thread_id", "user_id")
);

-- CreateTable
CREATE TABLE "comment_threads" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "project_id" INTEGER NOT NULL,
    "team_id" TEXT NOT NULL,
    "feature_type" TEXT NOT NULL,
    "file_id" TEXT NOT NULL,
    "anchor_type" TEXT NOT NULL,
    "anchor_id" TEXT NOT NULL,
    "anchor_label" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "created_by" TEXT NOT NULL,
    "resolved_by" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "comment_messages" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "thread_id" TEXT NOT NULL,
    "author_id" TEXT NOT NULL,
    "author_name" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "comment_reads" (
    "thread_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "last_read_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY ("thread_id", "user_id")
);

-- CreateTable
CREATE TABLE "user_preferences" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "user_id" TEXT NOT NULL,
    "backup_folder" TEXT,
    "auto_backup_enabled" BOOLEAN DEFAULT false,
    "auto_backup_interval" INTEGER DEFAULT 3600,
    "auto_backup_retention" INTEGER DEFAULT 10,
    "storage_config" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "user_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "user_trial_surveys" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "user_id" TEXT NOT NULL,
    "team_id" TEXT NOT NULL,
    "survey_key" TEXT NOT NULL,
    "hidden_until" DATETIME,
    "submitted_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "user_trial_surveys_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "user_trial_surveys_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "recipient_user_id" TEXT NOT NULL,
    "actor_user_id" TEXT,
    "scope_type" TEXT NOT NULL,
    "team_id" TEXT,
    "project_id" INTEGER,
    "feature_type" TEXT,
    "file_id" TEXT,
    "type" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "group_key" TEXT,
    "link" TEXT,
    "source_event_id" TEXT,
    "payload" TEXT NOT NULL DEFAULT '{}',
    "read_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "notifications_recipient_user_id_fkey" FOREIGN KEY ("recipient_user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "notifications_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "pinned_files" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "user_id" TEXT NOT NULL,
    "diagram_id" INTEGER,
    "note_id" INTEGER,
    "drawing_id" INTEGER,
    "flowchart_id" INTEGER,
    "db_client_id" INTEGER,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pinned_files_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "pinned_files_diagram_id_fkey" FOREIGN KEY ("diagram_id") REFERENCES "diagrams" ("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "pinned_files_note_id_fkey" FOREIGN KEY ("note_id") REFERENCES "notes" ("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "pinned_files_drawing_id_fkey" FOREIGN KEY ("drawing_id") REFERENCES "drawings" ("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "pinned_files_flowchart_id_fkey" FOREIGN KEY ("flowchart_id") REFERENCES "flowcharts" ("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "pinned_files_db_client_id_fkey" FOREIGN KEY ("db_client_id") REFERENCES "db_clients" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "mcp_proposals" (
    "id" TEXT NOT NULL PRIMARY KEY,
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
    "decided_at" TEXT
);

-- CreateTable
CREATE TABLE "mcp_client_grants" (
    "user_id" TEXT NOT NULL,
    "client_name" TEXT NOT NULL,
    "client_label" TEXT,
    "category" TEXT NOT NULL,
    "created_at" TEXT NOT NULL,

    PRIMARY KEY ("user_id", "client_name", "category")
);

-- CreateTable
CREATE TABLE "db_accounts" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "user_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "host" TEXT,
    "port" INTEGER,
    "user" TEXT,
    "password" TEXT,
    "environment" TEXT NOT NULL DEFAULT 'development',
    "safe_mode" TEXT NOT NULL DEFAULT 'protected',
    "ssl_mode" TEXT NOT NULL DEFAULT 'disable',
    "ssl_ca" TEXT,
    "ssl_cert" TEXT,
    "ssl_key" TEXT,
    "query_timeout_ms" INTEGER NOT NULL DEFAULT 30000,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "db_catalogs" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "account_id" INTEGER NOT NULL,
    "database_name" TEXT NOT NULL,
    "label" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "db_catalogs_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "db_accounts" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_sso_subject_key" ON "users"("sso_subject");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_key" ON "sessions"("token");

-- CreateIndex
CREATE INDEX "sessions_token_idx" ON "sessions"("token");

-- CreateIndex
CREATE UNIQUE INDEX "teams_sso_organization_id_key" ON "teams"("sso_organization_id");

-- CreateIndex
CREATE INDEX "idx_team_members_user_status" ON "team_members"("user_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "team_members_team_user_key" ON "team_members"("team_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "team_invitations_token_hash_key" ON "team_invitations"("token_hash");

-- CreateIndex
CREATE INDEX "idx_team_invitations_team_expires" ON "team_invitations"("team_id", "expires_at");

-- CreateIndex
CREATE INDEX "idx_team_invitations_email_accepted" ON "team_invitations"("email", "accepted_at");

-- CreateIndex
CREATE INDEX "idx_team_audit_events_team_created" ON "team_audit_events"("team_id", "created_at");

-- CreateIndex
CREATE INDEX "idx_team_audit_events_actor_created" ON "team_audit_events"("actor_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "projects_uid_key" ON "projects"("uid");

-- CreateIndex
CREATE INDEX "idx_projects_user_deleted" ON "projects"("user_id", "is_deleted");

-- CreateIndex
CREATE INDEX "idx_projects_team_deleted" ON "projects"("team_id", "is_deleted");

-- CreateIndex
CREATE INDEX "idx_projects_updated_at" ON "projects"("updated_at");

-- CreateIndex
CREATE INDEX "idx_project_access_grants_user" ON "project_access_grants"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_access_grants_project_user_key" ON "project_access_grants"("project_id", "user_id");

-- CreateIndex
CREATE INDEX "idx_storage_objects_scope" ON "storage_objects"("scope_type", "scope_id", "status");

-- CreateIndex
CREATE INDEX "idx_storage_objects_sweep" ON "storage_objects"("status", "unreferenced_since");

-- CreateIndex
CREATE INDEX "idx_storage_objects_document" ON "storage_objects"("document_uid");

-- CreateIndex
CREATE UNIQUE INDEX "diagrams_uid_key" ON "diagrams"("uid");

-- CreateIndex
CREATE INDEX "idx_diagrams_project_deleted" ON "diagrams"("project_id", "is_deleted");

-- CreateIndex
CREATE INDEX "idx_diagrams_updated_at" ON "diagrams"("updated_at");

-- CreateIndex
CREATE INDEX "idx_diagrams_version" ON "diagrams"("_version");

-- CreateIndex
CREATE UNIQUE INDEX "sql_queries_uid_key" ON "sql_queries"("uid");

-- CreateIndex
CREATE INDEX "idx_sql_queries_diagram" ON "sql_queries"("diagram_id");

-- CreateIndex
CREATE UNIQUE INDEX "db_clients_uid_key" ON "db_clients"("uid");

-- CreateIndex
CREATE UNIQUE INDEX "db_clients_legacy_diagram_id_key" ON "db_clients"("legacy_diagram_id");

-- CreateIndex
CREATE INDEX "idx_db_clients_user_deleted" ON "db_clients"("user_id", "is_deleted");

-- CreateIndex
CREATE INDEX "idx_db_clients_project_deleted" ON "db_clients"("project_id", "is_deleted");

-- CreateIndex
CREATE INDEX "idx_db_clients_catalog" ON "db_clients"("catalog_id");

-- CreateIndex
CREATE UNIQUE INDEX "db_client_layouts_db_client_id_key" ON "db_client_layouts"("db_client_id");

-- CreateIndex
CREATE UNIQUE INDEX "db_client_queries_uid_key" ON "db_client_queries"("uid");

-- CreateIndex
CREATE UNIQUE INDEX "db_client_queries_legacy_query_id_key" ON "db_client_queries"("legacy_query_id");

-- CreateIndex
CREATE INDEX "idx_db_client_queries_client" ON "db_client_queries"("db_client_id");

-- CreateIndex
CREATE UNIQUE INDEX "notes_uid_key" ON "notes"("uid");

-- CreateIndex
CREATE INDEX "idx_notes_project_deleted" ON "notes"("project_id", "is_deleted");

-- CreateIndex
CREATE INDEX "idx_notes_updated_at" ON "notes"("updated_at");

-- CreateIndex
CREATE INDEX "idx_notes_version" ON "notes"("_version");

-- CreateIndex
CREATE UNIQUE INDEX "drawings_uid_key" ON "drawings"("uid");

-- CreateIndex
CREATE INDEX "idx_drawings_project_deleted" ON "drawings"("project_id", "is_deleted");

-- CreateIndex
CREATE INDEX "idx_drawings_updated_at" ON "drawings"("updated_at");

-- CreateIndex
CREATE INDEX "idx_drawings_version" ON "drawings"("_version");

-- CreateIndex
CREATE UNIQUE INDEX "flowcharts_uid_key" ON "flowcharts"("uid");

-- CreateIndex
CREATE INDEX "idx_flowcharts_project_deleted" ON "flowcharts"("project_id", "is_deleted");

-- CreateIndex
CREATE INDEX "idx_flowcharts_updated_at" ON "flowcharts"("updated_at");

-- CreateIndex
CREATE INDEX "idx_flowcharts_version" ON "flowcharts"("_version");

-- CreateIndex
CREATE INDEX "idx_table_constraints_entity" ON "table_constraints"("entity_id");

-- CreateIndex
CREATE INDEX "idx_table_indexes_entity" ON "table_indexes"("entity_id");

-- CreateIndex
CREATE INDEX "idx_entity_changes_lookup" ON "entity_changes"("entity_type", "entity_id", "version");

-- CreateIndex
CREATE INDEX "idx_entity_changes_retention" ON "entity_changes"("created_at");

-- CreateIndex
CREATE INDEX "idx_entity_changes_user" ON "entity_changes"("user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "ai_providers_code_key" ON "ai_providers"("code");

-- CreateIndex
CREATE UNIQUE INDEX "user_ai_configs_user_id_provider_id_key" ON "user_ai_configs"("user_id", "provider_id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_chat_sessions_uid_key" ON "ai_chat_sessions"("uid");

-- CreateIndex
CREATE INDEX "idx_ai_chat_sessions_entity" ON "ai_chat_sessions"("entity_type", "entity_uid");

-- CreateIndex
CREATE INDEX "idx_ai_chat_sessions_project_id" ON "ai_chat_sessions"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_chat_messages_session_id_client_message_id_key" ON "ai_chat_messages"("session_id", "client_message_id");

-- CreateIndex
CREATE UNIQUE INDEX "user_ai_rules_user_id_view_type_key" ON "user_ai_rules"("user_id", "view_type");

-- CreateIndex
CREATE UNIQUE INDEX "cloud_ai_usage_period_team_start" ON "cloud_ai_usage_periods"("team_id", "period_start");

-- CreateIndex
CREATE UNIQUE INDEX "cloud_ai_usage_requests_request_id_key" ON "cloud_ai_usage_requests"("request_id");

-- CreateIndex
CREATE INDEX "cloud_ai_usage_requests_team_created" ON "cloud_ai_usage_requests"("team_id", "created_at");

-- CreateIndex
CREATE INDEX "discussion_threads_project_updated" ON "discussion_threads"("team_id", "project_id", "updated_at" DESC);

-- CreateIndex
CREATE INDEX "discussion_contexts_thread" ON "discussion_contexts"("thread_id");

-- CreateIndex
CREATE INDEX "discussion_contexts_file" ON "discussion_contexts"("feature_type", "file_id");

-- CreateIndex
CREATE INDEX "discussion_messages_thread_created" ON "discussion_messages"("thread_id", "created_at");

-- CreateIndex
CREATE INDEX "discussion_reads_user_thread" ON "discussion_reads"("user_id", "thread_id");

-- CreateIndex
CREATE INDEX "comment_threads_file_updated" ON "comment_threads"("team_id", "project_id", "feature_type", "file_id", "updated_at" DESC);

-- CreateIndex
CREATE INDEX "comment_messages_thread_created" ON "comment_messages"("thread_id", "created_at");

-- CreateIndex
CREATE INDEX "comment_reads_user_thread" ON "comment_reads"("user_id", "thread_id");

-- CreateIndex
CREATE UNIQUE INDEX "user_preferences_user_id_key" ON "user_preferences"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "user_trial_surveys_user_team_survey_key" ON "user_trial_surveys"("user_id", "team_id", "survey_key");

-- CreateIndex
CREATE INDEX "notifications_recipient_unread" ON "notifications"("recipient_user_id", "read_at", "created_at" DESC);

-- CreateIndex
CREATE INDEX "notifications_recipient_created" ON "notifications"("recipient_user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "notifications_scope_created" ON "notifications"("team_id", "project_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "notifications_recipient_source_event_key" ON "notifications"("recipient_user_id", "source_event_id");

-- CreateIndex
CREATE INDEX "pinned_files_user_created" ON "pinned_files"("user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "pinned_files_diagram_user_key" ON "pinned_files"("diagram_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "pinned_files_note_user_key" ON "pinned_files"("note_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "pinned_files_drawing_user_key" ON "pinned_files"("drawing_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "pinned_files_flowchart_user_key" ON "pinned_files"("flowchart_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "pinned_files_db_client_user_key" ON "pinned_files"("db_client_id", "user_id");

-- CreateIndex
CREATE INDEX "idx_mcp_proposals_user_status" ON "mcp_proposals"("user_id", "status");

-- CreateIndex
CREATE INDEX "idx_db_accounts_user" ON "db_accounts"("user_id");

-- CreateIndex
CREATE INDEX "idx_db_catalogs_account" ON "db_catalogs"("account_id");


-- ERD-014.5 Pinned files: what a user keeps at the top of their own sidebar. Exactly one file column is set, and its
-- foreign key removes the pin when the file is deleted for good. Additive.

CREATE TABLE IF NOT EXISTS "pinned_files" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "user_id" TEXT NOT NULL,
    "diagram_id" INTEGER,
    "note_id" INTEGER,
    "drawing_id" INTEGER,
    "flowchart_id" INTEGER,
    "db_client_id" INTEGER,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pinned_files_user_id_fkey"
      FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "pinned_files_diagram_id_fkey"
      FOREIGN KEY ("diagram_id") REFERENCES "diagrams" ("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "pinned_files_note_id_fkey"
      FOREIGN KEY ("note_id") REFERENCES "notes" ("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "pinned_files_drawing_id_fkey"
      FOREIGN KEY ("drawing_id") REFERENCES "drawings" ("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "pinned_files_flowchart_id_fkey"
      FOREIGN KEY ("flowchart_id") REFERENCES "flowcharts" ("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "pinned_files_db_client_id_fkey"
      FOREIGN KEY ("db_client_id") REFERENCES "db_clients" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

-- NULL never collides, so each index covers only the pins of its own file type.
CREATE UNIQUE INDEX IF NOT EXISTS "pinned_files_diagram_user_key"
ON "pinned_files"("diagram_id", "user_id");
CREATE UNIQUE INDEX IF NOT EXISTS "pinned_files_note_user_key"
ON "pinned_files"("note_id", "user_id");
CREATE UNIQUE INDEX IF NOT EXISTS "pinned_files_drawing_user_key"
ON "pinned_files"("drawing_id", "user_id");
CREATE UNIQUE INDEX IF NOT EXISTS "pinned_files_flowchart_user_key"
ON "pinned_files"("flowchart_id", "user_id");
CREATE UNIQUE INDEX IF NOT EXISTS "pinned_files_db_client_user_key"
ON "pinned_files"("db_client_id", "user_id");
CREATE INDEX IF NOT EXISTS "pinned_files_user_created"
ON "pinned_files"("user_id", "created_at");

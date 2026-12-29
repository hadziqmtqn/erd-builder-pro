-- BUG-208: names the save that made the current version, so a save whose answer was lost is not taken for someone else's. Additive.

ALTER TABLE "diagrams" ADD COLUMN IF NOT EXISTS "last_save" TEXT;
ALTER TABLE "notes" ADD COLUMN IF NOT EXISTS "last_save" TEXT;
ALTER TABLE "drawings" ADD COLUMN IF NOT EXISTS "last_save" TEXT;
ALTER TABLE "flowcharts" ADD COLUMN IF NOT EXISTS "last_save" TEXT;

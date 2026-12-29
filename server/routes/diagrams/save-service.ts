import type { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { fetchSchema, testConnection } from "../../lib/db-connectors/registry.js";
import { erdColumnType } from "../../lib/db-connectors/types.js";
import type { ConnectionInfo } from "../../lib/db-connectors/types.js";
import { encrypt } from "../../lib/crypto.js";
import { captureEntityRevisionSafely } from "../../lib/entity-history.js";
import { editableFileIdentifierWhere } from "../../lib/team-scope.js";
import { versionedWhere, writeOnVersion } from "../../lib/versioned-write.js";
import { isOwnVersion, keepsLastSave, lastSave, parseSaveId, versionAndLastSave, type SaveId } from "../../lib/last-save.js";
import { uidWhereClause, dedupe, type WriteStep } from "./service.js";
import { saveTables } from "./save-tables.js";

// ── Save (entities/relationships/columns CRUD + versioning + audit) ──

interface DiagramSave {
  entities?: any[];
  relationships?: any[];
  viewport?: { x: number; y: number; zoom: number };
  expectedVersion?: number | null;
  saveId?: unknown;
  data?: any;
  dbmlSource?: string | null;
  dbml_source?: string | null;
}

const BEFORE_SAVE = {
  id: true, uid: true, version: true, updatedAt: true, name: true, data: true,
  sourceType: true, dbmlSource: true, viewportX: true, viewportY: true, viewportZoom: true,
} as const;

/** A step waits this long for another save of the same diagram, and may then take as long itself. */
const STEP_LIMITS = { maxWait: 30_000, timeout: 30_000 };

export async function saveDiagram(identifier: string, userId: string, body: DiagramSave) {
  if (!prisma) throw new Error("Database connection not available");

  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(identifier);

  if (!isUuid && !Number.isFinite(Number(identifier))) {
    throw new Error("Invalid identifier format");
  }

  const currentDiagram = await prisma.diagram.findFirst({
    // The creator, the Project creator, a Team Manager or a Project Editor writes a Team file (COL-004).
    where: editableFileIdentifierWhere(identifier, userId),
    select: BEFORE_SAVE,
  });

  if (!currentDiagram) return null;

  const diagramId = Number(currentDiagram.id);

  // Backfill uid if missing
  if (!isUuid && !currentDiagram.uid) {
    const backfillUid = crypto.randomUUID();
    await prisma.diagram.update({
      where: { id: diagramId },
      data: { uid: backfillUid },
    });
    currentDiagram.uid = backfillUid;
  }

  // Claim the next version before any relational write: of two saves from the same base, exactly one matches this row.
  // In a transaction, so that on SQLite too it waits for a running step of the save that it takes over from.
  const hasExpectedVersion = body.expectedVersion !== undefined && body.expectedVersion !== null;
  const saveId = parseSaveId(body.saveId);
  let version = (currentDiagram.version ?? 0) + 1;
  if (hasExpectedVersion) {
    const claimed = await writeOnVersion(body.expectedVersion!, saveId, async (base) => (await prisma!.$transaction([prisma!.diagram.updateMany({
      where: versionedWhere(diagramId, base),
      data: { version: base! + 1, ...lastSave(base! + 1, saveId, Date.now()) },
    })], STEP_LIMITS))[0], () => prisma!.diagram.findUnique({ where: { id: diagramId }, select: versionAndLastSave() }));
    if (claimed.outcome !== "written") {
      if (claimed.outcome === "stored") return { success: true, version: claimed.currentVersion };
      if (claimed.outcome === "writing") return { writing: true, error: "The previous save of this diagram is still being written. Please try again." };
      return conflictOn(claimed.currentVersion ?? currentDiagram.version);
    }
    version = claimed.base! + 1;
  }

  // Another save may take the claim over while this one runs: one of the same series after 60 s without a step, or a
  // teammate who loaded the claimed version. So every step first renews the claim, in its own transaction. When the claim
  // is gone, that throws and the step writes nothing; while it is there, nobody can take it before the step ends.
  const holdsClaim = hasExpectedVersion && keepsLastSave();
  const writeStep: WriteStep = writes => prisma!.$transaction([
    ...(holdsClaim ? [prisma!.diagram.update({ where: { id: diagramId, version }, data: lastSave(version, saveId, Date.now()), select: { id: true } })] : []),
    ...writes,
  ], STEP_LIMITS);
  try {
    return await writeDiagram(currentDiagram, userId, body, version, saveId, writeStep);
  } catch (error) {
    if (!holdsClaim) throw error;
    // This save has ended. Started at 0 is long ago, so the browser's next attempt goes on top of it at once.
    const ended = await prisma.diagram.updateMany({ where: { id: diagramId, version }, data: lastSave(version, saveId, 0) }).catch(() => null);
    if (ended?.count !== 0) throw error;
    const latest = await prisma.diagram.findUnique({ where: { id: diagramId }, select: versionAndLastSave() });
    if (!latest) return null;
    // Never "saved": part of this save may be missing. When it is sent again, the server compares it with what is there.
    return isOwnVersion(latest, saveId)
      ? { writing: true, error: "Another save of this diagram took over. Please try again." }
      : conflictOn(latest.version);
  }
}

const conflictOn = (currentVersion: number | null) => ({
  conflict: true, currentVersion, error: "Conflict: Diagram was modified. Please refresh and try again.",
});

/** Writes the content of a save that holds `version`. Every write goes through `writeStep`. */
async function writeDiagram(
  currentDiagram: Prisma.DiagramGetPayload<{ select: typeof BEFORE_SAVE }>,
  userId: string,
  body: DiagramSave,
  version: number,
  saveId: SaveId | undefined,
  writeStep: WriteStep,
) {
  const diagramId = Number(currentDiagram.id);
  const dedupedEntities = dedupe(body.entities || [], "entity");
  const dedupedRelationships = dedupe(body.relationships || [], "relationship");

  // ── Production DB diagrams: skip entity/relationship CRUD, preserve _type + source ──
  const isProductionDbSave = currentDiagram.sourceType === "production_db" ||
    (body.data !== undefined && typeof body.data === "object" && (body.data as any)?._type === "production_db_positions");

  if (!isProductionDbSave) await saveTables(diagramId, dedupedEntities, dedupedRelationships, writeStep);

  // ── Merge missing _type + source into incoming data for production DB diagrams ──
  let mergedData = body.data;
  if (isProductionDbSave && body.data !== undefined) {
    const incomingData = typeof body.data === "string"
      ? JSON.parse(body.data)
      : { ...body.data };
    const existingParsed = currentDiagram.data
      ? (typeof currentDiagram.data === "string" ? JSON.parse(currentDiagram.data) : currentDiagram.data)
      : {};
    if (!incomingData._type && existingParsed._type) incomingData._type = existingParsed._type;
    if (!incomingData.source && existingParsed.source) incomingData.source = existingParsed.source;
    mergedData = incomingData;
  }

  const dataDbmlSource = body.data && typeof body.data === "object"
    ? (body.data as any).dbml_source ?? (body.data as any).dbmlSource
    : undefined;
  const normalizedDbmlSource = body.dbmlSource ?? body.dbml_source ?? dataDbmlSource;

  const updateDiagram = prisma!.diagram.update({
    where: { id: diagramId },
    data: {
      updatedAt: new Date(),
      viewportX: body.viewport?.x ?? currentDiagram.viewportX ?? 0,
      viewportY: body.viewport?.y ?? currentDiagram.viewportY ?? 0,
      viewportZoom: body.viewport?.zoom ?? currentDiagram.viewportZoom ?? 1.0,
      ...(mergedData !== undefined && { data: mergedData === null ? null : typeof mergedData === "string" ? mergedData : JSON.stringify(mergedData) }),
      ...(normalizedDbmlSource !== undefined && { dbmlSource: normalizedDbmlSource }),
      ...(keepsLastSave() && { version }),
      ...lastSave(version, saveId), // Every step is written.
    },
    select: { version: true },
  });
  const updatedDiagram = (await writeStep([updateDiagram])).at(-1) as { version: number | null } | undefined;

  const parsedHistoryData = isProductionDbSave
    ? (typeof mergedData === "string" ? JSON.parse(mergedData) : mergedData ?? {})
    : null;
  await captureEntityRevisionSafely({
    entityType: "diagrams",
    entityId: diagramId,
    userId,
    snapshot: isProductionDbSave
      ? {
          name: currentDiagram.name,
          source_type: "production_db",
          data: {
            nodes: parsedHistoryData.nodes ?? {},
            viewport: parsedHistoryData.viewport ?? body.viewport ?? { x: 0, y: 0, zoom: 1 },
            _type: "production_db_positions",
            dbml_source: normalizedDbmlSource ?? currentDiagram.dbmlSource ?? "",
            schema_fingerprint: parsedHistoryData.schema_fingerprint ?? null,
          },
          dbml_source: normalizedDbmlSource ?? currentDiagram.dbmlSource ?? "",
        }
      : {
          name: currentDiagram.name,
          source_type: "blank",
          entities: dedupedEntities,
          relationships: dedupedRelationships,
          viewport: body.viewport ?? { x: 0, y: 0, zoom: 1 },
          dbml_source: normalizedDbmlSource ?? currentDiagram.dbmlSource ?? "",
        },
  });

  return {
    success: true,
    version: updatedDiagram?.version ?? version,
  };
}

// ── Get diagram with data (production DB aware) ──

export async function getDiagramWithData(uid: string, userId: string) {
  const diagram = await prisma?.diagram.findFirst({
    where: uidWhereClause(uid, userId),
  include: { user: { select: { name: true, email: true } } },
  });
  if (!diagram) return null;

  const diagramId = Number(diagram.id);

  // Only production DB diagrams use `data` as their canvas source. Blank ERDs
  // remain relational even if an older client left a legacy data payload.
  if ((diagram as any).sourceType === "production_db" && (diagram as any).data) {
    let parsedData: any = null;
    try {
      parsedData = typeof (diagram as any).data === "string"
        ? JSON.parse((diagram as any).data)
        : (diagram as any).data;
    } catch {
      parsedData = { nodes: {} };
    }
    return { ...diagram, data: parsedData, entities: [], relationships: [] };
  }

  // Normal diagram: include entities + relationships
  const entities = await prisma!.entity.findMany({
    where: { diagramId },
  });

  const relationships = await prisma!.relationship.findMany({
    where: { diagramId },
  });
  // One query per table kind (not per entity): 200 tables used to mean 200+ round trips on every load.
  const entityIds = entities.map((entity: any) => entity.id);
  const [constraints, indexes, allColumns] = await Promise.all([
    prisma!.tableConstraint.findMany({ where: { entityId: { in: entityIds } } }),
    prisma!.tableIndex.findMany({ where: { entityId: { in: entityIds } } }),
    prisma!.column.findMany({ where: { entityId: { in: entityIds } }, orderBy: { sortOrder: "asc" } }),
  ]);
  const columnsByEntity = new Map<string, any[]>();
  for (const column of allColumns) {
    const list = columnsByEntity.get(column.entityId);
    if (list) list.push(column);
    else columnsByEntity.set(column.entityId, [column]);
  }

  const entitiesWithColumns = entities.map((entity: any) => {
      const columns = columnsByEntity.get(entity.id) ?? [];
      // Prisma exposes the mapped database field as `enumValues`; the ERD
      // client uses `enum_values`. Without this normalization enum metadata
      // disappeared after a browser reload, so DBML could no longer emit it.
      return {
        ...entity,
        constraints: constraints.filter(item => item.entityId === entity.id).map(item => ({
          ...item,
          entity_id: item.entityId,
          column_ids: item.columnIds ? JSON.parse(item.columnIds) : [],
        })),
        indexes: indexes.filter(item => item.entityId === entity.id).map(item => ({
          ...item,
          entity_id: item.entityId,
          column_ids: JSON.parse(item.columnIds || "[]"),
        })),
        columns: columns.map((column: any) => ({
          ...column,
          enum_values: column.enumValues ?? column.enum_values ?? '',
          is_unique: column.isUnique ?? column.is_unique ?? false,
          default_value: column.defaultValue ?? column.default_value ?? null,
          max_length: column.maxLength ?? column.max_length ?? null,
          numeric_precision: column.numericPrecision ?? column.numeric_precision ?? null,
          numeric_scale: column.numericScale ?? column.numeric_scale ?? null,
        })),
      };
  });

  return { ...diagram, entities: entitiesWithColumns, relationships };
}

// ── DB Connect: external schema ──

export async function fetchDBSchema(connInfo: ConnectionInfo) {
  const tables = await fetchSchema(connInfo);
  return tables;
}

export async function testDBConnection(connInfo: ConnectionInfo) {
  const result = await testConnection(connInfo);
  return result;
}

export async function createDiagramFromDB(data: {
  name: string;
  type: "postgresql" | "mysql" | "sqlite";
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  database: string;
  userId: string;
}) {
  if (!prisma) throw new Error("Database connection not available");

  const connInfo: ConnectionInfo = {
    type: data.type,
    host: data.host || undefined,
    port: data.port || undefined,
    user: data.user || undefined,
    password: data.password || undefined,
    database: data.database,
  };

  const tables = await fetchSchema(connInfo);

  // Build positions (auto-layout)
  const entities = tables.map((t: any, i: number) => ({
    name: t.table_name,
    x: (i % 4) * 280 + 50,
    y: Math.floor(i / 4) * 200 + 50,
    color: "#6b7280",
    columns: (t.columns || []).map((c: any) => ({
      name: c.name,
      type: erdColumnType(c),
      is_pk: !!c.is_pk,
      is_nullable: !!c.is_nullable,
      comment: c.comment || "",
      max_length: c.max_length ?? null,
      numeric_precision: c.numeric_precision ?? null,
      numeric_scale: c.numeric_scale ?? null,
      sort_order: c.sort_order || 0,
      _is_fk: (t.foreign_keys || []).some((fk: any) => fk.column === c.name),
    })),
  }));

  const positions: Record<string, any> = {};
  entities.forEach(e => {
    positions[e.name] = { x: e.x, y: e.y, color: e.color, collapsed: false, hidden_columns: [], note: "" };
  });

  const encryptedPassword = data.password ? encrypt(data.password) : undefined;

  const diagramData = {
    nodes: positions,
    viewport: { x: 0, y: 0, zoom: 1 },
    _type: "production_db_positions",
    source: {
      type: data.type,
      host: data.host || undefined,
      port: data.port || undefined,
      user: data.user || undefined,
      database: data.database,
      password_encrypted: encryptedPassword,
    },
  };

  const diagram = await prisma.diagram.create({
    data: {
      name: data.name.trim(),
      uid: crypto.randomUUID(),
      userId: data.userId,
      sourceType: "production_db",
      data: JSON.stringify(diagramData),
    },
    select: { id: true, uid: true, name: true, data: true, sourceType: true, updatedAt: true },
  });

  return { diagram, schema: tables };
}

import { Request as ExpressRequest, Response as ExpressResponse } from "express";
import { fetchSchema } from "../../lib/db-connectors/registry.js";
import { connectionProblem } from "../../lib/db-connectors/connection-problem.js";
import { prisma } from "../../lib/prisma.js";
import { resolveNewFileProjectId } from "../../lib/security.js";
import { buildCatalogConnectionInfo } from "./middleware.js";
import * as accountsService from "./accounts.service.js";
import * as catalogsService from "./catalogs.service.js";
import { logger } from "../../lib/logger.js";
export { buildRecordDelete, buildRecordInsert, buildRecordUpdate, buildRecordWhere, validateRecordValues } from "./record-helpers.js";
export { createRecord, deleteRecord, queryRecords, updateRecord } from "./records.controller.js";
export { importStructureSql, updateStructure } from "./structure.controller.js";
export { getSequenceValues, getStructureSql } from "./structure-sql.controller.js";

export async function listCatalogs(req: ExpressRequest, res: ExpressResponse) {
  const userId = (req as any).user.id;
  const accountId = req.query.accountId ? Number(req.query.accountId) : undefined;

  try {
    const catalogs = await catalogsService.findAllCatalogs(userId, accountId);
    res.json(catalogs || []);
  } catch (err) {
    logger.error({ err }, "Error listing catalogs");
    res.status(500).json({ error: "Failed to list catalogs" });
  }
}

export async function createCatalog(req: ExpressRequest, res: ExpressResponse) {
  const userId = (req as any).user.id;
  const { accountId, databaseName, label } = req.body;

  if (!accountId || !databaseName) {
    return res.status(400).json({ error: "accountId and databaseName are required" });
  }

  try {
    // Verify account belongs to user
    const account = await accountsService.findAccountById(accountId, userId);
    if (!account) return res.status(404).json({ error: "Account not found" });

    // Check duplicate database name under same account
    const existing = await (prisma as any)?.dbCatalog.findFirst({
      where: { accountId: Number(accountId), databaseName },
    });
    if (existing) {
      return res.status(409).json({ error: `Database "${databaseName}" is already connected` });
    }

    const catalog = await catalogsService.createCatalog({
      accountId: Number(accountId),
      databaseName,
      label: label || databaseName,
    });

    res.status(201).json(catalog);
  } catch (err) {
    logger.error({ err }, "Error creating catalog");
    res.status(500).json({ error: "Failed to create catalog" });
  }
}

export async function deleteCatalog(req: ExpressRequest, res: ExpressResponse) {
  const userId = (req as any).user.id;
  const { id } = req.params;

  try {
    const catalog = await catalogsService.findCatalogById(id, userId);
    if (!catalog) return res.status(404).json({ error: "Catalog not found" });

    const affectedClients = await catalogsService.findAffectedDbClients(id);
    const deletedClients = await catalogsService.deleteDbClientsForCatalog(id);
    await catalogsService.deleteDiagramsForCatalog(id);
    await catalogsService.deleteCatalog(id);

    res.json({
      success: true,
      deletedClients,
      clientNames: affectedClients?.map((client: any) => client.name) ?? [],
    });
  } catch (err) {
    logger.error({ err }, "Error deleting catalog");
    res.status(500).json({ error: "Failed to delete catalog" });
  }
}

export async function fetchCatalogSchema(req: ExpressRequest, res: ExpressResponse) {
  const userId = (req as any).user.id;
  const { id } = req.params;

  try {
    const catalog = await catalogsService.findCatalogById(id, userId);
    if (!catalog) return res.status(404).json({ error: "Catalog not found" });

    const info = buildCatalogConnectionInfo(catalog);
    const schema = await fetchSchema(info);

    res.json({
      schema,
      connectionName: (catalog as any).label || (catalog as any).databaseName,
      dbType: (catalog as any).account.type,
      connectionSecurity: {
        environment: info.environment,
        safeMode: info.safeMode,
        sslMode: info.sslMode,
        queryTimeoutMs: info.queryTimeoutMs,
      },
    });
  } catch (err: any) {
    logger.error({ err }, "Error fetching schema");
    res.status(500).json({ error: `Failed to fetch schema: ${err.message}` });
  }
}

export async function importSchema(req: ExpressRequest, res: ExpressResponse) {
  const userId = (req as any).user.id;
  const { id } = req.params;
  const { name, project_id } = req.body;

  if (!name?.trim()) {
    return res.status(400).json({ error: "Diagram name is required" });
  }

  try {
    const catalog = await catalogsService.findCatalogById(id, userId);
    if (!catalog) return res.status(404).json({ error: "Catalog not found" });
    const projectId = await resolveNewFileProjectId(prisma as any, userId, project_id);

    // 1. Fetch schema from the database
    const info = buildCatalogConnectionInfo(catalog);
    let tables: Awaited<ReturnType<typeof fetchSchema>>;
    try {
      tables = await fetchSchema(info);
    } catch (err: any) {
      logger.error({ err }, "Error reading the tables of a database");
      return res.status(500).json({ error: `Failed to import schema: ${err.message}`, ...connectionProblem(err, info.type) });
    }

    // 2. Build positions (auto-layout) + data JSON
    const positions: Record<string, any> = {};
    tables.forEach((t: any, i: number) => {
      positions[t.table_name] = {
        x: (i % 4) * 280 + 50,
        y: Math.floor(i / 4) * 200 + 50,
        color: "#6b7280",
        collapsed: false,
        hidden_columns: [],
        note: "",
      };
    });

    const layoutData = {
      nodes: positions,
      viewport: { x: 0, y: 0, zoom: 1 },
      _type: "production_db_positions",
    };

    // 3. Create an independent DB Client and its local-only canvas layout.
    const dbClient = await (prisma as any)?.dbClient.create({
      data: {
        name: name.trim(),
        uid: crypto.randomUUID(),
        userId,
        projectId,
        catalogId: Number(id),
        layout: { create: { data: JSON.stringify(layoutData) } },
      },
      include: { layout: true },
    });

    if (!dbClient) return res.status(500).json({ error: "Failed to create DB Client" });

    res.status(201).json({
      dbClient: { ...dbClient, data: layoutData, layout: undefined },
      tableCount: tables.length,
    });
  } catch (err: any) {
    if (err?.status === 400 || err?.status === 404) return res.status(err.status).json({ error: err.message });
    // No reason and no detail: this is about the app's own database, not about the one that was picked.
    logger.error({ err }, "Error importing schema");
    res.status(500).json({ error: "Failed to create DB Client" });
  }
}

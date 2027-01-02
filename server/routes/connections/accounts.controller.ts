import { Request as ExpressRequest, Response as ExpressResponse } from "express";
import { testConnection, getConnector } from "../../lib/db-connectors/registry.js";
import type { ConnectionInfo } from "../../lib/db-connectors/types.js";
import { connectionProblem } from "../../lib/db-connectors/connection-problem.js";
import { decrypt, encrypt } from "../../lib/crypto.js";
import { prisma } from "../../lib/prisma.js";
import { buildAccountConnectionInfo, buildTypedConnectionInfo, maskPassword } from "./middleware.js";
import * as accountsService from "./accounts.service.js";
import { quoteIdentifier } from "./record-helpers.js";
import { catalogsToMove } from "./sqlite-account-file.js";
import { assertWritable } from "../../lib/db-connectors/security.js";
import { logger } from "../../lib/logger.js";

const DATABASE_NAME_RE = /^[A-Za-z_][A-Za-z0-9_$-]{0,62}$/;
const ENVIRONMENTS = new Set(["local", "development", "staging", "production"]);
const SAFE_MODES = new Set(["normal", "protected", "read-only"]);
const SSL_MODES = new Set(["disable", "require", "verify-ca", "verify-full"]);

function securityFields(body: any) {
  const environment = String(body.environment || "development");
  const safeMode = String(body.safeMode || "protected");
  const sslMode = String(body.sslMode || "disable");
  if (!ENVIRONMENTS.has(environment) || !SAFE_MODES.has(safeMode) || !SSL_MODES.has(sslMode)) {
    throw new Error("Invalid connection security settings");
  }
  return {
    environment,
    safeMode,
    sslMode,
    sslCa: String(body.sslCa || "").trim() || null,
    sslCert: String(body.sslCert || "").trim() || null,
    sslKey: String(body.sslKey || "").trim() || null,
    queryTimeoutMs: Math.min(Math.max(Number(body.queryTimeoutMs) || 30_000, 1_000), 600_000),
  };
}

export async function listAccounts(req: ExpressRequest, res: ExpressResponse) {
  const userId = (req as any).user.id;
  try {
    const accounts = await accountsService.findAllAccounts(userId);
    res.json((accounts || []).map(maskPassword));
  } catch (err) {
    logger.error({ err }, "Error listing accounts");
    res.status(500).json({ error: "Failed to list accounts" });
  }
}

export async function createAccount(req: ExpressRequest, res: ExpressResponse) {
  const userId = (req as any).user.id;
  const { name, type, host, port, user, password } = req.body;

  if (!name || !type) {
    return res.status(400).json({ error: "name and type are required" });
  }

  try {
    const encryptedPw = password ? encrypt(password) : null;
    const account = await accountsService.createAccount({
      userId,
      name,
      type,
      host,
      port: port ? Number(port) : null,
      user,
      password: encryptedPw,
      ...securityFields(req.body),
    });
    res.status(201).json(maskPassword(account as any));
  } catch (err) {
    logger.error({ err }, "Error creating account");
    res.status(500).json({ error: "Failed to create account" });
  }
}

export async function updateAccount(req: ExpressRequest, res: ExpressResponse) {
  const userId = (req as any).user.id;
  const { id } = req.params;
  const { name, type, host, port, user, password } = req.body;

  try {
    const existing = await accountsService.findAccountById(id, userId);
    if (!existing) return res.status(404).json({ error: "Account not found" });

    const data: any = {};
    if (name !== undefined) data.name = name;
    if (type !== undefined) data.type = type;
    const newType = type ?? existing.type;
    const file = String(host ?? "").trim();
    if (host !== undefined) data.host = newType === "sqlite" ? file : host;
    if (port !== undefined) data.port = Number(port);
    if (user !== undefined) data.user = user;
    // The form never gets the saved password, so an empty field keeps it. Only null removes it (BUG-222).
    if (password) data.password = encrypt(password);
    else if (password === null) data.password = null;
    Object.assign(data, securityFields({ ...existing, ...req.body }));

    const movedCatalogIds = catalogsToMove(existing, newType, file);
    if (movedCatalogIds.length) {
      data.catalogs = { updateMany: { where: { id: { in: movedCatalogIds } }, data: { databaseName: file } } };
    }

    const updated = await accountsService.updateAccount(id, data);
    res.json({ ...maskPassword(updated as any), movedCatalogIds });
  } catch (err) {
    logger.error({ err }, "Error updating account");
    res.status(500).json({ error: "Failed to update account" });
  }
}

export async function deleteAccount(req: ExpressRequest, res: ExpressResponse) {
  const userId = (req as any).user.id;
  const { id } = req.params;

  try {
    const existing = await accountsService.findAccountById(id, userId);
    if (!existing) return res.status(404).json({ error: "Account not found" });

    // A DB Client cannot function without its catalog, so remove both the new
    // record and its hidden legacy source before the account cascades catalogs.
    const catalogIds = (existing as any).catalogs?.map((c: any) => c.id) ?? [];
    let deletedClients = 0;
    if (catalogIds.length > 0) {
      const catalogs = await import("./catalogs.service.js");
      for (const catalogId of catalogIds) {
        deletedClients += await catalogs.deleteDbClientsForCatalog(catalogId);
        await catalogs.deleteDiagramsForCatalog(catalogId);
      }
    }

    await accountsService.deleteAccount(id);
    res.json({ success: true, deletedClients });
  } catch (err) {
    logger.error({ err }, "Error deleting account");
    res.status(500).json({ error: "Failed to delete account" });
  }
}

/** A database that every user of the server can open. A SQLite "server" is its file. */
function databaseToTest(type: string, host: string): string {
  if (type === "sqlite") return host;
  return type === "mysql" ? "information_schema" : "postgres";
}

/** The answer of a test. When it failed: `reason` for the app, and what the driver said. */
async function answerOfTest(info: ConnectionInfo) {
  try {
    const result = await testConnection(info);
    return result.startsWith("OK") ? { success: true, message: "Connection successful" } : { success: false, message: result };
  } catch (err) {
    const { reason, detail } = connectionProblem(err, info.type);
    return { success: false, message: detail, reason };
  }
}

/** The app's own database or key failed, not the chosen server, so there is no reason and no detail. */
function failedInApp(res: ExpressResponse, err: unknown, error: string) {
  logger.error({ err }, error);
  res.status(500).json({ error });
}

export async function testAccountConnection(req: ExpressRequest, res: ExpressResponse) {
  const userId = (req as any).user.id;
  const { id } = req.params;

  try {
    const account = await accountsService.findAccountById(id, userId);
    if (!account) return res.status(404).json({ error: "Account not found" });

    const firstCatalog = await accountsService.findFirstCatalog(id);
    const probeDb = firstCatalog?.databaseName || databaseToTest(account.type, account.host);

    res.json(await answerOfTest(buildAccountConnectionInfo(account, probeDb)));
  } catch (err) {
    failedInApp(res, err, "Failed to test the connection");
  }
}

export async function testRawCredentials(req: ExpressRequest, res: ExpressResponse) {
  const { type, host, port, user, accountId } = req.body;
  let { password } = req.body;
  if (!type) return res.status(400).json({ error: "type is required" });

  try {
    // The form never gets the saved password, so an empty field of an edited account stands for that one.
    if (accountId && password === "") {
      const account = await accountsService.findAccountById(accountId, (req as any).user.id);
      if (!account) return res.status(404).json({ error: "Account not found" });
      password = account.password ? decrypt(account.password) : null;
    }
    res.json(await answerOfTest(buildTypedConnectionInfo({ type, host, port, user, password, database: databaseToTest(type, host), ...securityFields(req.body) })));
  } catch (err) {
    failedInApp(res, err, "Failed to test the connection");
  }
}

export async function testAccountProbe(req: ExpressRequest, res: ExpressResponse) {
  const userId = (req as any).user.id;
  const { id } = req.params;
  const { database } = req.body;

  if (!database) return res.status(400).json({ error: "database name required" });

  try {
    const account = await accountsService.findAccountById(id, userId);
    if (!account) return res.status(404).json({ error: "Account not found" });

    const result = await testConnection(buildAccountConnectionInfo(account, database));

    if (result === "OK" || result.startsWith("OK")) {
      res.json({ success: true, message: `Connected to database "${database}"` });
    } else {
      res.json({ success: false, message: result });
    }
  } catch (err: any) {
    res.json({ success: false, message: err.message });
  }
}

async function databaseNames(type: "postgresql" | "mysql", info: ConnectionInfo): Promise<string[]> {
  // `connect` of PostgreSQL waits minutes for a host that does not answer, `test` does not.
  if (type === "postgresql") await testConnection(info);
  const { client, release } = await getConnector(type).connect(info);
  try {
    if (type === "postgresql") {
      const result = await (client as any).query("SELECT datname FROM pg_database WHERE datistemplate = false ORDER BY datname");
      return result.rows.map((row: any) => row.datname);
    }
    const [rows] = await (client as any).execute("SHOW DATABASES");
    return (rows as any[]).map((row: any) => row.Database).filter(Boolean);
  } finally {
    release();
  }
}

export async function listDatabases(req: ExpressRequest, res: ExpressResponse) {
  const userId = (req as any).user.id;
  const { id } = req.params;

  try {
    const account = await accountsService.findAccountById(id, userId);
    if (!account) return res.status(404).json({ error: "Account not found" });

    const type = (account as any).type;
    if (type !== "postgresql" && type !== "mysql") {
      return res.status(400).json({ error: "Listing databases not supported for this type" });
    }
    const info = buildAccountConnectionInfo(account, databaseToTest(type, ""));

    let databases: string[];
    try {
      databases = await databaseNames(type, info);
    } catch (err) {
      logger.error({ err }, "Error listing databases");
      return res.status(500).json({ error: "Failed to list databases", ...connectionProblem(err, type) });
    }

    const existingNames = new Set(
      (await accountsService.findAllCatalogsByAccountId(id))?.map((c) => c.databaseName) ?? []
    );

    res.json({
      databases: databases.map((name) => ({
        name,
        isConnected: existingNames.has(name),
      })),
    });
  } catch (err) {
    failedInApp(res, err, "Failed to list databases");
  }
}

/** False: the server has a database with this name already. */
async function addDatabase(type: "postgresql" | "mysql", info: ConnectionInfo, name: string): Promise<boolean> {
  const { client, release } = await getConnector(type).connect(info);
  try {
    if (type === "postgresql") {
      const exists = await (client as any).query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
      if (exists.rowCount > 0) return false;
      await (client as any).query(`CREATE DATABASE ${quoteIdentifier(type, name)}`);
    } else {
      const [rows] = await (client as any).execute("SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?", [name]);
      if ((rows as any[]).length > 0) return false;
      await (client as any).execute(`CREATE DATABASE ${quoteIdentifier(type, name)}`);
    }
    return true;
  } finally {
    release();
  }
}

export async function createDatabase(req: ExpressRequest, res: ExpressResponse) {
  const userId = (req as any).user.id;
  const { id } = req.params;
  const name = String(req.body?.name || "").trim();

  if (!DATABASE_NAME_RE.test(name)) {
    return res.status(400).json({ error: "Invalid database name" });
  }

  try {
    const account = await accountsService.findAccountById(id, userId);
    if (!account) return res.status(404).json({ error: "Account not found" });

    const type = (account as any).type;
    if (type !== "postgresql" && type !== "mysql") {
      return res.status(400).json({ error: "Creating databases is not supported for this type" });
    }
    const info = buildAccountConnectionInfo(account, databaseToTest(type, ""));

    try {
      assertWritable(info);
      if (!await addDatabase(type, info, name)) return res.status(409).json({ error: "Database already exists" });
    } catch (err: any) {
      logger.error({ err }, "Error creating database");
      // Only `detail` carries what the driver said, because a password in it is taken out.
      return res.status(/Safe Mode/.test(err.message) ? 403 : 500).json({ error: "Failed to create database", detail: connectionProblem(err, type).detail });
    }
    res.status(201).json({ name, isConnected: false });
  } catch (err) {
    failedInApp(res, err, "Failed to create database");
  }
}

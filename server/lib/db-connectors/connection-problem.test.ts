import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectionProblem } from "./connection-problem.js";
import { testConnection } from "./registry.js";

const error = (message: string, code?: string) => Object.assign(new Error(message), code && { code });
const reason = (cause: unknown, type = "postgresql") => connectionProblem(cause, type).reason;

describe("why a database server could not be used", () => {
  it("is found in what the drivers say", () => {
    expect(reason(error("connect ECONNREFUSED 127.0.0.1:1", "ECONNREFUSED"))).toBe("unreachable");
    expect(reason(error("getaddrinfo ENOTFOUND db", "ENOTFOUND"))).toBe("unreachable");
    expect(reason(error("timeout expired"))).toBe("unreachable");
    expect(reason(error("Connection terminated due to connection timeout"))).toBe("unreachable");
    expect(reason(error('password authentication failed for user "ani"', "28P01"))).toBe("credentials");
    expect(reason(error("SASL: SCRAM-SERVER-FIRST-MESSAGE: client password must be a string"))).toBe("credentials");
    expect(reason(error("Access denied for user 'ani'@'localhost' (using password: YES)", "ER_ACCESS_DENIED_ERROR"), "mysql")).toBe("credentials");
    expect(reason(error("The server does not support SSL connections"))).toBe("tls");
    expect(reason(error("self-signed certificate", "DEPTH_ZERO_SELF_SIGNED_CERT"))).toBe("tls");
    expect(reason(error("Server does not support secure connection", "HANDSHAKE_NO_SSL_SUPPORT"), "mysql")).toBe("tls");
    expect(reason(error("Too many connections", "ER_CON_COUNT_ERROR"), "mysql")).toBe("other");
  });

  it("is in the first of several errors, when localhost has two addresses", () => {
    const both = Object.assign(new AggregateError([error("connect ECONNREFUSED ::1:1", "ECONNREFUSED"), error("x")], ""), { code: "ECONNREFUSED" });
    expect(connectionProblem(both, "mysql")).toEqual({ reason: "unreachable", detail: "connect ECONNREFUSED ::1:1" });
  });

  it("comes without a password and as one short line", () => {
    expect(connectionProblem(error("getaddrinfo ENOTFOUND mongodb://ani:s3cret@db"), "mysql").detail).toBe("getaddrinfo ENOTFOUND mongodb://***@db");
    expect(connectionProblem(error(`a\n  b ${"x".repeat(900)}`), "mysql").detail).toMatch(/^a b x{296}$/);
    expect(connectionProblem(undefined, "mysql")).toEqual({ reason: "other", detail: "Unknown error" });
  });
});

describe("a SQLite file", () => {
  let folder = "";
  beforeAll(() => { folder = mkdtempSync(join(tmpdir(), "connection-problem-")); });
  afterAll(() => rmSync(folder, { recursive: true }));
  const open = (database: string) => testConnection({ type: "sqlite", database } as any).then(() => "opened", cause => connectionProblem(cause, "sqlite").reason);

  it("has to be there, and has to be a database", async () => {
    writeFileSync(join(folder, "text.db"), "This is a letter, not a database. ".repeat(40));
    expect(await open(join(folder, "none.db"))).toBe("missing-file");
    expect(await open(join(folder, "text.db"))).toBe("file");
    expect(await open(folder)).toBe("file");
  });
});

describe("a PostgreSQL host that never answers", () => {
  it("does not keep the test waiting for minutes", async () => {
    const silent = createServer(() => {});
    await new Promise<void>(resolve => { silent.listen(0, "127.0.0.1", resolve); });
    const { port } = silent.address() as { port: number };
    const cause = await testConnection({ type: "postgresql", host: "127.0.0.1", port, user: "ani", database: "postgres", sslMode: "disable" } as any).then(() => null, failure => failure);
    silent.close();
    expect(reason(cause)).toBe("unreachable");
  }, 20_000);
});

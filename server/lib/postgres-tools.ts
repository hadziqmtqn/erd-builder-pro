import { spawn } from "node:child_process";
import { BackupError } from "./backup-error.js";
import { logger } from "./logger.js";

const HIDDEN = "[REDACTED]";

/** A `%` that starts no escape is part of the password, as it is for the app's own connection. */
function decode(text: string): string {
  try {
    return decodeURIComponent(text.replace(/%(?![0-9a-f]{2})/gi, "%25"));
  } catch {
    return text;
  }
}

/**
 * DATABASE_URL for pg_dump and psql. The password is not in the address, because the arguments of a program can be read
 * by every user of the machine. `schema` is a parameter of Prisma, and the tools refuse the ones they do not know.
 */
function readConnection() {
  const url = process.env.DATABASE_URL || "";
  const [, scheme, login, place, query = ""] = /^(postgres(?:ql)?:\/\/)(?:([^/?#]*)@)?([^?#]*)(?:\?([^#]*))?/.exec(url) ?? [];
  if (!scheme) throw new BackupError("DATABASE_URL is not a PostgreSQL address.");

  const [user, ...rest] = (login ?? "").split(":");
  const written = rest.join(":");
  const password = new URLSearchParams(query).get("password") ?? decode(written);
  const parameters = query.split("&").filter((part) => part && !/^(?:schema|password)=/.test(part)).join("&");
  const host = place.replace(/\/.*$/s, "").replace(/:\d+$/, "");
  return {
    address: `${scheme}${user ? `${user}@` : ""}${place}${parameters ? `?${parameters}` : ""}`,
    password,
    secrets: [url, written, password].filter(Boolean),
    host,
  };
}

/** The line that names the problem, without the address, the password or the rows that a tool can print with it. */
function readReason(output: string, { secrets, host }: ReturnType<typeof readConnection>): string {
  const line = output.split(/\r?\n/).find((text) => /(?:ERROR|FATAL|PANIC|error): /.test(text)) ?? "";
  let reason = /(?:ERROR|FATAL|PANIC): .*/.exec(line)?.[0] ?? line.replace(/^.*?error: /, "").replace(/^connection to server .* failed: /, "");
  // About a row, PostgreSQL quotes its text. The place of the row says enough.
  const [, row] = /^(?:CONTEXT: +)?(COPY [^,]+, line \d+(?:, column [^:]+)?)/m.exec(output) ?? [];
  if (row) reason = `${reason.replace(/".*$/, HIDDEN)} (${row})`;
  for (const secret of secrets) reason = reason.replaceAll(secret, HIDDEN);
  if (host) reason = reason.split(new RegExp(`(?<![\\w.-])${host.replace(/[^\w]/g, "\\$&")}(?![\\w-])`)).join(HIDDEN);
  return reason.replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, HIDDEN).slice(0, 300);
}

/**
 * Starts pg_dump or psql without a shell, so no character of a password or a path is special. `finished` fails with a
 * message for the user; the reason is in the log.
 */
export function startPostgresTool(tool: "pg_dump" | "psql", args: string[]) {
  const connection = readConnection();
  const child = spawn(tool, [...args, "--no-password", `--dbname=${connection.address}`], {
    env: connection.password ? { ...process.env, PGPASSWORD: connection.password } : process.env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  // Notices can come before the error, and nothing comes after it, so the end is what counts.
  let output = "";
  child.stderr.setEncoding("utf8").on("data", (text: string) => { output = (output + text).slice(-16_384); });

  const finished = new Promise<void>((resolve, reject) => {
    child.once("error", (err: NodeJS.ErrnoException) => {
      logger.error({ tool, code: err.code }, "PostgreSQL tool did not start");
      reject(new BackupError(err.code === "ENOENT" ? `${tool} is not installed on the server.` : `${tool} could not be started.`));
    });
    child.once("close", (exitCode, signal) => {
      if (exitCode === 0) return resolve();
      logger.error({ tool, exitCode, signal, reason: readReason(output, connection) }, "PostgreSQL tool failed");
      reject(new BackupError(`${tool} stopped with an error. The server log has the reason.`));
    });
  });
  return { stdout: child.stdout, finished, stop: () => child.kill() };
}

/** Why a database server or file could not be used. The app has a text for each, so it never has to read `detail`. */
export type ConnectionReason = "unreachable" | "credentials" | "tls" | "missing-file" | "file" | "other";

const UNREACHABLE = new Set([
  "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT", "EHOSTUNREACH", "EHOSTDOWN", "ENETUNREACH", "ENETDOWN", "EADDRNOTAVAIL",
]);
/** PostgreSQL 28P01 (wrong password) and the two ways in which MySQL refuses a user. */
const CREDENTIALS = new Set(["28P01", "ER_ACCESS_DENIED_ERROR", "ER_ACCESS_DENIED_NO_PASSWORD_ERROR"]);
const TLS = /^(?:ERR_(?:TLS|SSL|OSSL)|HANDSHAKE_|CERT_|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT|UNABLE_TO_(?:VERIFY|GET_ISSUER))/;
const MAX_DETAIL = 300;

/** `localhost` has two addresses. When both refuse, Node gives one error without a text around the two real ones. */
function firstError(error: any): any {
  return Array.isArray(error?.errors) && error.errors.length ? error.errors[0] : error;
}

function reasonOf(code: string, text: string, type: string): ConnectionReason {
  if (type === "sqlite") return code === "ENOENT" ? "missing-file" : "file";
  if (UNREACHABLE.has(code)) return "unreachable";
  // The PostgreSQL driver has no code for the three below.
  if (/timeout expired|connection timeout|timeout exceeded/i.test(text)) return "unreachable";
  if (CREDENTIALS.has(code) || /client password must be/i.test(text)) return "credentials";
  if (TLS.test(code) || /does not support SSL|certificate|secure connection/i.test(text)) return "tls";
  return "other";
}

/** `detail` is what the driver said, for the last line of a message. It has no password and no more than a few words. */
export function connectionProblem(error: unknown, type: string): { reason: ConnectionReason; detail: string } {
  const cause = firstError(error);
  const text = String(cause?.message || cause?.code || cause || "Unknown error");
  return {
    reason: reasonOf(String(cause?.code ?? ""), text, type),
    // A connection URL that was typed as the host would bring its password along.
    detail: text.replace(/\/\/[^/@\s]*@/g, "//***@").replace(/\s+/g, " ").trim().slice(0, MAX_DETAIL),
  };
}

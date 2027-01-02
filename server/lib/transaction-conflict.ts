const ATTEMPTS = 6;
const FIRST_WAIT_MS = 100;

/**
 * True when PostgreSQL refused a Serializable transaction because of another one (SQLSTATE 40001), so nothing was
 * stored and the same work can run again. Prisma gives a refused query the code P2034; a refused commit arrives as the
 * error of the driver adapter, without that code.
 */
export function isTransactionConflict(error: any): boolean {
  return error?.code === "P2034" || error?.cause?.kind === "TransactionWriteConflict";
}

/** Runs a transaction again after such a refusal, a few times with a growing random wait. Other errors pass through. */
export async function retryOnConflict<T>(transaction: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await transaction();
    } catch (error) {
      if (attempt >= ATTEMPTS || !isTransactionConflict(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, Math.random() * FIRST_WAIT_MS * 2 ** (attempt - 1)));
    }
  }
}

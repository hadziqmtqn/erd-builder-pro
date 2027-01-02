import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { retryOnConflict } from "./transaction-conflict.js";

const refusedQuery = Object.assign(new Error("write conflict"), { code: "P2034" });
const refusedCommit = Object.assign(new Error("TransactionWriteConflict"), { name: "DriverAdapterError", cause: { kind: "TransactionWriteConflict", originalCode: "40001" } });

describe("Transactions that PostgreSQL refuses because of another one", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("runs again after a refused query and after a refused commit", async () => {
    const transaction = vi.fn().mockRejectedValueOnce(refusedQuery).mockRejectedValueOnce(refusedCommit).mockResolvedValue("stored");
    const result = retryOnConflict(transaction);
    await vi.runAllTimersAsync();
    expect(await result).toBe("stored");
    expect(transaction).toHaveBeenCalledTimes(3);
  });

  it("gives up after six refusals", async () => {
    const transaction = vi.fn().mockRejectedValue(refusedCommit);
    const result = expect(retryOnConflict(transaction)).rejects.toBe(refusedCommit);
    await vi.runAllTimersAsync();
    await result;
    expect(transaction).toHaveBeenCalledTimes(6);
  });

  it("passes every other error on at once", async () => {
    const other = Object.assign(new Error("unique"), { code: "P2002" });
    const transaction = vi.fn().mockRejectedValue(other);
    await expect(retryOnConflict(transaction)).rejects.toBe(other);
    expect(transaction).toHaveBeenCalledTimes(1);
  });
});

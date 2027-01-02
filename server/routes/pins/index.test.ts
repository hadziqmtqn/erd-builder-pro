import type { Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ canPinFiles: vi.fn(), listPins: vi.fn(), pinFile: vi.fn(), unpinFile: vi.fn(), authenticate: vi.fn() }));
vi.mock("./service.js", () => ({
  canPinFiles: mocks.canPinFiles, listPins: mocks.listPins, pinFile: mocks.pinFile, unpinFile: mocks.unpinFile,
  isPinType: (value: string) => ["notes", "erd"].includes(value),
}));
vi.mock("../../lib/middleware.js", () => ({ authenticate: mocks.authenticate }));
vi.mock("../../lib/logger.js", () => ({ logger: { error: vi.fn() } }));

import router from "./index.js";

const NOT_FOUND = { error: "Resource not found" };
const layers = (router as any).stack.filter((item: any) => item.route);

async function call(method: "get" | "put" | "delete", params: Record<string, string> = {}) {
  const layer = layers.find((item: any) => item.route.methods[method]);
  const res = { status: vi.fn(), json: vi.fn(), setHeader: vi.fn() };
  res.status.mockReturnValue(res);
  await layer.route.stack.at(-1).handle({ params, user: { id: "ana" } } as unknown as Request, res as unknown as Response);
  return res;
}

describe("pin routes (ERD-014.5)", () => {
  beforeEach(() => {
    mocks.canPinFiles.mockReset().mockReturnValue(true);
    mocks.listPins.mockReset().mockResolvedValue([{ type: "notes", uid: "n1" }]);
    mocks.pinFile.mockReset().mockResolvedValue({ type: "notes", uid: "n1" });
    mocks.unpinFile.mockReset().mockResolvedValue(undefined);
  });

  it("asks for a session on every route", () => {
    expect(layers).toHaveLength(3);
    for (const layer of layers) expect(layer.route.stack[0].handle).toBe(mocks.authenticate);
  });

  it("works for the session user only", async () => {
    expect((await call("get")).json).toHaveBeenCalledWith({ data: [{ type: "notes", uid: "n1" }] });
    expect(mocks.listPins).toHaveBeenCalledWith("ana");
    expect((await call("put", { type: "notes", file: "n1" })).json).toHaveBeenCalledWith({ type: "notes", uid: "n1" });
    expect(mocks.pinFile).toHaveBeenCalledWith("notes", "n1", "ana");
  });

  it("gives the same not-found for an unknown type and a file that cannot be opened", async () => {
    mocks.pinFile.mockResolvedValue(null);
    for (const params of [{ type: "notes", file: "someone-elses" }, { type: "projects", file: "1" }]) {
      const res = await call("put", params);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith(NOT_FOUND);
    }
    expect(mocks.pinFile).toHaveBeenCalledTimes(1);
  });

  it("answers an unpin the same way, whatever was there", async () => {
    for (const params of [{ type: "notes", file: "n1" }, { type: "projects", file: "1" }]) expect((await call("delete", params)).json).toHaveBeenCalledWith({ success: true });
  });

  it("has no pins without the table, and hides what went wrong", async () => {
    mocks.canPinFiles.mockReturnValue(false);
    expect((await call("get")).json).toHaveBeenCalledWith(NOT_FOUND);
    mocks.canPinFiles.mockReturnValue(true);
    mocks.listPins.mockRejectedValue(new Error("relation pinned_files does not exist"));
    const res = await call("get");
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Internal Server Error" });
  });
});

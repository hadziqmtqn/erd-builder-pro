import { beforeEach, describe, expect, it, vi } from "vitest";

const findByName = vi.hoisted(() => vi.fn());
vi.mock("./find.js", () => ({ findByName, SEARCH_TYPES: ["erd", "notes", "workspace"] }));
vi.mock("./service.js", () => ({}));
vi.mock("../../lib/utils.js", () => ({ handleError: vi.fn() }));

import { list } from "./controller.js";

async function ask(query: Record<string, unknown>) {
  const answer = { status: 200, body: undefined as any };
  const res: any = { status: (code: number) => { answer.status = code; return res; }, json: (body: unknown) => { answer.body = body; } };
  await list({ query, user: { id: "user-1" } } as any, res);
  return answer;
}

beforeEach(() => { findByName.mockReset().mockResolvedValue([]); });

describe("GET /api/search (ERD-014.14)", () => {
  it.each([
    [{}, "", undefined],
    [{ q: " o " }, "o", undefined],
    [{ q: "o\0rd" }, "ord", undefined],
    [{ q: "ord", type: "notes" }, "ord", "notes"],
  ])("searches for %j", async (query, text, type) => {
    expect(await ask(query)).toEqual({ status: 200, body: { data: [] } });
    expect(findByName).toHaveBeenCalledWith("user-1", text, type);
  });

  it.each([[{ q: "a".repeat(101) }], [{ type: "users" }], [{ type: ["notes", "erd"] }], [{ type: "" }]])("refuses %j", async query => {
    expect((await ask(query)).status).toBe(400);
    expect(findByName).not.toHaveBeenCalled();
  });
});

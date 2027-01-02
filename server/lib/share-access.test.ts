import { beforeEach, expect, it, vi } from "vitest";

const findFile = vi.hoisted(() => vi.fn());
vi.mock("./prisma.js", () => {
  const model = { findUnique: findFile, findFirst: findFile };
  return { prisma: { diagram: model, note: model, drawing: model, flowchart: model } };
});

import { getPublicDiagram } from "../routes/diagrams/service.js";
import { getPublicDrawing } from "../routes/drawings/service.js";
import { getPublicFlowchart } from "../routes/flowcharts/service.js";
import { getPublicNote } from "../routes/notes/service.js";

beforeEach(() => { findFile.mockReset().mockResolvedValue(null); });

// Loading a large private file before refusing it takes longer than a wrong address, which shows that it exists (BUG-228).
it.each([
  ["ERD", getPublicDiagram],
  ["Note", getPublicNote],
  ["Drawing", getPublicDrawing],
  ["Flowchart", getPublicFlowchart],
])("asks the database only for a shared %s", async (_name, getPublicFile) => {
  await expect(getPublicFile("file-1")).resolves.toBeNull();
  const kept = [{ isDeleted: false }, { isDeleted: null }];
  expect(findFile).toHaveBeenCalledTimes(1);
  expect(findFile.mock.calls[0][0].where).toEqual({
    uid: "file-1",
    isPublic: true,
    AND: [{ OR: kept }, { OR: [{ projectId: null }, { project: { OR: kept } }] }],
  });
});

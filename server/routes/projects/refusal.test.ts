import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => {
  const model = () => ({ findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() });
  return { $transaction: vi.fn(), project: model(), diagram: model(), note: model(), drawing: model(), flowchart: model() };
});

vi.mock("../../lib/prisma.js", () => ({ prisma: db }));
vi.mock("../../lib/config.js", () => ({ isDesktopMode: () => false, isLocalPostgres: () => true, s3Client: null, R2_BUCKET_NAME: "" }));
vi.mock("../../lib/storage.js", () => ({ getStorageClientForUser: vi.fn() }));
vi.mock("../../lib/entity-history.js", () => ({ deleteEntityRevisions: vi.fn() }));
vi.mock("../../lib/utils.js", () => ({ handleError: (_res: unknown, err: unknown) => { throw err; } }));
vi.mock("../teams/service.js", () => ({ canManageTeam: vi.fn() }));

import { runWithTeamScope } from "../../lib/team-scope.js";
import { permanentDelete, remove, restore } from "./controller.js";

const FILE_TYPES = ["diagram", "note", "drawing", "flowchart"] as const;
const ACTIONS = [["delete", remove], ["restore", restore], ["permanently delete", permanentDelete]] as const;

async function send(action: typeof remove, userId = "creator-1") {
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  await runWithTeamScope({ mode: "team", teamId: "team-1" }, () => action({ params: { id: "1" }, user: { id: userId } } as any, res as any));
  return { status: res.status.mock.calls[0]?.[0] ?? 200, body: res.json.mock.calls[0][0] };
}

function expectNothingWritten() {
  expect(db.$transaction).not.toHaveBeenCalled();
  for (const { updateMany, deleteMany } of [db.project, ...FILE_TYPES.map((type) => db[type])]) {
    expect(updateMany).not.toHaveBeenCalled();
    expect(deleteMany).not.toHaveBeenCalled();
  }
}

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation(async (run: unknown) => (typeof run === "function" ? run(db) : run));
  db.project.findFirst.mockResolvedValue({ userId: "creator-1" });
  for (const type of FILE_TYPES) {
    db[type].findFirst.mockResolvedValue(null);
    db[type].findMany.mockResolvedValue([]);
  }
});

describe.each(ACTIONS)("BUG-139 refusing to %s a Project", (verb, action) => {
  it.each(FILE_TYPES)("explains that another member's %s is in the way and changes nothing", async (type) => {
    db[type].findFirst.mockResolvedValue({ isDeleted: false });

    const { status, body } = await send(action);

    expect(status).toBe(403);
    expect(body).toEqual({
      error: `This Project has files created by other members, so it can't be ${verb}d. Ask them to move those files to another Project, or delete them permanently, then try again.`,
    });
    expectNothingWritten();
  });

  it("says so when only their files in the Trash are left", async () => {
    db.note.findFirst.mockResolvedValue({ isDeleted: true });

    const { status, body } = await send(action);

    expect(status).toBe(403);
    expect(body.error).toContain(`This Project still has other members' files in the Trash, so it can't be ${verb}d.`);
    // The app refuses to restore a file whose Project is in the Trash too, so only a live Project may suggest it.
    expect(body.error.includes("restore and move")).toBe(verb === "delete");
    expectNothingWritten();
  });

  it("asks about the files members can still open first when both kinds are left", async () => {
    db.diagram.findFirst.mockResolvedValue({ isDeleted: true });
    db.flowchart.findFirst.mockResolvedValue({ isDeleted: false });

    expect((await send(action)).body.error).toContain("This Project has files created by other members");
  });

  it("keeps its own answer for everyone but the creator, the same one as for a missing Project", async () => {
    for (const type of FILE_TYPES) db[type].findFirst.mockResolvedValue({ isDeleted: false });
    const refused = { status: 403, body: { error: `Only the Project creator can ${verb} this Project and its files.` } };

    expect(await send(action, "member-2")).toEqual(refused);
    db.project.findFirst.mockResolvedValue(null);
    expect(await send(action)).toEqual(refused);
    // Neither answer looked at the files, so it cannot hint at them.
    for (const type of FILE_TYPES) expect(db[type].findFirst).not.toHaveBeenCalled();
    expectNothingWritten();
  });

  it("goes through when every file belongs to the creator", async () => {
    expect(await send(action)).toEqual({ status: 200, body: { success: true } });
  });
});

it("BUG-139 still counts files in the Trash and files without an owner", async () => {
  await send(remove);
  for (const type of FILE_TYPES) {
    expect(db[type].findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { projectId: 1, OR: [{ userId: { not: "creator-1" } }, { userId: null }] },
    }));
  }
});

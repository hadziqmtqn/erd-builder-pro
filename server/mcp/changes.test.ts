import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  publish: vi.fn(),
  updateNote: vi.fn(),
  updateFlowchart: vi.fn(),
  saveDiagram: vi.fn(),
  updateDiagram: vi.fn(),
  restore: vi.fn(),
}));

vi.mock("../lib/prisma.js", () => ({ prisma: {} }));
vi.mock("../lib/config.js", async (original) => ({ ...(await original<typeof import("../lib/config.js")>()), isLocalPostgres: () => true }));
vi.mock("../lib/file-live-sync.js", () => ({ publishFileChange: mocks.publish }));
vi.mock("../routes/projects/service.js", () => ({ createProject: async (name: string) => ({ id: 1, uid: "project-uid", name }) }));
vi.mock("../routes/notes/service.js", () => ({ createNote: async () => ({ id: 2, uid: "new-note" }), getNote: vi.fn(), updateNote: mocks.updateNote }));
vi.mock("../routes/flowcharts/service.js", () => ({ createFlowchart: async () => ({ id: 3, uid: "new-flowchart" }), getFlowchart: vi.fn(), updateFlowchart: mocks.updateFlowchart }));
vi.mock("../routes/diagrams/service.js", () => ({ createDiagram: async () => ({ id: 4, uid: "new-diagram" }), getDiagram: vi.fn(), updateDiagram: mocks.updateDiagram }));
vi.mock("../routes/diagrams/save-service.js", () => ({ saveDiagram: mocks.saveDiagram }));
vi.mock("../routes/entity-changes/service.js", () => ({ readHistoryRevision: vi.fn(), restoreHistoryRevision: mocks.restore, listHistory: vi.fn() }));

const { applyChanges, prepareChanges, MCP_ACTOR_ID } = await import("./changes.js");
const { currentTeamScope, runWithTeamScope } = await import("../lib/team-scope.js");

const USER = "user-1";

describe("live-sync signals of an applied MCP proposal (BUG-116)", () => {
  beforeEach(() => {
    mocks.publish.mockReset();
    mocks.updateNote.mockReset().mockResolvedValue({ success: true });
    mocks.updateFlowchart.mockReset().mockResolvedValue({ success: true });
    mocks.saveDiagram.mockReset().mockResolvedValue({ success: true });
    mocks.updateDiagram.mockReset().mockResolvedValue({ success: true });
    mocks.restore.mockReset().mockResolvedValue({ status: "ok" });
  });

  it("signals every edited file once, with an actor that is not the approving user", async () => {
    const outcome = await applyChanges(USER, [
      { op: "update_note", uid: "note-uid", html: "<p>agent</p>", expected_content: "" },
      { op: "update_flowchart", uid: "flow-uid", data: "{}", expected_version: 2 },
      { op: "update_erd", uid: "erd-uid", entities: [], relationships: [], dbml: "", expected_version: 1 },
      { op: "update_erd", uid: "renamed-erd", name: "Renamed" },
      { op: "restore_history", type: "notes", uid: "7", revision_id: "1", expected_updated_at: null },
      { op: "restore_history", type: "flowcharts", uid: "flow-uid", revision_id: "2", expected_updated_at: null },
      { op: "restore_history", type: "diagrams", uid: "erd-uid", revision_id: "3", expected_updated_at: null },
    ]);
    expect(outcome.ok).toBe(true);
    expect(mocks.publish.mock.calls).toEqual([
      ["note", "note-uid", MCP_ACTOR_ID],
      ["flowchart", "flow-uid", MCP_ACTOR_ID],
      ["diagram", "erd-uid", MCP_ACTOR_ID],
      ["diagram", "renamed-erd", MCP_ACTOR_ID],
      ["note", "7", MCP_ACTOR_ID],
      ["flowchart", "flow-uid", MCP_ACTOR_ID],
      ["diagram", "erd-uid", MCP_ACTOR_ID],
    ]);
    expect(MCP_ACTOR_ID).not.toBe(USER);
  });

  it("sends no file signal for new files, like the create routes", async () => {
    const outcome = await applyChanges(USER, [
      { op: "create_project", name: "Kasir" },
      { op: "create_note", title: "Ringkasan", html: "<p>x</p>", project_name: "Kasir" },
      { op: "create_flowchart", title: "Alur", data: "{}", project_name: "Kasir" },
      { op: "create_erd", name: "Skema", entities: [], relationships: [], dbml: "", project_name: "Kasir" },
    ]);
    expect(outcome.ok).toBe(true);
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it("keeps the signal of an applied step when a later step fails, and never signals the failed one", async () => {
    mocks.updateFlowchart.mockResolvedValue({ conflict: true });
    const outcome = await applyChanges(USER, [
      { op: "update_note", uid: "note-uid", html: "<p>agent</p>", expected_content: "" },
      { op: "update_flowchart", uid: "flow-uid", data: "{}", expected_version: 2 },
    ]);
    expect(outcome).toMatchObject({ ok: false, applied: [{ op: "update_note", uid: "note-uid" }], error: expect.stringMatching(/Conflict/) });
    expect(mocks.publish.mock.calls).toEqual([["note", "note-uid", MCP_ACTOR_ID]]);
  });

  it("signals from inside the proposal's Team workspace", async () => {
    const scopes: unknown[] = [];
    mocks.publish.mockImplementation(() => scopes.push(currentTeamScope()));
    await runWithTeamScope({ mode: "team", teamId: "team-1" }, () =>
      applyChanges(USER, [{ op: "update_note", uid: "note-uid", html: "<p>agent</p>", expected_content: "" }]));
    expect(scopes).toEqual([{ mode: "team", teamId: "team-1" }]);
  });
});

describe("an ERD whose foreign key is a smaller integer than its key (BUG-178)", () => {
  it("can be sent back the way the app wrote it", async () => {
    const dbml = "Table posts {\n  id BIGINT [pk, not null]\n  user_id INT\n}\n\nTable users {\n  id BIGINT [pk, not null]\n}\n\nRef: posts.user_id > users.id";
    const { prepared: [, erd] } = await prepareChanges(USER, [
      { op: "create_project", name: "Blog" },
      { op: "create_erd", name: "Blog", dbml, project_name: "Blog" },
    ]);
    expect(erd.entities.map((entity: any) => entity.name)).toEqual(["posts", "users"]);
    expect(erd.relationships).toHaveLength(1);
  }, 60_000);
});

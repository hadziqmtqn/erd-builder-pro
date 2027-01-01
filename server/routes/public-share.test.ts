import { beforeEach, describe, expect, it, vi } from "vitest";

// PostgreSQL installs have no Supabase client, so the owner check must read the local session (BUG-142).
const mocks = vi.hoisted(() => ({
  file: {} as Record<string, unknown> | null,
  teamId: null as string | null,
  getSession: vi.fn(),
  canAccessTeam: vi.fn(),
}));

vi.mock("../lib/config.js", () => ({
  supabase: null,
  s3Client: null,
  R2_BUCKET_NAME: "bucket",
  useLocalAuth: () => true,
  isLocalPostgres: () => true,
  isDesktopMode: () => false,
}));
vi.mock("../lib/desktop-auth.js", () => ({ getSession: mocks.getSession }));
vi.mock("../lib/logger.js", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("../lib/utils.js", () => ({
  handleError: (res: any, _error: unknown, message: string) => res.status(500).json({ error: message }),
}));
vi.mock("../lib/prisma.js", () => ({
  prisma: {
    entity: { findMany: async () => [] },
    relationship: { findMany: async () => [] },
    project: { findUnique: async () => ({ teamId: mocks.teamId }) },
  },
}));
vi.mock("../lib/security.js", () => ({ resolveNewFileProjectId: vi.fn(), resolveOwnedProjectId: vi.fn() }));
vi.mock("../lib/storage.js", () => ({ generateSignedUrl: vi.fn(), getStorageClientForUser: vi.fn() }));
vi.mock("../lib/project-access.js", () => ({ fileAccessRole: vi.fn() }));
vi.mock("./common/controller.js", () => ({ resolveStorage: async () => null }));
vi.mock("./teams/service.js", () => ({ canAccessTeam: mocks.canAccessTeam }));
vi.mock("./diagrams/save-service.js", () => ({}));
vi.mock("./diagrams/service.js", () => ({ getPublicDiagram: async () => mocks.file }));
vi.mock("./notes/service.js", () => ({ getPublicNote: async () => mocks.file }));
vi.mock("./flowcharts/service.js", () => ({ getPublicFlowchart: async () => mocks.file }));
vi.mock("./drawings/service.js", () => ({ getPublicDrawing: async () => mocks.file }));

import { getPublic as getDiagram } from "./diagrams/controller.js";
import { getPublic as getDrawing } from "./drawings/controller.js";
import { getPublic as getFlowchart } from "./flowcharts/controller.js";
import { getPublic as getNote } from "./notes/controller.js";

const yesterday = new Date(Date.now() - 86_400_000);

/** Everything a visitor can see of the answer: its status, its body and the headers the route sets. */
async function answer(getPublic: typeof getNote, session?: string, shareToken?: string) {
  const res: any = {
    code: 200,
    headers: {} as Record<string, string>,
    setHeader(name: string, value: string) { this.headers[name] = value; },
    status(code: number) { this.code = code; return this; },
    json(body: unknown) { this.body = body; return this; },
  };
  const headers = shareToken ? { "x-share-token": shareToken } : {};
  await getPublic({ params: { uid: "file-1" }, cookies: session ? { token: session } : {}, headers, query: {} } as any, res);
  return { code: res.code, body: res.body, headers: res.headers };
}

const open = async (...visit: Parameters<typeof answer>) => (await answer(...visit)).code;

beforeEach(() => {
  mocks.file = { id: 1, uid: "file-1", userId: "owner", projectId: null, project: null, isDeleted: false, isPublic: true, expiryDate: null, shareToken: null };
  mocks.teamId = null;
  mocks.canAccessTeam.mockReset().mockResolvedValue(true);
  mocks.getSession.mockReset().mockImplementation(async (token: string) => (token === "expired" ? undefined : { userId: token }));
});

describe.each([
  ["ERD", getDiagram],
  ["Note", getNote],
  ["Flowchart", getFlowchart],
  ["Drawing", getDrawing],
])("public %s link", (_name, getPublic) => {
  it("opens for guests and for every signed-in visitor", async () => {
    expect(await open(getPublic)).toBe(200);
    expect(await open(getPublic, "owner")).toBe(200);
    expect(await open(getPublic, "someone")).toBe(200);
    expect(await open(getPublic, "expired")).toBe(200);
  });

  it("asks everyone but the owner for the access token", async () => {
    mocks.file!.shareToken = "secret";
    expect(await open(getPublic, "someone")).toBe(401);
    expect(await open(getPublic, "someone", "wrong")).toBe(401);
    expect(await open(getPublic, "someone", "secret")).toBe(200);
    expect(await open(getPublic, "expired")).toBe(401);
    expect(await open(getPublic, "owner")).toBe(200);
  });

  it("closes an expired link for everyone but the owner", async () => {
    mocks.file!.expiryDate = yesterday;
    expect(await open(getPublic)).toBe(403);
    expect(await open(getPublic, "someone")).toBe(403);
    expect(await open(getPublic, "owner")).toBe(200);
  });

  it("treats a creator who can no longer open the Team as any other visitor", async () => {
    Object.assign(mocks.file!, { expiryDate: yesterday, projectId: 7 });
    mocks.teamId = "team-1";
    expect(await open(getPublic, "owner")).toBe(200);
    mocks.canAccessTeam.mockResolvedValue(false);
    expect(await open(getPublic, "owner")).toBe(403);
    expect(mocks.canAccessTeam).toHaveBeenCalledWith("team-1", "owner", false);
  });

  it("keeps a private file closed, for its owner too", async () => {
    mocks.file!.isPublic = false;
    expect(await open(getPublic)).toBe(404);
    expect(await open(getPublic, "owner")).toBe(404);
  });

  // Anything that differs from a wrong address tells an outsider that the file exists (BUG-228).
  it.each([
    ["a wrong address", null],
    ["a private file", { isPublic: false }],
    ["a private file that never had the setting", { isPublic: null }],
    ["a link that was switched off", { isPublic: false, shareToken: "secret", expiryDate: yesterday }],
    ["a file in the Trash", { isDeleted: true }],
    ["a locked file in the Trash", { isDeleted: true, shareToken: "secret" }],
    ["an expired link to a file in the Trash", { isDeleted: true, expiryDate: yesterday }],
    ["a file whose Project was deleted", { projectId: 7, project: { name: "Shop", isDeleted: true } }],
    ["a locked file whose Project was deleted", { projectId: 7, project: { name: "Shop", isDeleted: true }, shareToken: "secret" }],
  ])("gives the same answer for %s", async (_case, change) => {
    mocks.file = change && { ...mocks.file, ...change };
    for (const visitor of [[], ["someone"], ["owner"], ["someone", "secret"]]) {
      expect(await answer(getPublic, ...visitor)).toEqual({ code: 404, body: { error: "Document not found" }, headers: {} });
    }
  });
});

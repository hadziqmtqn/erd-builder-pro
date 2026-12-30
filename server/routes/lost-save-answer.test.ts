import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// BUG-208: the browser's real draft queue sends to the real save services on a SQLite database, and answers get lost.
vi.mock("react", () => ({
  useState: (value: unknown) => [value, () => {}],
  useRef: (current: unknown) => ({ current }),
  useCallback: (fn: unknown) => fn,
  useEffect: () => {},
}));
const toasts = vi.hoisted(() => [] as string[]);
vi.mock("sonner", () => ({ toast: { error: (title: string) => { toasts.push(title); } } }));

/** Holds one ERD save on the server at a point such as "before upsertEntities", as a slow database would. */
const slow = vi.hoisted(() => ({ at: "", until: Promise.resolve() }));
vi.mock("./diagrams/service.js", async original => {
  const actual = await original<Record<string, any>>();
  const pass = async (point: string) => { if (slow.at === point) { slow.at = ""; await slow.until; } };
  const held = (name: string) => async (...args: unknown[]) => {
    await pass(`before ${name}`);
    await actual[name](...args);
    await pass(`after ${name}`);
  };
  return { ...actual, upsertEntities: held("upsertEntities"), upsertColumns: held("upsertColumns") };
});

const originalDatabaseUrl = process.env.DATABASE_URL;
const tempDir = mkdtempSync(path.join(os.tmpdir(), "lost-save-answer-"));
const databasePath = path.join(tempDir, "files.db");
process.env.DATABASE_URL = `file:${databasePath}`;
process.env.DB_VARIANT = "sqlite";
const database = new Database(databasePath);
database.exec(readFileSync(path.resolve("scripts/schema.sql"), "utf8"));
database.close();

const { prisma } = await import("../lib/prisma.js");
const controllers: Record<string, any> = {
  notes: await import("./notes/controller.js"),
  flowcharts: await import("./flowcharts/controller.js"),
  drawings: await import("./drawings/controller.js"),
  diagrams: await import("./diagrams/controller.js"),
};
const { getDiagramWithData } = await import("./diagrams/save-service.js");
const history = await import("./entity-changes/service.js");
const { readFileVersions, raiseFileVersions } = await import("../lib/restore-versions.js");
const { fakeIndexedDB } = await import("../../src/lib/__tests__/fake-indexed-db.js");
const { localPersistence } = await import("../../src/lib/localPersistence.js");
const { ShownDocuments } = await import("../../src/lib/shown-documents.js");
const { useSyncService } = await import("../../src/hooks/useSyncService.js");
const { DraftType } = await import("../../src/types.js");

const USER = "lost-answer-user";
const CONFLICT = "This file was changed by someone else";

/** Table ids are unique in the whole database, so they carry the file's own. */
const table = (text: string, uid: string) => ({
  nodes: [{ id: uid, position: { x: 10, y: 20 }, data: { id: uid, name: text, columns: [{ id: `${uid}-id`, name: `${text}_id`, type: "INT", is_pk: true }] } }],
  edges: [], viewport: { x: 0, y: 0, zoom: 1 }, dbml_source: text,
});
const kinds = {
  Note: {
    type: DraftType.NOTES, model: "note", route: "notes", start: { title: "File", content: "start" },
    draft: (text: string, _uid: string) => ({ title: "File", content: `<p>${text}</p>` }),
    text: async (uid: string) => (await prisma!.note.findUnique({ where: { uid } }))!.content!.replace(/<\/?p>/g, ""),
  },
  Flowchart: {
    type: DraftType.FLOWCHART, model: "flowchart", route: "flowcharts", start: { title: "File", data: "start" },
    draft: (text: string, _uid: string) => ({ title: "File", data: text }),
    text: async (uid: string) => (await prisma!.flowchart.findUnique({ where: { uid } }))!.data,
  },
  Drawing: {
    type: DraftType.DRAWINGS, model: "drawing", route: "drawings", start: { title: "File", data: "start" },
    draft: (text: string, _uid: string) => ({ title: "File", data: text }),
    text: async (uid: string) => (await prisma!.drawing.findUnique({ where: { uid } }))!.data,
  },
  ERD: {
    type: DraftType.ERD, model: "diagram", route: "diagrams", start: { name: "File" },
    draft: table,
    text: async (uid: string) => (await getDiagramWithData(uid, USER))!.entities[0]?.name,
  },
} as const;
type Kind = keyof typeof kinds;

/** What happens to the next answers, first one first: the server handles the request, and the browser never hears of it. */
let lostAnswers = 0;
let sent: { url: string; body: any; status: number }[] = [];

async function serve(url: string, init: RequestInit = {}): Promise<Response> {
  const [, , route, ...rest] = url.split("/");
  const isErdSave = rest[0] === "save";
  const body = JSON.parse(String(init.body ?? "{}"));
  const answer = { status: 200, json: null as any };
  const res = { status: (code: number) => { answer.status = code; return res; }, json: (value: any) => { answer.json = value; }, setHeader: () => {} };
  const req = { params: { uid: rest.at(-1) }, body, user: { id: USER }, query: {} };
  const controller = controllers[route];
  await (init.method ? (isErdSave ? controller.save : controller.update) : controller.get)(req, res);
  if (init.method) sent.push({ url, body, status: answer.status });
  if (init.method && lostAnswers > 0) { lostAnswers--; throw new TypeError("Failed to fetch"); }
  return Response.json(answer.json, { status: answer.status });
}

/** Keeps a copy of the database and returns what puts it back, the way Restore in Database Backup does. */
async function backUpDatabase() {
  const copy = path.join(tempDir, `${randomUUID()}.db`);
  const source = new Database(databasePath, { readonly: true });
  await source.backup(copy);
  source.close();
  return async () => {
    await prisma!.$disconnect();
    for (const suffix of ["-wal", "-shm"]) rmSync(databasePath + suffix, { force: true });
    copyFileSync(copy, databasePath);
    await prisma!.$connect();
  };
}

const browser = fakeIndexedDB();

/** One open editor of the file, with the draft queue behind it. */
async function open(kind: Kind) {
  const { type, model, start, draft, text } = kinds[kind];
  const uid = randomUUID();
  await (prisma as any)[model].create({ data: { ...start, uid, userId: USER, version: 5 } });
  const shown = new ShownDocuments();
  shown.showServer(type, uid, { version: 5 });
  let queue = useSyncService(true);
  const version = async () => (await (prisma as any)[model].findUnique({ where: { uid } })).version;
  return {
    uid, version,
    edit: (value: string) => shown.save(type, uid, JSON.stringify(draft(value, uid)), true),
    send: () => queue.syncDrafts(),
    reload: () => { queue = useSyncService(true); },
    /** What Load latest and a reloaded page do: the editor shows the server's version. */
    loadLatest: async () => shown.showServer(type, uid, { version: await version() }),
    text: () => text(uid),
    waits: () => localPersistence.hasPendingSync(type, uid),
    /** Someone else loaded the newest version and saves on top of it. */
    teammate: async (value: string) => {
      const { route } = kinds[kind];
      const body = kind === "ERD" ? { entities: table(value, uid).nodes.map(node => ({ ...node.data, x: 0, y: 0 })), relationships: [] } : draft(value, uid);
      const response = await serve(kind === "ERD" ? `/api/diagrams/save/${uid}` : `/api/${route}/${uid}`, {
        method: "PUT", body: JSON.stringify({ ...body, expectedVersion: await version(), saveId: { series: "teammate", at: Date.now() } }),
      });
      expect(response.status).toBe(200);
    },
  };
}

beforeAll(async () => {
  await prisma!.user.create({ data: { id: USER, email: "lost@test.local", password: "test" } });
});
afterAll(async () => {
  await prisma?.$disconnect();
  if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = originalDatabaseUrl;
  rmSync(tempDir, { recursive: true, force: true });
});
beforeEach(() => {
  browser.clear();
  toasts.length = 0;
  sent = [];
  lostAnswers = 0;
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key) });
  vi.stubGlobal("sessionStorage", { getItem: () => null });
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("indexedDB", browser);
  vi.stubGlobal("fetch", serve);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe.each(Object.keys(kinds) as Kind[])("a save of a %s whose answer is lost (BUG-208)", kind => {
  it("counts as saved when the same draft is sent again", async () => {
    const file = await open(kind);
    await file.edit("mine");
    lostAnswers = 1;
    await file.send();
    expect(await file.waits()).toBe(true);
    await file.send();
    expect(sent.map(({ status }) => status)).toEqual([200, 200]);
    expect(toasts).toEqual([]);
    expect(await file.waits()).toBe(false);
    expect(await file.text()).toBe("mine");
    expect(await file.version()).toBe(6);
    expect(await (await serve(`/api/${kinds[kind].route}/${file.uid}`)).json()).not.toHaveProperty("lastSave");
  });

  it("does not keep the next edits from being sent, also when several answers are lost and the page is reloaded", async () => {
    const file = await open(kind);
    await file.edit("one");
    lostAnswers = 2;
    await file.send();
    await file.edit("two");
    await file.send();
    file.reload();
    await file.edit("three");
    await file.send();
    expect(await file.text()).toBe("three");
    await file.edit("four");
    await file.send();
    expect(await file.text()).toBe("four");
    expect(sent.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
    expect(toasts).toEqual([]);
    expect(await file.waits()).toBe(false);
  });

  it.each(["the same draft", "a newer edit"])("is still refused with %s once someone else saved after it", async what => {
    const file = await open(kind);
    await file.edit("mine");
    lostAnswers = 1;
    await file.send();
    await file.teammate("teammate");
    if (what === "a newer edit") await file.edit("mine, continued");
    await file.send();
    expect(sent.at(-1)!.status).toBe(409);
    expect(toasts).toEqual([CONFLICT]);
    expect(await file.text()).toBe("teammate");
    expect(await file.waits()).toBe(true);
  });

  it("is still refused when someone else saved first and the refusal was lost", async () => {
    const file = await open(kind);
    await file.teammate("teammate");
    await file.edit("mine");
    lostAnswers = 1;
    await file.send();
    await file.send();
    expect(sent.map(({ status }) => status)).toEqual([200, 409, 409]);
    expect(toasts).toEqual([CONFLICT]);
    expect(await file.text()).toBe("teammate");
  });

  it.runIf(kind === "ERD")("waits while the lost save is still being written, and takes over when that save never ends", async () => {
    const file = await open(kind);
    await file.edit("one");
    lostAnswers = 1;
    await file.send();
    const stored = await prisma!.diagram.findUnique({ where: { uid: file.uid }, select: { lastSave: true } });
    const setStarted = (at: number) => prisma!.diagram.update({ where: { uid: file.uid }, data: { lastSave: stored!.lastSave + at } });
    await setStarted(Date.now());
    await file.edit("two");
    await file.send();
    expect(sent.at(-1)!.status).toBe(503);
    expect(toasts).toEqual([]);
    expect(await file.waits()).toBe(true);
    await setStarted(Date.now() - 61_000);
    await file.send();
    expect(sent.at(-1)!.status).toBe(200);
    expect(await file.text()).toBe("two");
  });

  it("never lets a request that arrives late replace a newer save", async () => {
    const file = await open(kind);
    await file.edit("old");
    let deliverLate = (): Promise<unknown> => Promise.resolve();
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => { deliverLate = () => serve(url, init); throw new TypeError("Failed to fetch"); });
    await file.send();
    vi.stubGlobal("fetch", serve);
    await file.edit("new");
    await file.send();
    await deliverLate();
    expect(sent.map(({ status }) => status)).toEqual([200, 409]);
    expect(await file.text()).toBe("new");
  });

  it("is refused after an older version was restored on top of it", async () => {
    const file = await open(kind);
    await file.edit("first");
    await file.send();
    await file.edit("second");
    lostAnswers = 1;
    await file.send();
    const type = kinds[kind].route as "notes";
    const { revisions, current_updated_at } = (await history.listHistory(type, file.uid, USER, 100))!;
    const restored = await history.restoreHistoryRevision({ entityType: type, uid: file.uid, userId: USER, revisionId: revisions.at(-1)!.id, expectedUpdatedAt: current_updated_at });
    expect(restored.status).toBe("ok");
    const text = await file.text();
    await file.edit("third");
    await file.send();
    expect(sent.at(-1)!.status).toBe(409);
    expect(await file.text()).toBe(text);
  });

  it.each([1, 2])("is refused after the database was restored to a version %i older than the one on screen", async behind => {
    const file = await open(kind);
    await file.edit("in the backup");
    await file.send();
    const restore = await backUpDatabase();
    for (let save = 1; save <= behind; save++) {
      await file.edit(`after the backup ${save}`);
      await file.send();
    }
    await restore();
    expect(await file.text()).toBe("in the backup");
    await file.edit("typed without a reload");
    await file.send();
    expect(sent.at(-1)!.status).toBe(409);
    expect(toasts).toEqual([CONFLICT]);
    expect(await file.text()).toBe("in the backup");
    expect(await file.version()).toBe(6);
    expect(await file.waits()).toBe(true);
  });

  it("stays refused after a Restore when new saves reach the version it is based on (BUG-213)", async () => {
    const file = await open(kind);
    const restore = await backUpDatabase();
    await file.edit("after the backup 1");
    await file.send();
    await file.edit("after the backup 2");
    await file.send();
    const before = await readFileVersions();
    await restore();
    await raiseFileVersions(before);
    await file.edit("typed without a reload");
    await file.send();
    expect(sent.at(-1)!.status).toBe(409);
    await file.teammate("teammate 1");
    await file.teammate("teammate 2");
    file.reload();
    await file.send();
    expect(sent.at(-1)!.status).toBe(409);
    expect(await file.text()).toBe("teammate 2");

    await file.loadLatest();
    await file.edit("on top of the teammate");
    await file.send();
    await file.edit("and once more");
    await file.send();
    expect(sent.slice(-2).map(({ status }) => status)).toEqual([200, 200]);
    expect(await file.text()).toBe("and once more");
    expect(await file.waits()).toBe(false);
  });

  it("goes on saving after a Restore that did not change the file (BUG-213)", async () => {
    const file = await open(kind);
    await file.edit("in the backup");
    await file.send();
    const restore = await backUpDatabase();
    const before = await readFileVersions();
    await restore();
    await raiseFileVersions(before);
    await file.edit("next");
    await file.send();
    expect(sent.map(({ status }) => status)).toEqual([200, 200]);
    expect(await file.text()).toBe("next");
  });
});

describe("an ERD save that does not get to its last step (BUG-208)", () => {
  /** Every part of the ERD that a save writes, each in another step. */
  const stored = async (uid: string) => {
    const { entities, dbmlSource } = (await getDiagramWithData(uid, USER))!;
    return { tables: entities.map(entity => entity.name), columns: entities.flatMap(entity => entity.columns.map(({ name }: any) => name)), dbmlSource };
  };
  const erd = (text: string) => ({ tables: [text], columns: [`${text}_id`], dbmlSource: text });

  /** Sends "one" and loses the connection while the server is still writing it. `finish` lets the server go on. */
  async function stuckAt(point: string) {
    const file = await open("ERD");
    let finish = () => {};
    let running: Promise<Response> | undefined;
    slow.until = new Promise(resolve => { finish = resolve; });
    slow.at = point;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => { running = serve(url, init); throw new TypeError("Failed to fetch"); });
    await file.edit("one");
    await file.send();
    await vi.waitFor(() => expect(slow.at).toBe(""));
    vi.stubGlobal("fetch", serve);
    return { ...file, finish: async () => { finish(); return (await running!).status; } };
  }
  const aMinuteLater = () => { const now = Date.now(); vi.spyOn(Date, "now").mockImplementation(() => now + 61_000); };
  const points = ["before upsertEntities", "after upsertEntities", "after upsertColumns"];

  it.each(points)("writes nothing more once a newer save took over, when it was held %s", async point => {
    const file = await stuckAt(point);
    aMinuteLater();
    await file.edit("two");
    await file.send();
    expect(sent.map(({ status }) => status)).toEqual([200]);
    expect(await file.waits()).toBe(false);
    const oldSave = await file.finish();
    expect(await stored(file.uid)).toEqual(erd("two"));
    expect(oldSave).toBe(503);
    lostAnswers = 1;
    await file.edit("three");
    await file.send();
    await file.edit("four");
    await file.send();
    expect(await stored(file.uid)).toEqual(erd("four"));
    expect(toasts).toEqual([]);
  });

  it.each(points)("does not write over someone else's newer save, when it was held %s", async point => {
    const file = await stuckAt(point);
    await file.teammate("teammate");
    const oldSave = await file.finish();
    expect(await stored(file.uid)).toEqual({ ...erd("teammate"), dbmlSource: null });
    expect(oldSave).toBe(409);
  });

  it("keeps its turn as long as it goes on writing", async () => {
    const file = await stuckAt("after upsertEntities");
    aMinuteLater();
    slow.at = "after upsertColumns";
    const first = slow.until;
    let finish = () => {};
    slow.until = new Promise(resolve => { finish = resolve; });
    const answer = file.finish();
    await first;
    await vi.waitFor(() => expect(slow.at).toBe(""));
    await file.edit("two");
    await file.send();
    expect(sent.at(-1)!.status).toBe(503);
    finish();
    expect(await answer).toBe(200);
    await file.send();
    expect(await stored(file.uid)).toEqual(erd("two"));
    expect(toasts).toEqual([]);
  });

  it("is accepted at once when it is sent again after it failed", async () => {
    const file = await open("ERD");
    await file.edit("one");
    await prisma!.$executeRawUnsafe('ALTER TABLE "columns" RENAME TO "columns_away"');
    await file.send();
    await prisma!.$executeRawUnsafe('ALTER TABLE "columns_away" RENAME TO "columns"');
    expect(await file.waits()).toBe(true);
    await file.send();
    expect(sent.map(({ status }) => status)).toEqual([500, 200]);
    expect(await stored(file.uid)).toEqual(erd("one"));
    expect(await file.waits()).toBe(false);
    expect(toasts).toEqual([]);
  });
});

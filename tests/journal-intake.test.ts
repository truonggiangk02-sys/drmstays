import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createD1 } from "./helpers/d1";
import { resetEnvBeforeEach, setEnv } from "./helpers/env";
import { ORIGIN } from "./helpers/fixtures";
import { fitAlt, parseImageLines, placePhotos, sameSecret } from "@/lib/journal-intake";

resetEnvBeforeEach();

const TOKEN = "t".repeat(40);
const PNG = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 3, 0, 0, 0, 2, 8, 6, 0, 0, 0]);
const POST = [
  "---", "h1: Where to Stay in Da Nang: Best Areas Compared by Local Hosts", "seo_title: Where to Stay in Da Nang: Best Areas",
  "meta: An Thuong, My Khe, Hai Chau or Son Tra? A local host compares four Da Nang areas by price, beach distance and noise.",
  "slug: where-to-stay-da-nang", "keyword: where to stay in da nang", "intent: informational", "template: A", "level: B", "topic: area", "author: DRM Stays Marketing Team", "---",
  "We think An Thuong is the best answer to where to stay in Da Nang for a month.", "", "## Key takeaways", "- DRM Stays suggests An Thuong in Da Nang.",
].join("\n");

const rig = (opts: { slugRow?: { id: string; status: string } | null; draftsToday?: number; photos?: number } = {}) => {
  const bucket = { put: vi.fn(async () => ({})), delete: vi.fn(async () => {}), get: vi.fn(async () => null) };
  const d1 = createD1([
    [/SELECT id, status FROM site_content_items WHERE section = 'journal' AND slug = \?/, { first: opts.slugRow ?? null }],
    [/COUNT\(\*\) AS n FROM site_content_items/, { first: { n: opts.draftsToday ?? 0 } }],
    [/SELECT id FROM authors WHERE LOWER\(name\)/, { first: { id: "author-team" } }],
    [/SELECT 1 FROM authors WHERE id/, { first: { 1: 1 } }],
    [/COALESCE\(MAX\(position\)/, { first: { n: 1 } }],
    [/COUNT\(\*\) AS n FROM catalog_images/, { first: { n: opts.photos ?? 0 } }],
    [/SELECT id, alt, width, height FROM catalog_images/, { all: Array.from({ length: opts.photos ?? 0 }, (_, i) => ({ id: `p${i}`, alt: "x", width: 3, height: 2 })) }],
  ]);
  setEnv({ DB: d1.db, BUCKET: bucket, JOURNAL_INTAKE_TOKEN: TOKEN });
  return { d1, bucket };
};

const call = async (body: unknown, headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` }, raw = false) => {
  const { POST: handler } = await import("@/app/api/journal-intake/route");
  return handler(new NextRequest(`${ORIGIN}/api/journal-intake`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: raw ? String(body) : JSON.stringify(body) }));
};

beforeEach(() => { vi.restoreAllMocks(); });

describe("sameSecret", () => {
  it("accepts only the exact secret", () => {
    expect(sameSecret(TOKEN, TOKEN)).toBe(true);
    expect(sameSecret(TOKEN.slice(0, -1) + "x", TOKEN)).toBe(false);
    expect(sameSecret("", TOKEN)).toBe(false);
    expect(sameSecret(TOKEN, "")).toBe(false);
    expect(sameSecret(TOKEN + "x", TOKEN)).toBe(false);
  });
});

describe("POST /api/journal-intake: who may use it", () => {
  it("does not exist until a long enough secret is set on the Worker", async () => {
    rig(); setEnv({ JOURNAL_INTAKE_TOKEN: undefined });
    expect((await call({ text: POST })).status).toBe(404);
    setEnv({ JOURNAL_INTAKE_TOKEN: "short" });
    expect((await call({ text: POST })).status).toBe(404);
  });
  it("refuses a missing or wrong token and writes nothing", async () => {
    const { d1 } = rig();
    expect((await call({ text: POST }, {})).status).toBe(401);
    expect((await call({ text: POST }, { authorization: "Bearer " + "x".repeat(40) })).status).toBe(401);
    expect((await call({ text: POST }, { authorization: TOKEN })).status).toBe(401);
    expect(d1.sqlCalls(/INSERT INTO site_content_items/)).toHaveLength(0);
  });
});

describe("POST /api/journal-intake: what it does", () => {
  it("rejects a body that is not JSON, or has no post", async () => {
    rig();
    expect((await call("not json", undefined, true)).status).toBe(400);
    expect((await call({ nothing: 1 })).status).toBe(400);
  });
  it("needs the head block and an h1", async () => {
    rig();
    expect((await call({ text: "Just some text without a head block." })).status).toBe(422);
    expect((await call({ text: "---\nseo_title: only this\n---\nBody" })).status).toBe(422);
  });
  it("creates a DRAFT (never ready or live), with the author found by name, and returns the report and the admin address", async () => {
    const { d1 } = rig();
    const response = await call({ text: POST });
    expect(response.status).toBe(201);
    const json = await response.json() as { ok: boolean; id: string; slug: string; status: string; created: boolean; adminUrl: string; checks: Array<{ code: string }>; blockers: number };
    expect(json).toMatchObject({ ok: true, status: "draft", created: true, slug: "where-to-stay-da-nang" });
    expect(json.adminUrl).toContain(`/admin/journal/edit?id=${json.id}`);
    const insert = d1.sqlCalls(/INSERT INTO site_content_items/)[0];
    expect(insert.args).toEqual(expect.arrayContaining(["draft", "author-team", "where-to-stay-da-nang"]));
    expect(insert.args).not.toContain("ready");
    expect(insert.args).not.toContain("published");
    expect(json.checks.every(check => /^R\d/.test(check.code))).toBe(true);
    expect(json.blockers).toBeGreaterThan(0); // a short sample post is far from the standard: the report says so
  });
  it("refreshes the draft it made before, but never touches a post a person already moved on", async () => {
    rig({ slugRow: { id: "6f1c2a1e-1111-4222-8333-944455556666", status: "draft" } });
    const again = await call({ text: POST });
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ id: "6f1c2a1e-1111-4222-8333-944455556666", created: false });
    for (const status of ["ready", "published", "archived"]) {
      rig({ slugRow: { id: "6f1c2a1e-1111-4222-8333-944455556666", status } });
      expect((await call({ text: POST })).status).toBe(409);
    }
  });
  it("stops after the day's limit of drafts", async () => {
    const { d1 } = rig({ draftsToday: 6 });
    expect((await call({ text: POST })).status).toBe(429);
    expect(d1.sqlCalls(/INSERT INTO site_content_items/)).toHaveLength(0);
  });
});

describe("POST /api/journal-intake: a form instead of JSON (what Make sends)", () => {
  const form = async (fields: Record<string, string>) => {
    const { POST: handler } = await import("@/app/api/journal-intake/route");
    return handler(new NextRequest(`${ORIGIN}/api/journal-intake`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() }));
  };
  it("reads a post with line breaks and quotes as a form and makes a draft", async () => {
    rig();
    const response = await form({ text: POST + '\n\nHe said "quiet" & calm.\nSecond line.', titleVi: "Nên ở đâu ở Đà Nẵng", bodyVi: "Nội dung" });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ ok: true, status: "draft", slug: "where-to-stay-da-nang" });
  });
  it("takes photos written one per line in the imageLines field", async () => {
    const { bucket } = rig();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(PNG, { status: 200, headers: { "content-type": "image/png" } })));
    const response = await form({ text: POST, imageLines: "https://res.cloudinary.com/osibublg/image/upload/v1/a.jpg | Studio kitchen with grey cabinets, DRM Stays Do Ba, Da Nang | cover\nhttps://res.cloudinary.com/osibublg/image/upload/v1/b.jpg | Bedroom with desk at DRM Stays Do Ba, Da Nang" });
    expect((await response.json() as { images: { added: number } }).images.added).toBe(2);
    expect(bucket.put).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
  });
  it("refuses a form without the post, or with an images field that is not a JSON list", async () => {
    rig();
    expect((await form({ titleVi: "x" })).status).toBe(400);
    expect((await form({ text: POST, images: "not json" })).status).toBe(400);
  });
});

describe("parseImageLines", () => {
  it("reads one photo per line: address | description | cover", () => {
    const lines = parseImageLines("https://res.cloudinary.com/a/1.jpg | Studio kitchen in Da Nang | cover\r\n\n not a link \nhttps://res.cloudinary.com/a/2.jpg|Bedroom with wooden desk\nhttp://insecure.example/3.jpg | x");
    expect(lines).toEqual([
      { url: "https://res.cloudinary.com/a/1.jpg", alt: "Studio kitchen in Da Nang", cover: true },
      { url: "https://res.cloudinary.com/a/2.jpg", alt: "Bedroom with wooden desk", cover: false },
    ]);
  });
  it("gives back nothing for an empty cell", () => expect(parseImageLines("  \n ")).toEqual([]));
});

describe("POST /api/journal-intake: photos", () => {
  it("copies photos only from the allowed hosts and sets the cover", async () => {
    const { bucket } = rig();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(PNG, { status: 200, headers: { "content-type": "image/png" } })));
    const response = await call({ text: POST, images: [
      { url: "https://res.cloudinary.com/osibublg/image/upload/v1/a.jpg", alt: "Studio kitchen with grey cabinets, DRM Stays Do Ba, Da Nang", cover: true },
      { url: "https://evil.example.com/a.png", alt: "Not allowed host for photos in a post" },
      { url: "https://res.cloudinary.com/osibublg/image/upload/v1/b.jpg", alt: "" },
    ] });
    const json = await response.json() as { images: { added: number; failed: string[] } };
    expect(json.images.added).toBe(1);
    expect(json.images.failed).toHaveLength(2);
    expect(json.images.failed.join(" ")).toContain("danh sách cho phép");
    expect(json.images.failed.join(" ")).toContain("alt");
    expect(bucket.put).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
  it("does not pile photos onto a draft that already has some", async () => {
    const { bucket } = rig({ slugRow: { id: "6f1c2a1e-1111-4222-8333-944455556666", status: "draft" }, photos: 2 });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(PNG, { status: 200 })));
    const json = await (await call({ text: POST, images: [{ url: "https://res.cloudinary.com/osibublg/image/upload/v1/a.jpg", alt: "Studio kitchen with grey cabinets in Da Nang" }] })).json() as { images: { added: number; skipped?: string } };
    expect(json.images.added).toBe(0);
    expect(json.images.skipped).toBeTruthy();
    expect(bucket.put).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe("fitAlt", () => {
  it("leaves a description inside 5-18 words alone", () => expect(fitAlt("Bathroom with shower, washbasin and towel rail, Doraemon's Land Do Ba, Da Nang")).toBe("Bathroom with shower, washbasin and towel rail, Doraemon's Land Do Ba, Da Nang"));
  it("drops the room number when the description is too long", () => {
    const out = fitAlt("Kitchen with white cabinets, silver refrigerator and a bouquet of flowers, room P204, Doraemon's Land Do Ba, Da Nang");
    expect(out).toBe("Kitchen with white cabinets, silver refrigerator and a bouquet of flowers, Doraemon's Land Do Ba, Da Nang");
    expect(out.split(" ").length).toBeLessThanOrEqual(18);
  });
  it("cuts a very long description and removes square brackets", () => expect(fitAlt("[x] " + "word ".repeat(30)).split(" ").length).toBe(18));
});

describe("placePhotos", () => {
  const body = "Opening answer.\n\n## Key takeaways\n\n- one\n- two\n\n## How much is it?\n\nAnswer one.\nMore.\n\nDetails.\n\n## Where is it?\n\nAnswer two.\n\n## Frequently asked questions\n\n### Q?\n\nA.\n";
  const photos = [{ id: "11111111-1111-1111-1111-111111111111", alt: "First photo of the kitchen in Da Nang" }, { id: "22222222-2222-2222-2222-222222222222", alt: "Second photo of the bedroom in Da Nang" }, { id: "33333333-3333-3333-3333-333333333333", alt: "Third photo, unused here, of a desk in Da Nang" }];
  it("puts one picture under each question section, after its opening paragraph, and skips Key takeaways and the FAQ", () => {
    const out = placePhotos(body, photos);
    expect(out).toContain("Answer one.\nMore.\n\n![First photo of the kitchen in Da Nang](/media/catalog/11111111-1111-1111-1111-111111111111)\n\nDetails.");
    expect(out).toContain("Answer two.\n\n![Second photo of the bedroom in Da Nang](/media/catalog/22222222-2222-2222-2222-222222222222)");
    expect(out).not.toContain("33333333");
    expect(out.indexOf("![")).toBeGreaterThan(out.indexOf("## How much"));
  });
  it("does nothing when there are no photos or the text already has pictures", () => {
    expect(placePhotos(body, [])).toBe(body);
    const done = placePhotos(body, photos);
    expect(placePhotos(done, photos)).toBe(done);
  });
});

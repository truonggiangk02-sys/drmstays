import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/admin/content/route";
import { buildLlmsTxt } from "@/lib/llms-txt";
import { articleData, faqData } from "@/lib/structured-data";
import { parseArticle, articleFaq } from "@/lib/article";
import type { ContentItem } from "@/lib/site-content";
import { createD1 } from "./helpers/d1";
import { resetEnvBeforeEach, setEnv } from "./helpers/env";
import { ORIGIN } from "./helpers/fixtures";

vi.mock("@/lib/admin", () => ({ isAdmin: vi.fn(async () => true), validOrigin: vi.fn(() => true) }));
resetEnvBeforeEach();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

describe("article structured data", () => {
  const article = { lang: "en" as const, title: "Where to Stay in Da Nang", description: "An Thuong is quiet.", path: "/en/journal/where-to-stay", image: "https://drmstays.test/media/catalog/p1", published: "2026-11-27 03:07:32", updated: "2026-11-28 08:00:00" };

  it("is skipped until SITE_URL is configured", () => {
    expect(articleData(article)).toBeNull();
  });

  it("describes a BlogPosting with its readable address, dates, photo and publisher", () => {
    setEnv({ SITE_URL: "https://drmstays.test" });
    const data = articleData(article) as Json;
    expect(data["@type"]).toBe("BlogPosting");
    expect(data.headline).toBe("Where to Stay in Da Nang");
    expect(data.url).toBe("https://drmstays.test/en/journal/where-to-stay");
    expect(data.mainEntityOfPage["@id"]).toBe(data.url);
    expect(data.datePublished).toBe("2026-11-27T03:07:32Z");
    expect(data.dateModified).toBe("2026-11-28T08:00:00Z");
    expect(data.image).toEqual(["https://drmstays.test/media/catalog/p1"]);
    expect(data.inLanguage).toBe("en");
    expect(data.publisher.logo.url).toBe("https://drmstays.test/drm-stay-logo.png");
  });

  it("falls back to the publish date when it has never been updated, and leaves out what is unknown", () => {
    setEnv({ SITE_URL: "https://drmstays.test" });
    const data = articleData({ ...article, updated: null, image: undefined }) as Json;
    expect(data.dateModified).toBe(data.datePublished);
    expect(data.image).toBeUndefined();
    expect(articleData({ ...article, published: null, updated: null }) as Json).not.toHaveProperty("datePublished");
  });

  it("keeps the headline within Google's 110 characters and refuses an empty title", () => {
    setEnv({ SITE_URL: "https://drmstays.test" });
    expect(((articleData({ ...article, title: "x".repeat(200) }) as Json).headline as string).length).toBe(110);
    expect(articleData({ ...article, title: "  " })).toBeNull();
  });

  it("builds FAQPage data from the Q:/A: pairs of an article", () => {
    setEnv({ SITE_URL: "https://drmstays.test" });
    const faq = faqData(articleFaq(parseArticle("FAQ\n\nQ: Is it safe?\nA: Yes.\n\nQ: Far from the beach?\nA: 15 minutes on foot.")), "en") as Json;
    expect(faq["@type"]).toBe("FAQPage");
    expect(faq.mainEntity.map((item: Json) => item.name)).toEqual(["Is it safe?", "Far from the beach?"]);
  });
});

describe("llms.txt", () => {
  const post = (patch: Partial<ContentItem>): ContentItem => ({ id: "11111111-1111-4111-8111-111111111111", section: "journal", title_vi: "Nên ở đâu", title_en: "Where to stay", body_vi: "", body_en: "An Thuong is quiet.\n\nWhere is it?\n\nNear the beach.", published: 1, deleted: 0, position: 1, slug: "where-to-stay", ...patch });

  it("lists journal articles under their readable address with the opening answer", () => {
    const text = buildLlmsTxt("https://drmstays.test", { vi: [], en: [] }, [], [post({})]);
    expect(text).toContain("## Journal: guides from local hosts");
    expect(text).toContain("- [Where to stay](https://drmstays.test/en/journal/where-to-stay) ([Tiếng Việt](https://drmstays.test/vi/journal/where-to-stay)): An Thuong is quiet.");
  });

  it("falls back to the id address for an article without a slug, and has no journal section without articles", () => {
    expect(buildLlmsTxt("https://drmstays.test", { vi: [], en: [] }, [], [post({ slug: "" })])).toContain("/en/journal/11111111-1111-4111-8111-111111111111)");
    expect(buildLlmsTxt("https://drmstays.test", { vi: [], en: [] }, [])).not.toContain("## Journal");
  });
});

describe("saving a journal article", () => {
  function form(fields: Record<string, string>) {
    const body = new FormData();
    for (const [key, value] of Object.entries(fields)) body.set(key, value);
    return new NextRequest(`${ORIGIN}/api/admin/content`, { method: "POST", headers: { origin: ORIGIN }, body });
  }
  const create = { section: "journal", action: "create", titleVi: "Nên ở đâu", titleEn: "Where to Stay in Da Nang", bodyVi: "Nội dung", bodyEn: "Body", position: "1" };
  const insert = (calls: { sql: string; args: unknown[] }[]) => calls.find(call => /^INSERT INTO site_content_items/.test(call.sql));

  beforeEach(() => setEnv({}));

  it("gives a new article an address made from its English title, and sets its dates", async () => {
    const d1 = createD1();
    setEnv({ DB: d1.db });
    const response = await POST(form(create));
    expect(response.status).toBe(303);
    const call = insert(d1.calls)!;
    expect(call.sql).toContain("slug, published_at, updated_at");
    expect(call.args).toEqual([expect.any(String), "journal", "Nên ở đâu", "Where to Stay in Da Nang", "Nội dung", "Body", 1, 1, "where-to-stay-in-da-nang", 1]);
  });

  it("numbers the address when another article already has it", async () => {
    const d1 = createD1([[/SELECT slug FROM site_content_items WHERE section = 'journal'/, { all: [{ slug: "where-to-stay-in-da-nang" }] }]]);
    setEnv({ DB: d1.db });
    await POST(form(create));
    expect(insert(d1.calls)!.args[8]).toBe("where-to-stay-in-da-nang-2");
  });

  it("cleans up an address typed in the form, and keeps the existing one when the field is left empty", async () => {
    const typed = createD1();
    setEnv({ DB: typed.db });
    await POST(form({ ...create, slug: "My Custom: Guide!" }));
    expect(insert(typed.calls)!.args[8]).toBe("my-custom-guide");

    const saved = createD1([[/SELECT slug FROM site_content_items WHERE id = \?/, { first: { slug: "kept-address" } }]]);
    setEnv({ DB: saved.db });
    await POST(form({ ...create, action: "save", id: "11111111-1111-4111-8111-111111111111", published: "on" }));
    expect(insert(saved.calls)!.args[8]).toBe("kept-address");
  });

  it("allows 20,000 characters for an article but only 8,000 for other content", async () => {
    const long = "a".repeat(25_000);
    const journal = createD1();
    setEnv({ DB: journal.db });
    await POST(form({ ...create, bodyVi: long, bodyEn: long }));
    expect((insert(journal.calls)!.args[4] as string).length).toBe(20_000);

    const faq = createD1();
    setEnv({ DB: faq.db });
    await POST(form({ ...create, section: "faq", bodyVi: long, bodyEn: long }));
    expect((insert(faq.calls)!.args[4] as string).length).toBe(8_000);
    expect(insert(faq.calls)!.args[8]).toBe("");
  });

  it("still saves when the database has not had migration 0019 yet", async () => {
    const d1 = createD1();
    const prepare = d1.db.prepare.getMockImplementation()!;
    d1.db.prepare.mockImplementation((sql: string) => {
      const statement = prepare(sql);
      return /slug, published_at, updated_at/.test(sql) ? { ...statement, bind: () => ({ ...statement, run: async () => { throw new Error("table site_content_items has no column named slug"); } }) } : statement;
    });
    setEnv({ DB: d1.db });
    const response = await POST(form(create));
    expect(response.status).toBe(303);
    const legacy = d1.calls.filter(call => /^INSERT INTO site_content_items \(id, section, title_vi, title_en, body_vi, body_en, published, deleted, position\)/.test(call.sql));
    expect(legacy).toHaveLength(1);
    expect(legacy[0].args.slice(2, 6)).toEqual(["Nên ở đâu", "Where to Stay in Da Nang", "Nội dung", "Body"]);
  });
});

import { describe, expect, it } from "vitest";
import { articleExcerpt, articleFaq, articleKey, articleSummary, findArticle, isValidSlug, parseArticle, parseInline, safeHref, slugify, stripLinks, uniqueSlug } from "@/lib/article";

// The text the Make scenario produces (plain text, no Markdown), as pasted into /admin/content.
const SAMPLE = `An Thuong, Da Nang is a quiet, safe area, about a 15-minute walk from My Khe Beach if you stay at Doraemon's Land Do Ba.

Last updated: November 2026

Where is An Thuong, Da Nang, and what is it like?

It sits in Ngu Hanh Son, close to the beach.
See our [Doraemon's Land page](/en/buildings/abc) for rooms.

What should I eat?

- Mi Quang Dung, 121 Do Ba: about 150 m
- HI4 Coffee, 120 Mai Thuc Lan: open 24/7

FAQ

Q: How far is the beach?
A: About a 15-minute walk.

Q: Is it safe at night?
A: Our host says yes.
It is also quiet.

Send us an inquiry on the website.`;

describe("parseArticle", () => {
  const blocks = parseArticle(SAMPLE);

  it("keeps the opening answer as the first paragraph", () => {
    expect(blocks[0]).toEqual({ type: "p", text: "An Thuong, Da Nang is a quiet, safe area, about a 15-minute walk from My Khe Beach if you stay at Doraemon's Land Do Ba." });
  });

  it("marks the typed update line so the page can replace it with the real dates", () => {
    expect(blocks[1]).toEqual({ type: "p", text: "Last updated: November 2026", updated: true });
  });

  it("turns a question on its own line, and the FAQ line, into headings", () => {
    expect(blocks.filter(block => block.type === "h2").map(block => block.type === "h2" && block.text)).toEqual([
      "Where is An Thuong, Da Nang, and what is it like?", "What should I eat?", "FAQ",
    ]);
  });

  it("turns '- ' lines into a list and keeps line breaks inside a paragraph", () => {
    expect(blocks.find(block => block.type === "ul")).toEqual({ type: "ul", items: ["Mi Quang Dung, 121 Do Ba: about 150 m", "HI4 Coffee, 120 Mai Thuc Lan: open 24/7"] });
    expect(blocks.find(block => block.type === "p" && block.text.startsWith("It sits"))).toMatchObject({ text: "It sits in Ngu Hanh Son, close to the beach.\nSee our [Doraemon's Land page](/en/buildings/abc) for rooms." });
  });

  it("reads Q:/A: pairs, including an answer that runs onto a second line", () => {
    expect(articleFaq(blocks)).toEqual([
      { question: "How far is the beach?", answer: "About a 15-minute walk." },
      { question: "Is it safe at night?", answer: "Our host says yes. It is also quiet." },
    ]);
  });

  it("does not treat the closing sentence as part of the last answer", () => {
    expect(blocks[blocks.length - 1]).toEqual({ type: "p", text: "Send us an inquiry on the website." });
  });

  it("understands Vietnamese labels and Markdown headings", () => {
    const vi = parseArticle("## Giá thuê\n\nHỏi: Có cọc không?\nĐáp: Cọc một tháng.\n\nCâu hỏi thường gặp");
    expect(vi).toEqual([{ type: "h2", text: "Giá thuê" }, { type: "qa", question: "Có cọc không?", answer: "Cọc một tháng." }, { type: "h2", text: "Câu hỏi thường gặp" }]);
  });

  it("does not turn a question inside a paragraph into a heading", () => {
    expect(parseArticle("Is it quiet? Yes, very quiet.\nIt is safe too?")).toEqual([{ type: "p", text: "Is it quiet? Yes, very quiet.\nIt is safe too?" }]);
  });

  it("never throws on odd input", () => {
    expect(parseArticle("")).toEqual([]);
    expect(parseArticle("A: an answer with no question")).toEqual([{ type: "p", text: "A: an answer with no question" }]);
    expect(parseArticle("Q: a question with no answer")).toEqual([{ type: "p", text: "Q: a question with no answer" }]);
    expect(() => parseArticle("\r\n\r\n- \r\n#\r\n")).not.toThrow();
  });
});

describe("summaries", () => {
  it("uses the opening paragraph, not a heading or the update line", () => {
    expect(articleSummary(SAMPLE)).toMatch(/^An Thuong, Da Nang is a quiet, safe area/);
    expect(articleSummary("## Title\n\nLast updated: May 2026\n\nThe answer is here.")).toBe("The answer is here.");
  });

  it("drops link syntax from descriptions and cuts excerpts at a word", () => {
    expect(stripLinks("See [our page](/en/stays) now")).toBe("See our page now");
    const excerpt = articleExcerpt("word ".repeat(100), 40);
    expect(excerpt.length).toBeLessThanOrEqual(40);
    expect(excerpt.endsWith("…")).toBe(true);
    expect(articleExcerpt("Short answer.")).toBe("Short answer.");
  });
});

describe("links", () => {
  it("keeps paths on this site and follows the language of the page", () => {
    expect(safeHref("/en/buildings/abc", "vi")).toEqual({ href: "/vi/buildings/abc", internal: true });
    expect(safeHref("/vi", "en")).toEqual({ href: "/en", internal: true });
    expect(safeHref("/journal/x", "en")).toEqual({ href: "/journal/x", internal: true });
  });

  it("turns the site's own full address into a path", () => {
    expect(safeHref("https://drmstays.vn/en/stays", "vi", "https://drmstays.vn")).toEqual({ href: "/vi/stays", internal: true });
  });

  it("allows other http(s) addresses but nothing that can run code or leave the protocol", () => {
    expect(safeHref("https://example.com/a", "en")).toEqual({ href: "https://example.com/a", internal: false });
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "//evil.example/a", "/\\evil", "mailto:a@b.c", "ftp://x.y"]) expect(safeHref(bad, "en"), bad).toBeNull();
  });

  it("splits text into text and links, and keeps a refused link as plain text", () => {
    expect(parseInline("See [rooms](/en/stays) and [bad](javascript:void0) done", "en")).toEqual([
      { type: "text", text: "See " },
      { type: "link", text: "rooms", href: "/en/stays", internal: true },
      { type: "text", text: " and " },
      { type: "text", text: "bad" },
      { type: "text", text: " done" },
    ]);
  });
});

describe("slugs", () => {
  it("makes an ASCII address from a title", () => {
    expect(slugify("Where to Stay in Da Nang: Best Areas Compared by Local Hosts")).toBe("where-to-stay-in-da-nang-best-areas-compared-by-local-hosts");
    expect(slugify("Nên ở đâu tại Đà Nẵng? An Thượng & Mỹ Khê")).toBe("nen-o-dau-tai-da-nang-an-thuong-and-my-khe");
    expect(slugify("A Local Host's Guide")).toBe("a-local-hosts-guide");
    expect(slugify("  --  ")).toBe("");
  });

  it("is capped at 80 characters without a trailing dash", () => {
    const slug = slugify("word ".repeat(40));
    expect(slug.length).toBeLessThanOrEqual(80);
    expect(slug.endsWith("-")).toBe(false);
    expect(isValidSlug(slug)).toBe(true);
  });

  it("validates addresses", () => {
    expect(isValidSlug("an-thuong-guide")).toBe(true);
    for (const bad of ["", "-a", "a-", "a--b", "A-b", "a_b", "a b", "a".repeat(81)]) expect(isValidSlug(bad), bad).toBe(false);
  });

  it("adds a number when an address is taken", () => {
    expect(uniqueSlug("guide", new Set())).toBe("guide");
    expect(uniqueSlug("guide", new Set(["guide"]))).toBe("guide-2");
    expect(uniqueSlug("guide", new Set(["guide", "guide-2"]))).toBe("guide-3");
  });
});

describe("finding an article", () => {
  const items = [{ id: "11111111-1111-4111-8111-111111111111", slug: "first-guide" }, { id: "22222222-2222-4222-8222-222222222222", slug: "" }];

  it("matches the readable address, or the older id address", () => {
    expect(findArticle(items, "first-guide")).toBe(items[0]);
    expect(findArticle(items, "11111111-1111-4111-8111-111111111111")).toBe(items[0]);
    expect(findArticle(items, "22222222-2222-4222-8222-222222222222")).toBe(items[1]);
    expect(findArticle(items, "nope")).toBeUndefined();
    expect(findArticle(items, undefined)).toBeUndefined();
  });

  it("addresses an article by its slug, or by its id when it has none", () => {
    expect(articleKey(items[0])).toBe("first-guide");
    expect(articleKey(items[1])).toBe("22222222-2222-4222-8222-222222222222");
  });
});

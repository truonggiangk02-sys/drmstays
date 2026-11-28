import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ArticleBody } from "@/components/article-body";
import { resetEnvBeforeEach, setEnv } from "./helpers/env";

resetEnvBeforeEach();

const render = (body: string, lang: "vi" | "en" = "en", hideUpdated = false) => renderToStaticMarkup(createElement(ArticleBody, { body, lang, hideUpdated }));

const SAMPLE = `An Thuong is quiet and safe.

Last updated: November 2026

Is it safe?

- Pharmacity, 180 Do Ba: about 150 m
- See our [Doraemon's Land page](/en/buildings/abc)

FAQ

Q: How far is the beach?
A: About 15 minutes on foot.`;

describe("ArticleBody", () => {
  it("renders headings, lists, links and questions as real page structure", () => {
    const html = render(SAMPLE);
    expect(html).toContain('<h2 id="is-it-safe">Is it safe?</h2>');
    expect(html).toContain('<h2 id="faq">FAQ</h2>');
    expect(html).toContain("<ul><li>Pharmacity, 180 Do Ba: about 150 m</li>");
    expect(html).toContain('<a href="/en/buildings/abc">Doraemon&#x27;s Land page</a>');
    expect(html).toContain('<div class="structure-article-qa"><h3>How far is the beach?</h3><p>About 15 minutes on foot.</p></div>');
    expect(html.startsWith('<div class="structure-article-body"><p>An Thuong is quiet and safe.</p>')).toBe(true);
  });

  it("points internal links at the language of the page being read", () => {
    expect(render("See [rooms](/en/stays).", "vi")).toContain('<a href="/vi/stays">rooms</a>');
  });

  it("turns the site's own full address into an internal path", () => {
    setEnv({ SITE_URL: "https://drmstays.test" });
    expect(render("See [rooms](https://drmstays.test/en/stays).")).toContain('<a href="/en/stays">rooms</a>');
  });

  it("opens other sites with rel noopener, and never makes a link out of code or markup", () => {
    expect(render("[other](https://example.com/x)")).toContain('<a href="https://example.com/x" rel="noopener noreferrer">other</a>');
    const html = render("[bad](javascript:void0) <script>alert(1)</script> <img src=x onerror=alert(1)>");
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;");
  });

  it("hides the typed 'Last updated' line when the page shows the real dates", () => {
    expect(render(SAMPLE)).toContain("Last updated: November 2026");
    expect(render(SAMPLE, "en", true)).not.toContain("Last updated");
  });

  it("gives repeated headings different anchors", () => {
    const html = render("Is it safe?\n\nYes.\n\nIs it safe?\n\nStill yes.");
    expect(html).toContain('id="is-it-safe"');
    expect(html).toContain('id="is-it-safe-2"');
  });

  it("renders nothing for an empty article", () => {
    expect(render("")).toBe('<div class="structure-article-body"></div>');
  });
});

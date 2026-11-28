/**
 * Journal articles are stored as plain text (one `body_vi` / `body_en` each). This file turns that text into
 * structure for the page and for search engines: headings, lists, question-and-answer pairs and links.
 *
 * The text the team pastes into /admin/content looks like this:
 *
 *   First paragraph: the direct answer.            -> paragraph
 *   Last updated: November 2026                    -> small "updated" line
 *   Where should I stay?                           -> heading (a line on its own that ends with "?")
 *   - Beach: 15 min walk                           -> list
 *   FAQ                                            -> heading
 *   Q: Is it safe?  /  A: Yes.                     -> question and answer (also feeds FAQPage data)
 *
 * Markdown-style "## Heading" and "[text](/en/stays)" are understood as well. Nothing here produces HTML:
 * the page renders the blocks with React, which escapes every piece of text.
 */

export type ArticleBlock =
  | { type: 'h2'; text: string }
  | { type: 'h3'; text: string }
  | { type: 'p'; text: string; updated?: boolean }
  | { type: 'ul'; items: string[] }
  | { type: 'qa'; question: string; answer: string };

export type InlinePart = { type: 'text'; text: string } | { type: 'link'; text: string; href: string; internal: boolean };

const FAQ_HEADING = /^(faq|frequently asked questions|câu hỏi thường gặp)\s*:?$/i;
const QUESTION = /^(?:q|hỏi|question)\s*:\s*(.+)$/i;
const ANSWER = /^(?:a|đáp|answer)\s*:\s*(.+)$/i;
const UPDATED = /^(?:last updated|updated|cập nhật lần cuối|cập nhật)\s*:/i;
const BULLET = /^\s*[-•*]\s+(.+)$/;
const MARKDOWN_HEADING = /^(#{1,3})\s+(.+)$/;
const MAX_HEADING = 160;

/** Splits article text into blocks. Pure and forgiving: unknown lines become paragraphs, nothing throws. */
export function parseArticle(text: string): ArticleBlock[] {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n').map(line => line.replace(/\s+$/, ''));
  const blocks: ArticleBlock[] = [];
  let paragraph: string[] = [];
  let list: string[] = [];
  let question: string | null = null;
  let answering = false;
  const flush = () => {
    if (paragraph.length) blocks.push({ type: 'p', text: paragraph.join('\n') });
    if (list.length) blocks.push({ type: 'ul', items: list });
    paragraph = []; list = [];
  };
  const flushQuestion = () => {
    if (question) blocks.push({ type: 'p', text: `Q: ${question}` });
    question = null;
  };
  lines.forEach((raw, index) => {
    const line = raw.trim();
    if (!line) { flush(); flushQuestion(); answering = false; return; }
    const heading = MARKDOWN_HEADING.exec(line);
    if (heading) { flush(); flushQuestion(); answering = false; blocks.push({ type: heading[1].length >= 3 ? 'h3' : 'h2', text: heading[2].trim() }); return; }
    if (FAQ_HEADING.test(line)) { flush(); flushQuestion(); answering = false; blocks.push({ type: 'h2', text: line.replace(/:$/, '') }); return; }
    const asked = QUESTION.exec(line);
    if (asked) { flush(); flushQuestion(); answering = false; question = asked[1].trim(); return; }
    const answered = ANSWER.exec(line);
    if (answered && question) { blocks.push({ type: 'qa', question, answer: answered[1].trim() }); question = null; answering = true; return; }
    if (answering) {
      // A second line of the same answer.
      const last = blocks[blocks.length - 1];
      if (last?.type === 'qa') { last.answer = `${last.answer}\n${line}`; return; }
    }
    if (UPDATED.test(line)) { flush(); blocks.push({ type: 'p', text: line, updated: true }); return; }
    const bullet = BULLET.exec(line);
    if (bullet) { if (paragraph.length) flush(); list.push(bullet[1].trim()); return; }
    const alone = (index === 0 || !lines[index - 1].trim()) && (index === lines.length - 1 || !lines[index + 1].trim());
    if (alone && line.endsWith('?') && line.length <= MAX_HEADING) { flush(); blocks.push({ type: 'h2', text: line }); return; }
    if (list.length) flush();
    paragraph.push(line);
  });
  flush(); flushQuestion();
  return blocks;
}

/** Question-and-answer pairs of an article, for FAQPage data. */
export function articleFaq(blocks: ArticleBlock[]): Array<{ question: string; answer: string }> {
  return blocks.flatMap(block => block.type === 'qa' ? [{ question: block.question, answer: block.answer.replace(/\s+/g, ' ').trim() }] : []);
}

/** Removes "[text](url)" down to "text", for places that show plain text (descriptions, cards). */
export const stripLinks = (text: string) => text.replace(/\[([^\]\n]*)\]\(([^)\s]*)\)/g, '$1');

/** The article's opening paragraph as plain text: its description for search results and cards. Empty when there is none. */
export function articleSummary(body: string): string {
  const first = parseArticle(body).find(block => block.type === 'p' && !block.updated);
  return first && first.type === 'p' ? stripLinks(first.text).replace(/\s+/g, ' ').trim() : '';
}

/** A short plain-text excerpt for article lists: the opening paragraph, cut at a word boundary. */
export function articleExcerpt(body: string, max = 180): string {
  const text = articleSummary(body) || stripLinks(String(body || '')).replace(/[#*_`]/g, '').replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).replace(/\s+\S*$/, '')}…`;
}

const LINK = /\[([^\]\n]{1,160})\]\(([^)\s]{1,400})\)/g;

/**
 * Where a link may point: a path on this site, or an http(s) address. Addresses on this site's own origin become paths
 * and the language in `/en/...` / `/vi/...` follows the page being read. Anything else (javascript:, data:, //host) is refused.
 */
export function safeHref(href: string, lang: 'vi' | 'en', origin?: string): { href: string; internal: boolean } | null {
  let target = href.trim();
  if (origin && (target === origin || target.startsWith(`${origin}/`))) target = target.slice(origin.length) || '/';
  if (target.startsWith('/') && !target.startsWith('//') && !target.includes('\\')) {
    return { href: target.replace(/^\/(?:en|vi)(?=\/|$|\?|#)/, `/${lang}`), internal: true };
  }
  try {
    const url = new URL(target);
    return url.protocol === 'https:' || url.protocol === 'http:' ? { href: url.toString(), internal: false } : null;
  } catch { return null; }
}

/** Splits a line of text into plain text and links. A link that is not allowed is kept as its text. */
export function parseInline(text: string, lang: 'vi' | 'en', origin?: string): InlinePart[] {
  const parts: InlinePart[] = [];
  let last = 0;
  for (const match of text.matchAll(LINK)) {
    const at = match.index ?? 0;
    if (at > last) parts.push({ type: 'text', text: text.slice(last, at) });
    const link = safeHref(match[2], lang, origin);
    parts.push(link ? { type: 'link', text: match[1], href: link.href, internal: link.internal } : { type: 'text', text: match[1] });
    last = at + match[0].length;
  }
  if (last < text.length) parts.push({ type: 'text', text: text.slice(last) });
  return parts;
}

/** "Where to stay: Da Nang's best areas" -> "where-to-stay-da-nangs-best-areas". ASCII only, at most `max` characters. */
export function slugify(text: string, max = 80): string {
  const slug = String(text || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .toLowerCase().replace(/&/g, ' and ').replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, max).replace(/-+$/, '');
  return slug;
}

export const isValidSlug = (slug: string) => slug.length > 0 && slug.length <= 80 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug);

/** `base`, or `base-2`, `base-3`... when the address is already taken by another article. */
export function uniqueSlug(base: string, taken: ReadonlySet<string>): string {
  const root = base.slice(0, 74).replace(/-+$/, '') || 'post';
  if (!taken.has(root)) return root;
  for (let n = 2; n < 1000; n++) if (!taken.has(`${root}-${n}`)) return `${root}-${n}`;
  return `${root}-${Date.now()}`;
}

type Keyed = { id: string; slug?: string | null };
/** The address segment of an article: its slug, or its id for articles that have none yet. */
export const articleKey = (item: Keyed) => item.slug || item.id;
/** An article by the segment in the address: its slug, or its id (older links). */
export function findArticle<T extends Keyed>(items: T[], key: string | undefined): T | undefined {
  if (!key) return undefined;
  return items.find(item => item.slug === key) || items.find(item => item.id === key);
}

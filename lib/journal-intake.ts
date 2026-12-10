import { env } from 'cloudflare:workers';
import { type Check } from './blog-check';
import { parsePastedPost } from './blog-frontmatter';
import { BLOG } from './blog-standard';
import { runJournalAction, type JournalPayload } from './journal-admin';
import { fetchPublicImage, listPostPhotos, setCover, storePostPhoto } from './journal-images';
import { getKnownPrices } from './known-prices';
import { slugify } from './journal-markdown';

/*
 * The automatic door for posts written elsewhere (the Make scenario): it puts a post into the journal as a DRAFT,
 * with the same quality checks the editor runs, and brings the photos in. It can only create or refresh a draft:
 * making a post ready or live stays with a person in /admin/journal. Everything it does goes through the same
 * function the editor's "Lưu nháp" button uses (runJournalAction), so it cannot do more than that button can.
 */

export type IntakeImage = { url: string; alt: string; cover: boolean };
export type IntakeInput = {
  /** The whole post as the editor's "Dán cả bài" takes it: a head block between two --- lines, then Markdown. */
  text: string;
  /** Vietnamese title and body (optional). */
  titleVi: string; bodyVi: string;
  /** Photos to copy in (https addresses of the allowed hosts). The first one marked cover, or else the first, is the cover. */
  images: IntakeImage[];
};

export type IntakeResult =
  | { ok: true; id: string; slug: string; created: boolean; blockers: number; warnings: number; checks: Array<Pick<Check, 'code' | 'level' | 'message'>>; images: { added: number; failed: string[]; skipped?: string } }
  | { ok: false; code: number; error: string; checks?: Array<Pick<Check, 'code' | 'level' | 'message'>> };

/** The most drafts one day may bring in (a runaway scenario must not fill the journal). */
export const MAX_DRAFTS_PER_DAY = 6;
/** Photos may only be copied from these hosts (comma-separated list in INTAKE_IMAGE_HOSTS overrides it). */
export const DEFAULT_IMAGE_HOSTS = ['res.cloudinary.com'];

const clean = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim().slice(0, max) : '');

export const imageHosts = (): string[] => {
  const configured = ((env as { INTAKE_IMAGE_HOSTS?: string }).INTAKE_IMAGE_HOSTS || '').split(',').map(host => host.trim().toLowerCase()).filter(Boolean);
  return configured.length ? configured : DEFAULT_IMAGE_HOSTS;
};

/**
 * Photos written one per line, as a person types them in a sheet cell: `https://...jpg | Description of the photo | cover`.
 * The third part is optional; without it the first photo is the cover. Lines that are not a web address are ignored.
 */
export function parseImageLines(raw: string): IntakeImage[] {
  const out: IntakeImage[] = [];
  for (const line of raw.replace(/\r\n?/g, '\n').split('\n')) {
    const parts = line.split('|').map(part => part.trim());
    if (!/^https:\/\//i.test(parts[0] || '')) continue;
    out.push({ url: parts[0].slice(0, 600), alt: (parts[1] || '').slice(0, BLOG.store.coverAlt), cover: /^cover$/i.test(parts[2] || '') });
  }
  return out;
}

/** A photo description inside the standard's word range: drops a ", room P204" detail first, then cuts the tail. */
export function fitAlt(raw: string): string {
  let alt = raw.replace(/[\[\]]/g, '').replace(/\s+/g, ' ').trim();
  const count = (text: string) => text.split(' ').filter(Boolean).length;
  if (count(alt) > BLOG.alt.maxWords) alt = alt.replace(/,?\s+room\s+[A-Za-z]?\d+\w*(?=,|$)/i, '').trim();
  if (count(alt) > BLOG.alt.maxWords) alt = alt.split(' ').slice(0, BLOG.alt.maxWords).join(' ').replace(/[,;:]$/, '');
  return alt;
}

/**
 * Puts the photos into the post text as pictures (the standard wants at least 2 in the body): one under each "##" section
 * (not Key takeaways, not the FAQ), after the opening paragraph of that section. Leaves a body that already has pictures alone.
 */
export function placePhotos(body: string, photos: Array<{ id: string; alt: string }>): string {
  if (!photos.length || /!\[[^\]]*\]\(/.test(body)) return body;
  const lines = body.split('\n');
  const out: string[] = [];
  let next = 0;
  for (let i = 0; i < lines.length; i++) {
    out.push(lines[i]);
    const heading = /^##\s+(.+?)\s*$/.exec(lines[i]);
    if (!heading || next >= photos.length || /^(key takeaways|frequently asked questions)/i.test(heading[1])) continue;
    let j = i + 1;
    while (j < lines.length && !lines[j].trim()) { out.push(lines[j]); j++; }
    while (j < lines.length && lines[j].trim()) { out.push(lines[j]); j++; }
    const photo = photos[next++];
    out.push('', `![${fitAlt(photo.alt)}](/media/catalog/${photo.id})`);
    i = j - 1;
  }
  return out.join('\n');
}

/** Reads the JSON Make sends; null when it is not an object with a post text. */
export function parseIntake(raw: unknown): IntakeInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const input = raw as Record<string, unknown>;
  const text = clean(input.text, BLOG.store.body + 4_000);
  if (!text) return null;
  const images: IntakeImage[] = [];
  for (const item of Array.isArray(input.images) ? input.images.slice(0, BLOG.imagesPerPost) : []) {
    if (!item || typeof item !== 'object') continue;
    const image = item as Record<string, unknown>;
    const url = clean(image.url, 600);
    if (url) images.push({ url, alt: clean(image.alt, BLOG.store.coverAlt), cover: image.cover === true });
  }
  return { text, titleVi: clean(input.titleVi, BLOG.store.h1), bodyVi: clean(input.bodyVi, BLOG.store.body), images };
}

/** Constant-time comparison of two strings (the token), so the time taken says nothing about how many characters matched. */
export function sameSecret(given: string, expected: string): boolean {
  if (!expected || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

const brief = (checks: Check[]) => checks.filter(check => check.level !== 'ok').map(({ code, level, message }) => ({ code, level, message }));

async function findAuthor(db: D1Database, name: string): Promise<string> {
  try {
    if (name) {
      const byName = await db.prepare('SELECT id FROM authors WHERE LOWER(name) = LOWER(?)').bind(name).first<{ id: string }>();
      if (byName?.id) return byName.id;
    }
    const team = await db.prepare("SELECT id FROM authors WHERE kind = 'team' ORDER BY name COLLATE NOCASE LIMIT 1").first<{ id: string }>();
    return team?.id || '';
  } catch { return ''; }
}

export async function intakePost(input: IntakeInput, now = new Date()): Promise<IntakeResult> {
  const db = env.DB;
  if (!db) return { ok: false, code: 503, error: 'Database unavailable' };
  const parsed = parsePastedPost(input.text);
  const f = parsed.fields;
  if (!parsed.hadHead || !f.h1) return { ok: false, code: 422, error: 'Bài phải bắt đầu bằng khối thông tin giữa hai dòng --- và có dòng h1.' };
  const slug = slugify(f.slug || f.h1);
  if (!slug) return { ok: false, code: 422, error: 'Không tạo được địa chỉ bài từ slug hoặc h1.' };

  // The same address: refresh the draft the scenario made before; never touch a post a person already advanced.
  let existing: { id: string; status: string } | null = null;
  try { existing = await db.prepare("SELECT id, status FROM site_content_items WHERE section = 'journal' AND slug = ? AND deleted = 0").bind(slug).first<{ id: string; status: string }>(); }
  catch { return { ok: false, code: 409, error: 'Chưa áp dụng migration 0020 (deploy với --migrate).' }; }
  if (existing && existing.status !== 'draft') return { ok: false, code: 409, error: `Đã có bài địa chỉ "${slug}" ở trạng thái "${existing.status}". Cổng này chỉ làm mới bản nháp.` };

  if (!existing) {
    const today = now.toISOString().slice(0, 10);
    const count = await db.prepare("SELECT COUNT(*) AS n FROM site_content_items WHERE section = 'journal' AND deleted = 0 AND status = 'draft' AND updated_at = ?").bind(today).first<{ n: number }>().catch(() => null);
    if ((count?.n || 0) >= MAX_DRAFTS_PER_DAY) return { ok: false, code: 429, error: `Hôm nay đã nhận ${MAX_DRAFTS_PER_DAY} bản nháp, tối đa trong một ngày. Thử lại ngày mai.` };
  }

  const id = existing?.id || crypto.randomUUID();
  const payload: JournalPayload = {
    id, action: 'save', h1: f.h1, seoTitle: f.seoTitle || '', meta: f.meta || '', slug, keyword: (f.keyword || '').toLowerCase(), variations: f.variations || '',
    intent: f.intent || '', template: f.template || '', level: f.level || '', topic: f.topic || '', authorId: await findAuthor(db, f.author || ''),
    date: f.date || '', body: parsed.body, coverAlt: f.coverAlt || '', titleVi: input.titleVi, metaVi: '', bodyVi: input.bodyVi, reviews: [], confirmSlugChange: false,
  };
  const knownPrices = await getKnownPrices();
  const saved = await runJournalAction(payload, now, knownPrices);
  if (!saved.ok) return { ok: false, code: saved.code, error: saved.error, checks: saved.checks ? brief(saved.checks) : undefined };

  // Photos: only from the allowed hosts, and only when the draft has none yet (a second run must not pile them up).
  const result = { added: 0, failed: [] as string[], skipped: undefined as string | undefined };
  if (input.images.length) {
    const have = existing ? (await listPostPhotos(id)).length : 0;
    if (have > 0) result.skipped = 'Bản nháp đã có ảnh, giữ nguyên.';
    else {
      const hosts = imageHosts();
      let coverId = '';
      for (const [index, image] of input.images.entries()) {
        let host = '';
        try { host = new URL(image.url).hostname.toLowerCase(); } catch { /* handled below */ }
        if (!host || !hosts.includes(host)) { result.failed.push(`${image.url.slice(0, 80)}: nguồn ảnh không nằm trong danh sách cho phép.`); continue; }
        if (!image.alt) { result.failed.push(`${image.url.slice(0, 80)}: thiếu mô tả alt.`); continue; }
        const fetched = await fetchPublicImage(image.url);
        if (!fetched.ok) { result.failed.push(`${image.url.slice(0, 80)}: ${fetched.error}`); continue; }
        const stored = await storePostPhoto(id, fetched.bytes, fitAlt(image.alt));
        if (!stored.ok) { result.failed.push(`${image.url.slice(0, 80)}: ${stored.error}`); continue; }
        result.added += 1;
        if (!coverId && (image.cover || index === 0)) coverId = stored.id;
      }
      if (coverId) await setCover(id, coverId);
    }
  }

  // The photos the draft now has: the cover's description goes into the cover field and the others into the text as pictures.
  const photos = input.images.length ? await listPostPhotos(id) : [];
  if (photos.length) {
    payload.coverAlt = fitAlt(photos[0].alt);
    payload.body = placePhotos(payload.body, photos.slice(1, 1 + BLOG.imagesPerPost));
  }

  // Check again now that the photos are in (the cover and photo rules look at them).
  const final = photos.length ? await runJournalAction(payload, now, knownPrices) : saved;
  const checks = final.ok ? final.checks : saved.checks;
  return {
    ok: true, id, slug: final.ok ? final.slug : saved.slug, created: !existing,
    blockers: checks.filter(check => check.level === 'block').length, warnings: checks.filter(check => check.level === 'warn').length,
    checks: brief(checks), images: { added: result.added, failed: result.failed, ...(result.skipped ? { skipped: result.skipped } : {}) },
  };
}

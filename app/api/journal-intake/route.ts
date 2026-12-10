import { env } from 'cloudflare:workers';
import { NextRequest, NextResponse } from 'next/server';
import { intakePost, parseImageLines, parseIntake, sameSecret } from '@/lib/journal-intake';
import { readLimitedBody } from '@/lib/request';
import { siteUrl } from '@/lib/site';

const NO_STORE = { 'Cache-Control': 'no-store' };
const reply = (body: object, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

/**
 * The door for the Make scenario: POST the post (head block + Markdown, optional Vietnamese version and photo addresses), as JSON or as a form with the fields text, titleVi, bodyVi, images (a JSON list) and imageLines (one photo per line: address | description | cover)
 * with the header "Authorization: Bearer <JOURNAL_INTAKE_TOKEN>". It creates or refreshes a DRAFT in /admin/journal and answers with the
 * quality report. It never makes a post ready or live. Without JOURNAL_INTAKE_TOKEN set on the Worker the door does not exist (404).
 */
export async function POST(request: NextRequest) {
  const token = (env as { JOURNAL_INTAKE_TOKEN?: string }).JOURNAL_INTAKE_TOKEN || '';
  if (token.length < 32) return new NextResponse('Not found', { status: 404, headers: NO_STORE });
  const given = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') || '')?.[1] || '';
  if (!sameSecret(given, token)) return reply({ error: 'Unauthorized' }, 401);
  if (!env.DB) return reply({ error: 'Database unavailable' }, 503);
  const raw = await readLimitedBody(request, 400_000);
  if (!raw) return reply({ error: 'Request too large' }, 413);
  // JSON, or a form (application/x-www-form-urlencoded or multipart): Make encodes long texts correctly in a form, so no hand-made JSON is needed.
  const type = (request.headers.get('content-type') || '').toLowerCase();
  let json: unknown;
  if (type.includes('application/x-www-form-urlencoded') || type.includes('multipart/form-data')) {
    try {
      const form = await new Response(raw, { headers: { 'content-type': request.headers.get('content-type') || '' } }).formData();
      const field = (name: string) => { const value = form.get(name); return typeof value === 'string' ? value : ''; };
      let images: unknown = [];
      if (field('images').trim()) { try { images = JSON.parse(field('images')); } catch { return reply({ error: 'The "images" field must be a JSON list.' }, 400); } }
      const lines = parseImageLines(field('imageLines'));
      json = { text: field('text'), titleVi: field('titleVi'), bodyVi: field('bodyVi'), images: [...(Array.isArray(images) ? images : []), ...lines] };
    } catch { return reply({ error: 'Invalid form' }, 400); }
  } else {
    try { json = JSON.parse(new TextDecoder().decode(raw)); } catch { return reply({ error: 'Invalid JSON' }, 400); }
  }
  const input = parseIntake(json);
  if (!input) return reply({ error: 'Send JSON or a form with a "text" field (the post).' }, 400);
  const result = await intakePost(input);
  if (!result.ok) return reply({ error: result.error, checks: result.checks }, result.code);
  const origin = siteUrl() || request.nextUrl.origin;
  return reply({ ...result, status: 'draft', adminUrl: `${origin}/admin/journal/edit?id=${result.id}` }, result.created ? 201 : 200);
}

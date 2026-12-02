/* Printed QR signs: the scan endpoint.
 *
 * Justin, 2026-12-02: QR codes for signs at feed stores, made in the Back
 * Office, with a count of scans and where they came from. Same design as
 * backcountrydrones.com/q/ (BCD worker/qr.ts).
 *
 *   /q/<slug>   what the printed code encodes. Looks the code up in the Back
 *               Office database (D1 rco-office, binding OFFICE), logs the scan
 *               and 302s to the code's destination with
 *               utm_source=qr&utm_medium=sign&utm_campaign=<slug> added, so a
 *               trap request or hunt booking from a sign arrives tagged with
 *               the sign it came from. 302 and no-store, never 301: a cached
 *               redirect is a scan that never gets counted.
 *
 * The public site only reads qr_codes and only inserts into qr_scans. If the
 * database can't be reached, the scan still lands (on the home page), so a
 * Back Office problem never strands someone standing at a sign. A slug nobody
 * made goes to the home page too and is logged under its slug, where the Back
 * Office lists it as a code that doesn't exist.
 *
 * Privacy: no IP address is stored. Global Privacy Control means no postcode
 * or coordinates either. Crawlers are logged with bot = 1 and not counted.
 * Schema: office/migrations/0003_qr.sql.
 */

export interface QrEnv {
  OFFICE?: D1Database;
}

export const QR_SLUG = /^[a-z0-9][a-z0-9-]{1,30}$/;
const SITE = 'https://redcreekoutdoors.com';
const BOT = /bot|crawl|spider|slurp|facebookexternalhit|preview|curl|wget|python|headless|httpclient|okhttp/i;

const s = (v: unknown, n: number) => (v == null || v === '' ? null : String(v).slice(0, n));

function device(ua: string): string {
  if (/iPhone|iPod/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android phone' : 'Android tablet';
  if (/Windows|Macintosh|Linux|CrOS/.test(ua)) return 'Computer';
  return 'Other';
}

/** Where a scan lands: the code's destination with the QR tags on it. */
export function scanTarget(dest: string | null, slug: string): string {
  let to = dest || '/';
  if (!/^https?:\/\//i.test(to)) to = SITE + (to.startsWith('/') ? to : `/${to}`);
  let u: URL;
  try { u = new URL(to); } catch { u = new URL(SITE); }
  if (u.hostname.replace(/^www\./, '') === 'redcreekoutdoors.com' && !u.searchParams.has('utm_source')) {
    u.searchParams.set('utm_source', 'qr');
    u.searchParams.set('utm_medium', 'sign');
    u.searchParams.set('utm_campaign', slug);
  }
  return u.toString();
}

export async function handleQrScan(request: Request, env: QrEnv, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  let slug = '';
  try { slug = decodeURIComponent(url.pathname.slice('/q/'.length)).replace(/\/+$/, '').toLowerCase(); } catch { /* bad escape */ }
  const valid = QR_SLUG.test(slug);

  let dest: string | null = null;
  if (valid && env.OFFICE) {
    const row = await env.OFFICE.prepare(`SELECT dest, disabled FROM qr_codes WHERE slug = ?1`).bind(slug)
      .first<{ dest: string; disabled: number }>().catch((e) => { console.error('qr lookup', e); return null; });
    if (row && !row.disabled) dest = row.dest;
  }
  const target = scanTarget(dest, valid ? slug : 'unknown');

  if (valid && env.OFFICE && request.method === 'GET') {
    const cf = ((request as any).cf || {}) as Record<string, any>;
    const gpc = request.headers.get('sec-gpc') === '1';
    const ua = request.headers.get('user-agent') || '';
    ctx.waitUntil(
      env.OFFICE.prepare(
        `INSERT INTO qr_scans (ts, slug, city, region, country, postal, lat, lon, org, device, bot) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`
      ).bind(
        Date.now(), slug, s(cf.city, 60), s(cf.region, 60), s(cf.country, 4),
        gpc ? null : s(cf.postalCode, 12),
        gpc ? null : Number(cf.latitude) || null, gpc ? null : Number(cf.longitude) || null,
        s(cf.asOrganization, 80), device(ua), BOT.test(ua) ? 1 : 0,
      ).run().catch((e) => console.error('qr scan insert', e))
    );
  }

  return new Response(null, { status: 302, headers: { location: target, 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
}

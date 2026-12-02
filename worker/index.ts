/* Red Creek Outdoors site Worker.
 *
 * Static assets answer every page. The Worker runs first on every request
 * (wrangler.jsonc run_worker_first: true): it handles www, /api/* and /q/*,
 * then hands the rest to env.ASSETS.
 *
 *   POST /api/request        booking and trapping requests from /contact
 *   POST /api/trap-request   hog trap requests: case record, ops email, landowner receipt (forms.ts)
 *   POST /api/hunt-booking   hunt requests with the marketing consent record (forms.ts)
 *   GET  /api/board, /api/case   read-only case board, gated (board.ts)
 *   GET  /q/<slug>           printed QR sign: count the scan, send the person on (qr.ts)
 *
 * Mail: the zone's DMARC is p=reject. Anything claiming to be from
 * @redcreekoutdoors.com that isn't aligned gets dropped by the receiving
 * server, silently. So the notification is sent through Resend from the
 * SUBDOMAIN send.redcreekoutdoors.com, which carries its own DKIM and MX for
 * bounces and stays clear of the Google Workspace MX on the apex. Same setup
 * as backcountrydrones.com.
 *
 * Every lead is written to KV (binding LEADS) BEFORE the email is attempted,
 * so a mail outage never loses a request. The ops console reads from there.
 */

import { isBlocked } from './blocklist';
import { handleTrapRequest, handleHuntBooking } from './forms';
import { handleSocial, refreshFeed } from './social';
import { handleBoard, handleCaseView } from './board';
import { handleQrScan } from './qr';

interface Env {
  ASSETS: Fetcher;
  LEADS?: KVNamespace;
  SOCIAL?: KVNamespace;
  RESEND_API_KEY?: string; // secret: npx wrangler secret put RESEND_API_KEY
  FB_PAGE_TOKEN?: string; // secret: npx wrangler secret put FB_PAGE_TOKEN
  FB_PAGE_ID?: string;
  TIKTOK_VIDEOS?: string;
  MAIL_TO: string;
  MAIL_FROM: string;
  BUILD_SHA?: string;
  BOARD_KEY?: string; // secret; /api/board 404s until it is set
  CASE_WEBHOOK?: string;
  OFFICE?: D1Database; // Back Office database: reads qr_codes, writes qr_scans (worker/qr.ts)
}

type Lead = {
  ref: string;
  received: string;
  kind: 'hunt' | 'trapping' | 'corporate' | 'survey' | 'other';
  name: string;
  phone: string;
  email: string;
  interest: string;
  when: string;
  party: string;
  location: string;
  acreage: string;
  message: string;
  landing: string;
  referrer: string;
  ip_country: string;
};

const KINDS = new Set(['hunt', 'trapping', 'corporate', 'survey', 'other']);

function field(fd: FormData, name: string, max = 600): string {
  const v = fd.get(name);
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

function makeRef(now: Date): string {
  const d = now.toISOString().slice(2, 10).replace(/-/g, '');
  const r = crypto.getRandomValues(new Uint16Array(1))[0] % 10000;
  return `RC-${d}-${String(r).padStart(4, '0')}`;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function back(to: string): Response {
  return new Response(null, { status: 303, headers: { location: to, 'cache-control': 'no-store' } });
}

async function handleRequest(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });

  const ct = request.headers.get('content-type') || '';
  if (!ct.includes('form')) return new Response('Bad request', { status: 400 });
  const fd = await request.formData();

  // Honeypot: a field people never see. Bots fill it. Pretend it worked.
  if (field(fd, 'website')) return back('/thanks');

  const lead: Lead = {
    ref: makeRef(new Date()),
    received: new Date().toISOString(),
    kind: (KINDS.has(field(fd, 'kind')) ? field(fd, 'kind') : 'other') as Lead['kind'],
    name: field(fd, 'name', 120),
    phone: field(fd, 'phone', 40),
    email: field(fd, 'email', 160),
    interest: field(fd, 'interest', 120),
    when: field(fd, 'when', 160),
    party: field(fd, 'party', 40),
    location: field(fd, 'location', 160),
    acreage: field(fd, 'acreage', 40),
    message: field(fd, 'message', 4000),
    landing: field(fd, 'landing', 300),
    referrer: field(fd, 'referrer', 300),
    ip_country: request.headers.get('cf-ipcountry') || '',
  };

  if (!lead.name || (!lead.phone && !lead.email)) return back('/contact?missing=1#request');

  // Spam screen. The contact page script sets js=rc; a bot posting straight to
  // this endpoint never runs it (the Nov 2026 "Robertstine" spam had no js,
  // landing or referrer). Cross-site posts and the blocklist are caught too.
  const origin = request.headers.get('origin');
  let crossSite = false;
  if (origin) { try { crossSite = new URL(origin).host !== url.host; } catch { crossSite = true; } }
  const reason = isBlocked(lead.name, lead.email, lead.phone) ? 'blocklist'
    : crossSite ? 'cross-site'
    : field(fd, 'js', 10) !== 'rc' ? 'no-js'
    : '';
  if (reason) {
    if (env.LEADS) {
      await env.LEADS.put(`spam:${lead.ref}`, JSON.stringify({ ...lead, reason }), { expirationTtl: 60 * 60 * 24 * 90, metadata: { reason, received: lead.received } });
    }
    console.warn('form spam dropped', reason, lead.ref);
    return back('/thanks');
  }

  if (env.LEADS) {
    await env.LEADS.put(`lead:${lead.ref}`, JSON.stringify(lead), { metadata: { kind: lead.kind, received: lead.received } });
  }

  ctx.waitUntil(notify(lead, env));
  return back(`/thanks?ref=${encodeURIComponent(lead.ref)}`);
}

async function notify(lead: Lead, env: Env): Promise<void> {
  if (!env.RESEND_API_KEY || !env.MAIL_TO) {
    console.warn('lead stored without email: RESEND_API_KEY or MAIL_TO not set', lead.ref);
    return;
  }
  const label = { hunt: 'Hunt request', trapping: 'Trapping request', corporate: 'Corporate event', survey: 'Wildlife survey', other: 'Request' }[lead.kind];
  const rows: [string, string][] = [
    ['Name', lead.name], ['Phone', lead.phone], ['Email', lead.email], ['Interested in', lead.interest],
    ['When', lead.when], ['Party size', lead.party], ['Where', lead.location], ['Acreage', lead.acreage],
    ['Message', lead.message], ['Landed on', lead.landing], ['Came from', lead.referrer], ['Ref', lead.ref],
  ];
  const html = `<h2 style="font-family:sans-serif">${esc(label)}: ${esc(lead.name)}</h2>
    ${lead.phone ? `<p><a href="tel:${esc(lead.phone.replace(/[^\d+]/g, ''))}" style="font-size:18px">Call ${esc(lead.phone)}</a></p>` : ''}
    <table cellpadding="6" style="font-family:sans-serif;border-collapse:collapse">${rows
      .filter(([, v]) => v)
      .map(([k, v]) => `<tr><th align="left" valign="top">${esc(k)}</th><td>${esc(v).replace(/\n/g, '<br>')}</td></tr>`)
      .join('')}</table>`;

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: env.MAIL_FROM,
      to: env.MAIL_TO.split(',').map((s) => s.trim()).filter(Boolean),
      reply_to: lead.email || undefined,
      subject: `${label}: ${lead.name}${lead.interest ? `, ${lead.interest}` : ''} [${lead.ref}]`,
      html,
    }),
  });
  if (!res.ok) console.error('resend failed', res.status, await res.text(), lead.ref);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    // www to apex in one hop, path and query kept. Always Use HTTPS on the zone
    // handles http, so http://www lands here as https://www and redirects once more
    // at most. Needs run_worker_first: true (assets would answer www otherwise).
    if (url.hostname === 'www.redcreekoutdoors.com') {
      return Response.redirect(`https://redcreekoutdoors.com${url.pathname}${url.search}`, 301);
    }
    // A printed QR sign. Logs the scan, then sends the person on. worker/qr.ts.
    if (url.pathname.startsWith('/q/')) return handleQrScan(request, env, ctx);
    if (url.pathname === '/api/request') return handleRequest(request, env, ctx);
    if (url.pathname === '/api/trap-request') return handleTrapRequest(request, env, ctx);
    if (url.pathname === '/api/hunt-booking') return handleHuntBooking(request, env, ctx);
    if (url.pathname === '/api/social') return handleSocial(env, ctx);
    if (url.pathname === '/api/board') return handleBoard(request, env.LEADS, env.BOARD_KEY);
    if (url.pathname === '/api/case') return handleCaseView(request, env.LEADS);
    if (url.pathname === '/api/health') return Response.json({ ok: true, build: env.BUILD_SHA || 'local' });
    if (url.pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
    return env.ASSETS.fetch(request);
  },
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(refreshFeed(env));
  },
} satisfies ExportedHandler<Env>;

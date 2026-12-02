/* QR signs: the codes, the pictures, and the scans.
 *
 * A code is a slug. The sign encodes https://redcreekoutdoors.com/q/<slug>;
 * the public site (worker/qr.ts) looks the slug up in qr_codes, logs the scan
 * in qr_scans and sends the person to the code's destination. Only the
 * destination is ever edited, so a printed sign keeps working when the page
 * behind it changes. Codes are never deleted, only turned off (an off code
 * sends scans to the home page), because the sign is still out there.
 * Ported from the BCD ops console (ops/src/qr/codes.ts); codes live in D1
 * here instead of KV. Schema: migrations/0003_qr.sql. */
import qrcode from 'qrcode-generator';

export type QrCode = {
  slug: string; label: string; placed: string | null; dest: string; disabled: number;
  created_at: string; created_by: string; updated_at: string | null; updated_by: string | null;
};

export const SLUG = /^[a-z0-9][a-z0-9-]{1,30}$/;
export const SITE = 'https://redcreekoutdoors.com';
export const scanUrl = (slug: string) => `${SITE}/q/${slug}`;

/** The pages a sign usually sends people to. Anything else goes in "Other". */
export const DESTS: { to: string; label: string; hint: string }[] = [
  { to: '/hog-trap-request', label: 'Hog trap request form', hint: 'Best for feed store signs' },
  { to: '/hog-trapping-service', label: 'Hog trapping service', hint: 'How trapping works and the price' },
  { to: '/thermal-hog-hunts', label: 'Thermal hog hunts', hint: '' },
  { to: '/book-a-hunt', label: 'Book a hunt', hint: '' },
  { to: '/guided-hunts', label: 'All hunts', hint: '' },
  { to: '/', label: 'Home page', hint: '' },
];
export const destLabel = (to: string) => DESTS.find((d) => d.to === to)?.label ?? to;

/** "Salado Feed Store Sign" -> salado-feed-store-sign. */
export function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 31).replace(/-+$/, '');
}

/** Checks a destination the way the public site will use it. */
export function checkDest(raw: string): { to: string } | { error: string } {
  const t = raw.trim();
  if (!t) return { error: 'Pick where the code sends people.' };
  if (t.startsWith('/')) {
    if (/\s/.test(t) || t.length > 300) return { error: 'That page address has a space in it or is too long.' };
    return { to: t };
  }
  try {
    const u = new URL(t);
    if (u.protocol !== 'https:') throw new Error('not https');
    return { to: u.toString() };
  } catch {
    return { error: 'Use a page on the site, like /hog-trap-request, or a full link starting with https://' };
  }
}

/** A free slug: the one asked for, or the label's, with -2, -3... if it's taken. */
export async function freeSlug(db: D1Database, want: string): Promise<string | null> {
  const base = slugify(want).slice(0, 27).replace(/-+$/, '');
  if (!SLUG.test(base)) return null;
  for (let i = 1; i < 50; i++) {
    const s = i === 1 ? base : `${base}-${i}`;
    if (!(await db.prepare(`SELECT 1 FROM qr_codes WHERE slug = ?1`).bind(s).first())) return s;
  }
  return null;
}

/* ---------------------------------------------------------------- picture */

function matrix(text: string): boolean[][] {
  const qr = qrcode(0, 'Q');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)));
}

/**
 * The code as SVG. Error correction Q (about a quarter of it can be scratched,
 * stickered or faded and it still reads) and the 4-square white border the QR
 * standard requires. Black on white, no logo: it reads from further away. The
 * SVG scales to any size without blur, so one file does a yard sign or a card.
 */
export function qrSvg(text: string, size?: number): string {
  const m = matrix(text);
  const n = m.length, q = 4, units = n + q * 2;
  const rects: string[] = [];
  for (let r = 0; r < n; r++) {
    let c = 0;
    while (c < n) {
      if (!m[r][c]) { c++; continue; }
      let w = 1;
      while (c + w < n && m[r][c + w]) w++;
      rects.push(`<rect x="${c + q}" y="${r + q}" width="${w}" height="1"/>`);
      c += w;
    }
  }
  const px = size ?? units * 8;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${units} ${units}" width="${px}" height="${px}" shape-rendering="crispEdges" role="img" aria-label="QR code">` +
    `<rect width="${units}" height="${units}" fill="#fff"/><g fill="#000">${rects.join('')}</g></svg>`;
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(parts: Uint8Array[]): number {
  let c = 0xffffffff;
  for (const p of parts) for (let i = 0; i < p.length; i++) c = CRC[(c ^ p[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const t = new TextEncoder().encode(type);
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length); out.set(t, 4); out.set(data, 8);
  v.setUint32(8 + data.length, crc32([t, data]));
  return out;
}

/** The code as a black-and-white PNG about `target` pixels square, for Adobe Express, Canva or a text message. */
export async function qrPng(text: string, target = 1200): Promise<Uint8Array> {
  const m = matrix(text);
  const q = 4, units = m.length + q * 2;
  const scale = Math.max(1, Math.ceil(target / units));
  const px = units * scale;
  const rowBytes = Math.ceil(px / 8);
  const raw = new Uint8Array((rowBytes + 1) * px); // 1-bit grayscale, 1 = white
  for (let y = 0; y < px; y++) {
    const base = y * (rowBytes + 1); // filter byte 0 at base
    const r = Math.floor(y / scale) - q;
    for (let x = 0; x < px; x++) {
      const c = Math.floor(x / scale) - q;
      const dark = r >= 0 && c >= 0 && r < m.length && c < m.length && m[r][c];
      if (!dark) raw[base + 1 + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  const z = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, px); iv.setUint32(4, px); ihdr[8] = 1; ihdr[9] = 0; // bit depth 1, grayscale
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [sig, chunk('IHDR', ihdr), chunk('IDAT', z), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/* ------------------------------------------------------------------ scans */

const DAY = 86_400_000;

export type ScanRow = { ts: number; city: string | null; region: string | null; country: string | null; device: string | null; lat: number | null; lon: number | null; org: string | null };
export type Totals = Map<string, { total: number; week: number; last: number | null }>;
export type Stats = {
  total: number; week: number; month: number; first: number | null; last: number | null; bots: number;
  places: { place: string; n: number; lat: number | null; lon: number | null }[];
  devices: { device: string; n: number }[];
  days: { day: string; n: number }[];
  recent: ScanRow[];
  leads: { id: string; name: string; status: string; created_at: string }[];
};

export const placeOf = (r: { city?: string | null; region?: string | null; country?: string | null }) => {
  const parts = [r.city, r.region].filter(Boolean) as string[];
  if (r.country && r.country !== 'US') parts.push(r.country);
  return parts.join(', ') || 'Unknown';
};

/** Per-code totals for the list, including slugs scanned that no code exists for. Crawlers left out. */
export async function scanTotals(db: D1Database, now = Date.now()): Promise<Totals> {
  const rows = await db.prepare(`SELECT slug, COUNT(*) AS total, SUM(CASE WHEN ts >= ?1 THEN 1 ELSE 0 END) AS week, MAX(ts) AS last FROM qr_scans WHERE bot = 0 GROUP BY slug`)
    .bind(now - 7 * DAY).all<{ slug: string; total: number; week: number; last: number | null }>();
  const m: Totals = new Map();
  for (const r of rows.results ?? []) m.set(r.slug, { total: Number(r.total), week: Number(r.week) || 0, last: r.last ?? null });
  return m;
}

/** Everything one code's page shows. Day buckets are Central time. */
export async function scanStats(db: D1Database, slug: string, now = Date.now()): Promise<Stats> {
  const [tot, places, devices, days, recent, leads] = await Promise.all([
    db.prepare(`SELECT COUNT(*) AS total, SUM(CASE WHEN ts >= ?1 THEN 1 ELSE 0 END) AS week, SUM(CASE WHEN ts >= ?2 THEN 1 ELSE 0 END) AS month,
      MIN(ts) AS first, MAX(ts) AS last, (SELECT COUNT(*) FROM qr_scans WHERE slug = ?3 AND bot = 1) AS bots FROM qr_scans WHERE slug = ?3 AND bot = 0`)
      .bind(now - 7 * DAY, now - 30 * DAY, slug).first<any>(),
    db.prepare(`SELECT city, region, country, COUNT(*) AS n, AVG(lat) AS lat, AVG(lon) AS lon FROM qr_scans WHERE slug = ?1 AND bot = 0 GROUP BY city, region, country ORDER BY n DESC LIMIT 15`).bind(slug).all<any>(),
    db.prepare(`SELECT device, COUNT(*) AS n FROM qr_scans WHERE slug = ?1 AND bot = 0 GROUP BY device ORDER BY n DESC`).bind(slug).all<any>(),
    db.prepare(`SELECT date((ts / 1000) - 6 * 3600, 'unixepoch') AS day, COUNT(*) AS n FROM qr_scans WHERE slug = ?1 AND bot = 0 AND ts >= ?2 GROUP BY day ORDER BY day`).bind(slug, now - 30 * DAY).all<any>(),
    db.prepare(`SELECT ts, city, region, country, device, lat, lon, org FROM qr_scans WHERE slug = ?1 AND bot = 0 ORDER BY ts DESC LIMIT 50`).bind(slug).all<ScanRow>(),
    db.prepare(`SELECT id, name, status, created_at FROM leads WHERE details LIKE ?1 ORDER BY created_at DESC LIMIT 50`).bind(`%["QR sign","${slug}"]%`).all<any>(),
  ]);
  return {
    total: Number(tot?.total) || 0, week: Number(tot?.week) || 0, month: Number(tot?.month) || 0,
    first: tot?.first ?? null, last: tot?.last ?? null, bots: Number(tot?.bots) || 0,
    places: (places.results ?? []).map((r: any) => ({ place: placeOf(r), n: Number(r.n), lat: r.lat ?? null, lon: r.lon ?? null })),
    devices: (devices.results ?? []).map((r: any) => ({ device: r.device || 'Unknown', n: Number(r.n) })),
    days: (days.results ?? []).map((r: any) => ({ day: r.day, n: Number(r.n) })),
    recent: (recent.results ?? []) as ScanRow[],
    leads: (leads.results ?? []) as Stats['leads'],
  };
}

/* QR Signs screens: the list with a form to make a code, and one code's page
 * with the picture to download, where it sends people, and every scan. */
import { esc, icon, chip, fmtWhen, ago } from './ui';
import { DESTS, SITE, destLabel, qrSvg, scanUrl, type QrCode, type Stats, type Totals } from './qr';

const n = (v: number) => v.toLocaleString('en-US');
const iso = (ms: number | null) => (ms ? new Date(ms).toISOString() : '');
const mapLink = (lat: number | null, lon: number | null) =>
  lat != null && lon != null ? `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(4)},${lon.toFixed(4)}` : '';

function goesTo(to: string): string {
  const href = to.startsWith('/') ? `${SITE}${to}` : to;
  return `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(destLabel(to))}</a>`;
}

/** The "where should it send people" picker: the usual pages, or Other. */
function destPicker(current: string): string {
  const known = DESTS.some((d) => d.to === current);
  return `<div class="f"><span class="l">Where should it send people?</span>
    <div class="choice stack">${DESTS.map((d) => `<label><input type="radio" name="dest" value="${esc(d.to)}"${current === d.to ? ' checked' : ''}> ${esc(d.label)}${d.hint ? ` <span class="hint inline">${esc(d.hint)}</span>` : ''}</label>`).join('')}
      <label><input type="radio" name="dest" value="other"${!known && current ? ' checked' : ''}> Other page or link</label></div>
    <input type="text" name="dest_other" maxlength="300" value="${known ? '' : esc(current)}" placeholder="/faq or https://..." aria-label="Other page or link" style="margin-top:8px">
  </div>`;
}

export function qrListBody(codes: QrCode[], totals: Totals, v: Record<string, string> = {}, error?: string): string {
  const known = new Set(codes.map((c) => c.slug));
  const strays = [...totals.entries()].filter(([slug]) => !known.has(slug));
  const allScans = codes.reduce((a, c) => a + (totals.get(c.slug)?.total ?? 0), 0);
  const week = codes.reduce((a, c) => a + (totals.get(c.slug)?.week ?? 0), 0);
  return `
<div class="head"><div><p class="eyebrow">Signs and flyers</p><h1>QR Signs</h1>
  <p class="sub">Give every sign its own code. Each scan is counted with the town the phone was in. You can change where a code sends people any time without reprinting the sign.</p></div></div>

<div class="tiles">
  <div class="tile ${codes.length ? 'blue' : 'zero'}">${icon('qr', 26)}<div class="n">${codes.length}</div><div class="l">Codes</div></div>
  <div class="tile ${allScans ? 'green' : 'zero'}">${icon('chart', 26)}<div class="n">${n(allScans)}</div><div class="l">Scans, all time</div></div>
  <div class="tile ${week ? 'green' : 'zero'}">${icon('clock', 26)}<div class="n">${n(week)}</div><div class="l">Scans this week</div></div>
  <a class="tile red" href="#new">${icon('plus', 26)}<div class="n">+</div><div class="l">Make a new code</div></a>
</div>

<div class="card">
  <h2>${icon('qr')} Your codes</h2>
  ${codes.length ? `<ul class="list">${codes.map((c) => {
    const t = totals.get(c.slug);
    return `<li><a class="row" href="/qr/${c.slug}">
      <span class="qrthumb">${qrSvg(scanUrl(c.slug), 64)}</span>
      <span class="main"><span class="t">${esc(c.label)}</span>${c.disabled ? ' ' + chip('Turned off', 'gray') : ''}
        <span class="s" style="display:block">${c.placed ? `${esc(c.placed)} · ` : ''}Goes to ${esc(destLabel(c.dest))}</span>
        <span class="s" style="display:block">${t?.last ? `Last scan ${ago(iso(t.last))}` : 'Not scanned yet'}</span></span>
      <span class="qrnum"><b>${n(t?.total ?? 0)}</b><span>scans</span>${t?.week ? `<span class="wk">${n(t.week)} this week</span>` : ''}</span>
      <span class="go">${icon('next')}</span></a></li>`;
  }).join('')}</ul>` : `<p class="empty">No codes yet. Make the first one below.</p>`}
  ${strays.length ? `<p class="hint">Scanned, but no code by that name exists (a typo on a sign?): ${strays.map(([s, t]) => `${esc(s)} (${t.total})`).join(', ')}. Those people landed on the home page.</p>` : ''}
</div>

<div class="card" id="new">
  <h2>${icon('plus')} Make a new code</h2>
  ${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}
  <form method="post" action="/qr">
    <div class="f"><label class="l" for="label">What's the sign for?</label>
      <input type="text" id="label" name="label" maxlength="80" required value="${esc(v.label ?? '')}" placeholder="Feed store sign, Salado">
      <p class="hint">Use one code per sign location, so you can tell which store is working.</p></div>
    <div class="f"><label class="l" for="placed">Where is it hanging? <span class="hint inline">(optional, only you see this)</span></label>
      <input type="text" id="placed" name="placed" maxlength="120" value="${esc(v.placed ?? '')}" placeholder="Store name, by the register"></div>
    ${destPicker(v.dest ?? '/hog-trap-request')}
    <details class="more"><summary>Name in the link (optional)</summary>
      <div class="f"><input type="text" name="slug" maxlength="31" value="${esc(v.slug ?? '')}" placeholder="salado-feed" aria-label="Name in the link">
      <p class="hint">Lowercase letters, numbers and dashes. The sign will read redcreekoutdoors.com/q/<b>salado-feed</b>. Left blank, it's made from the name above.</p></div>
    </details>
    <button class="btn red" type="submit">${icon('qr')} Make the code</button>
  </form>
</div>`;
}

export function qrOneBody(c: QrCode, st: Stats, error?: string): string {
  const url = scanUrl(c.slug);
  const maxDay = Math.max(1, ...st.days.map((d) => d.n));
  return `
<a class="backlink" href="/qr">${icon('back', 18)} All QR signs</a>
<div class="head"><div><p class="eyebrow">QR sign</p><h1>${esc(c.label)} ${c.disabled ? chip('Turned off', 'gray') : ''}</h1>
  <p class="sub">${c.placed ? `Hangs at ${esc(c.placed)}. ` : ''}Sends people to ${goesTo(c.dest)}.</p></div></div>

<div class="grid2">
  <div class="card">
    <h2>${icon('qr')} The code</h2>
    <div class="qrbig">${qrSvg(url, 300)}</div>
    <div class="btns full" style="margin-top:12px">
      <a class="btn red" href="/qr/${c.slug}.png" download="red-creek-qr-${c.slug}.png">Download picture (PNG)</a>
      <a class="btn" href="/qr/${c.slug}.svg" download="red-creek-qr-${c.slug}.svg">Download for print (SVG)</a>
      <button class="btn ghost" type="button" data-copy="${esc(url)}">Copy the link</button>
    </div>
    <p class="hint" style="margin-top:10px">The PNG drops into Adobe Express, Canva or a text. Send the SVG to a print shop; it stays sharp at any size. Keep the white border around the code, scanners need it. Rule of thumb: an inch of code for every 10 inches of reading distance, so a 3 inch code reads from about 2½ feet. Scan it with your phone before you print.</p>
    <p class="hint">Link inside the code: <span class="mono">${esc(url)}</span></p>
  </div>

  <div>
    <div class="tiles two-up">
      <div class="tile ${st.total ? 'green' : 'zero'}"><div class="n">${n(st.total)}</div><div class="l">Scans, all time</div></div>
      <div class="tile ${st.week ? 'green' : 'zero'}"><div class="n">${n(st.week)}</div><div class="l">Last 7 days</div></div>
      <div class="tile ${st.month ? 'blue' : 'zero'}"><div class="n">${n(st.month)}</div><div class="l">Last 30 days</div></div>
      <div class="tile ${st.leads.length ? 'red' : 'zero'}"><div class="n">${n(st.leads.length)}</div><div class="l">Leads from this sign</div></div>
    </div>
    <div class="card">
      <h2>${icon('clock')} Scans</h2>
      ${st.last ? `<p>Last scan <b>${ago(iso(st.last))}</b> (${esc(fmtWhen(iso(st.last)))}). First scan ${esc(fmtWhen(iso(st.first)))}.</p>` : `<p class="empty">No scans yet. A scan shows up here within a minute.</p>`}
      ${st.devices.length ? `<p class="sub">${st.devices.map((d) => `${esc(d.device)}: ${n(d.n)}`).join(' · ')}</p>` : ''}
      ${st.bots ? `<p class="hint">${n(st.bots)} automated hit${st.bots === 1 ? '' : 's'} (link checkers, crawlers) left out of these counts.</p>` : ''}
    </div>
    ${st.leads.length ? `<div class="card"><h2>${icon('inbox')} Leads from this sign</h2><ul class="list">${st.leads.map((l) => `<li><a class="row" href="/lead/${encodeURIComponent(l.id)}"><span class="main"><span class="t">${esc(l.name)}</span><span class="s" style="display:block">${esc(fmtWhen(l.created_at))}</span></span><span class="go">${icon('next')}</span></a></li>`).join('')}</ul>
      <p class="hint">Website requests from people whose visit started with a scan of this code.</p></div>` : ''}
  </div>
</div>

${st.total ? `
<div class="grid2">
  <div class="card">
    <h2>${icon('target')} Where it's been scanned</h2>
    <ul class="list">${st.places.map((p) => {
      const m = mapLink(p.lat, p.lon);
      return `<li class="row"><span class="main"><span class="t">${esc(p.place)}</span></span><b class="big">${n(p.n)}</b>${m ? `<a class="btn ghost small" href="${m}" target="_blank" rel="noopener">Map</a>` : ''}</li>`;
    }).join('')}</ul>
    <p class="hint">Location comes from the phone's cell network. It's usually the right town, sometimes the carrier's hub a county over. It's never an exact address.</p>
  </div>
  <div class="card">
    <h2>${icon('calendar')} Last 30 days</h2>
    ${st.days.length ? `<ul class="bars">${st.days.map((d) => `<li><span>${esc(new Date(`${d.day}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }))}</span><span class="bar" style="--w:${Math.round((100 * d.n) / maxDay)}%"></span><b>${n(d.n)}</b></li>`).join('')}</ul>` : `<p class="empty">No scans in the last 30 days.</p>`}
  </div>
</div>

<div class="card">
  <h2>${icon('clock')} Recent scans</h2>
  <ul class="list">${st.recent.map((r) => {
    const m = mapLink(r.lat, r.lon);
    return `<li class="row"><span class="main"><span class="t">${esc([r.city, r.region].filter(Boolean).join(', ') || 'Unknown place')}</span>
      <span class="s" style="display:block">${esc(fmtWhen(iso(r.ts)))} · ${esc(r.device ?? '')}${r.org ? ` · ${esc(r.org)}` : ''}</span></span>${m ? `<a class="btn ghost small" href="${m}" target="_blank" rel="noopener">Map</a>` : ''}</li>`;
  }).join('')}</ul>
</div>` : ''}

<div class="card" id="edit">
  <h2>${icon('edit')} Change it</h2>
  ${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}
  <form method="post" action="/qr/${c.slug}">
    <div class="f"><label class="l" for="label">What's the sign for?</label><input type="text" id="label" name="label" maxlength="80" required value="${esc(c.label)}"></div>
    <div class="f"><label class="l" for="placed">Where is it hanging?</label><input type="text" id="placed" name="placed" maxlength="120" value="${esc(c.placed ?? '')}"></div>
    ${destPicker(c.dest)}
    <p class="hint">Changing where it sends people changes it for every sign with this code, right away. The picture stays the same.</p>
    <div class="choice" style="margin:12px 0"><label><input type="checkbox" name="off" value="1"${c.disabled ? ' checked' : ''}> Turn this code off (scans still count, people land on the home page)</label></div>
    <button class="btn" type="submit">Save</button>
  </form>
  <p class="hint" style="margin-top:12px">Made ${esc(fmtWhen(c.created_at))} by ${esc(c.created_by)}${c.updated_at ? `. Last changed ${esc(fmtWhen(c.updated_at))} by ${esc(c.updated_by ?? '')}` : ''}. Codes can't be deleted, because a sign with this code may still be hanging somewhere.</p>
</div>`;
}

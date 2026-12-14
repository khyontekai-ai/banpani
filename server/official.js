// Official hazard signals so the map is never empty when a disaster hits. Source: GDACS
// (Global Disaster Alert and Coordination System, UN/EC) - a free multi-hazard GeoJSON of
// current events. We keep only Orange/Red (significant) alerts and map each to a family.
// Community reports then enrich a signal that is already on the map.
const GDACS = 'https://www.gdacs.org/gdacsapi/api/events/geteventlist/MAP';
const TYPE_FAM = { EQ: 'geo', TC: 'storm', FL: 'water', VO: 'geo', WF: 'fire', DR: 'climate', TS: 'water' };

// One shared copy of the GDACS feed for both the alert markers and the cyclone layer.
// A visitor never waits on GDACS: we answer from the copy we have and refresh it in the background
// every 30 minutes (5 minutes after a failed attempt). Only the very first request after a restart
// waits, and at most 1.5 seconds.
const FRESH_MS = 30 * 60e3, RETRY_MS = 5 * 60e3;
let feed = { at: 0, gj: null }, inflight = null;
function fetchFeed() {
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const r = await fetch(GDACS, { headers: { 'user-agent': 'Banpani/1.0 (https://banpani.org)' }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error('GDACS ' + r.status);
      feed = { at: Date.now(), gj: await r.json() };
    } catch {
      feed = { at: Date.now() - FRESH_MS + RETRY_MS, gj: feed.gj };   // keep the last good copy, retry soon
    } finally { inflight = null; }
  })();
  return inflight;
}
async function getFeed() {
  if (!feed.gj) {
    if (!inflight && Date.now() - feed.at > RETRY_MS) fetchFeed();
    if (inflight) await Promise.race([inflight, new Promise(res => setTimeout(res, 1500))]);
    return feed.gj;
  }
  if (Date.now() - feed.at > FRESH_MS) fetchFeed();
  return feed.gj;
}
export function warmOfficial() { fetchFeed(); setInterval(fetchFeed, FRESH_MS).unref?.(); }

let evMemo = { gj: null, items: [] };
export async function officialEvents() {
  const gj = await getFeed();
  if (!gj) return [];
  if (evMemo.gj === gj) return evMemo.items;
  const rank = { orange: 1, red: 2 }, byId = new Map();     // one marker per event (GDACS lists many episodes)
  for (const f of gj.features || []) {
    const p = f.properties || {}, c = (f.geometry || {}).coordinates || [];
    const fam = TYPE_FAM[p.eventtype];
    const level = String(p.alertlevel || '').toLowerCase();
    if (!fam || c.length < 2 || !rank[level]) continue;
    const id = (p.eventtype || '') + (p.eventid || (c[0] + ',' + c[1]));
    const prev = byId.get(id);
    if (prev && rank[prev.level] >= rank[level]) continue;   // keep the most-severe episode
    byId.set(id, {
      source: 'GDACS', family: fam, level, lat: c[1], lng: c[0],
      title: ((p.name || p.eventname || ('Event in ' + (p.country || 'unknown'))).replace(/,\s*,.*$/, '').slice(0, 64)).replace(/[,\s]+$/, ''),
      country: p.country || '', date: p.todate || p.fromdate || '',
      url: 'https://www.gdacs.org/report.aspx?eventid=' + (p.eventid || '') + '&eventtype=' + p.eventtype,
    });
  }
  evMemo = { gj, items: [...byId.values()] };
  return evMemo.items;
}

// Tropical cyclones for the cyclone layer: every current storm with its position, max sustained
// wind, and the path made of all the positions GDACS lists for it.
let tcMemo = { gj: null, items: [] };
export async function tropicalCyclones() {
  const gj = await getFeed();
  if (!gj) return [];
  if (tcMemo.gj === gj) return tcMemo.items;
  const byId = new Map(), tracks = new Map();
  for (const f of gj.features || []) {
    const p = f.properties || {}, c = (f.geometry || {}).coordinates || [];
    if (p.eventtype !== 'TC' || c.length < 2) continue;
    const id = String(p.eventid || (c[0] + ',' + c[1]));
    const wind = p.severitydata && p.severitydata.severity != null ? Math.round(Number(p.severitydata.severity)) : null;
    const isCur = String(p.iscurrent) === 'true';
    const item = {
      name: String(p.name || p.eventname || 'Tropical cyclone').replace(/[,\s]+$/, '').slice(0, 64),
      level: String(p.alertlevel || '').toLowerCase(), lat: c[1], lng: c[0], wind, current: isCur,
      country: p.country || '', date: p.todate || p.fromdate || '',
      url: 'https://www.gdacs.org/report.aspx?eventid=' + (p.eventid || '') + '&eventtype=TC',
    };
    const tr = tracks.get(id) || []; tr.push({ lat: c[1], lng: c[0], date: item.date }); tracks.set(id, tr);
    const prev = byId.get(id);
    if (!prev || isCur || (!prev.current && (wind || 0) > (prev.wind || 0))) byId.set(id, item);   // prefer the current / strongest episode
  }
  const items = [...byId.entries()].map(([id, it]) => {
    const seen = new Set();
    const track = (tracks.get(id) || [])
      .filter(p => { const k = p.lat.toFixed(2) + ',' + p.lng.toFixed(2); if (seen.has(k)) return false; seen.add(k); return true; })
      .sort((a, b) => String(a.date).localeCompare(String(b.date)))
      .map(p => [p.lat, p.lng]);
    return Object.assign({}, it, { track: track.length > 1 ? track : [] });
  });
  tcMemo = { gj, items };
  return items;
}

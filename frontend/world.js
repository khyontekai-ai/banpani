/* Banpani world map (beta). One global map, everything is data, coloured by disaster
   family, filterable + searchable + reportable-from-anywhere. Reads/writes the same
   public API as the relief map. Standalone from app.js so it can never affect Assam. */
const C = window.BANPANI;
const $ = id => document.getElementById(id);
const FAM = C.DISASTERS;
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function deviceId() { let d = localStorage.getItem('banpani.device'); if (!d) { d = 'd-' + Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem('banpani.device', d); } return d; }

const S = C.saved;              // client-side saved-events store
const evBySlug = {};            // slug -> minimal event, so a saved bookmark can be rebuilt from a popup

// which family a disaster_type belongs to (accepts a family key directly, else looks it up)
function familyOf(type) { type = type || 'flood'; if (FAM[type]) return type; for (const k in FAM) if (FAM[k].types.includes(type)) return k; return 'water'; }

let toastT; function toast(m) { const t = $('wtoast'); t.textContent = m; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }

// India-focused front door. The world is visible but greyed out; India is big and FIXED (unzoomable),
// filling the view on both mobile and desktop. Tapping a dot opens that response's own zoomable map.
// Zoomable, but leashed to India: minZoom keeps India filling the view, maxBounds stops it drifting off
// the country. This lets people search a town, zoom in, and drop a precise pin - while staying India-only.
// Layer keys: while a live layer is on, a small key explains its colours and says plainly when
// there is nothing to show, so an empty layer never looks broken.
const KEYS = {};
const DRY_SEASON = (m => m >= 10 || m <= 4)(new Date().getMonth());   // Nov-May: much of India is normally dry
function setKey(id, def) { if (def) KEYS[id] = def; else delete KEYS[id]; drawKeys(); }
function drawKeys() {
  const box = document.getElementById('wlkey'); if (!box) return;
  const ids = Object.keys(KEYS);
  box.hidden = !ids.length;
  box.innerHTML = ids.map(id => { const k = KEYS[id];
    return `<div class="wk"><div class="wk-t">${esc(k.title)}<button type="button" data-off="${id}" aria-label="Turn off ${esc(k.title)}">✕</button></div>`
      + (k.items && k.items.length ? '<div class="wk-rs">' + k.items.map(([c, l, ring]) => `<span class="wk-r"><i style="${ring ? 'border:2px solid ' + c : 'background:' + c}"></i>${esc(l)}</span>`).join('') + '</div>' : '')
      + (k.msg ? `<div class="wk-m${k.empty ? ' wk-none' : ''}">${esc(k.msg)}</div>` : '') + '</div>'; }).join('');
}
document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('#wlkey [data-off]'); if (!b) return;
  const f = { rain: 'toggleRain', heat: 'toggleHeat', risk: 'toggleFloodRisk', drought: 'toggleDrought', quake: 'toggleQuakes', aqi: 'toggleAQI', storm: 'toggleStorm', slide: 'toggleLandslide', cyclone: 'toggleCyclones' }[b.dataset.off];
  if (f && window[f]) window[f](); });

const map = L.map('wmap', { zoomControl: true, attributionControl: false, zoomSnap: 0.25,
  minZoom: 4, maxZoom: 16, maxBounds: L.latLngBounds([[6.0, 67.0], [37.6, 98.0]]).pad(0.1), maxBoundsViscosity: 1.0 });
const FIT_INDIA = [[6.6, 68.0], [35.6, 97.4]];
function fitIndia() { map.fitBounds(FIT_INDIA, { padding: [10, 10] }); }
fitIndia();
window.addEventListener('resize', () => { clearTimeout(window._wfit); window._wfit = setTimeout(() => map.invalidateSize(), 150); });
if (window.attachFullscreen) window.attachFullscreen(document.getElementById('wexpandBtn'), document.documentElement, map);   // full-screen the India map
C.addBasemap(map);   // Esri topo (light) / dark gray (dark), free, no key; falls back to OSM if it ever fails
// Spotlight India: grey out everything OUTSIDE India (a big rectangle with India cut out as a hole),
// so it reads as "India is in scope, the rest is out of scope". File coords are [lng,lat].
// Light theme: a white veil over the neighbours so India's colours stand out. Dark theme: a dark veil.
// India gets a blue outline with a soft glow, so the country reads clearly at a glance.
const MASK = { light: { fill: '#ffffff', op: 0.62, line: '#1d4ed8', glow: '#60a5fa' }, dark: { fill: '#05080d', op: 0.55, line: '#60a5fa', glow: '#2563eb' } };
let maskPoly = null, edgeLines = [];
function paintMask() {
  const m = MASK[C.theme()];
  if (maskPoly) maskPoly.setStyle({ fillColor: m.fill, fillOpacity: m.op });
  edgeLines.forEach(([glow, line]) => { glow.setStyle({ color: m.glow }); line.setStyle({ color: m.line }); });
}
fetch('data/india-outline.json').then(r => r.json()).then(rings => {
  const outer = [[-40, 30], [-40, 140], [60, 140], [60, 30]];              // [lat,lng] rect over the whole view
  const holes = rings.map(r => r.map(p => [p[1], p[0]]));                  // India rings, swapped to [lat,lng]
  maskPoly = L.polygon([outer, ...holes], { stroke: false, fill: true, interactive: false }).addTo(map);
  edgeLines = holes.map(h => [
    L.polyline(h, { weight: 7, opacity: 0.25, interactive: false, lineJoin: 'round' }).addTo(map),
    L.polyline(h, { weight: 1.6, opacity: 0.9, interactive: false, lineJoin: 'round' }).addTo(map)]);
  paintMask();
}).catch(() => {});
document.addEventListener('banpani:theme', paintMask);

const active = new Set(Object.keys(FAM));   // all families visible by default
const pins = [];                            // { marker, family }
const group = L.layerGroup().addTo(map);

// Live rain radar (RainViewer, free, no key): where it is raining hard right now = danger forming.
let rainLayer = null;
window.toggleRain = async function () {
  const btn = $('wrainBtn');
  if (rainLayer) { map.removeLayer(rainLayer); rainLayer = null; if (btn) btn.classList.remove('on'); setKey('rain'); return false; }
  try {
    const j = await (await fetch('https://api.rainviewer.com/public/weather-maps.json')).json();
    const past = (j.radar && j.radar.past) || [];
    const f = past[past.length - 1];
    if (!f) { toast('Rain data unavailable'); return false; }
    // Scheme 4 is bolder than the old pale blue, and the light map needs more opacity to show it.
    rainLayer = L.tileLayer(j.host + f.path + '/256/{z}/{x}/{y}/4/1_1.png', { opacity: rainOpacity(), zIndex: 350, attribution: 'Rain radar © RainViewer' }).addTo(map);
    if (btn) btn.classList.add('on');
    const RAIN_ITEMS = [['#7fd4ff', 'Light rain'], ['#1e88e5', 'Moderate rain'], ['#f9a825', 'Heavy rain'], ['#d32f2f', 'Very heavy rain']];
    setKey('rain', { title: 'Rain radar', items: RAIN_ITEMS, msg: 'Checking rain over India…' });
    rainNow().then(n => { if (!rainLayer) return;
      setKey('rain', { title: 'Rain radar', items: RAIN_ITEMS, empty: n === 0,
        msg: n == null ? 'Radar from RainViewer, updated every 10 minutes.' : n === 0 ? 'No rain over India right now.' : `Raining now at ${n} of ${HEAT_CITIES.length} major cities.` }); });
  } catch { toast('Could not load rain radar'); }
  return false;
};

const rainOpacity = () => (document.documentElement.dataset.theme === 'light' ? 0.9 : 0.7);
document.addEventListener('banpani:theme', () => { if (rainLayer) rainLayer.setOpacity(rainOpacity()); });
// A quick ground check so the key can say "no rain" instead of leaving an empty-looking map.
async function rainNow() {
  try {
    const lats = HEAT_CITIES.map(c => c.lat).join(','), lngs = HEAT_CITIES.map(c => c.lng).join(',');
    const d = await (await fetch('https://api.open-meteo.com/v1/forecast?latitude=' + lats + '&longitude=' + lngs + '&current=precipitation', { signal: AbortSignal.timeout(6000) })).json();
    return (Array.isArray(d) ? d : [d]).filter(x => x && x.current && x.current.precipitation > 0).length;
  } catch { return null; }
}

// Live heatwave alerts: today's forecast max temperature for major Indian cities (Open-Meteo, free, no key).
// Cities at 40C+ glow orange->red, so the gateway map shows where India is baking right now.
let heatLayer = null;
const HEAT_CITIES = [
  { n: 'Delhi', lat: 28.61, lng: 77.21 }, { n: 'Mumbai', lat: 19.07, lng: 72.87 }, { n: 'Kolkata', lat: 22.57, lng: 88.36 },
  { n: 'Chennai', lat: 13.08, lng: 80.27 }, { n: 'Bengaluru', lat: 12.97, lng: 77.59 }, { n: 'Hyderabad', lat: 17.38, lng: 78.48 },
  { n: 'Ahmedabad', lat: 23.02, lng: 72.57 }, { n: 'Pune', lat: 18.52, lng: 73.85 }, { n: 'Jaipur', lat: 26.91, lng: 75.79 },
  { n: 'Lucknow', lat: 26.85, lng: 80.95 }, { n: 'Kanpur', lat: 26.45, lng: 80.33 }, { n: 'Nagpur', lat: 21.15, lng: 79.09 },
  { n: 'Patna', lat: 25.59, lng: 85.14 }, { n: 'Indore', lat: 22.72, lng: 75.86 }, { n: 'Bhopal', lat: 23.26, lng: 77.41 },
  { n: 'Prayagraj', lat: 25.44, lng: 81.85 }, { n: 'Agra', lat: 27.18, lng: 78.01 }, { n: 'Varanasi', lat: 25.32, lng: 82.97 },
  { n: 'Ranchi', lat: 23.34, lng: 85.31 }, { n: 'Raipur', lat: 21.25, lng: 81.63 }, { n: 'Guwahati', lat: 26.14, lng: 91.74 },
  { n: 'Bhubaneswar', lat: 20.30, lng: 85.82 }, { n: 'Visakhapatnam', lat: 17.69, lng: 83.22 }, { n: 'Vijayawada', lat: 16.51, lng: 80.65 },
  { n: 'Coimbatore', lat: 11.02, lng: 76.96 }, { n: 'Madurai', lat: 9.93, lng: 78.12 }, { n: 'Kochi', lat: 9.93, lng: 76.27 },
  { n: 'Amritsar', lat: 31.63, lng: 74.87 }, { n: 'Ludhiana', lat: 30.90, lng: 75.86 }, { n: 'Jodhpur', lat: 26.24, lng: 73.02 },
  { n: 'Bikaner', lat: 28.02, lng: 73.31 }, { n: 'Gwalior', lat: 26.22, lng: 78.18 }, { n: 'Jabalpur', lat: 23.18, lng: 79.99 },
  { n: 'Surat', lat: 21.17, lng: 72.83 }, { n: 'Nashik', lat: 19.99, lng: 73.79 }, { n: 'Srinagar', lat: 34.08, lng: 74.80 },
];
window.toggleHeat = async function () {
  const btn = $('wheatBtn');
  if (heatLayer) { map.removeLayer(heatLayer); heatLayer = null; if (btn) btn.classList.remove('on'); setKey('heat'); return false; }
  try {
    const lats = HEAT_CITIES.map(c => c.lat).join(','), lngs = HEAT_CITIES.map(c => c.lng).join(',');
    const data = await (await fetch('https://api.open-meteo.com/v1/forecast?latitude=' + lats + '&longitude=' + lngs + '&daily=temperature_2m_max&forecast_days=1&timezone=auto')).json();
    const arr = Array.isArray(data) ? data : [data];
    heatLayer = L.layerGroup();
    let hot = 0, hottest = null;
    arr.forEach((d, i) => {
      const c = HEAT_CITIES[i]; if (!c) return;
      const t = d && d.daily && d.daily.temperature_2m_max && d.daily.temperature_2m_max[0];
      if (t == null) return;
      if (!hottest || t > hottest.t) hottest = { n: c.n, t };
      if (t < 37) return;   // below "hot" - don't clutter the map (most of India in the monsoon)
      if (t >= 40) hot++;
      const color = t >= 45 ? '#c81e1e' : t >= 42 ? '#f5551d' : t >= 40 ? '#f59e0b' : '#eab308';
      const level = t >= 45 ? 'Severe heatwave' : t >= 42 ? 'Heatwave' : t >= 40 ? 'Heatwave level' : 'Hot';
      L.circleMarker([c.lat, c.lng], { radius: 7 + Math.min(10, t - 37), weight: 1, color: '#0b0f14', fillColor: color, fillOpacity: .5 })
        .bindPopup(`<b>${esc(c.n)}</b><br><b style="color:${color};font-size:15px">${Math.round(t)}°C</b> forecast today<br><span style="color:${color};font-weight:700">${level}</span><br><small>Source: Open-Meteo · official: IMD. Heatwave = 40°C+ in the plains.</small>`)
        .addTo(heatLayer);
    });
    heatLayer.addTo(map);
    if (btn) btn.classList.add('on');
    setKey('heat', { title: 'Heatwave (today’s max)', items: [['#eab308', '37–39°C hot'], ['#f59e0b', '40–41°C heatwave level'], ['#f5551d', '42–44°C heatwave'], ['#c81e1e', '45°C+ severe']],
      empty: !hot, msg: hot ? `${hot} city(s) at 40°C or more today.` : hottest ? `No heatwave today. Hottest: ${hottest.n}, ${Math.round(hottest.t)}°C.` : 'Could not read temperatures right now.' });
  } catch { toast('Could not load heat data'); }
  return false;
};

// Live flood-risk on India's rivers: reads the server's auto GloFAS feed (/api/live?region=india) and
// plots the reaches at high/medium modelled risk. Same engine as the Assam and Bangladesh gauges.
let riskLayer = null;
window.toggleFloodRisk = async function () {
  const btn = $('wriskBtn');
  if (riskLayer) { map.removeLayer(riskLayer); riskLayer = null; if (btn) btn.classList.remove('on'); setKey('risk'); return false; }
  try {
    const j = await (await fetch((C.API || '') + '/api/live?region=india')).json();
    if (j && j.warming) { toast('Flood-risk feed is still warming up - try again in a minute'); return false; }
    const gauges = (j && j.gauges) || [];
    riskLayer = L.layerGroup();
    let n = 0;
    const num = x => (x != null ? Number(x).toLocaleString('en-IN') : 'n/a');
    gauges.forEach(g => {
      if (g.risk !== 'high' && g.risk !== 'medium') return;
      n++;
      const color = g.risk === 'high' ? '#e11d1d' : '#f59e0b';
      const arrow = g.trend === 'rising' ? '↑ rising' : g.trend === 'falling' ? '↓ falling' : '→ steady';
      const risingWarn = g.trend === 'rising' && g.peak != null && g.discharge != null && g.peak > g.discharge * 1.1
        ? `<br>⚠️ Still rising - modelled to peak near <b>${num(g.peak)} m³/s</b> within 7 days` : '';
      const popup = `<b>🌊 ${esc(g.station || g.river || 'River')}</b>`
        + `<br><b style="color:${color};text-transform:capitalize">${esc(g.risk)} flood risk</b> · ${esc(arrow)}`
        + `<br>Flow now: <b>${num(g.discharge)} m³/s</b> <small>(${g.pct}th percentile of the last 90 days)</small>`
        + risingWarn
        + `<br>Rain next 3 days: <b>${g.rain3} mm</b>`
        + `<br><a href="tel:112" style="color:${color};font-weight:700">Emergency 112</a> · <a href="tel:1078">Disaster 1078</a>`
        + `<br><small>Auto-updated ${esc(j.updated || '')} · GloFAS river model. A flood-RISK estimate, not an official count.</small>`;
      L.circleMarker([g.lat, g.lng], { radius: g.risk === 'high' ? 10 : 8, weight: 2, color, fillColor: color, fillOpacity: .3 })
        .bindPopup(popup).addTo(riskLayer);
    });
    riskLayer.addTo(map);
    if (btn) btn.classList.add('on');
    setKey('risk', { title: 'River flood risk', items: [['#e11d1d', 'High risk', 1], ['#f59e0b', 'Medium risk', 1]],
      empty: !n, msg: n ? `${n} river reach(es) at elevated risk. A model estimate, not an official warning.` : 'No river at elevated risk right now.' });
  } catch { toast('Could not load flood-risk data'); }
  return false;
};

// Live drought stress: approximate dryness (soil moisture + last-14-day rain) for India's drought-prone
// belts, from Open-Meteo. Labelled as an estimate, not an official IMD drought declaration.
let droughtLayer = null;
const DROUGHT_POINTS = [
  { n: 'Aurangabad', lat: 19.88, lng: 75.34 }, { n: 'Beed', lat: 18.99, lng: 75.76 }, { n: 'Latur', lat: 18.40, lng: 76.58 },
  { n: 'Osmanabad', lat: 18.19, lng: 76.04 }, { n: 'Amravati', lat: 20.93, lng: 77.75 }, { n: 'Yavatmal', lat: 20.39, lng: 78.13 },
  { n: 'Kalaburagi', lat: 17.33, lng: 76.83 }, { n: 'Vijayapura', lat: 16.83, lng: 75.71 }, { n: 'Ballari', lat: 15.14, lng: 76.92 },
  { n: 'Raichur', lat: 16.20, lng: 77.36 }, { n: 'Anantapur', lat: 14.68, lng: 77.60 }, { n: 'Kurnool', lat: 15.83, lng: 78.04 },
  { n: 'Kadapa', lat: 14.47, lng: 78.82 }, { n: 'Mahbubnagar', lat: 16.74, lng: 78.00 }, { n: 'Nalgonda', lat: 17.05, lng: 79.27 },
  { n: 'Jhansi', lat: 25.45, lng: 78.57 }, { n: 'Banda', lat: 25.48, lng: 80.34 }, { n: 'Chhatarpur', lat: 24.92, lng: 79.59 },
  { n: 'Tikamgarh', lat: 24.74, lng: 78.83 }, { n: 'Bhawanipatna', lat: 19.91, lng: 83.16 }, { n: 'Bolangir', lat: 20.71, lng: 83.48 },
  { n: 'Rajkot', lat: 22.30, lng: 70.80 }, { n: 'Bhuj', lat: 23.25, lng: 69.67 }, { n: 'Jamnagar', lat: 22.47, lng: 70.06 },
  { n: 'Barmer', lat: 25.75, lng: 71.39 }, { n: 'Jaisalmer', lat: 26.92, lng: 70.92 }, { n: 'Bikaner', lat: 28.02, lng: 73.31 },
  { n: 'Nagaur', lat: 27.20, lng: 73.73 }, { n: 'Ramanathapuram', lat: 9.37, lng: 78.83 }, { n: 'Thoothukudi', lat: 8.76, lng: 78.13 },
];
window.toggleDrought = async function () {
  const btn = $('wdroughtBtn');
  if (droughtLayer) { map.removeLayer(droughtLayer); droughtLayer = null; if (btn) btn.classList.remove('on'); setKey('drought'); return false; }
  try {
    const lats = DROUGHT_POINTS.map(c => c.lat).join(','), lngs = DROUGHT_POINTS.map(c => c.lng).join(',');
    const data = await (await fetch('https://api.open-meteo.com/v1/forecast?latitude=' + lats + '&longitude=' + lngs + '&hourly=soil_moisture_0_to_7cm,soil_moisture_7_to_28cm&daily=precipitation_sum&past_days=14&forecast_days=1&timezone=auto')).json();
    const arr = Array.isArray(data) ? data : [data];
    const avgTail = (a, k) => { if (!a) return null; const v = a.filter(x => x != null); if (!v.length) return null; const s = v.slice(-k); return s.reduce((x, y) => x + y, 0) / s.length; };
    droughtLayer = L.layerGroup();
    let dry = 0;
    arr.forEach((d, i) => {
      const c = DROUGHT_POINTS[i]; if (!c || !d) return;
      const h = d.hourly || {};
      const sm07 = avgTail(h.soil_moisture_0_to_7cm, 24), sm728 = avgTail(h.soil_moisture_7_to_28cm, 24);
      const sm = sm07 != null && sm728 != null ? (sm07 + sm728) / 2 : (sm07 != null ? sm07 : sm728);
      if (sm == null) return;
      const rain14 = d.daily && d.daily.precipitation_sum ? d.daily.precipitation_sum.reduce((a, b) => a + (b || 0), 0) : 0;
      let level = null, color = null;
      if (sm < 0.09 && rain14 < 12) { level = 'Very dry'; color = '#8a4b1a'; }
      else if (sm < 0.15 && rain14 < 35) { level = 'Dry soil, little rain'; color = '#c98a3a'; }
      if (!level) return;
      dry++;
      L.circleMarker([c.lat, c.lng], { radius: level === 'Very dry' ? 9 : 7, weight: 1, color: '#0b0f14', fillColor: color, fillOpacity: .5 })
        .bindPopup(`<b>${esc(c.n)}</b><br><span style="color:${color};font-weight:700">${level}</span>${DRY_SEASON ? '<br><small>Dry season: dry soil is usual now.</small>' : ''}<br>Soil moisture ~${Math.round(sm * 100)}% · ${Math.round(rain14)}mm rain in 14 days<br><small>Approximate (soil moisture + rainfall, Open-Meteo) · official: IMD</small>`)
        .addTo(droughtLayer);
    });
    droughtLayer.addTo(map);
    if (btn) btn.classList.add('on');
    setKey('drought', { title: 'Dry conditions (estimate)', items: [['#c98a3a', 'Dry soil, little rain'], ['#8a4b1a', 'Very dry']],
      empty: !dry, msg: !dry ? 'No unusually dry areas right now.'
        : DRY_SEASON ? `${dry} area(s) dry. It is the dry season, so this is mostly normal. Not an official drought declaration.`
          : `${dry} area(s) dry during the rainy season: worth watching. Official declarations come from IMD and state governments.` });
  } catch { toast('Could not load drought data'); }
  return false;
};

// Live earthquakes: USGS feed of M2.5+ quakes in the last 7 days, filtered to India and its neighbouring
// seismic zones (Himalaya, Hindu Kush, Andaman). Shows where the ground has actually moved, in near-real-time.
let quakeLayer = null;
window.toggleQuakes = async function () {
  const btn = $('wquakeBtn');
  if (quakeLayer) { map.removeLayer(quakeLayer); quakeLayer = null; if (btn) btn.classList.remove('on'); setKey('quake'); return false; }
  try {
    const j = await (await fetch('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_week.geojson')).json();
    const feats = (j && j.features) || [];
    quakeLayer = L.layerGroup();
    let n = 0, biggest = 0;
    feats.forEach(f => {
      const c = f.geometry && f.geometry.coordinates; if (!c) return;
      const lng = c[0], lat = c[1], depth = c[2], m = f.properties && f.properties.mag;
      if (m == null || lat < 5 || lat > 40 || lng < 65 || lng > 100) return;   // India + neighbouring zones
      n++; if (m > biggest) biggest = m;
      const color = m >= 6 ? '#c81e1e' : m >= 5 ? '#f5551d' : m >= 4 ? '#f59e0b' : '#eab308';
      const ageH = Math.round((Date.now() - f.properties.time) / 3.6e6);
      const ageStr = ageH < 1 ? 'just now' : ageH < 24 ? ageH + 'h ago' : Math.round(ageH / 24) + 'd ago';
      L.circleMarker([lat, lng], { radius: 4 + m * 2, weight: 1.5, color, fillColor: color, fillOpacity: .25 })
        .bindPopup(`<b>M${m.toFixed(1)} earthquake</b><br>${esc(f.properties.place || 'Location unknown')}<br>Depth ${Math.round(depth)} km · ${ageStr}<br><small>Source: USGS (live)</small><br><a href="${esc(f.properties.url || '#')}" target="_blank" rel="noopener" style="color:${color};font-weight:700">USGS details →</a>`)
        .addTo(quakeLayer);
    });
    quakeLayer.addTo(map);
    if (btn) btn.classList.add('on');
    setKey('quake', { title: 'Earthquakes (7 days)', items: [['#eab308', 'M2.5–3.9', 1], ['#f59e0b', 'M4–4.9', 1], ['#f5551d', 'M5–5.9', 1], ['#c81e1e', 'M6+', 1]],
      empty: !n, msg: n ? `${n} quake(s) near India, biggest M${biggest.toFixed(1)}. Bigger circle = stronger.` : 'No M2.5+ quakes near India in the last 7 days.' });
  } catch { toast('Could not load earthquake data'); }
  return false;
};

// Live air quality: US AQI + PM2.5 for major cities (Open-Meteo air quality). India's winter smog is a
// genuine public-health disaster, so this is useful year-round (and washes clean in the monsoon).
let aqiLayer = null;
// Muted greys-to-plum so city smog reads as a health warning, not as another disaster.
const AQI_BANDS = [[150, 'Unhealthy for sensitive groups', '#b9a37a'], [200, 'Unhealthy', '#a0766b'], [300, 'Very unhealthy', '#86566f'], [1e9, 'Hazardous', '#5b3954']];
const aqiInfo = a => a <= 50 ? ['Good', '#22c55e'] : a <= 100 ? ['Moderate', '#eab308'] : (b => [b[1], b[2]])(AQI_BANDS.find(b => a <= b[0]));
window.toggleAQI = async function () {
  const btn = $('waqiBtn');
  if (aqiLayer) { map.removeLayer(aqiLayer); aqiLayer = null; if (btn) btn.classList.remove('on'); setKey('aqi'); return false; }
  try {
    const lats = HEAT_CITIES.map(c => c.lat).join(','), lngs = HEAT_CITIES.map(c => c.lng).join(',');
    const data = await (await fetch('https://air-quality-api.open-meteo.com/v1/air-quality?latitude=' + lats + '&longitude=' + lngs + '&current=us_aqi,pm2_5&timezone=auto')).json();
    const arr = Array.isArray(data) ? data : [data];
    aqiLayer = L.layerGroup();
    let bad = 0, worst = null;
    arr.forEach((d, i) => {
      const c = HEAT_CITIES[i]; if (!c || !d || !d.current) return;
      const a = d.current.us_aqi, pm = d.current.pm2_5;
      if (a == null) return;
      if (!worst || a > worst.a) worst = { n: c.n, a };
      if (a < 101) return;   // below "unhealthy for sensitive groups" - skip to keep the map readable
      bad++;
      const [label, color] = aqiInfo(a);
      L.circleMarker([c.lat, c.lng], { radius: 6 + Math.min(6, (a - 100) / 30), weight: 1, color: color, fillColor: color, fillOpacity: .4 })
        .bindPopup(`<b>Air quality · ${esc(c.n)}</b><br>US AQI <b style="color:${color};font-size:15px">${Math.round(a)}</b> · <span style="color:${color};font-weight:700">${label}</span><br>PM2.5 ${pm != null ? Math.round(pm) + ' µg/m³' : 'n/a'}<br><small>Source: Open-Meteo air quality · official: CPCB (SAFAR)</small>`)
        .addTo(aqiLayer);
    });
    aqiLayer.addTo(map);
    if (btn) btn.classList.add('on');
    setKey('aqi', { title: 'Air quality (US AQI)', items: AQI_BANDS.map(b => [b[2], b[1]]),
      empty: !bad, msg: bad ? `${bad} city(s) with unhealthy air. A health warning, not a disaster report.` : worst ? `Air is acceptable in all major cities. Worst: ${worst.n}, AQI ${Math.round(worst.a)}.` : 'Could not read air quality right now.' });
  } catch { toast('Could not load air-quality data'); }
  return false;
};

// Live severe-weather risk: today's heavy rain, wind gusts and atmospheric instability (CAPE) from
// Open-Meteo. Flags where thunderstorms / squalls are likely - the killers in the pre-monsoon and monsoon.
let stormLayer = null;
window.toggleStorm = async function () {
  const btn = $('wstormBtn');
  if (stormLayer) { map.removeLayer(stormLayer); stormLayer = null; if (btn) btn.classList.remove('on'); setKey('storm'); return false; }
  try {
    const lats = HEAT_CITIES.map(c => c.lat).join(','), lngs = HEAT_CITIES.map(c => c.lng).join(',');
    const data = await (await fetch('https://api.open-meteo.com/v1/forecast?latitude=' + lats + '&longitude=' + lngs + '&daily=precipitation_sum,wind_gusts_10m_max&hourly=cape&forecast_days=1&timezone=auto')).json();
    const arr = Array.isArray(data) ? data : [data];
    stormLayer = L.layerGroup();
    let n = 0;
    arr.forEach((d, i) => {
      const c = HEAT_CITIES[i]; if (!c || !d) return;
      const rain = d.daily && d.daily.precipitation_sum ? (d.daily.precipitation_sum[0] || 0) : 0;
      const gust = d.daily && d.daily.wind_gusts_10m_max ? (d.daily.wind_gusts_10m_max[0] || 0) : 0;
      const cape = d.hourly && d.hourly.cape ? Math.max(0, ...d.hourly.cape.filter(x => x != null)) : 0;
      const severe = (cape >= 2000 && rain >= 20) || gust >= 60 || rain >= 60;
      if (!severe) return;
      n++;
      const high = cape >= 3000 || gust >= 85 || rain >= 100;
      const color = high ? '#7c3aed' : '#a78bfa';
      L.circleMarker([c.lat, c.lng], { radius: high ? 10 : 8, weight: 1, color: '#0b0f14', fillColor: color, fillOpacity: .5 })
        .bindPopup(`<b>${esc(c.n)}</b><br><span style="color:${color};font-weight:700">${high ? 'Severe thunderstorm risk' : 'Thunderstorm risk'}</span><br>Rain today ${Math.round(rain)}mm · gusts ${Math.round(gust)} km/h<br>Instability (CAPE) ${Math.round(cape)} J/kg<br><small>Source: Open-Meteo · official: IMD nowcast</small>`)
        .addTo(stormLayer);
    });
    stormLayer.addTo(map);
    if (btn) btn.classList.add('on');
    setKey('storm', { title: 'Thunderstorms (today)', items: [['#a78bfa', 'Thunderstorm risk'], ['#7c3aed', 'Severe risk']],
      empty: !n, msg: n ? `${n} city(s) with thunderstorm risk today.` : 'No notable thunderstorm risk today.' });
  } catch { toast('Could not load storm data'); }
  return false;
};

// Live landslide risk: cumulative rainfall (last 3 days + next 2) over India's landslide-prone hill
// districts. Saturated slopes plus more rain is what triggers slides in the Himalaya and Western Ghats.
let landslideLayer = null;
const LANDSLIDE_POINTS = [
  { n: 'Chamoli', lat: 30.40, lng: 79.32 }, { n: 'Rudraprayag', lat: 30.28, lng: 78.98 }, { n: 'Uttarkashi', lat: 30.73, lng: 78.45 },
  { n: 'Tehri', lat: 30.38, lng: 78.48 }, { n: 'Pithoragarh', lat: 29.58, lng: 80.22 }, { n: 'Nainital', lat: 29.38, lng: 79.45 },
  { n: 'Shimla', lat: 31.10, lng: 77.17 }, { n: 'Kullu', lat: 31.96, lng: 77.11 }, { n: 'Mandi', lat: 31.71, lng: 76.93 },
  { n: 'Chamba', lat: 32.56, lng: 76.13 }, { n: 'Kinnaur', lat: 31.58, lng: 78.27 }, { n: 'Ramban', lat: 33.24, lng: 75.24 },
  { n: 'Doda', lat: 33.15, lng: 75.55 }, { n: 'Poonch', lat: 33.77, lng: 74.09 }, { n: 'Gangtok', lat: 27.33, lng: 88.61 },
  { n: 'Darjeeling', lat: 27.04, lng: 88.26 }, { n: 'Kalimpong', lat: 27.06, lng: 88.47 }, { n: 'Aizawl', lat: 23.73, lng: 92.72 },
  { n: 'Kohima', lat: 25.67, lng: 94.11 }, { n: 'Imphal', lat: 24.82, lng: 93.94 }, { n: 'Shillong', lat: 25.57, lng: 91.88 },
  { n: 'Dima Hasao', lat: 25.18, lng: 93.02 }, { n: 'Wayanad', lat: 11.61, lng: 76.08 }, { n: 'Idukki', lat: 9.85, lng: 76.97 },
  { n: 'Kodagu (Madikeri)', lat: 12.42, lng: 75.74 }, { n: 'Nilgiris (Ooty)', lat: 11.41, lng: 76.70 }, { n: 'Mahabaleshwar', lat: 17.92, lng: 73.66 },
  { n: 'Ratnagiri', lat: 16.99, lng: 73.31 }, { n: 'Raigad', lat: 18.23, lng: 73.19 },
];
window.toggleLandslide = async function () {
  const btn = $('wslideBtn');
  if (landslideLayer) { map.removeLayer(landslideLayer); landslideLayer = null; if (btn) btn.classList.remove('on'); setKey('slide'); return false; }
  try {
    const lats = LANDSLIDE_POINTS.map(c => c.lat).join(','), lngs = LANDSLIDE_POINTS.map(c => c.lng).join(',');
    const data = await (await fetch('https://api.open-meteo.com/v1/forecast?latitude=' + lats + '&longitude=' + lngs + '&daily=precipitation_sum&past_days=3&forecast_days=2&timezone=auto')).json();
    const arr = Array.isArray(data) ? data : [data];
    landslideLayer = L.layerGroup();
    let n = 0;
    arr.forEach((d, i) => {
      const c = LANDSLIDE_POINTS[i]; if (!c || !d || !d.daily) return;
      const rain = (d.daily.precipitation_sum || []).reduce((a, b) => a + (b || 0), 0);   // 3 past + 2 forecast days
      if (rain < 100) return;
      n++;
      const high = rain >= 200;
      const color = high ? '#7f1d1d' : '#b45309';
      L.circleMarker([c.lat, c.lng], { radius: high ? 10 : 8, weight: 1, color: '#0b0f14', fillColor: color, fillOpacity: .5 })
        .bindPopup(`<b>${esc(c.n)}</b><br><span style="color:${color};font-weight:700">${high ? 'High landslide risk' : 'Elevated landslide risk'}</span><br>Rain (last 3d + next 2d): <b>${Math.round(rain)}mm</b><br>Saturated slopes plus more rain raise the odds of a slide.<br><small>Approximate (rainfall on landslide-prone hills, Open-Meteo) · official: GSI / NDMA</small>`)
        .addTo(landslideLayer);
    });
    landslideLayer.addTo(map);
    if (btn) btn.classList.add('on');
    setKey('slide', { title: 'Landslide risk', items: [['#b45309', 'Elevated (100 mm+ rain)'], ['#7f1d1d', 'High (200 mm+ rain)']],
      empty: !n, msg: n ? `${n} hill area(s) at elevated risk from heavy rain.` : 'No hill area at rain-driven landslide risk right now.' });
  } catch { toast('Could not load landslide data'); }
  return false;
};

// Live tropical cyclones near India (Arabian Sea + Bay of Bengal, down to 10°S so storms show while
// they are still forming), from the server's GDACS feed. Switches itself on when a storm is active.
let cycloneLayer = null, cycloneList = null;
const CYC_BOX = { s: -10, n: 40, w: 55, e: 100 };
const inCycBox = c => c.lat != null && c.lng != null && c.lat >= CYC_BOX.s && c.lat <= CYC_BOX.n && c.lng >= CYC_BOX.w && c.lng <= CYC_BOX.e;
const cycloneCat = w => w == null ? ['Tropical cyclone', '#8B5CF6'] : w < 63 ? ['Depression', '#a78bfa'] : w < 89 ? ['Cyclonic storm', '#8B5CF6'] : w < 118 ? ['Severe cyclonic storm', '#f59e0b'] : w < 166 ? ['Very severe cyclone', '#f5551d'] : w < 221 ? ['Extremely severe cyclone', '#e11d1d'] : ['Super cyclone', '#7f1d1d'];
async function getCyclones() {
  if (cycloneList) return cycloneList;
  try { cycloneList = ((await (await fetch((C.API || '') + '/api/cyclones', { signal: AbortSignal.timeout(6000) })).json()).cyclones || []).filter(inCycBox); }
  catch { cycloneList = null; return []; }
  return cycloneList;
}
const seaOf = c => (c.lng < 78 ? 'Arabian Sea' : c.lat < 5 ? 'Indian Ocean' : 'Bay of Bengal');
window.toggleCyclones = async function (opts) {
  const auto = opts && opts.auto, btn = $('wcycloneBtn');
  if (cycloneLayer && !auto) { map.removeLayer(cycloneLayer); cycloneLayer = null; if (btn) btn.classList.remove('on'); layersCount(); setKey('cyclone'); return false; }
  if (cycloneLayer) return false;
  try {
    const list = await getCyclones();
    if (auto && !list.some(c => c.current)) return false;     // only auto-show a storm that is active now
    cycloneLayer = L.layerGroup();
    list.forEach(c => {
      const [cat, color] = cycloneCat(c.wind);
      if (c.track && c.track.length > 1) L.polyline(c.track, { color, weight: 3, opacity: .8, dashArray: '6 6', interactive: false }).addTo(cycloneLayer);
      L.circleMarker([c.lat, c.lng], { radius: 13, weight: 3, color, fillColor: color, fillOpacity: .3 })
        .bindPopup(`<b>🌀 ${esc(c.name)}</b><br><span style="color:${color};font-weight:700">${cat}</span>${c.wind != null ? ` · ${c.wind} km/h winds` : ''}<br>${esc(seaOf(c))}${c.level ? ' · ' + esc(c.level.toUpperCase()) + ' alert' : ''} · GDACS${c.current ? ' · current position' : ''}${c.track && c.track.length > 1 ? '<br><small>Dashed line = recent path</small>' : ''}<br><a href="${esc(c.url)}" target="_blank" rel="noopener" style="color:${color};font-weight:700">Official GDACS report →</a><br><small>Follow IMD (mausam.imd.gov.in) for official warnings. Emergency: 112.</small>`)
        .addTo(cycloneLayer);
    });
    cycloneLayer.addTo(map);
    if (btn) btn.classList.add('on');
    layersCount();
    setKey('cyclone', { title: 'Cyclones', items: [['#a78bfa', 'Depression', 1], ['#8B5CF6', 'Cyclonic storm', 1], ['#f59e0b', 'Severe', 1], ['#e11d1d', 'Very severe or stronger', 1]],
      empty: !list.length, msg: list.length ? `${list.length} system(s) near India. Dashed line = recent path. Follow IMD for warnings.` : 'No cyclone near India right now.' });
  } catch { if (!auto) toast('Could not load cyclone data'); }
  return false;
};
window.focusCyclone = async function () {
  const list = await getCyclones(); const c = list.find(x => x.current) || list[0];
  if (!c) return false;
  if (!cycloneLayer) await toggleCyclones();
  map.flyTo([c.lat, c.lng], 5, { duration: 0.8 });
  return false;
};

const dot = (lat, lng, color, popup, radius = 7, unconfirmed = false) => L.circleMarker([lat, lng], {
  radius, weight: unconfirmed ? 2 : 1.5, color: unconfirmed ? color : '#0b0f14',
  fillColor: color, fillOpacity: unconfirmed ? .3 : .9, dashArray: unconfirmed ? '2 3' : null,
}).bindPopup(popup);
// Pulsing ring under an active response, in its disaster-family colour, so live crises draw the eye.
const pulseMarker = (lat, lng, color) => L.marker([lat, lng], { interactive: false, zIndexOffset: -100,
  icon: L.divIcon({ className: '', iconSize: [30, 30], iconAnchor: [15, 15], html: `<span class="pulse-ring" style="background:${color}"></span>` }) });
const INDIA_B = (C.INDIA && C.INDIA.bounds) || [[6, 67], [37.6, 98]];
const inIndia = (lat, lng) => lat != null && lng != null && lat >= INDIA_B[0][0] && lat <= INDIA_B[1][0] && lng >= INDIA_B[0][1] && lng <= INDIA_B[1][1];
// These flagship responses live at their own URLs but are NOT shown on the India front door.
const FOREIGN = new Set(['colombia-earthquake-2026', 'bangladesh-floods-2026']);

function render() {
  group.clearLayers();
  let shown = 0;
  for (const p of pins) if (active.has(p.family)) { p.marker.addTo(group); shown++; }
  $('wc').textContent = shown;
}
// The world map layers two things: community EVENTS (solid dots, one per clustered report
// group, sized by count) and OFFICIAL signals (dashed rings, from GDACS) so it's never empty.
let lastEvents = [], lastOfficial = [];
async function load() {
  pins.length = 0;
  try {
    const evs = (await (await fetch((C.API || '') + '/api/events')).json()).events || [];
    lastEvents = evs;
    evs.forEach(ev => {
      if (ev.source === 'demo' || FOREIGN.has(ev.slug) || !inIndia(ev.lat, ev.lng)) return;   // India front door only; demos live in the sandbox
      const f = FAM[ev.family] || FAM.water;
      const radius = 6 + Math.min(16, Math.sqrt(ev.reports || 1) * 3.2);
      evBySlug[ev.slug] = { slug: ev.slug, title: ev.title, family: ev.family, emoji: f.emoji };
      const sv = S.has(ev.slug), dormant = ev.status === 'dormant';
      const note = dormant
        ? `<br><span style="color:#c9a227;font-size:12px">⏳ Winding down - no recent activity. Still happening? <a href="#" onclick="return reopenEvent('${esc(ev.slug)}')" style="color:#c9a227;font-weight:700">Reopen</a> (${ev.reopenVotes || 0}/10)</span>`
        : ev.unconfirmed
          ? `<br><span style="color:#c9a227;font-size:12px">⏳ Unconfirmed - needs a 2nd report or a confirmation to be verified.</span>` : '';
      const popup = `<b>${f.emoji} ${esc(ev.title)}</b><br>${ev.reports} report(s)${ev.confirmations ? ' · ' + ev.confirmations + ' confirmed' : ''}${note}<br><span style="color:${f.color};font-weight:700">${esc(f.label)}</span><br><a href="/e/${ev.slug}" style="color:${f.color};font-weight:700">Open coordination page →</a><br><a href="#" onclick="return toggleSave('${esc(ev.slug)}',this)" style="color:#c9a227;font-size:12px">${sv ? '★ Saved' : '☆ Save'}</a> · <a href="#" onclick="return flagEvent('${esc(ev.slug)}')" style="color:#8a94a6;font-size:12px">⚑ Flag</a>`;
      pins.push({ marker: dot(ev.lat, ev.lng, f.color, popup, radius, ev.unconfirmed || dormant), family: ev.family });
      if (!dormant && !ev.unconfirmed) pins.push({ marker: pulseMarker(ev.lat, ev.lng, f.color), family: ev.family });   // live response pulses
    });
  } catch {}
  render(); renderStatus();          // show what we know right away; official alerts follow
  try {
    const off = (await (await fetch((C.API || '') + '/api/official', { signal: AbortSignal.timeout(6000) })).json()).official || [];
    lastOfficial = off.filter(o => inIndia(o.lat, o.lng));
    off.forEach(o => {
      if (!inIndia(o.lat, o.lng)) return;   // India front door only
      const f = FAM[o.family] || FAM.water;
      const m = L.circleMarker([o.lat, o.lng], { radius: 12, weight: 3, color: f.color, opacity: .95, fillColor: f.color, fillOpacity: .1, dashArray: '3 4' })
        .bindPopup(`<b>🛰️ ${esc(o.title)}</b><br><span style="color:${f.color};font-weight:700">${esc(f.label)}</span> · <b style="text-transform:capitalize">${esc(o.level)}</b> alert<br><small>Official signal - GDACS${o.country ? ' · ' + esc(o.country) : ''}</small><br><a href="${esc(o.url)}" target="_blank" rel="noopener">Official report →</a>`);
      pins.push({ marker: m, family: o.family, official: true });
    });
  } catch {}
  render();
  renderStatus();
}

// filter / legend chips (also the colour key)
$('wfilters').innerHTML = Object.entries(FAM).map(([k, v]) => `<button class="wchip on" data-k="${k}" style="--c:${v.color}">${v.emoji} ${v.label}</button>`).join('');
$('wfilters').querySelectorAll('.wchip').forEach(b => b.onclick = () => {
  const k = b.dataset.k;
  if (active.has(k)) { active.delete(k); b.classList.remove('on'); } else { active.add(k); b.classList.add('on'); }
  render(); filterCount();
});

// global place search
let st, smarker;
$('wsearch').oninput = () => {
  clearTimeout(st);
  const q = $('wsearch').value.trim(), box = $('wresults');
  if (q.length < 2) { box.classList.remove('show'); return; }
  st = setTimeout(async () => {
    let list = [];
    try { list = (await (await fetch((C.API || '') + '/api/geocode?world=1&q=' + encodeURIComponent(q))).json()).results || []; } catch {}
    if (!list.length) { box.classList.remove('show'); return; }
    box.innerHTML = list.map(x => `<div class="sr" data-lat="${x.lat}" data-lng="${x.lng}" data-name="${esc(x.name)}">🔎 ${esc(x.name.split(',')[0])}<div class="sub">${esc(x.name)}</div></div>`).join('');
    box.classList.add('show');
    box.querySelectorAll('.sr').forEach(el => el.onclick = () => {
      // Zoom to the searched place so people can drop a precise pin there (search Jorhat -> zoom -> Report).
      const lat = +el.dataset.lat, lng = +el.dataset.lng;
      if (smarker) smarker.remove();
      smarker = L.marker([lat, lng]).addTo(map).bindPopup(esc(el.dataset.name || 'Selected place') + '<br><small>Tap ＋ Report to drop a pin here</small>').openPopup();
      map.flyTo([lat, lng], 11, { duration: 0.8 });
      box.classList.remove('show'); $('wsearch').value = el.dataset.name || '';
    });
  }, 300);
};
document.addEventListener('click', e => { if (!e.target.closest('.wsearch-wrap')) $('wresults').classList.remove('show'); });

/* ---------------- report a disaster from anywhere ---------------- */
let placing = false, repMarker = null, repFam = null, repNeeds = new Set();
$('wr_fam').innerHTML = Object.entries(FAM).map(([k, v]) => `<button type="button" data-k="${k}" style="--c:${v.color}">${v.emoji} ${v.label}</button>`).join('');
$('wr_fam').querySelectorAll('button').forEach(b => b.onclick = () => {
  $('wr_fam').querySelectorAll('button').forEach(x => x.classList.remove('on')); b.classList.add('on'); repFam = b.dataset.k;
  buildNeeds(repFam);   // recipe: show this family's relevant needs
});
// per-family need chips (the "disasters are recipes" mechanic)
function buildNeeds(fam) {
  repNeeds.clear();
  const needs = (FAM[fam] && FAM[fam].needs) || [];
  $('wr_needs').innerHTML = needs.map(n => `<button type="button" data-n="${esc(n)}">${esc(n)}</button>`).join('');
  $('wr_needs').querySelectorAll('button').forEach(b => b.onclick = () => {
    const n = b.dataset.n;
    if (repNeeds.has(n)) { repNeeds.delete(n); b.classList.remove('on'); } else { repNeeds.add(n); b.classList.add('on'); }
  });
}
$('wreportBtn').onclick = () => { placing = true; $('whint').classList.add('show'); };
map.on('click', e => { if (!placing) return; placing = false; $('whint').classList.remove('show'); openReport(e.latlng); });
function openReport(ll) {
  if (repMarker) repMarker.remove();
  repMarker = L.marker(ll, { draggable: true }).addTo(map);
  repFam = null; repNeeds.clear(); $('wr_fam').querySelectorAll('button').forEach(x => x.classList.remove('on')); $('wr_needs').innerHTML = '';
  $('wr_place').value = ''; $('wr_details').value = '';
  $('wreportPanel').classList.add('show');
}
function closeReport() { $('wreportPanel').classList.remove('show'); if (repMarker) { repMarker.remove(); repMarker = null; } placing = false; $('whint').classList.remove('show'); }
$('wr_cancel').onclick = closeReport;
$('wr_submit').onclick = async () => {
  if (!repFam) return toast('Pick a disaster type');
  if (!$('wr_place').value.trim()) return toast('Add a place name');
  if (!repMarker) return;
  const ll = repMarker.getLatLng();
  try {
    const res = await fetch((C.API || '') + '/api/reports', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ place: $('wr_place').value.trim(), lat: ll.lat, lng: ll.lng, disaster_type: FAM[repFam].types[0], items: [...repNeeds], details: $('wr_details').value.trim(), device: deviceId() })
    });
    if (!res.ok) throw 0;
    $('wreportPanel').classList.remove('show'); repMarker.remove(); repMarker = null;
    toast('Posted 🌍 - thank you for helping the map');
    await load(false);
  } catch { toast('Could not post - try again'); }
};

// Saved events (client-side bookmarks). ★ Save from any popup; the Saved sheet lists them.
function updateSavedBtn() { const n = S.list().length; $('wsavedBtn').textContent = n ? `★ Saved (${n})` : '★ Saved'; }
function renderSaved() {
  const l = S.list(), box = $('wsaved_list');
  box.innerHTML = l.length
    ? l.map(e => `<div class="wsaved-item"><a href="/e/${esc(e.slug)}">${esc(e.emoji || '')} ${esc(e.title)}</a><button class="rm" onclick="return unsave('${esc(e.slug)}')" title="Remove">✕</button></div>`).join('')
    : '<div class="wsaved-empty">No saved events yet. Open any event and tap <b>☆ Save</b> to keep it here - stored only on this device, no account.</div>';
}
window.toggleSave = function (slug, el) {
  const ev = evBySlug[slug]; if (!ev) return false;
  const nowSaved = S.toggle(ev);
  if (el) { el.textContent = nowSaved ? '★ Saved' : '☆ Save'; }
  toast(nowSaved ? '★ Saved - see it under ★ Saved' : 'Removed from Saved');
  updateSavedBtn(); renderSaved();
  return false;
};
window.unsave = function (slug) { S.remove(slug); updateSavedBtn(); renderSaved(); return false; };
$('wsavedBtn').onclick = () => { renderSaved(); $('wsavedPanel').classList.toggle('show'); return false; };
$('wsaved_close').onclick = () => $('wsavedPanel').classList.remove('show');
updateSavedBtn();

// Community flag: one tap reports an event as fake/duplicate/wrong. Three distinct devices hide it.
window.flagEvent = async function (slug) {
  if (!confirm('Flag this event as fake, duplicate, or wrong? A few flags will hide it from the map.')) return false;
  try {
    const res = await fetch((C.API || '') + '/api/events/' + encodeURIComponent(slug) + '/flag', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device: deviceId() })
    });
    const j = await res.json();
    toast(j.hidden ? 'Flagged - this event has been hidden. Thank you.' : 'Flag recorded - thank you.');
    if (j.hidden) await load(false);
  } catch { toast('Could not flag - try again'); }
  return false;
};

// Community reopen: bring a dormant (winding-down) response back to active. 10 distinct devices.
window.reopenEvent = async function (slug) {
  try {
    const res = await fetch((C.API || '') + '/api/events/' + encodeURIComponent(slug) + '/reopen', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device: deviceId() })
    });
    const j = await res.json();
    if (!res.ok) throw 0;
    toast(j.reopened ? 'Reopened - thank you.' : `Reopen vote recorded (${j.votes || 0}/${j.need || 10}).`);
    if (j.reopened) await load(false);
  } catch { toast('Could not reopen - try again'); }
  return false;
};

// header hamburger menu (Assam map / About / Privacy)
(function () {
  const b = $('wmenuBtn'), m = $('wmenu');
  if (!b || !m) return;
  b.onclick = e => { e.stopPropagation(); m.classList.toggle('show'); };
  document.addEventListener('click', e => { if (!m.contains(e.target) && !b.contains(e.target)) m.classList.remove('show'); });
  m.addEventListener('click', () => m.classList.remove('show'));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') m.classList.remove('show'); });
})();

// Collapsible legend - what every marker and live layer means.
(function () {
  const b = $('wlegendBtn'), p = $('wlegend'), x = $('wlegendX');
  if (!b || !p) return;
  b.onclick = () => p.hidden = !p.hidden;
  if (x) x.onclick = () => p.hidden = true;
})();

// Share the India map (native share sheet, or copy the link as a fallback).
const wshare = $('wshareBtn');
if (wshare) wshare.onclick = async () => {
  const url = location.origin + '/';
  const text = 'Banpani - live India disaster map. See who needs help and where nobody has reached: ' + url;
  try {
    if (navigator.share) { await navigator.share({ title: 'Banpani - India disaster map', text, url }); return; }
    await navigator.clipboard.writeText(url); toast('Link copied - share it anywhere');
  } catch {}
};
// Guide: open the how-to video (defaults to the flood tutorial).
const wguide = $('wguideBtn');
if (wguide) wguide.onclick = () => {
  const id = (C.TUTORIAL_VIDEO && C.TUTORIAL_VIDEO.water) || '';
  window.open(id ? 'https://www.youtube.com/watch?v=' + id : '/how-it-works', '_blank', 'noopener');
};

/* ---------------- design update: status bar, filter, layers, search, language ---------------- */
// "What is happening now": a cyclone, active responses, official alerts - or a calm "all quiet".
function statusHTML(cycs) {
  const parts = [];
  cycs.filter(c => c.current).slice(0, 2).forEach(c => parts.push(`<a class="chip cyc" href="#" onclick="return focusCyclone()">🌀 ${esc(c.name)} · ${esc(seaOf(c))}</a>`));
  const live = lastEvents.filter(e => e.source !== 'demo' && !FOREIGN.has(e.slug) && inIndia(e.lat, e.lng) && e.status === 'active' && !e.unconfirmed)
    .sort((a, b) => (b.score || 0) - (a.score || 0));
  live.slice(0, 6).forEach(e => { const f = FAM[e.family] || FAM.water; parts.push(`<a class="chip" href="/e/${esc(e.slug)}">${f.emoji} ${esc(e.title)}</a>`); });
  if (lastOfficial.length) parts.push(`<span class="lbl">🛰️ ${lastOfficial.length} official alert${lastOfficial.length > 1 ? 's' : ''}</span>`);
  return parts.length ? `<span class="lbl">🆘 Now:</span>` + parts.join('')
    : `<span class="ok">✅ No active disasters reported in India right now. <a href="/archive">Past responses</a></span>`;
}
// "What is happening now". Drawn instantly from what is already loaded; the cyclone feed is added
// when it arrives, so the bar never sits on a loading message.
let cycAsked = false;
function renderStatus() {
  const box = $('wstatusMsg'); if (!box) return;
  box.innerHTML = statusHTML(cycloneList || []);
  if (cycAsked) return;
  cycAsked = true;
  getCyclones().then(c => {
    box.innerHTML = statusHTML(c);
    if (c.some(x => x.current)) toggleCyclones({ auto: true });
  });
}

// Filter: the nine disaster types live behind one button.
const fbtn = $('wfilterBtn'), fpanel = $('wfilters');
function filterCount() {
  const total = Object.keys(FAM).length, n = active.size;
  $('wfilterN').textContent = n === total ? '' : `(${n}/${total})`;
  fbtn.classList.toggle('on', n !== total);
}
if (fbtn && fpanel) {
  const acts = document.createElement('div'); acts.className = 'wfilters-actions';
  acts.innerHTML = '<button type="button" data-a="all">Show all</button><button type="button" data-a="none">Hide all</button><button type="button" data-a="close">Done</button>';
  fpanel.appendChild(acts);
  acts.onclick = e => {
    const a = e.target.dataset && e.target.dataset.a; if (!a) return;
    if (a === 'close') { fpanel.hidden = true; fbtn.setAttribute('aria-expanded', 'false'); return; }
    fpanel.querySelectorAll('.wchip').forEach(b => { const k = b.dataset.k; if (a === 'all') { active.add(k); b.classList.add('on'); } else { active.delete(k); b.classList.remove('on'); } });
    render(); filterCount();
  };
  fbtn.onclick = () => { fpanel.hidden = !fpanel.hidden; fbtn.setAttribute('aria-expanded', String(!fpanel.hidden)); };
  filterCount();
}

// Live layers: one labelled panel. Open by default on wide screens, behind a button on phones.
const lbtn = $('wlayersBtn'), lpanel = $('wlayers');
function layersCount() {
  const n = lpanel ? lpanel.querySelectorAll('.wlbtn.on').length : 0, b = $('wlayersN');
  if (b) { b.hidden = !n; b.textContent = n; }
}
if (lbtn && lpanel) {
  if (window.matchMedia('(min-width: 861px)').matches) { lpanel.hidden = false; lbtn.setAttribute('aria-expanded', 'true'); }
  lbtn.onclick = () => { lpanel.hidden = !lpanel.hidden; lbtn.setAttribute('aria-expanded', String(!lpanel.hidden)); const ob = $('wonboard'); if (ob && !lpanel.hidden) ob.hidden = true; };
  new MutationObserver(layersCount).observe(lpanel, { subtree: true, attributes: true, attributeFilter: ['class'] });
  // close the panel after picking a layer so the map (and the layer's key) is visible
  lpanel.addEventListener('click', e => { const b = e.target.closest('.wlbtn'); if (!b || b.id === 'wlegendBtn') return; setTimeout(() => { lpanel.hidden = true; lbtn.setAttribute('aria-expanded', 'false'); }, 250); });
  const more = $('wlmoreBtn'), moreBox = $('wlmore');
  if (more && moreBox) more.onclick = () => { moreBox.hidden = !moreBox.hidden; more.setAttribute('aria-expanded', String(!moreBox.hidden)); };
}

// Map key (legend) from the footer link too.
const keyBtn = $('wkeyBtn');
if (keyBtn) keyBtn.onclick = e => { e.preventDefault(); const p = $('wlegend'); p.hidden = !p.hidden; };

// Phone search: the 🔍 button opens the search box under the header.
const sToggle = $('wsearchToggle');
if (sToggle) sToggle.onclick = () => { const h = $('whdr'); h.classList.toggle('searching'); if (h.classList.contains('searching')) $('wsearch').focus(); };

// Saved, from the menu as well as the header.
const saved2 = $('wsavedBtn2');
if (saved2) saved2.onclick = e => { e.preventDefault(); renderSaved(); $('wsavedPanel').classList.add('show'); };

// Language for the relief maps (the response pages are fully translated).
const langSel = $('wlang');
if (langSel) {
  try { const l = localStorage.getItem('banpani.lang'); if (l) langSel.value = l; } catch {}
  langSel.onchange = () => {
    try { localStorage.setItem('banpani.lang', langSel.value); } catch {}
    toast('Relief maps will open in ' + langSel.options[langSel.selectedIndex].text);
  };
}

load();

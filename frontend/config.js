// Banpani front-end config. Edit this one file to point at your server / change map tiles.
window.BANPANI = {
  API: '',   // '' = same origin (the Node server serves this page too)

  // Light theme: Esri World Topographic - soft natural colours, hills shaded, rivers in blue (the
  // Brahmaputra, the Ganga) - which suits a flood and landslide map far better than flat grey.
  // Dark theme: Esri dark-gray canvas plus its label layer. All free with attribution, no API key.
  TILES: {
    dark: { base: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
            labels: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}', native: 16 },
    light: { base: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}', labels: null, native: 19 },
  },
  get TILE_URL() { return this.TILES[this.theme()].base; },
  get TILE_LABELS() { return this.TILES[this.theme()].labels; },
  theme() { return (window.BanpaniTheme && window.BanpaniTheme.get()) === 'light' ? 'light' : 'dark'; },
  TILE_ATTR: 'Tiles © <a href="https://www.esri.com" target="_blank" rel="noopener">Esri</a> and contributors · © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors · <a href="https://github.com/khyontekai-ai/banpani" target="_blank" rel="noopener">Banpani - open source (MIT)</a>',
  get TILE_MAXZOOM() { return this.TILES[this.theme()].native; },
  // If the pretty basemap ever fails (outage / policy change), fall back to plain OpenStreetMap so the
  // map still WORKS. Functionality over looks.
  TILE_FALLBACK: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  addBasemap(map, extra) {
    const base = L.tileLayer(this.TILE_URL, Object.assign({ attribution: this.TILE_ATTR, maxZoom: 19, maxNativeZoom: this.TILE_MAXZOOM }, extra || {}));
    let errs = 0, swapped = false;
    const setLabels = () => {
      if (base._labels) { map.removeLayer(base._labels); base._labels = null; }
      if (!swapped && this.TILE_LABELS) base._labels = L.tileLayer(this.TILE_LABELS, Object.assign({ maxZoom: 19, maxNativeZoom: this.TILE_MAXZOOM }, extra || {})).addTo(map);
    };
    base.on('tileerror', () => {
      if (swapped || ++errs < 6) return;
      swapped = true;                                   // basemap is failing - drop to OpenStreetMap
      base.setUrl(this.TILE_FALLBACK); base.options.maxNativeZoom = 19;
      setLabels();                                      // OSM has its own labels
    });
    base.addTo(map);
    setLabels();
    // Follow the light/dark theme: swap the tiles in place, no reload.
    document.addEventListener('banpani:theme', () => {
      if (swapped) return;
      errs = 0; base.options.maxNativeZoom = this.TILE_MAXZOOM;
      base.setUrl(this.TILE_URL);
      setLabels();
    });
    return base;
  },

  // Locked on Assam - tight bounds + a min zoom where Assam fills the screen, so the
  // view can't drift off the state.
  CENTER: [26.5, 92.9],
  ZOOM: 7,
  BOUNDS: [[24.0, 89.6], [28.4, 96.1]],   // SW, NE - Assam
  MIN_ZOOM: 7,
  MAX_ZOOM: 16,

  FLOOD_GEOJSON: 'data/assam-districts.geojson',

  // Community-consensus thresholds (kept in sync with server db.js THRESH, for display).
  CONFIRM_AT: 3, RESOLVE_AT: 2, ENDORSE_AT: 5,

  GAP_RADIUS_KM: 6,
  OVERLAP_RADIUS_KM: 4,

  // Official emergency contacts, always one tap away (this map does NOT replace them).
  HELPLINES: [
    { label: 'Emergency 112', tel: '112' },
    { label: 'ASDMA control room', tel: '1079' },
    { label: 'NDRF', tel: '18001801551' },
  ],

  ITEMS: ['Drinking water', 'ORS', 'Dettol / antiseptic', 'Rice / dry food', 'Baby food',
    'Tarpaulin', 'Blankets', 'Sanitary pads', 'Medicines', 'Candles / matches',
    'Boat / rescue', 'Mosquito nets', 'Cattle feed', 'First aid'],
  // Rehabilitation phase - what people need to recover, not just survive.
  REHAB_ITEMS: ['House rebuild (full)', 'House repair (partial)', 'Roofing / tin', 'Seeds & saplings',
    'Livestock', 'Farming tools', 'Fishing net / boat', 'School kit / books', 'Clothes & bedding',
    'Utensils', 'Well / water repair', 'Medical follow-up', 'Compensation help', 'Cash / debt relief'],
  ACCEPTS: ['Dry food', 'Water', 'Clothes', 'Blankets', 'Medicines', 'Tarpaulin', 'Baby food', 'Cash'],
  // Photo tags per phase (anyone can snap + upload as proof)
  PHOTO_TAGS: {
    relief: [{ k: 'situation', l: '📸 Situation' }, { k: 'need', l: '🆘 Help needed' }, { k: 'done', l: '✅ Done' }],
    rehab: [{ k: 'damage', l: '🔨 Damage' }, { k: 'done', l: '✅ Work done' }],
  },
  FOCUS: ['rescue', 'food', 'water', 'medical', 'shelter', 'sanitation', 'cattle', 'rebuild'],

  // ---- disaster families: the colour system + taxonomy for the world map and the
  // future multi-disaster engine. A report's disaster_type maps to one family (colour). ----
  DISASTERS: {
    water:   { color: '#2E77FF', emoji: '💧', label: 'Water',          types: ['flood', 'flash-flood', 'urban-flood', 'coastal-flood', 'storm-surge', 'tsunami', 'dam-failure', 'glof'],
      needs: ['Drinking water', 'Boat / rescue', 'Dry food', 'Medicines', 'Shelter', 'Sanitation', 'Baby food', 'Cattle feed'] },
    fire:    { color: '#F5551D', emoji: '🔥', label: 'Fire',           types: ['wildfire', 'urban-fire', 'industrial-fire', 'explosion', 'oil-spill'],
      needs: ['Evacuation help', 'Shelter', 'Masks / clean air', 'Drinking water', 'Medical / burns', 'Firefighting support', 'Animal rescue'] },
    storm:   { color: '#8B5CF6', emoji: '🌪️', label: 'Storm & wind',   types: ['cyclone', 'hurricane', 'typhoon', 'tornado', 'thunderstorm', 'hailstorm', 'blizzard', 'ice-storm', 'dust-storm'],
      needs: ['Shelter', 'Drinking water', 'Food', 'Tarpaulin / roofing', 'Medicines', 'Power / lighting', 'Rescue'] },
    geo:     { color: '#B4652A', emoji: '⛰️', label: 'Geological',     types: ['earthquake', 'landslide', 'mudslide', 'avalanche', 'volcano', 'sinkhole'],
      needs: ['Search & rescue', 'People trapped', 'Medical / trauma', 'Drinking water', 'Food', 'Tents / shelter', 'Blankets', 'Heavy equipment', 'Sanitation', 'Power / lighting'] },
    climate: { color: '#EAB308', emoji: '☀️', label: 'Climate extreme', types: ['heatwave', 'coldwave', 'drought', 'water-scarcity'],
      needs: ['Drinking water', 'Cooling / shade', 'ORS / electrolytes', 'Medical', 'Fodder for livestock', 'Food'] },
    health:  { color: '#12B5A5', emoji: '🦠', label: 'Health',         types: ['pandemic', 'epidemic', 'outbreak'],
      needs: ['Oxygen', 'Hospital bed (ICU)', 'Medicines', 'Plasma / blood', 'Testing', 'Ambulance', 'Food / meals', 'Groceries / essentials', 'Home care', 'Vaccination help'] },
    tech:    { color: '#D6409F', emoji: '☣️', label: 'Industrial',     types: ['chemical-leak', 'gas-leak', 'nuclear', 'grid-failure', 'water-contamination'],
      needs: ['Evacuation', 'Clean water', 'Medical / decontamination', 'Masks', 'Shelter', 'Power'] },
    infra:   { color: '#64748B', emoji: '🏗️', label: 'Infrastructure', types: ['building-collapse', 'bridge-collapse', 'road-washout', 'train', 'ship', 'aircraft', 'tunnel'],
      needs: ['Search & rescue', 'Medical / trauma', 'Heavy equipment', 'Blood', 'Shelter'] },
    agri:    { color: '#84CC16', emoji: '🌾', label: 'Agriculture',    types: ['locust', 'livestock-disease', 'crop-pest', 'fisheries'],
      needs: ['Pesticide / control', 'Veterinary help', 'Fodder', 'Crop protection', 'Compensation'] },
  },
  // Per-family tutorial video (YouTube id). The flood one is the default; add others (e.g. geo for
  // earthquakes) as they are made. If a family has no video, the tutorial shows text only.
  TUTORIAL_VIDEO: { water: '9LYnup1Mq1A' },
  WORLD: { center: [20, 60], zoom: 3, minZoom: 2 },
  // Banpani is India-focused: the front-door map is bounded to India.
  INDIA: { center: [22.8, 80.5], zoom: 5, minZoom: 4, bounds: [[6.0, 67.0], [37.6, 98.0]] },

  // Saved events - pure client-side bookmarks (localStorage, no account, nothing sent to the server).
  // Shared by the world map and the per-event page so ★ Save works from either side.
  saved: {
    key: 'banpani.saved',
    list() { try { return JSON.parse(localStorage.getItem(this.key) || '[]'); } catch { return []; } },
    has(slug) { return this.list().some(e => e.slug === slug); },
    write(l) { try { localStorage.setItem(this.key, JSON.stringify(l.slice(0, 100))); } catch {} },
    toggle(ev) {
      const l = this.list(), i = l.findIndex(e => e.slug === ev.slug);
      if (i >= 0) l.splice(i, 1);
      else l.unshift({ slug: ev.slug, title: ev.title, family: ev.family, emoji: ev.emoji || '', ts: Date.now() });
      this.write(l);
      return i < 0;   // true = now saved
    },
    remove(slug) { this.write(this.list().filter(e => e.slug !== slug)); },
  },
};

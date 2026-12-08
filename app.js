/* ═══════════════════════════════════════════════════════════
   K2 — Explore homepage

   Every layer is fed by a real public source:
     flights  adsb.fi community ADS-B (same-origin relay /api/flights)
     news     Wikipedia Current events + article coordinates
     cameras  NYC DOT public traffic cameras (relay /api/cameras)
     quakes   USGS earthquake catalogue
     weather  Open-Meteo current conditions
     iss      WhereTheISS.at

   A feed that fails reports the failure. Nothing here invents data.
   ═══════════════════════════════════════════════════════════ */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const normalize = (s) =>
  String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

/* ── shared datasets ─────────────────────────────────────── */
const CAMERAS = window.WORLD_EYE.CAMERAS;
const CITIES = window.WORLD_EYE.CITIES;
const FEEDS = window.WORLD_FEEDS;

const STATUS_LABEL = { available: 'Available', owner: 'Owner-connected', offline: 'Unavailable' };
const ACCESS_LABEL = { available: 'Public view', owner: 'Owner-connected', offline: 'Public view' };

/* ── layers ──────────────────────────────────────────────── */
const LAYERS = {
  cameras: {
    label: 'Cameras', noun: 'camera', plural: 'cameras',
    blurb: 'Live traffic cameras across New York City, straight from the city’s Department of Transportation.',
    source: 'NYC DOT traffic cameras', live: true, interval: 180000, zoom: 0.35,
    legend: [['#57e08f', 'Live camera']]
  },
  flights: {
    label: 'Flights', noun: 'aircraft', plural: 'aircraft',
    blurb: 'Aircraft transmitting ADS-B over the world this moment.',
    source: 'adsb.fi community network', live: true, interval: 45000, zoom: 1.4,
    legend: [['#7fb2ff', 'In the air'], ['#57e08f', 'Low altitude']]
  },
  news: {
    label: 'News', noun: 'story', plural: 'stories',
    blurb: 'World events logged today and in the past two days, pinned where each report says.',
    source: 'Wikipedia — Current events', live: true, interval: 300000, zoom: 0.8,
    legend: [['#b98cff', 'Event location']]
  },
  quakes: {
    label: 'Quakes', noun: 'event', plural: 'events',
    blurb: 'Earthquakes of magnitude 2.5 and above in the past day.',
    source: 'USGS earthquake catalogue', live: true, interval: 120000, zoom: 1.0,
    legend: [['#ff5a3a', 'M 6 and above'], ['#ffb15c', 'M 5 to 6'], ['#7fb2ff', 'Below M 5']]
  },
  weather: {
    label: 'Weather', noun: 'city', plural: 'cities',
    blurb: 'Current conditions across the world’s major cities.',
    source: 'Open-Meteo', live: true, interval: 600000, zoom: 1.0,
    legend: [['#7fb2ff', 'At or below 0°'], ['#57e08f', '1° to 12°'], ['#ffb15c', '13° to 22°'], ['#ff5a3a', 'Above 22°']]
  },
  iss: {
    label: 'ISS', noun: 'position', plural: 'positions',
    blurb: 'The International Space Station, tracked live.',
    source: 'WhereTheISS.at', live: true, interval: 20000, zoom: 1.2,
    legend: [['#ffb15c', 'Station position']]
  }
};

const LIVE_LAYERS = Object.keys(LAYERS).filter((k) => LAYERS[k].live);
const feedState = {};
LIVE_LAYERS.forEach((key) => {
  feedState[key] = { rows: [], loading: false, error: null, updated: 0 };
});

const refreshTimers = new Map();
const flightBase = new Map();

const hexToRgba = (hex, a) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};

const quakeTone = (mag) => (mag >= 6 ? '#ff5a3a' : mag >= 5 ? '#ffb15c' : '#7fb2ff');
const tempTone = (t) => (t <= 0 ? '#7fb2ff' : t <= 12 ? '#57e08f' : t <= 22 ? '#ffb15c' : '#ff5a3a');
const flightTone = (alt) => (alt !== null && alt < 2500 ? '#57e08f' : '#7fb2ff');

const timeAgo = (ms) => {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
};

const clockOf = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

const tooltip = (title, sub) =>
  `<div style="font:12px/1.5 ui-sans-serif,system-ui;color:#f6f2ee;background:rgba(7,17,21,.94);border:1px solid rgba(255,255,255,.12);border-radius:9px;padding:8px 10px;max-width:230px"><strong style="font-weight:600">${title}</strong><br><span style="color:#b5aea6">${sub}</span></div>`;

/* ── state ───────────────────────────────────────────────── */
/* Every live layer is drawn on the globe at the same time. Nothing has to
   be switched on and no command is needed to see the data. */
const ALL_ON = true;

const state = {
  layer: 'cameras',
  visible: new Set(LIVE_LAYERS),
  countries: [],
  borders: [],
  category: 'All',
  availability: 'all',
  country: '',
  city: '',
  selected: null,
  favourites: new Set(),
  focus: { country: '—', city: '—', lat: null, lng: null }
};

/* ── tiny UI helpers ─────────────────────────────────────── */
let toastTimer;
function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 4200);
}

function openModal(title, bodyHtml, noteHtml) {
  closeModal();
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-label="${title}">
      <button class="modal-x" aria-label="Close">✕</button>
      <h3>${title}</h3>
      ${bodyHtml}
      ${noteHtml ? `<p class="note">${noteHtml}</p>` : ''}
      <button class="btn primary wide" data-modal-ok>Got it</button>
    </div>`;
  back.addEventListener('click', (e) => { if (e.target === back) closeModal(); });
  back.querySelector('.modal-x').addEventListener('click', closeModal);
  back.querySelector('[data-modal-ok]').addEventListener('click', closeModal);
  document.body.appendChild(back);
}
function closeModal() {
  const m = $('.modal-back');
  if (m) m.remove();
}

/* ── globe ───────────────────────────────────────────────── */
let globe = null;
let controls = null;
let spinTimer = null;

function pauseSpin(ms) {
  if (!controls) return;
  controls.autoRotate = false;
  clearTimeout(spinTimer);
  spinTimer = setTimeout(() => { controls.autoRotate = true; }, ms);
}

function flyTo(lat, lng, altitude = 0.9, ms = 1400) {
  if (!globe || typeof lat !== 'number' || typeof lng !== 'number') return;
  pauseSpin(9000);
  globe.pointOfView({ lat, lng, altitude }, ms);
}

function markerEl(cam) {
  const el = document.createElement('div');
  el.className = `marker marker-${cam.status}${state.selected && state.selected.id === cam.id ? ' is-selected' : ''}`;
  el.innerHTML = `
    <span class="marker-ring"></span>
    <span class="marker-dot"></span>
    <span class="marker-label">${cam.name}</span>`;
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    selectItem('camera', cam);
  });
  return el;
}

function newsPinEl(story) {
  const el = document.createElement('div');
  const active = state.selected && state.selected.id === story.id;
  el.className = `pin${active ? ' is-selected' : ''}`;
  el.innerHTML = `<span class="pin-dot"></span><span class="pin-label">${story.place || 'In the news'}</span>`;
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    selectItem('news', story);
  });
  return el;
}

function initGlobe() {
  const host = document.getElementById('globe');
  if (typeof Globe === 'undefined') {
    toast('The 3D engine did not load. Check the vendor file and reload.');
    return;
  }

  globe = Globe()(host)
    .width(window.innerWidth)
    .height(window.innerHeight)
    .backgroundColor('#08080b')
    .backgroundImageUrl('assets/textures/night-sky.png')
    .globeImageUrl('assets/textures/earth-8k-day.jpg')
    .bumpImageUrl('assets/textures/earth-topology.png')
    .showAtmosphere(true)
    .atmosphereColor('#ff7d55')
    .atmosphereAltitude(0.18)
    .htmlElementsData([])
    .htmlLat((d) => d.lat)
    .htmlLng((d) => d.lng)
    .htmlAltitude(() => 0.008)
    .htmlElement(markerEl)
    .htmlTransitionDuration(0)
    .pathsData([])
    .pathPoints((d) => d)
    .pathColor(() => 'rgba(255, 176, 158, 0.30)')
    .pathStroke(() => 0.26)
    .pathTransitionDuration(0)
    .pathResolution(3);

  // live geometry
  globe
    .pointsData([])
    .pointsMerge(false)
    .pointLat('lat')
    .pointLng('lng')
    .pointAltitude(0.012)
    .pointsTransitionDuration(0)
    .ringsData([])
    .ringLat('lat')
    .ringLng('lng')
    .ringColor((d) => d.ringColor)
    .ringMaxRadius((d) => d.ringMax)
    .ringPropagationSpeed(1.4)
    .ringRepeatPeriod((d) => d.ringRepeat || 1800);

  /* Full-resolution Earth: 8192 × 4096 surface map, retina pixel ratio and
     maximum anisotropic filtering so continents stay crisp at every zoom. */
  const sharpenGlobe = () => {
    try {
      const renderer = globe.renderer();
      const material = globe.globeMaterial();
      if (!renderer || !material) return false;

      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

      const maxAniso = renderer.capabilities.getMaxAnisotropy();
      let applied = 0;
      ['map', 'bumpMap'].forEach((key) => {
        const tex = material[key];
        if (!tex || !tex.isTexture) return;
        tex.anisotropy = maxAniso;
        tex.generateMipmaps = true;
        tex.needsUpdate = true;
        applied += 1;
      });
      return applied === 2;
    } catch (err) {
      return false;
    }
  };

  if (!sharpenGlobe()) {
    [250, 700, 1500, 3000].forEach((ms) => setTimeout(sharpenGlobe, ms));
  }

  const startAltitude = () => {
    const w = window.innerWidth;
    const aspect = w / window.innerHeight;
    if (w < 620) return 3.2;
    if (aspect < 1.2) return 2.9;
    return 2.2;
  };

  globe.pointOfView({ lat: 22, lng: 10, altitude: startAltitude() }, 0);

  controls = globe.controls();
  controls.autoRotate = true;
  controls.autoRotateSpeed = 0.32;
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.rotateSpeed = 0.55;
  controls.zoomSpeed = 0.8;
  controls.minDistance = 130;
  controls.maxDistance = 1200;

  host.addEventListener('pointerdown', () => pauseSpin(4500));

  let resizeRaf = null;
  window.addEventListener('resize', () => {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => {
      globe.width(window.innerWidth).height(window.innerHeight);
    });
  });

  if (typeof globe.showGraticules === 'function') globe.showGraticules(true);

  if (typeof globe.onGlobeReady === 'function') {
    globe.onGlobeReady(() => hideLoader());
  }
  setTimeout(hideLoader, 2600);

  renderLayer();
}

function hideLoader() {
  const el = $('#loader');
  if (el) el.classList.add('gone');
}

async function loadGeoData() {
  try {
    const [borders, countries] = await Promise.all([
      fetch('assets/data/borders.json').then((r) => r.json()),
      fetch('assets/data/countries.json').then((r) => r.json())
    ]);
    state.borders = borders;
    state.countries = countries;
    if (globe) globe.pathsData(borders);
  } catch (err) {
    console.warn('Geo data unavailable', err);
  }
}

/* ── camera filtering ────────────────────────────────────── */
function filteredCameras() {
  return CAMERAS.filter((c) => {
    if (state.category !== 'All' && c.category !== state.category) return false;
    if (state.availability !== 'all' && c.status !== state.availability) return false;
    if (state.country && c.country !== state.country) return false;
    if (state.city && c.city !== state.city) return false;
    return true;
  });
}

/* ── live feed loading ───────────────────────────────────── */
function feedOf(layer) {
  return feedState[layer] || null;
}

async function loadFeed(layer, force) {
  const meta = LAYERS[layer];
  const f = feedOf(layer);
  if (!meta || !meta.live || !f || f.loading) return;

  const fresh = f.rows.length && Date.now() - f.updated < meta.interval / 2;
  if (fresh && !force) return;

  f.loading = true;
  updateLayerPanel();

  try {
    const rows = await FEEDS[layer]();
    f.rows = rows;
    if (layer === 'flights') captureFlightBases(rows);
    f.error = null;
    f.updated = Date.now();
  } catch (err) {
    f.error = err && err.message ? err.message : 'feed unreachable';
  } finally {
    f.loading = false;
  }

  if (layer === 'cameras' && f.rows.length) refreshCameraFilters();

  if (state.layer === layer) {
    renderLayer();
    updateBarFromLayer();
  } else {
    updateLayerPanel();
  }
}

function scheduleRefresh(layer) {
  const meta = LAYERS[layer];
  if (!meta || !meta.live) return;
  const existing = refreshTimers.get(layer);
  if (existing) clearInterval(existing);
  refreshTimers.set(layer, setInterval(() => loadFeed(layer, true), meta.interval));
}

/* ── every layer at once ─────────────────────────────────── */
function captureFlightBases(rows) {
  const now = Date.now();
  rows.forEach((f) => {
    if (typeof f.lat !== 'number' || typeof f.lng !== 'number') return;
    flightBase.set(f.id, { lat: f.lat, lng: f.lng, t: now, speed: f.speed, heading: f.heading });
  });
}

/* Aircraft glide between updates: the last reported position is carried
   forward along its own track and speed. Nothing is invented — it is the
   aircraft's own reported heading and ground speed. */
function flightPosition(f) {
  const b = flightBase.get(f.id);
  if (!b) return { lat: f.lat, lng: f.lng };
  const dt = Math.min(180, Math.max(0, (Date.now() - b.t) / 1000));
  if (!b.speed || typeof b.heading !== 'number') return { lat: b.lat, lng: b.lng };
  const metres = ((b.speed * 1000) / 3600) * dt;
  const rad = (b.heading * Math.PI) / 180;
  const dLat = (Math.cos(rad) * metres) / 111320;
  const dLng = (Math.sin(rad) * metres) / (111320 * Math.max(0.2, Math.cos((b.lat * Math.PI) / 180)));
  return { lat: b.lat + dLat, lng: b.lng + dLng };
}

function trackedTotal() {
  let n = 0;
  state.visible.forEach((kind) => {
    if (kind === 'cameras') {
      n += filteredCameras().length;
      return;
    }
    const f = feedOf(kind);
    if (f) n += f.rows.length;
  });
  return n;
}

function renderAll() {
  if (!globe || !ALL_ON) return;

  const points = [];
  const rings = [];
  let news = [];

  if (state.visible.has('cameras')) {
    filteredCameras().forEach((c) => points.push({
      kind: 'camera', data: c, lat: c.lat, lng: c.lng, alt: 0.004,
      color: '#ff5a3a', radius: 0.024,
      label: tooltip(c.name, `${c.city} · live camera`)
    }));
  }

  if (state.visible.has('flights')) {
    feedOf('flights').rows.forEach((f) => {
      const p = flightPosition(f);
      points.push({
        kind: 'flight', data: f, lat: p.lat, lng: p.lng, alt: 0.014,
        color: flightTone(f.altitude), radius: 0.12,
        label: tooltip(
          f.callsign || f.id,
          `${f.type} · ${f.altitude !== null ? `${f.altitude.toLocaleString()} m` : 'altitude n/a'}`
        )
      });
    });
  }

  if (state.visible.has('quakes')) {
    feedOf('quakes').rows.forEach((q) => {
      const tone = quakeTone(q.mag);
      const row = {
        kind: 'quake', data: q, lat: q.lat, lng: q.lng, alt: 0.006,
        color: tone, radius: 0.08 + Math.max(0, q.mag - 3) * 0.12,
        label: tooltip(`M ${q.mag.toFixed(1)}`, q.place),
        ringColor: hexToRgba(tone, 0.45),
        ringMax: 0.9 + Math.max(0, q.mag - 3) * 0.7,
        ringRepeat: Math.max(700, 2400 - q.mag * 240)
      };
      points.push(row);
      rings.push(row);
    });
  }

  if (state.visible.has('weather')) {
    feedOf('weather').rows.forEach((w) => points.push({
      kind: 'weather', data: w, lat: w.lat, lng: w.lng, alt: 0.021,
      color: tempTone(w.temp), radius: 0.19,
      label: tooltip(`${w.city} · ${w.temp}°C`, w.condition)
    }));
  }

  if (state.visible.has('iss')) {
    feedOf('iss').rows.forEach((p) => {
      const row = {
        kind: 'iss', data: p, lat: p.lat, lng: p.lng, alt: 0.032,
        color: '#ffb15c', radius: 0.3,
        label: tooltip('International Space Station', 'Tracked live'),
        ringColor: hexToRgba('#ffb15c', 0.5), ringMax: 1.8, ringRepeat: 2000
      };
      points.push(row);
      rings.push(row);
    });
  }

  if (state.visible.has('news')) news = feedOf('news').rows;

  globe
    .pointsData(points)
    .pointLat((d) => d.lat)
    .pointLng((d) => d.lng)
    .pointAltitude((d) => d.alt)
    .pointRadius((d) => d.radius)
    .pointColor((d) => d.color)
    .pointLabel((d) => d.label)
    .onPointClick((d) => selectItem(d.kind, d.data))
    .ringsData(rings)
    .ringColor((d) => d.ringColor)
    .ringMaxRadius((d) => d.ringMax)
    .ringRepeatPeriod((d) => d.ringRepeat)
    .htmlElementsData(news)
    .htmlElement(newsPinEl)
    .htmlAltitude(() => 0.012);

  const total = trackedTotal();
  const counter = $('#resultCount');
  if (counter) counter.textContent = `${total.toLocaleString()} live objects`;
  updateLayerPanel();
}

/* ── rendering ───────────────────────────────────────────── */
function renderLayer() {
  if (!globe) return;
  if (ALL_ON) return renderAll();
  const layer = state.layer;

  globe.htmlElementsData([]).pointsData([]).ringsData([]);

  let count = 0;

  if (layer === 'cameras') {
    const list = filteredCameras();
    globe
      .pointsData(list)
      .pointRadius(0.028)
      .pointResolution(8)
      .pointColor(() => '#ff5a3a')
      .pointAltitude(0.004)
      .pointLabel((d) => tooltip(d.name, `${d.city} · live camera`))
      .onPointClick((d) => selectItem('camera', d));
    count = list.length;
  } else if (layer === 'flights') {
    const rows = feedOf('flights').rows.map((f) => ({
      ...f,
      color: flightTone(f.altitude),
      radius: 0.19
    }));
    globe
      .pointsData(rows)
      .pointRadius((d) => d.radius)
      .pointColor((d) => d.color)
      .pointLabel((d) => tooltip(d.callsign, `${d.type} · ${d.altitude !== null ? `${d.altitude.toLocaleString()} m` : 'altitude n/a'}`))
      .onPointClick((d) => selectItem('flight', d));
    count = rows.length;
  } else if (layer === 'news') {
    const rows = feedOf('news').rows;
    globe.htmlElement(newsPinEl).htmlAltitude(() => 0.012).htmlElementsData(rows);
    count = rows.length;
  } else if (layer === 'quakes') {
    const rows = feedOf('quakes').rows.map((q) => ({
      ...q,
      color: quakeTone(q.mag),
      radius: 0.1 + Math.max(0, q.mag - 3) * 0.14,
      ringColor: hexToRgba(quakeTone(q.mag), 0.5),
      ringMax: 1.0 + Math.max(0, q.mag - 3) * 0.8,
      ringRepeat: Math.max(700, 2400 - q.mag * 240)
    }));
    globe
      .ringsData(rows)
      .pointsData(rows)
      .pointRadius((d) => d.radius)
      .pointColor((d) => d.color)
      .pointLabel((d) => tooltip(`M ${d.mag.toFixed(1)}`, d.place))
      .onPointClick((d) => selectItem('quake', d));
    count = rows.length;
  } else if (layer === 'weather') {
    const rows = feedOf('weather').rows.map((w) => ({
      ...w,
      color: tempTone(w.temp),
      radius: 0.28
    }));
    globe
      .pointsData(rows)
      .pointRadius((d) => d.radius)
      .pointColor((d) => d.color)
      .pointLabel((d) => tooltip(`${d.city} · ${d.temp}°C`, d.condition))
      .onPointClick((d) => selectItem('weather', d));
    count = rows.length;
  } else if (layer === 'iss') {
    const rows = feedOf('iss').rows.map((p) => ({
      ...p,
      color: '#ffb15c',
      radius: 0.34,
      ringColor: 'rgba(255, 177, 92, 0.55)',
      ringMax: 1.8,
      ringRepeat: 2000
    }));
    globe
      .ringsData(rows)
      .pointsData(rows)
      .pointRadius((d) => d.radius)
      .pointColor((d) => d.color)
      .pointLabel(() => tooltip('International Space Station', 'Tracked live'))
      .onPointClick((d) => selectItem('iss', d));
    count = rows.length;
  }

  $('#resultCount').textContent = `${count} ${count === 1 ? LAYERS[layer].noun : LAYERS[layer].plural}`;
  const isCameras = layer === 'cameras';
  $('#cameraFilters').hidden = !isCameras;
  $('#layerInfo').hidden = isCameras;
  updateLayerPanel();
}

function updateLayerPanel() {
  const meta = LAYERS[state.layer];
  const isCameras = state.layer === 'cameras';
  const f = feedOf(state.layer);

  $('#cameraFilters').hidden = !isCameras;
  $('#layerInfo').hidden = isCameras;

  $('#layerBlurb').textContent = meta.blurb;
  $('#layerLegend').innerHTML = meta.legend
    .map(([tone, text]) => `<span class="legend-row"><i style="background:${tone}"></i>${text}</span>`)
    .join('');
  $('#layerSource').textContent = meta.source;

  const status = $('#layerStatus');
  if (!f || (f.loading && !f.rows.length)) {
    status.className = 'feed-status is-loading';
    status.innerHTML = '<i class="feed-dot"></i>Fetching live data…';
  } else if (f.error) {
    status.className = 'feed-status is-error';
    status.innerHTML = `<i class="feed-dot"></i>Feed unavailable — ${f.error}
      <button class="feed-retry" data-retry>Retry</button>`;
    const btn = $('[data-retry]', status);
    if (btn) btn.addEventListener('click', () => loadFeed(state.layer, true));
  } else if (!f.rows.length) {
    status.className = 'feed-status is-error';
    status.innerHTML = `<i class="feed-dot"></i>Feed reachable, but it listed nothing located
      <button class="feed-retry" data-retry>Retry</button>`;
    const retry = $('[data-retry]', status);
    if (retry) retry.addEventListener('click', () => loadFeed(state.layer, true));
  } else {
    status.className = 'feed-status is-live';
    const suffix = f.loading ? ' · refreshing' : '';
    status.innerHTML = `<i class="feed-dot"></i>Live · updated ${timeAgo(f.updated)}${suffix}`;
  }

  const count = isCameras ? filteredCameras().length : (f ? f.rows.length : 0);
  $('#resultCount').textContent = ALL_ON
    ? `${trackedTotal().toLocaleString()} live objects`
    : `${count} ${count === 1 ? meta.noun : meta.plural}`;
  const shown = ALL_ON ? `${state.visible.size} layers` : meta.label;
  $('#bLayer').innerHTML = `${shown} <em>· ${trackedTotal().toLocaleString()} live objects</em>`;
}

function updateBarFromLayer() {
  updateLayerPanel();
  if (!state.selected) return;
  const place = placeOf(state.selected._kind || 'camera', state.selected);
  $('#bCountry').textContent = place.country;
  $('#bCity').textContent = place.city;
  $('#bCoords').textContent =
    typeof place.lat === 'number' ? `${place.lat.toFixed(3)}°, ${place.lng.toFixed(3)}°` : '—';
}

/* ── selection ───────────────────────────────────────────── */
function closeDetail() {
  $('#detailEmpty').hidden = false;
  $('#detail').hidden = true;
  clearMedia();
}

function placeOf(kind, item) {
  const zoom = { camera: 0.9, news: 0.8, flight: 1.4, quake: 1.0, weather: 1.0, iss: 1.2 }[kind] || 1.2;
  return {
    country: item.country || '—',
    city: item.city || item.place || '—',
    lat: item.lat,
    lng: item.lng,
    zoom
  };
}

function selectItem(kind, raw) {
  const item = { ...raw, _kind: kind };

  if (kind === 'camera' && state.layer !== 'cameras') {
    state.layer = 'cameras';
    $$('.layer-pill').forEach((b) => b.classList.toggle('on', b.dataset.layer === 'cameras'));
    scheduleRefresh('cameras');
  }

  state.selected = item;
  renderLayer();

  const builder = DETAIL[kind];
  if (builder) renderDetail(builder(item), item);

  const place = placeOf(kind, item);
  updateBar(place);
  flyTo(place.lat, place.lng, place.zoom, 1300);

  if (window.innerWidth <= 900) {
    $('#rightPanel').classList.add('open');
    $('#leftPanel').classList.remove('open');
  }
}

/* ── live picture inside the detail panel ────────────────── */
let mediaTimer = null;

const escAttr = (s) =>
  String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function clearMedia() {
  clearInterval(mediaTimer);
  mediaTimer = null;
  const host = $('#dMedia');
  if (host) {
    host.hidden = true;
    host.innerHTML = '';
  }
}

/* Shows the camera's current frame right in the panel and keeps it fresh,
   so nothing has to be opened to see the camera working. */
function renderMedia(item) {
  const host = $('#dMedia');
  if (!host) return;
  clearInterval(mediaTimer);
  mediaTimer = null;

  if (!item || item._kind !== 'camera') {
    host.hidden = true;
    host.innerHTML = '';
    return;
  }

  const id = encodeURIComponent(item.id);
  host.hidden = false;
  host.innerHTML = `<a class="media-live" href="watch.html?camera=${id}" title="Open the full viewer">
      <img id="dImg" alt="Live view: ${escAttr(item.name)}" decoding="async" />
      <span class="media-tag"><i></i>LIVE</span>
      <span class="media-time" id="dImgTime">connecting…</span>
      <span class="media-open">Open viewer ↗</span>
    </a>`;

  const img = $('#dImg');
  const stamp = $('#dImgTime');

  const tick = () => {
    const t = Date.now();
    img.onload = () => {
      if (stamp) {
        stamp.textContent = `updated ${new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
      }
      img.classList.remove('is-stale');
    };
    img.onerror = () => {
      if (stamp) stamp.textContent = 'camera offline — retrying';
      img.classList.add('is-stale');
    };
    img.src = `/api/camera-image?id=${id}&t=${t}`;
  };

  tick();
  mediaTimer = setInterval(tick, 6000);
}

function renderDetail(b, item) {
  $('#detailEmpty').hidden = true;
  $('#detail').hidden = false;

  const pill = $('#dStatus');
  pill.textContent = b.pill;
  pill.className = `pill ${b.pillClass || ''}`.trim();

  $('#dName').textContent = b.title;
  $('#dPlace').textContent = b.subtitle;
  $('#dFacts').innerHTML = b.facts
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v, mono]) => `<div><dt>${k}</dt><dd${mono ? ' class="mono"' : ''}>${v}</dd></div>`)
    .join('');
  $('#dActions').innerHTML = b.actions || '';
  $('#dNote').textContent = b.note || '';

  renderMedia(item);

  const view = $('#dActions [data-act="view"]');
  if (view) view.addEventListener('click', () => {
    location.href = `watch.html?camera=${encodeURIComponent(item.id)}`;
  });

  const report = $('#dActions [data-act="report"]');
  if (report) report.addEventListener('click', reportModal);

  const near = $('#dActions [data-act="cameras"]');
  if (near) near.addEventListener('click', () => {
    setLayer('cameras');
    flyTo(item.lat, item.lng, 0.85, 1200);
  });

  $('#favBtn').classList.toggle('on', state.favourites.has(item.id));
}

/* ── detail builders, one per layer ──────────────────────── */
const DETAIL = {
  camera(c) {
    return {
      pill: 'Live',
      pillClass: 'owner',
      title: c.name,
      subtitle: `${c.city} · ${c.country}`,
      facts: [
        ['Borough', c.city],
        ['Network', 'NYC DOT traffic cameras'],
        ['Access', c.access || 'Public view'],
        ['Coordinates', `${c.lat.toFixed(4)}, ${c.lng.toFixed(4)}`, true]
      ],
      actions: `<button class="btn primary wide" data-act="view">View live</button>
        <button class="btn ghost wide" data-act="report">Report an issue</button>`,
      note: 'Live image from the city’s public traffic camera network, refreshed every few seconds.'
    };
  },
  flight(f) {
    return {
      pill: f.altitude !== null ? `${f.altitude.toLocaleString()} m` : 'In the air',
      pillClass: 'owner',
      title: f.callsign,
      subtitle: `${f.reg} · ${f.type}`,
      facts: [
        ['Callsign', f.callsign],
        ['Registration', f.reg],
        ['Aircraft', f.type],
        ['Altitude', f.altitude !== null ? `${f.altitude.toLocaleString()} m` : 'not reported'],
        ['Ground speed', f.speed !== null ? `${f.speed} km/h` : 'not reported'],
        ['Heading', f.heading !== null ? `${f.heading}°` : 'not reported'],
        ['Coordinates', `${f.lat.toFixed(3)}, ${f.lng.toFixed(3)}`, true]
      ],
      actions: `<button class="btn ghost wide" data-act="report">Report an issue</button>`,
      note: 'Live from community ADS-B receivers. Positions can lag a few seconds and depend on receiver coverage.'
    };
  },
  news(n) {
    return {
      pill: n.day === new Date().toISOString().slice(0, 10) ? 'Today' : 'Recent',
      pillClass: 'owner',
      title: n.headline,
      subtitle: n.place || 'Location from linked article',
      facts: [
        ['Place', n.place],
        ['Logged', n.day],
        ['Source', 'Wikipedia — Current events'],
        ['Coordinates', `${n.lat.toFixed(2)}, ${n.lng.toFixed(2)}`, true]
      ],
      actions: `<a class="btn ghost wide" style="text-decoration:none" href="${n.url}" target="_blank" rel="noopener noreferrer">Read on Wikipedia</a>
        <button class="btn ghost wide" data-act="cameras">Cameras at this place</button>`,
      note: 'From Wikipedia’s Current events portal, CC BY-SA 4.0. Pinned to the coordinates of a linked article.'
    };
  },
  quake(q) {
    return {
      pill: `M ${q.mag.toFixed(1)}`,
      pillClass: q.mag >= 6 ? 'offline' : 'owner',
      title: q.place,
      subtitle: `${new Date(q.time).toUTCString().replace(' GMT', ' UTC')}`,
      facts: [
        ['Magnitude', q.mag.toFixed(1)],
        ['Depth', `${q.depth} km`],
        ['Recorded', clockOf(q.time)],
        ['Coordinates', `${q.lat.toFixed(2)}, ${q.lng.toFixed(2)}`, true]
      ],
      actions: `<a class="btn ghost wide" style="text-decoration:none" href="${q.url}" target="_blank" rel="noopener noreferrer">Open on USGS</a>
        <button class="btn ghost wide" data-act="cameras">Cameras nearby</button>`,
      note: 'Live from the USGS earthquake catalogue. For warnings, always follow your national authority.'
    };
  },
  weather(w) {
    return {
      pill: `${w.temp}°C`,
      pillClass: 'owner',
      title: w.city,
      subtitle: `${w.country} · ${w.condition}`,
      facts: [
        ['Temperature', `${w.temp}°C`],
        ['Conditions', w.condition],
        ['Wind', w.wind !== null ? `${w.wind} km/h` : '—'],
        ['Humidity', w.humidity !== null ? `${w.humidity}%` : '—'],
        ['Observed', w.observed ? w.observed.replace('T', ' ') + ' UTC' : '—'],
        ['Coordinates', `${w.lat.toFixed(2)}, ${w.lng.toFixed(2)}`, true]
      ],
      actions: `<button class="btn ghost wide" data-act="cameras">Cameras in this city</button>`,
      note: 'Live from Open-Meteo’s forecast model for the nearest grid point.'
    };
  },
  iss(p) {
    return {
      pill: 'Live',
      pillClass: 'owner',
      title: 'International Space Station',
      subtitle: `${p.visibility === 'daylight' ? 'In daylight' : 'In eclipse'} · ${p.footprint.toLocaleString()} km view`,
      facts: [
        ['Altitude', `${p.altitude} km`],
        ['Speed', `${p.speed.toLocaleString()} km/h`],
        ['Visibility', p.visibility],
        ['Coordinates', `${p.lat.toFixed(2)}, ${p.lng.toFixed(2)}`, true],
        ['Tracked', clockOf(p.timestamp)]
      ],
      actions: '',
      note: 'Live position from WhereTheISS.at, refreshed every few seconds.'
    };
  }
};

function reportModal() {
  openModal(
    'Report an issue',
    '<p>Reporting a wrong location or a broken feed needs a signed-in account, so the report can be traced and answered.</p><p>The report form arrives with the accounts build.</p>',
    'Nothing is sent anywhere from this page yet.'
  );
}

/* ── layer switching ─────────────────────────────────────── */
function setLayer(layer) {
  if (!LAYERS[layer]) return;
  state.visible.add(layer);
  state.layer = layer;
  state.selected = null;
  $$('.layer-pill').forEach((b) => b.classList.toggle('on', state.visible.has(b.dataset.layer)));
  closeDetail();
  renderLayer();
  updateBar({ country: '—', city: '—', lat: null, lng: null });
  loadFeed(layer);
  scheduleRefresh(layer);
}

/* Pills show and hide a layer; the globe always carries the rest. */
function toggleLayer(layer) {
  if (!LAYERS[layer]) return;
  if (state.visible.has(layer)) {
    if (state.visible.size === 1) {
      toast('At least one layer stays on.');
      return;
    }
    state.visible.delete(layer);
  } else {
    state.visible.add(layer);
    loadFeed(layer);
    scheduleRefresh(layer);
  }
  state.layer = state.visible.has(layer) ? layer : [...state.visible][0];
  const btn = $(`.layer-pill[data-layer="${layer}"]`);
  if (btn) btn.classList.toggle('on', state.visible.has(layer));
  renderLayer();
  updateLayerPanel();
}

function updateBar({ country, city, lat, lng }) {
  state.focus = { country, city, lat, lng };
  $('#bCountry').textContent = country || '—';
  $('#bCity').textContent = city || '—';
  $('#bCoords').textContent =
    typeof lat === 'number' && typeof lng === 'number'
      ? `${lat.toFixed(3)}°, ${lng.toFixed(3)}°`
      : '—';
  updateLayerPanel();
}

/* ── selects, chips ──────────────────────────────────────── */
function buildFilters() {
  const countrySel = $('#countrySelect');
  const countries = [...new Set(CAMERAS.map((c) => c.country))].sort((a, b) => a.localeCompare(b));
  countries.forEach((c) => {
    const o = document.createElement('option');
    o.value = c;
    o.textContent = c;
    countrySel.appendChild(o);
  });

  const cats = ['All', ...new Set(CAMERAS.map((c) => c.category))];
  const chipHost = $('#categoryChips');
  cats.forEach((cat) => {
    const b = document.createElement('button');
    b.className = `chip${cat === 'All' ? ' on' : ''}`;
    b.textContent = cat;
    b.addEventListener('click', () => {
      state.category = cat;
      $$('.chip', chipHost).forEach((x) => x.classList.toggle('on', x === b));
      renderLayer();
    });
    chipHost.appendChild(b);
  });
}

function buildCities() {
  const sel = $('#citySelect');
  const cities = [...new Set(
    CAMERAS.filter((c) => !state.country || c.country === state.country).map((c) => c.city)
  )].sort((a, b) => a.localeCompare(b));

  sel.innerHTML = '<option value="">All cities</option>';
  cities.forEach((c) => {
    const o = document.createElement('option');
    o.value = c;
    o.textContent = c;
    sel.appendChild(o);
  });
  sel.value = state.city;
}

/* Rebuild the camera filter controls once the live list has arrived. */
function refreshCameraFilters() {
  const countrySel = $('#countrySelect');
  const citySel = $('#citySelect');
  const chipHost = $('#categoryChips');
  if (!countrySel || !citySel || !chipHost) return;

  countrySel.innerHTML = '<option value="">All countries</option>';
  [...new Set(CAMERAS.map((c) => c.country))].sort((a, b) => a.localeCompare(b)).forEach((c) => {
    const o = document.createElement('option');
    o.value = c; o.textContent = c;
    countrySel.appendChild(o);
  });
  countrySel.value = state.country;

  citySel.innerHTML = '<option value="">All cities</option>';
  [...new Set(CAMERAS.filter((c) => !state.country || c.country === state.country).map((c) => c.city))]
    .sort((a, b) => a.localeCompare(b))
    .forEach((c) => {
      const o = document.createElement('option');
      o.value = c; o.textContent = c;
      citySel.appendChild(o);
    });
  citySel.value = state.city;

  chipHost.innerHTML = '';
  ['All', ...new Set(CAMERAS.map((c) => c.category))].forEach((cat) => {
    const b = document.createElement('button');
    b.className = `chip${cat === state.category ? ' on' : ''}`;
    b.textContent = cat;
    b.addEventListener('click', () => {
      state.category = cat;
      $$('.chip', chipHost).forEach((x) => x.classList.toggle('on', x === b));
      renderLayer();
      updateLayerPanel();
    });
    chipHost.appendChild(b);
  });
}

/* ── search ──────────────────────────────────────────────── */
function searchPool() {
  const pool = [];
  CAMERAS.forEach((c) =>
    pool.push({ type: 'Camera', label: c.name, hint: `${c.city} · ${c.country}`, lat: c.lat, lng: c.lng, camera: c })
  );
  CITIES.forEach((c) =>
    pool.push({ type: 'City', label: c.name, hint: c.country, lat: c.lat, lng: c.lng, place: c })
  );
  state.countries.forEach((c) =>
    pool.push({ type: 'Country', label: c.name, hint: 'Country', lat: c.lat, lng: c.lng, country: c.name })
  );
  [...new Set(CAMERAS.map((c) => c.category))].forEach((cat) =>
    pool.push({ type: 'Category', label: cat, hint: 'Camera category', category: cat })
  );
  return pool;
}

function suggest(q) {
  const nq = normalize(q);
  if (!nq) return [];
  const starts = [];
  const contains = [];
  for (const item of searchPool()) {
    const hay = normalize(`${item.label} ${item.hint}`);
    if (normalize(item.label).startsWith(nq)) starts.push(item);
    else if (hay.includes(nq)) contains.push(item);
  }
  const order = { Camera: 0, City: 1, Country: 2, Category: 3 };
  const sortFn = (a, b) => order[a.type] - order[b.type];
  return [...starts.sort(sortFn), ...contains.sort(sortFn)].slice(0, 8);
}

function renderSuggestions(q) {
  const ul = $('#suggestions');
  const items = suggest(q);
  ul.innerHTML = '';
  if (!q.trim()) { ul.hidden = true; return; }
  if (!items.length) {
    ul.innerHTML = '<li class="empty-row">No country, city or camera matches that.</li>';
    ul.hidden = false;
    return;
  }
  items.forEach((item) => {
    const li = document.createElement('li');
    li.innerHTML = `<span class="tag">${item.type}</span><span>${item.label}</span>
      <span style="margin-left:auto;color:var(--ink-mute);font-size:10.5px">${item.hint}</span>`;
    li.addEventListener('click', () => {
      ul.hidden = true;
      $('#searchInput').value = item.label;
      applySearch(item.label);
    });
    ul.appendChild(li);
  });
  ul.hidden = false;
}

function applySearch(rawQuery) {
  let query = rawQuery;
  let q = normalize(query);
  if (!q) return;

  const exactMatch = CAMERAS.some((c) => normalize(c.name) === q)
    || CITIES.some((c) => normalize(c.name) === q)
    || state.countries.some((c) => normalize(c.name) === q)
    || [...new Set(CAMERAS.map((c) => c.category))].some((c) => normalize(c) === q);
  if (!exactMatch) {
    const best = suggest(query)[0];
    if (best) {
      query = best.label;
      q = normalize(query);
    }
  }

  const cam = CAMERAS.find((c) => normalize(c.name) === q);
  if (cam) { selectItem('camera', cam); return; }

  const city = CITIES.find((c) => normalize(c.name) === q);
  if (city) {
    state.country = ''; state.city = ''; state.category = 'All'; state.availability = 'all';
    $('#countrySelect').value = ''; buildCities();
    $$('.chip').forEach((x) => x.classList.toggle('on', x.textContent === 'All'));
    $$('#availability button').forEach((x) => x.classList.toggle('on', x.dataset.avail === 'all'));
    renderLayer();
    flyTo(city.lat, city.lng, 0.75);
    updateBar({ country: city.country, city: city.name, lat: city.lat, lng: city.lng });
    return;
  }

  const country = state.countries.find((c) => normalize(c.name) === q)
    || state.countries.find((c) => normalize(c.name).includes(q));
  if (country) {
    const hits = CAMERAS.filter((c) => normalize(c.country) === normalize(country.name));
    state.country = hits.length ? hits[0].country : '';
    state.city = '';
    state.category = 'All';
    state.availability = 'all';
    $('#countrySelect').value = state.country;
    buildCities();
    renderLayer();
    flyTo(country.lat, country.lng, 1.25);
    updateBar({ country: country.name, city: '—', lat: country.lat, lng: country.lng });
    return;
  }

  const cat = [...new Set(CAMERAS.map((c) => c.category))].find((c) => normalize(c) === q);
  if (cat) {
    state.category = cat;
    $$('.chip').forEach((x) => x.classList.toggle('on', normalize(x.textContent) === q));
    renderLayer();
    return;
  }

  const loose = CAMERAS.find((c) => normalize(`${c.name} ${c.city} ${c.country}`).includes(q));
  if (loose) { selectItem('camera', loose); return; }

  toast(`Nothing matched “${query}”. Try a country, a city or a camera name.`);
}

/* ── nav + misc wiring ───────────────────────────────────── */
function wireUI() {
  $$('.layer-pill').forEach((btn) =>
    btn.addEventListener('click', () => toggleLayer(btn.dataset.layer))
  );

  const searchInput = $('#searchInput');
  searchInput.addEventListener('input', (e) => renderSuggestions(e.target.value));
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      $('#suggestions').hidden = true;
      applySearch(searchInput.value);
    }
    if (e.key === 'Escape') {
      $('#suggestions').hidden = true;
      searchInput.blur();
    }
  });
  searchInput.addEventListener('focus', (e) => {
    if (e.target.value.trim()) renderSuggestions(e.target.value);
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.search-wrap')) $('#suggestions').hidden = true;
  });
  $('#searchGo').addEventListener('click', () => {
    $('#suggestions').hidden = true;
    applySearch(searchInput.value);
  });

  $('#countrySelect').addEventListener('change', (e) => {
    state.country = e.target.value;
    state.city = '';
    buildCities();
    renderLayer();
    const c = CAMERAS.find((x) => x.country === state.country);
    if (c) {
      flyTo(c.lat, c.lng, 1.1);
      updateBar({ country: c.country, city: '—', lat: c.lat, lng: c.lng });
    } else {
      const geo = state.countries.find((x) => normalize(x.name) === normalize(state.country));
      if (geo) flyTo(geo.lat, geo.lng, 1.2);
      updateBar({ country: state.country || '—', city: '—', lat: geo ? geo.lat : null, lng: geo ? geo.lng : null });
    }
  });

  $('#citySelect').addEventListener('change', (e) => {
    state.city = e.target.value;
    renderLayer();
    const c = CAMERAS.find((x) => x.city === state.city);
    if (c) {
      flyTo(c.lat, c.lng, 0.85);
      updateBar({ country: c.country, city: c.city, lat: c.lat, lng: c.lng });
    }
  });

  $$('#availability button').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.availability = btn.dataset.avail;
      $$('#availability button').forEach((b) => b.classList.toggle('on', b === btn));
      renderLayer();
    });
  });

  $('#favBtn').addEventListener('click', () => {
    if (!state.selected) return;
    const id = state.selected.id;
    if (state.favourites.has(id)) {
      state.favourites.delete(id);
      toast('Removed from favourites.');
    } else {
      state.favourites.add(id);
      toast('Saved to favourites. Sign-in is required to keep it across visits.');
    }
    $('#favBtn').classList.toggle('on', state.favourites.has(id));
  });

  $$('[data-close]').forEach((b) =>
    b.addEventListener('click', () => {
      $('#leftPanel').classList.remove('open');
      $('#rightPanel').classList.remove('open');
    })
  );
  $('#toggleLeft').addEventListener('click', () => {
    $('#leftPanel').classList.toggle('open');
    $('#rightPanel').classList.remove('open');
  });
  $('#toggleRight').addEventListener('click', () => {
    $('#rightPanel').classList.toggle('open');
    $('#leftPanel').classList.remove('open');
  });

  $$('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nav = btn.dataset.nav;
      if (nav === 'explore') {
        $$('.navlink').forEach((n) => n.classList.toggle('is-active', n.dataset.nav === 'explore'));
        flyTo(22, 10, 2.3, 1600);
        $('#leftPanel').classList.remove('open');
        $('#rightPanel').classList.remove('open');
        return;
      }
      if (nav === 'public') {
        state.availability = 'available';
        $$('#availability button').forEach((b) => b.classList.toggle('on', b.dataset.avail === 'available'));
        renderLayer();
        toast('Showing publicly accessible cameras only.');
        return;
      }
      if (nav === 'connect') {
        openModal(
          'Connect your camera',
          `<p>Owners will be able to register a camera, set its category and location, connect it through a secure server-side gateway, prove ownership and choose who may watch.</p>
           <p>This page is the explore surface only. The owner flow is a separate, signed-in area in the full build.</p>
           <p>Private RTSP credentials are never entered here, and no camera is ever discovered by scanning.</p>`,
          'No camera connection is possible from this page.'
        );
        return;
      }
      if (nav === 'about') {
        openModal(
          'About K2',
          `<p>One planet, looked at layer by layer: live aircraft, live seismic activity, current weather, the space station overhead, recent world events and a directory of camera locations.</p>
           <p>Flights come from the adsb.fi community ADS-B network, quakes from the USGS catalogue, weather from Open-Meteo, the station from WhereTheISS.at and headlines from Wikipedia. Each layer states its source.</p>
           <p>Camera video is not connected yet. Nothing on this site pretends to be a live camera.</p>`,
          'Sources are credited on every layer.'
        );
        return;
      }
      if (nav === 'login' || nav === 'register') {
        openModal(
          nav === 'login' ? 'Log in' : 'Create an account',
          '<p>Accounts will unlock favourites, camera ownership, sharing permissions and reports.</p><p>Sign-in is part of the full build and is not active on this page.</p>',
          'No credentials are collected here.'
        );
      }
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeModal();
      $('#leftPanel').classList.remove('open');
      $('#rightPanel').classList.remove('open');
    }
  });
}

/* ── HUD telemetry ───────────────────────────────────────── */
function initHud() {
  const clock = $('#hudClock');
  const latEl = $('#hudLat');
  const lngEl = $('#hudLng');
  const altEl = $('#hudAlt');
  const trackedEl = $('#hudTracked');
  const linkEl = $('#hudLink');
  if (!clock) return;

  const tickClock = () => {
    const now = new Date();
    clock.textContent = now.toISOString().slice(11, 19);
  };
  tickClock();
  setInterval(tickClock, 1000);

  setInterval(() => {
    if (!globe) return;
    const pov = globe.pointOfView();
    if (latEl) latEl.textContent = `${Math.abs(pov.lat).toFixed(2)}°${pov.lat >= 0 ? 'N' : 'S'}`;
    if (lngEl) lngEl.textContent = `${Math.abs(pov.lng).toFixed(2)}°${pov.lng >= 0 ? 'E' : 'W'}`;
    if (altEl) altEl.textContent = `${Math.round(pov.altitude * 6371).toLocaleString()} km`;

    document.querySelectorAll('#hudLinks li').forEach((li) => {
      li.classList.toggle('on', li.dataset.link === state.layer);
    });

    const f = feedOf(state.layer);
    const rows = state.layer === 'cameras' ? filteredCameras() : (f ? f.rows : []);
    if (trackedEl) trackedEl.textContent = String(rows.length);
    if (linkEl) {
      const ok = f ? !f.error : true;
      linkEl.textContent = ok ? 'ONLINE' : 'DEGRADED';
      linkEl.classList.toggle('is-live', ok);
    }
  }, 500);
}

/* ── boot ────────────────────────────────────────────────── */
async function boot() {
  buildFilters();
  buildCities();
  wireUI();
  updateBar({ country: '—', city: '—', lat: null, lng: null });
  initGlobe();
  initHud();
  loadGeoData();

  const params = new URLSearchParams(location.search);
  const wantedLayer = params.get('layer');

  $$('.layer-pill').forEach((b) => b.classList.add('on'));

  if (wantedLayer && LAYERS[wantedLayer] && wantedLayer !== state.layer) {
    setLayer(wantedLayer);
  } else {
    renderLayer();
    if (wantedLayer === 'cameras') setTimeout(() => flyTo(40.7128, -74.006, 0.35, 1800), 900);
  }

  // every feed starts by itself, and the globe keeps moving between updates
  LIVE_LAYERS.forEach((key) => {
    loadFeed(key);
    scheduleRefresh(key);
  });
  setInterval(() => renderAll(), 1000);

  // small read-only hook for checking live state from the console
  window.K2_TRACE = {
    total: trackedTotal,
    flight(id) {
      const f = feedOf('flights').rows.find((r) => r.id === id) || feedOf('flights').rows[0];
      return f ? { id: f.id, ...flightPosition(f) } : null;
    }
  };

  const wanted = params.get('camera');
  if (wanted) {
    try {
      await window.WORLD_EYE.loadCameras();
    } catch (err) {
      return;
    }
    const cam = CAMERAS.find((c) => c.id === wanted);
    if (!cam) return;
    if (state.layer !== 'cameras') setLayer('cameras');
    renderLayer();
    setTimeout(() => selectItem('camera', cam), 500);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}

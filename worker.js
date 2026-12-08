/* ═══════════════════════════════════════════════════════════════
   WORLD EYE — Edge deployment (Cloudflare Worker)

   The browser cannot call the ADS-B network or the city camera
   index directly (neither sends CORS headers), so this Worker
   serves the static site and the three small relays it needs:

     /api/flights       merged ADS-B snapshot  (45s cache)
     /api/cameras       NYC DOT camera index   (10min cache)
     /api/camera-image  one camera's live JPEG (never cached)

   Everything else falls through to the static assets.
   ═══════════════════════════════════════════════════════════════ */

const UA = 'WorldEye/1.0 (public prototype; feed relay)';

/* Dense airspace regions, 250 nm each. */
const REGIONS = [
  [50.0, 10.0], [51.5, -0.1], [39.0, -77.0], [37.0, -119.0],
  [35.0, 120.0], [35.7, 139.7], [13.0, 80.0], [1.4, 103.8],
  [25.0, 45.0], [-30.0, 145.0], [-15.0, -50.0], [-20.0, -65.0],
  [-5.0, 25.0], [-1.3, 36.8], [19.4, -99.1], [55.8, 37.6]
];

const FLIGHT_TTL = 45 * 1000;
const CAMERA_TTL = 10 * 60 * 1000;
const CAMERA_INDEX = 'https://webcams.nyctmc.org/api/cameras';

/* Per-isolate snapshot cache: cheap, and the next isolate simply refetches. */
const memory = {
  flights: { at: 0, data: null },
  cameras: { at: 0, data: null }
};

const json = (payload, status, hint) =>
  new Response(JSON.stringify(payload), {
    status: status || 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-feed': hint || 'live'
    }
  });

/* ── flights ─────────────────────────────────────────────── */
/* Two community networks publish the same ADS-B data. Either can refuse a
   datacenter address (they rate-limit and challenge cloud traffic), so each
   is tried in turn and the first usable answer wins. When both refuse, the
   API says so and the layer shows its retry state instead of inventing data. */
const FLIGHT_SOURCES = [
  (lat, lon) => `https://opendata.adsb.fi/api/v2/lat/${lat}/lon/${lon}/dist/250`,
  (lat, lon) => `https://api.adsb.lol/v2/point/${lat}/${lon}/250`
];

async function fetchRegion(lat, lon, sourceIndex) {
  const url = FLIGHT_SOURCES[sourceIndex](lat, lon);
  const res = await fetch(url, {
    headers: { 'user-agent': UA, accept: 'application/json' },
    cf: { cacheTtl: 0 }
  });
  if (!res.ok) return null;
  const data = await res.json();
  return { list: data.aircraft || data.ac || [], ok: true };
}

function mergeInto(bucket, list) {
  for (const ac of list) {
    if (ac.lat == null || ac.lon == null) continue;
    const id = ac.hex;
    if (!id || bucket.has(id)) continue;
    const alt = ac.alt_baro;
    bucket.set(id, {
      id,
      callsign: (ac.flight || '').trim(),
      reg: ac.r || '',
      type: ac.t || '',
      alt: typeof alt === 'number' ? alt : null,
      gs: typeof ac.gs === 'number' ? ac.gs : null,
      track: typeof ac.track === 'number' ? ac.track : null,
      lat: ac.lat,
      lon: ac.lon,
      ground: Boolean(ac.ground || alt === 'ground')
    });
  }
}

async function flightsPayload() {
  if (memory.flights.data && Date.now() - memory.flights.at < FLIGHT_TTL) {
    return json(memory.flights.data, 200, 'hit');
  }

  for (let sourceIndex = 0; sourceIndex < FLIGHT_SOURCES.length; sourceIndex += 1) {
    const results = await Promise.all(
      REGIONS.map(([lat, lon]) => fetchRegion(lat, lon, sourceIndex).catch(() => null))
    );

    const answered = results.filter((r) => r && r.ok).length;
    if (!answered) continue; // this network refused every region, try the next

    const bucket = new Map();
    for (const r of results) if (r && r.ok) mergeInto(bucket, r.list);

    const aircraft = [...bucket.values()];
    if (!aircraft.length) continue;

    const payload = {
      source: sourceIndex === 0 ? 'adsb.fi community network' : 'adsb.lol community network',
      updated: Math.floor(Date.now() / 1000),
      count: aircraft.length,
      aircraft
    };
    memory.flights = { at: Date.now(), data: payload };
    return json(payload);
  }

  if (memory.flights.data) return json(memory.flights.data, 200, 'stale');
  return json(
    {
      error: 'Flight networks are refusing this server',
      detail: 'The free ADS-B networks rate-limit cloud addresses; run the bundled relay or a paid API key for this layer.'
    },
    503
  );
}

/* ── cameras ─────────────────────────────────────────────── */
async function camerasPayload() {
  if (memory.cameras.data && Date.now() - memory.cameras.at < CAMERA_TTL) {
    return json(memory.cameras.data);
  }

  try {
    const res = await fetch(CAMERA_INDEX, {
      headers: { 'user-agent': UA, accept: 'application/json' }
    });
    if (!res.ok) throw new Error(`camera index answered ${res.status}`);
    const raw = await res.json();

    const cameras = raw
      .filter((c) => c && c.id && typeof c.latitude === 'number')
      .map((c) => ({
        id: c.id,
        name: c.name || '',
        area: c.area || '',
        lat: c.latitude,
        lng: c.longitude,
        online: String(c.isOnline).toLowerCase() === 'true'
      }));

    if (!cameras.length) throw new Error('camera index empty');

    const payload = {
      count: cameras.length,
      online: cameras.filter((c) => c.online).length,
      cameras
    };
    memory.cameras = { at: Date.now(), data: payload };
    return json(payload);
  } catch (err) {
    if (memory.cameras.data) return json(memory.cameras.data);
    return json({ error: 'camera index unavailable', detail: String(err) }, 503);
  }
}

async function cameraImage(id) {
  const url = `${CAMERA_INDEX}/${encodeURIComponent(id)}/image`;
  const res = await fetch(url, { headers: { 'user-agent': UA } });
  if (!res.ok) return new Response('camera image unavailable', { status: 502 });
  return new Response(res.body, {
    status: 200,
    headers: {
      'content-type': res.headers.get('content-type') || 'image/jpeg',
      'cache-control': 'no-store'
    }
  });
}

/* ── entry ───────────────────────────────────────────────── */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/flights') return flightsPayload();
    if (url.pathname === '/api/cameras') return camerasPayload();
    if (url.pathname === '/api/camera-image') {
      const id = url.searchParams.get('id');
      if (!id) return new Response('camera id missing', { status: 400 });
      return cameraImage(id);
    }

    return env.ASSETS.fetch(request);
  }
};

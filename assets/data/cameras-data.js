/* ═══════════════════════════════════════════════════════════
   WORLD EYE — shared camera list + reference cities

   Cameras come from New York City's public traffic camera network,
   fetched through this site's own relay (no key, no account). The
   list is shared by the globe, the camera grid and the viewer so
   all three always describe the same cameras.
   ═══════════════════════════════════════════════════════════ */
(function () {
  const CAMERAS = [];

  const CITIES = [
    { name: 'Tokyo', country: 'Japan', lat: 35.6762, lng: 139.6503 },
    { name: 'Paris', country: 'France', lat: 48.8566, lng: 2.3522 },
    { name: 'London', country: 'United Kingdom', lat: 51.5072, lng: -0.1276 },
    { name: 'New York', country: 'United States of America', lat: 40.7128, lng: -74.006 },
    { name: 'Singapore', country: 'Singapore', lat: 1.3521, lng: 103.8198 },
    { name: 'Seoul', country: 'South Korea', lat: 37.5665, lng: 126.978 },
    { name: 'Berlin', country: 'Germany', lat: 52.52, lng: 13.405 },
    { name: 'Madrid', country: 'Spain', lat: 40.4168, lng: -3.7038 },
    { name: 'Cairo', country: 'Egypt', lat: 30.0444, lng: 31.2357 },
    { name: 'Mexico City', country: 'Mexico', lat: 19.4326, lng: -99.1332 },
    { name: 'Buenos Aires', country: 'Argentina', lat: -34.6037, lng: -58.3816 },
    { name: 'Auckland', country: 'New Zealand', lat: -36.8485, lng: 174.7633 },
    { name: 'Moscow', country: 'Russia', lat: 55.7558, lng: 37.6173 },
    { name: 'Prague', country: 'Czechia', lat: 50.0755, lng: 14.4378 },
    { name: 'Dublin', country: 'Ireland', lat: 53.3498, lng: -6.2603 },
    { name: 'Oslo', country: 'Norway', lat: 59.9139, lng: 10.7522 },
    { name: 'Stockholm', country: 'Sweden', lat: 59.3293, lng: 18.0686 },
    { name: 'Helsinki', country: 'Finland', lat: 60.1699, lng: 24.9384 },
    { name: 'Athens', country: 'Greece', lat: 37.9838, lng: 23.7275 },
    { name: 'Barcelona', country: 'Spain', lat: 41.3874, lng: 2.1686 },
    { name: 'Rome', country: 'Italy', lat: 41.9028, lng: 12.4964 },
    { name: 'Vienna', country: 'Austria', lat: 48.2082, lng: 16.3738 },
    { name: 'Zurich', country: 'Switzerland', lat: 47.3769, lng: 8.5417 },
    { name: 'Toronto', country: 'Canada', lat: 43.6532, lng: -79.3832 },
    { name: 'Chicago', country: 'United States of America', lat: 41.8781, lng: -87.6298 },
    { name: 'San Francisco', country: 'United States of America', lat: 37.7749, lng: -122.4194 },
    { name: 'Miami', country: 'United States of America', lat: 25.7617, lng: -80.1918 },
    { name: 'Jakarta', country: 'Indonesia', lat: -6.2088, lng: 106.8456 },
    { name: 'Shanghai', country: 'China', lat: 31.2304, lng: 121.4737 },
    { name: 'Delhi', country: 'India', lat: 28.6139, lng: 77.209 },
    { name: 'Doha', country: 'Qatar', lat: 25.2854, lng: 51.531 },
    { name: 'Reykjavík', country: 'Iceland', lat: 64.1466, lng: -21.9426 }
  ];

  /* The network runs nearly a thousand cameras across five boroughs. Plotting
     every one of them as a labelled marker buries the map, so an even spread
     across the boroughs is used and the panel says how many are shown. */
  const PLOT_LIMIT = 180;

  function spreadAcrossBoroughs(list) {
    const byArea = new Map();
    list.forEach((cam) => {
      const area = cam.area || 'New York City';
      if (!byArea.has(area)) byArea.set(area, []);
      byArea.get(area).push(cam);
    });
    const areas = [...byArea.keys()].sort();
    const picked = [];
    for (let round = 0; picked.length < PLOT_LIMIT; round += 1) {
      let added = false;
      areas.forEach((area) => {
        const cam = byArea.get(area)[round];
        if (cam && picked.length < PLOT_LIMIT) {
          picked.push(cam);
          added = true;
        }
      });
      if (!added) break;
    }
    return picked;
  }

  let pending = null;

  async function loadCameras() {
    if (pending) return pending;

    pending = (async () => {
      const res = await fetch('/api/cameras', {
        cache: 'no-store',
        headers: { Accept: 'application/json' }
      });
      if (!res.ok) throw new Error(`camera list answered ${res.status}`);

      const data = await res.json();
      if (!Array.isArray(data.cameras)) throw new Error(data.error || 'camera list missing');

      const online = data.cameras.filter(
        (cam) => cam.online && typeof cam.lat === 'number' && typeof cam.lng === 'number'
      );
      if (!online.length) throw new Error('no cameras are online right now');

      const rows = spreadAcrossBoroughs(online).map((cam) => ({
        id: cam.id,
        name: cam.name,
        country: 'United States of America',
        city: cam.area || 'New York City',
        lat: cam.lat,
        lng: cam.lng,
        category: 'Traffic',
        status: 'available',
        access: 'Public view — NYC DOT',
        verified: true,
        image: `/api/camera-image?id=${encodeURIComponent(cam.id)}`
      }));

      CAMERAS.length = 0;
      CAMERAS.push(...rows);
      window.WORLD_EYE.online = online.length || rows.length;
      return rows;
    })();

    pending.catch(() => {
      pending = null; // let the next attempt retry
    });

    return pending;
  }

  window.WORLD_EYE = { CAMERAS, CITIES, loadCameras, online: 0 };
})();

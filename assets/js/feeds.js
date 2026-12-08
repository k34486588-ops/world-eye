/* ═══════════════════════════════════════════════════════════
   WORLD EYE — live feed adapters
   Every row returned here comes from a real, public source.
   Nothing is generated. If a source fails, the caller is told
   it failed — it never gets stand-in data.

     flights  adsb.fi community ADS-B network (via /api/flights)
     news     Wikipedia Current events (via the MediaWiki API)
     quakes   USGS earthquake catalogue
     weather  Open-Meteo current conditions
     iss      WhereTheISS.at
   ═══════════════════════════════════════════════════════════ */

window.WORLD_FEEDS = (() => {
  async function getJSON(url, timeoutMs = 20000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        cache: 'no-store',
        signal: controller.signal,
        headers: { Accept: 'application/json' }
      });
      if (!res.ok) throw new Error(`feed answered ${res.status}`);
      return await res.json();
    } catch (err) {
      if (err && err.name === 'AbortError') throw new Error('feed timed out');
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  const WMO = {
    0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast',
    45: 'Fog', 48: 'Freezing fog', 51: 'Light drizzle', 53: 'Drizzle', 55: 'Dense drizzle',
    56: 'Freezing drizzle', 57: 'Freezing drizzle',
    61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Freezing rain', 67: 'Freezing rain',
    71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains',
    80: 'Rain showers', 81: 'Rain showers', 82: 'Violent showers',
    85: 'Snow showers', 86: 'Heavy snow showers',
    95: 'Thunderstorm', 96: 'Thunderstorm with hail', 99: 'Thunderstorm with hail'
  };

  const WEATHER_CITIES = [
    { name: 'London', country: 'United Kingdom', lat: 51.5072, lng: -0.1276 },
    { name: 'Paris', country: 'France', lat: 48.8566, lng: 2.3522 },
    { name: 'Berlin', country: 'Germany', lat: 52.52, lng: 13.405 },
    { name: 'Madrid', country: 'Spain', lat: 40.4168, lng: -3.7038 },
    { name: 'Rome', country: 'Italy', lat: 41.9028, lng: 12.4964 },
    { name: 'Athens', country: 'Greece', lat: 37.9838, lng: 23.7275 },
    { name: 'Istanbul', country: 'Türkiye', lat: 41.0082, lng: 28.9784 },
    { name: 'Moscow', country: 'Russia', lat: 55.7558, lng: 37.6173 },
    { name: 'Reykjavík', country: 'Iceland', lat: 64.1466, lng: -21.9426 },
    { name: 'Cairo', country: 'Egypt', lat: 30.0444, lng: 31.2357 },
    { name: 'Lagos', country: 'Nigeria', lat: 6.5244, lng: 3.3792 },
    { name: 'Nairobi', country: 'Kenya', lat: -1.2921, lng: 36.8219 },
    { name: 'Cape Town', country: 'South Africa', lat: -33.9249, lng: 18.4241 },
    { name: 'Dubai', country: 'United Arab Emirates', lat: 25.2048, lng: 55.2708 },
    { name: 'Mumbai', country: 'India', lat: 19.076, lng: 72.8777 },
    { name: 'Singapore', country: 'Singapore', lat: 1.3521, lng: 103.8198 },
    { name: 'Bangkok', country: 'Thailand', lat: 13.7563, lng: 100.5018 },
    { name: 'Tokyo', country: 'Japan', lat: 35.6762, lng: 139.6503 },
    { name: 'Seoul', country: 'South Korea', lat: 37.5665, lng: 126.978 },
    { name: 'Shanghai', country: 'China', lat: 31.2304, lng: 121.4737 },
    { name: 'Sydney', country: 'Australia', lat: -33.8688, lng: 151.2093 },
    { name: 'Auckland', country: 'New Zealand', lat: -36.8485, lng: 174.7633 },
    { name: 'New York', country: 'United States', lat: 40.7128, lng: -74.006 },
    { name: 'Chicago', country: 'United States', lat: 41.8781, lng: -87.6298 },
    { name: 'Los Angeles', country: 'United States', lat: 34.0522, lng: -118.2437 },
    { name: 'São Paulo', country: 'Brazil', lat: -23.5505, lng: -46.6333 },
    { name: 'Buenos Aires', country: 'Argentina', lat: -34.6037, lng: -58.3816 },
    { name: 'Mexico City', country: 'Mexico', lat: 19.4326, lng: -99.1332 }
  ];

  const pad = (n) => String(n).padStart(2, '0');

  return {
    /* The live camera network is loaded by assets/data/cameras-data.js so the
       camera grid and the globe share one list. */
    cameras: () => window.WORLD_EYE.loadCameras(),

    WEATHER_CITIES,
    WMO,

    /* Live aircraft positions, relayed same-origin because the upstream
       ADS-B network does not send CORS headers. */
    async flights() {
      const j = await getJSON('/api/flights');
      const rows = (j.aircraft || [])
        .filter((a) => !a.ground && typeof a.lat === 'number')
        .map((a) => ({
          id: a.id,
          callsign: a.callsign || a.reg || a.id.toUpperCase(),
          reg: a.reg || '—',
          type: a.type || '—',
          altitude: typeof a.alt === 'number' ? Math.round(a.alt * 0.3048) : null,
          speed: typeof a.gs === 'number' ? Math.round(a.gs * 1.852) : null,
          heading: typeof a.track === 'number' ? Math.round(a.track) : null,
          lat: a.lat,
          lng: a.lon
        }));
      return rows;
    },

    /* Wikipedia Current events: the day's logged world events, located
       through the coordinates of the articles each entry links to. */
    async news() {
      const parsePage = (title) =>
        getJSON(
          'https://en.wikipedia.org/w/api.php?action=parse&page=' + encodeURIComponent(title) +
            '&prop=text&format=json&origin=*&formatversion=2'
        ).catch(() => null);

      const collect = (html, dayLabel) => {
        const out = [];
        if (!html) return out;
        const doc = new DOMParser().parseFromString(html, 'text/html');
        [...doc.querySelectorAll('li')].forEach((li, index) => {
          const first = li.querySelector('a[title]');
          let text = (li.textContent || '').replace(/\s+/g, ' ').trim();
          // entries often repeat the bold article title before the sentence
          const lead = first ? (first.textContent || '').trim() : '';
          if (lead && text.toLowerCase().startsWith(lead.toLowerCase())) {
            text = text.slice(lead.length).trim();
          }
          if (text.length < 40) return; // skips edit/history chrome
          const links = [...li.querySelectorAll('a[title]')]
            .map((a) => a.getAttribute('title'))
            .filter((t) => t && !/^(Special|Portal|File|Category|Help|Wikipedia):/.test(t));
          if (!links.length) return;
          out.push({ id: `ce-${dayLabel}-${index}`, headline: text, links, day: dayLabel });
        });
        return out;
      };

      const monthName = (d) => d.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });
      const days = [0, 1, 2].map((back) => {
        const d = new Date();
        d.setUTCDate(d.getUTCDate() - back);
        return d;
      });

      const pages = await Promise.all(
        days.map((d) => parsePage(`Portal:Current_events/${d.getUTCFullYear()}_${monthName(d)}_${d.getUTCDate()}`))
      );

      let items = [];
      pages.forEach((page, di) => {
        const html = page && page.parse && page.parse.text;
        items.push(...collect(html, days[di].toISOString().slice(0, 10)));
      });

      /* The device clock can be wrong, or ahead of Wikipedia, and then the dated
         pages simply do not exist. The undated portal always shows whatever
         Wikipedia itself treats as the current day, so it is the safety net. */
      if (!items.length) {
        const portal = await parsePage('Portal:Current_events');
        items = collect(portal && portal.parse && portal.parse.text, new Date().toISOString().slice(0, 10));
      }

      if (!items.length) throw new Error('no events listed');

      const titles = [...new Set(items.flatMap((i) => i.links))].slice(0, 90);
      const coords = {};
      // MediaWiki accepts at most 50 titles per query, so batch the lookup.
      for (let i = 0; i < titles.length; i += 45) {
        const chunk = titles.slice(i, i + 45);
        try {
          const lookup = await getJSON(
            'https://en.wikipedia.org/w/api.php?action=query&prop=coordinates&format=json&origin=*&titles=' +
              encodeURIComponent(chunk.join('|'))
          );
          Object.values((lookup.query && lookup.query.pages) || {}).forEach((page) => {
            if (page.coordinates && page.coordinates[0]) coords[page.title] = page.coordinates[0];
          });
        } catch (err) {
          /* one chunk failing should not lose the others */
        }
      }

      return items
        .map((item) => {
          const place = item.links.find((t) => coords[t]);
          const c = place ? coords[place] : null;
          return {
            ...item,
            place: place ? place.replace(/_/g, ' ') : null,
            lat: c ? c.lat : null,
            lng: c ? c.lon : null,
            url: `https://en.wikipedia.org/wiki/${encodeURIComponent(place || item.links[0])}`
          };
        })
        .filter((i) => typeof i.lat === 'number');
    },

    /* USGS: every earthquake of magnitude 2.5+ in the past day. */
    async quakes() {
      const j = await getJSON('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson');
      const rows = (j.features || [])
        .filter((f) => f.geometry && f.geometry.coordinates)
        .map((f) => ({
          id: f.id,
          mag: f.properties.mag,
          place: f.properties.place || 'Unlocated event',
          time: f.properties.time,
          url: f.properties.url,
          depth: Math.round(f.geometry.coordinates[2]),
          lat: f.geometry.coordinates[1],
          lng: f.geometry.coordinates[0]
        }))
        .filter((q) => typeof q.lat === 'number' && typeof q.mag === 'number');
      rows.sort((a, b) => b.mag - a.mag);
      return rows;
    },

    /* Open-Meteo: current conditions for a fixed world city set. */
    async weather() {
      const lat = WEATHER_CITIES.map((c) => c.lat).join(',');
      const lng = WEATHER_CITIES.map((c) => c.lng).join(',');
      const j = await getJSON(
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}` +
          '&current=temperature_2m,weather_code,wind_speed_10m,relative_humidity_2m&timezone=UTC'
      );
      const list = Array.isArray(j) ? j : [j];
      return list.map((entry, i) => {
        const city = WEATHER_CITIES[i] || {};
        const cur = entry.current || {};
        return {
          id: `weather-${i}`,
          city: city.name,
          country: city.country,
          lat: city.lat,
          lng: city.lng,
          temp: typeof cur.temperature_2m === 'number' ? Math.round(cur.temperature_2m) : null,
          wind: typeof cur.wind_speed_10m === 'number' ? Math.round(cur.wind_speed_10m) : null,
          humidity: typeof cur.relative_humidity_2m === 'number' ? Math.round(cur.relative_humidity_2m) : null,
          code: cur.weather_code,
          condition: WMO[cur.weather_code] || 'Not reported',
          observed: cur.time
        };
      }).filter((w) => w.temp !== null);
    },

    /* WhereTheISS.at: the station's live position. */
    async iss() {
      const j = await getJSON('https://api.wheretheiss.at/v1/satellites/25544', 25000);
      return [{
        id: 'iss',
        lat: j.latitude,
        lng: j.longitude,
        altitude: Math.round(j.altitude),
        speed: Math.round(j.velocity),
        visibility: j.visibility,
        footprint: Math.round(j.footprint),
        timestamp: j.timestamp * 1000
      }];
    }
  };
})();

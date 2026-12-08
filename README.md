# K2

A live 3D Earth with a mission-control interface and voice control. Every layer is fed by a real
public data source — nothing on the globe is sample data.

![K2](docs/preview.png)

## Layers and where the data comes from

| Layer | Source | Notes |
| --- | --- | --- |
| Cameras | [NYC DOT traffic cameras](https://webcams.nyctmc.org/) | 976 public cameras, live images refreshed every 4 s |
| Flights | adsb.fi / adsb.lol community ADS-B | needs a relay (see below) |
| News | Wikipedia Current events API | today's logged world events, pinned by article coordinates |
| Quakes | [USGS](https://earthquake.usgs.gov/) M2.5+ feed | past 24 hours |
| Weather | [Open-Meteo](https://open-meteo.com/) | current conditions for 28 cities |
| ISS | [WhereTheISS.at](https://wheretheiss.at/) | live position, 20 s poll |

## Interface

- All six layers draw on the globe at the same time and start by themselves — nothing has to be
  switched on, clicked or asked for. The layer pills only show or hide a layer.
- Aircraft glide between feed updates using their own reported heading and ground speed.
- Live camera frames open inside the panel itself, refreshed every few seconds.
- JARVIS-style HUD: angular panels, orange telemetry strip, targeting reticle, compass ring, scan sweep.
- Live readouts: UTC clock, camera latitude/longitude/altitude, objects tracked, link health.
- Voice control (`voice.js`): speak or type commands —

  ```
  show flights · show cameras · show earthquakes · show the space station
  go to Tokyo · show me Paris · locate Iceland
  status report · how many aircraft · what time is it
  zoom in · zoom out · spin · stop spinning · reset view
  mute · unmute · help · stop listening
  ```

  Speech recognition uses the Web Speech API (Chrome/Edge/Safari). Microphone access is blocked
  inside embedded preview frames, so the console also accepts typed commands everywhere.

## Running it locally

Requires Python 3.9+ (no dependencies):

```bash
python3 server.py          # http://localhost:3000
```

`server.py` serves the static site and three same-origin relays:

- `GET /api/flights` — merges 16 ADS-B regions, 45 s cache
- `GET /api/cameras` — NYC DOT camera index, 10 min cache
- `GET /api/camera-image?id=…` — one camera's current JPEG

The relays exist because the ADS-B network and the camera index send no CORS headers, so a browser
cannot call them directly.

## Deploying to the edge

`worker.js` is the same three relays written as a Cloudflare Worker, plus static asset serving.
`sites.manifest.json` is the deployment manifest for Freebuff Sites (module `worker.js`, assets in
this folder).

> **Known limitation:** the free ADS-B networks rate-limit and challenge datacenter addresses, so
> the Flights layer reports "feed unavailable" on serverless hosting. The other five layers work
> normally there. For flights in production, either run `server.py` on a normal host or use a paid
> ADS-B API key.

## Layout

```
index.html      globe homepage (layers, search, detail panel, HUD, voice)
cameras.html    live camera grid with filters and thumbnails
watch.html      camera viewer (live image, 4 s refresh)
app.js          globe, layers, filters, selection, HUD telemetry
voice.js        speech recognition, command parsing, spoken replies
feeds.js        the six data adapters
cameras-data.js shared camera list loader + reference cities
styles.css      base theme        hud.css  HUD skin
server.py       local server + relays
worker.js       Cloudflare Worker version of the relays
```

## Credits

Data belongs to the named providers. Camera imagery is published by the City of New York.
News text comes from Wikipedia (CC BY-SA 4.0). Globe textures are public-domain NASA imagery.

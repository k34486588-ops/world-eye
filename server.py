#!/usr/bin/env python3
"""
WORLD EYE — static file server + live feed relay.

Why a relay exists: the ADS-B feed we use (adsb.fi community network) does not
send CORS headers, so a browser cannot call it directly. This same-origin relay
fetches a set of world regions, merges them, caches for a short window and
serves JSON at /api/flights.

Run:  python3 server.py            (serves this folder on :3000)
      PORT=8080 python3 server.py
"""

import json
import os
import threading
import time
import urllib.parse
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))

# Dense airspace regions, 250 nm each. Thirty-odd requests a minute keeps us
# far inside the network's published limits.
REGIONS = [
    (50.0, 10.0), (51.5, -0.1), (39.0, -77.0), (37.0, -119.0),
    (35.0, 120.0), (35.7, 139.7), (13.0, 80.0), (1.4, 103.8),
    (25.0, 45.0), (-30.0, 145.0), (-15.0, -50.0), (-20.0, -65.0),
    (-5.0, 25.0), (-1.3, 36.8), (19.4, -99.1), (55.8, 37.6),
]

CACHE_TTL = 45          # seconds a merged snapshot stays fresh
UPSTREAM_TIMEOUT = 20
UA = 'WorldEye/1.0 (public prototype; feed relay; contact via site owner)'

_cache = {'at': 0.0, 'payload': None, 'error': None}
_lock = threading.Lock()

# New York City's public traffic cameras: a JSON index plus one JPEG per
# camera. Both are relayed here so the page never talks to the city directly.
CAMERA_INDEX = 'https://webcams.nyctmc.org/api/cameras'
CAMERA_TTL = 600
_cams = {'at': 0.0, 'payload': None}

def fetch_region(lat, lon, dist=250):
    url = f'https://opendata.adsb.fi/api/v2/lat/{lat}/lon/{lon}/dist/{dist}'
    req = urllib.request.Request(url, headers={'User-Agent': UA})
    with urllib.request.urlopen(req, timeout=UPSTREAM_TIMEOUT) as res:
        return json.load(res)


def merge_region(bucket, lat, lon):
    try:
        data = fetch_region(lat, lon)
    except Exception:
        return
    for ac in data.get('aircraft', []):
        if ac.get('lat') is None or ac.get('lon') is None:
            continue
        hex_id = ac.get('hex')
        if not hex_id or hex_id in bucket:
            continue
        alt = ac.get('alt_baro')
        bucket[hex_id] = {
            'id': hex_id,
            'callsign': (ac.get('flight') or '').strip(),
            'reg': ac.get('r') or '',
            'type': ac.get('t') or '',
            'alt': alt if isinstance(alt, (int, float)) else None,
            'gs': ac.get('gs') if isinstance(ac.get('gs'), (int, float)) else None,
            'track': ac.get('track') if isinstance(ac.get('track'), (int, float)) else None,
            'lat': ac.get('lat'),
            'lon': ac.get('lon'),
            'ground': bool(ac.get('ground') or ac.get('alt_baro') == 'ground'),
        }


def build_snapshot():
    bucket = {}
    threads = [threading.Thread(target=merge_region, args=(bucket, lat, lon)) for lat, lon in REGIONS]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    return {
        'source': 'adsb.fi community network',
        'updated': int(time.time()),
        'count': len(bucket),
        'aircraft': list(bucket.values()),
    }


def flights_payload():
    """Return (payload, status). Serves the last good snapshot if upstream fails."""
    with _lock:
        fresh = _cache['payload'] is not None and (time.time() - _cache['at']) < CACHE_TTL
        if fresh:
            return _cache['payload'], 200

        try:
            payload = build_snapshot()
        except Exception as exc:  # noqa: BLE001 - report, don't crash the server
            _cache['error'] = str(exc)
            if _cache['payload'] is not None:
                return _cache['payload'], 200
            return {'error': 'flight feed unavailable', 'detail': str(exc)}, 503

        if payload['count'] == 0:
            if _cache['payload'] is not None:
                return _cache['payload'], 200
            return {'error': 'flight feed returned no aircraft'}, 503

        _cache.update({'at': time.time(), 'payload': payload, 'error': None})
        return payload, 200


def cameras_payload():
    with _lock:
        if _cams['payload'] is not None and (time.time() - _cams['at']) < CAMERA_TTL:
            return _cams['payload'], 200
        try:
            req = urllib.request.Request(
                CAMERA_INDEX, headers={'User-Agent': UA, 'Accept': 'application/json'}
            )
            with urllib.request.urlopen(req, timeout=25) as res:
                raw = json.load(res)
            cameras = [
                {
                    'id': c.get('id'),
                    'name': c.get('name', ''),
                    'area': c.get('area', ''),
                    'lat': c.get('latitude'),
                    'lng': c.get('longitude'),
                    'online': str(c.get('isOnline', '')).lower() == 'true',
                }
                for c in raw
                if c.get('id') and isinstance(c.get('latitude'), (int, float))
            ]
            if not cameras:
                raise ValueError('camera index empty')
        except Exception as exc:  # noqa: BLE001
            if _cams['payload'] is not None:
                return _cams['payload'], 200
            return {'error': 'camera index unavailable', 'detail': str(exc)}, 503
        payload = {
            'count': len(cameras),
            'online': sum(1 for c in cameras if c['online']),
            'cameras': cameras,
        }
        _cams.update({'at': time.time(), 'payload': payload})
        return payload, 200


def camera_image(cam_id):
    url = CAMERA_INDEX + '/' + urllib.parse.quote(cam_id) + '/image'
    req = urllib.request.Request(url, headers={'User-Agent': UA})
    with urllib.request.urlopen(req, timeout=20) as res:
        return res.read(), res.headers.get('Content-Type', 'image/jpeg')


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def _send_json(self, payload, status):
        body = json.dumps(payload, separators=(',', ':')).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):  # noqa: N802 - stdlib naming
        parsed = urllib.parse.urlparse(self.path)

        if parsed.path == '/api/flights':
            payload, status = flights_payload()
            self._send_json(payload, status)
            return

        if parsed.path == '/api/cameras':
            payload, status = cameras_payload()
            self._send_json(payload, status)
            return

        if parsed.path == '/api/camera-image':
            cam_id = (urllib.parse.parse_qs(parsed.query).get('id') or [''])[0]
            if not cam_id:
                self.send_error(400, 'camera id missing')
                return
            try:
                body, ctype = camera_image(cam_id)
            except Exception:  # noqa: BLE001
                self.send_error(502, 'camera image unavailable')
                return
            self.send_response(200)
            self.send_header('Content-Type', ctype)
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        super().do_GET()

    def log_message(self, fmt, *args):
        # keep the relay quiet without choking on non-string log arguments
        if args and '/api/flights' in str(args[0]):
            return
        super().log_message(fmt, *args)


if __name__ == '__main__':
    port = int(os.environ.get('PORT', '3000'))
    print(f'WORLD EYE on http://0.0.0.0:{port}  (root: {ROOT})')
    ThreadingHTTPServer(('0.0.0.0', port), Handler).serve_forever()

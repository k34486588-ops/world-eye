/* ═══════════════════════════════════════════════════════════
   WORLD EYE — live camera viewer

   Every camera on this page is a real camera: one of New York City's
   public traffic cameras. The image is re-fetched every few seconds
   through this site's own relay, so what you see is the camera's
   current view, and the status line says when it last arrived.
   ═══════════════════════════════════════════════════════════ */

const $ = (sel, root = document) => root.querySelector(sel);

const REFRESH_MS = 4000;
const params = new URLSearchParams(location.search);

let camera = null;
let shot = null;
let ticker = null;
let lastLoaded = 0;
let attempts = 0;
let failures = 0;
let favourites = new Set();

/* ── helpers ─────────────────────────────────────────────── */
function timeNow() {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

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

function setStatus(text, meta, dotClass, right) {
  $('#statusText').textContent = text;
  $('#statusMeta').textContent = meta;
  $('#statusDot').className = `status-dot ${dotClass || ''}`.trim();
  $('#statusRight').textContent = right || '';
}

function showOverlay(html) {
  $('#overlayInner').innerHTML = html;
  $('#playerShell').classList.remove('is-playing');
}

function hideOverlay() {
  $('#playerShell').classList.add('is-playing');
}

/* ── the image itself ────────────────────────────────────── */
function ensureImage() {
  if (shot) return shot;
  shot = document.createElement('img');
  shot.className = 'live-shot';
  shot.alt = 'Live view from this traffic camera';
  shot.decoding = 'async';
  $('#playerShell').appendChild(shot);
  return shot;
}

function loadImage(manual) {
  if (!camera) return;
  if (!shot) ensureImage();

  setStatus(
    attempts ? 'Refreshing…' : 'Connecting…',
    'Fetching the camera’s current image',
    'is-connecting',
    attempts ? `Update ${attempts}` : ''
  );

  shot.src = `${camera.image}&t=${Date.now()}`;
  if (manual) toast('Asking the camera for a fresh image.');
}

function onImageLoaded() {
  attempts += 1;
  failures = 0;
  lastLoaded = Date.now();
  hideOverlay();
  $('#hudSource').textContent = 'NYC DOT';
  $('#dStream').textContent = 'Live image · refreshed every 4 s';
  setStatus('Live', 'Image from the camera network', '', `Updated ${timeNow()}`);
}

function onImageFailed() {
  failures += 1;
  setStatus('No image', 'The camera did not return a picture', 'is-error', `Checked ${timeNow()}`);
  if (failures >= 2 && !$('#playerShell').classList.contains('is-playing')) {
    showOverlay(`
      <div class="overlay-icon is-error">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v5"/><path d="M12 16h.01"/></svg>
      </div>
      <h2 class="overlay-title">The camera is not answering</h2>
      <p class="overlay-text">The city network accepted the request but sent no picture. This page keeps retrying every few seconds.</p>
      <div class="overlay-actions">
        <button class="btn primary" id="overlayRetry">Try again now</button>
        <a class="btn ghost" href="cameras.html">Back to cameras</a>
      </div>`);
    const retry = $('#overlayRetry');
    if (retry) retry.addEventListener('click', () => { failures = 0; loadImage(true); });
  }
}

/* ── detail panel ────────────────────────────────────────── */
function renderCamera() {
  $('#crumbName').textContent = camera.name;
  $('#dName').textContent = camera.name;
  $('#dPlace').textContent = `${camera.city} · ${camera.country}`;
  $('#dCountry').textContent = camera.country;
  $('#dCity').textContent = camera.city;
  $('#dCoords').textContent = `${camera.lat.toFixed(4)}, ${camera.lng.toFixed(4)}`;
  $('#dCategory').textContent = 'Traffic';
  $('#dAvail').textContent = 'Online';
  $('#dAccess').textContent = camera.access;
  $('#dStream').textContent = 'Live image · refreshed every 4 s';
  $('#hudCoords').textContent = `${camera.lat.toFixed(3)}°, ${camera.lng.toFixed(3)}°`;
  $('#globeLink').href = `index.html?camera=${encodeURIComponent(camera.id)}`;

  const pill = $('#dStatus');
  pill.textContent = 'Live';
  pill.className = 'pill owner';

  const tag = $('#recordTag');
  if (tag) tag.textContent = 'Live camera';

  document.title = `${camera.name} — WORLD EYE`;
}

/* ── loop ────────────────────────────────────────────────── */
function startLoop() {
  stopLoop();
  loadImage();
  ticker = setInterval(() => {
    loadImage();
    if (lastLoaded) {
      const secs = Math.round((Date.now() - lastLoaded) / 1000);
      if (secs <= 12) $('#statusRight').textContent = `Updated ${secs}s ago`;
    }
  }, REFRESH_MS);
}

function stopLoop() {
  if (ticker) clearInterval(ticker);
  ticker = null;
}

/* ── actions ─────────────────────────────────────────────── */
function reportModal() {
  openModal(
    'Report an issue',
    '<p>Reporting a dead camera, a wrong location or a privacy concern needs a signed-in account, so the report can be traced and answered.</p><p>The report form arrives with the accounts build.</p>',
    'Nothing is sent anywhere from this page yet.'
  );
}

function toggleFavourite() {
  if (!camera) return;
  const btn = $('#favBtn');
  if (favourites.has(camera.id)) {
    favourites.delete(camera.id);
    btn.textContent = 'Favourite';
    toast('Removed from favourites.');
  } else {
    favourites.add(camera.id);
    btn.textContent = 'Favourited';
    toast('Saved on this device. Sign-in is required to keep it across visits.');
  }
}

function wireFullscreen() {
  const shell = $('#playerShell');
  const btn = $('#fsBtn');

  btn.addEventListener('click', async () => {
    try {
      if (!document.fullscreenElement) {
        if (shell.requestFullscreen) await shell.requestFullscreen();
        else toast('Fullscreen is not supported in this browser.');
      } else {
        await document.exitFullscreen();
      }
    } catch (err) {
      toast('Fullscreen was blocked by the browser.');
    }
  });

  document.addEventListener('fullscreenchange', () => {
    const on = Boolean(document.fullscreenElement);
    btn.setAttribute('aria-label', on ? 'Exit fullscreen' : 'Enter fullscreen');
    btn.innerHTML = on
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4v5H4M15 20v-5h5M15 4v5h5M9 20v-5H4"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 15v5h-5M20 9V4h-5M4 15v5h5"/></svg>';
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'f' && !e.metaKey && !e.ctrlKey && document.activeElement.tagName !== 'INPUT') {
      btn.click();
    }
  });
}

function wireNav() {
  $('#favBtn').addEventListener('click', toggleFavourite);
  $('#reportBtn').addEventListener('click', reportModal);
  $('#signalBtn').addEventListener('click', () => { failures = 0; loadImage(true); });

  document.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nav = btn.dataset.nav;
      if (nav === 'connect') {
        openModal(
          'Connect your camera',
          `<p>Owners will be able to register a camera, set its location and category, prove ownership and choose who may watch it. Streams are connected through a server-side gateway, so addresses and credentials never reach a viewer's browser.</p>
           <p>This page shows the live public cameras that are already available.</p>`,
          'Camera connections are not open yet.'
        );
        return;
      }
      if (nav === 'about') {
        openModal(
          'About World Eye',
          `<p>A global view built around one idea: the planet is easier to understand when you can look at it.</p>
           <p>The camera layer is live — New York City's public traffic cameras, refreshed every few seconds. Earthquakes, flights, weather, the space station and world news come from their own public sources.</p>
           <p>Cameras are shown at one place because that is where this network operates; other cities publish under terms this build cannot yet honour.</p>`,
          'Sources are named on every layer.'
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
    if (e.key === 'Escape') closeModal();
  });
}

/* ── boot ────────────────────────────────────────────────── */
async function boot() {
  wireFullscreen();
  wireNav();

  setStatus('Loading cameras', 'NYC DOT traffic cameras', 'is-connecting', '');
  showOverlay(`
    <div class="spinner" role="status" aria-label="Loading"></div>
    <h2 class="overlay-title">Connecting to the camera</h2>
    <p class="overlay-text">Asking the city's camera network for its live list.</p>`);

  let rows;
  try {
    rows = await window.WORLD_EYE.loadCameras();
  } catch (err) {
    showOverlay(`
      <div class="overlay-icon is-error">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v5"/><path d="M12 16h.01"/></svg>
      </div>
      <h2 class="overlay-title">The camera network is unreachable</h2>
      <p class="overlay-text">${err && err.message ? err.message : 'The request failed'}.</p>
      <div class="overlay-actions">
        <button class="btn primary" id="overlayRetry">Try again</button>
        <a class="btn ghost" href="cameras.html">Back to cameras</a>
      </div>`);
    const retry = $('#overlayRetry');
    if (retry) retry.addEventListener('click', () => location.reload());
    setStatus('Unavailable', 'Camera list unreachable', 'is-error', `Checked ${timeNow()}`);
    return;
  }

  const wanted = params.get('camera');
  camera = (wanted && rows.find((c) => c.id === wanted)) || rows[0];

  renderCamera();
  ensureImage();
  shot.addEventListener('load', onImageLoaded);
  shot.addEventListener('error', onImageFailed);
  startLoop();

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopLoop();
    else startLoop();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}

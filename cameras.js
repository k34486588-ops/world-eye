/* ═══════════════════════════════════════════════════════════
   WORLD EYE — Public Cameras grid
   Every card is a live camera from the city of New York's public
   traffic camera network, loaded through the same-origin relay.
   ═══════════════════════════════════════════════════════════ */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const normalize = (s) =>
  String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

const CAMERAS = window.WORLD_EYE.CAMERAS;

const STATUS_LABEL = { available: 'Available', owner: 'Owner-connected', offline: 'Unavailable' };
const PILL_CLASS = { available: '', owner: 'owner', offline: 'offline' };

const state = {
  q: '',
  country: '',
  city: '',
  category: 'All',
  availability: 'available'
};

/* ── toast + modal (same behaviour as the globe page) ────── */
let toastTimer;
function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 4000);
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

/* ── filtering ───────────────────────────────────────────── */
function filteredCameras() {
  const q = normalize(state.q);
  return CAMERAS.filter((c) => {
    if (state.availability !== 'all' && c.status !== state.availability) return false;
    if (state.category !== 'All' && c.category !== state.category) return false;
    if (state.country && c.country !== state.country) return false;
    if (state.city && c.city !== state.city) return false;
    if (q && !normalize(`${c.name} ${c.city} ${c.country} ${c.category}`).includes(q)) return false;
    return true;
  });
}

function cardHtml(c) {
  const cat = c.category.toLowerCase();
  return `
    <article class="cam-card">
      <div class="cam-thumb cat-${cat}">
        <img class="cam-shot" src="${c.image}" alt="Live view from ${c.name}" loading="lazy" decoding="async" />
        <span class="pill">Live</span>
      </div>
      <div class="cam-body">
        <h2 class="cam-name">${c.name}</h2>
        <p class="cam-place">${c.city} · ${c.country}</p>
        <div class="cam-meta">
          <span class="cam-cat">${c.category}</span>
          <span class="mono">${c.lat.toFixed(3)}°, ${c.lng.toFixed(3)}°</span>
        </div>
        <div class="cam-links">
          <a class="cam-link" href="watch.html?camera=${encodeURIComponent(c.id)}">
            View live
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h13M13 6l6 6-6 6"/></svg>
          </a>
          <a class="cam-link secondary" href="index.html?camera=${encodeURIComponent(c.id)}">Globe</a>
        </div>
      </div>
    </article>`;
}

function render() {
  const list = filteredCameras();
  const grid = $('#grid');
  const empty = $('#gridEmpty');

  grid.innerHTML = list.map(cardHtml).join('');
  grid.hidden = list.length === 0;
  empty.hidden = list.length > 0;

  $('#gridCount').textContent = String(list.length);
  $('#gridCountLabel').textContent = list.length === 1 ? 'camera' : 'cameras';
  $('#gridVerified').textContent = 'live from NYC DOT';
}

/* ── filter controls ─────────────────────────────────────── */
function buildCountrySelect() {
  const sel = $('#countrySelect');
  const countries = [...new Set(CAMERAS.map((c) => c.country))].sort((a, b) => a.localeCompare(b));
  countries.forEach((c) => {
    const o = document.createElement('option');
    o.value = c;
    o.textContent = c;
    sel.appendChild(o);
  });
}

function buildCitySelect() {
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

function buildChips() {
  const host = $('#categoryChips');
  const cats = ['All', ...new Set(CAMERAS.map((c) => c.category))];
  cats.forEach((cat) => {
    const b = document.createElement('button');
    b.className = `chip${cat === 'All' ? ' on' : ''}`;
    b.textContent = cat;
    b.addEventListener('click', () => {
      state.category = cat;
      $$('.chip', host).forEach((x) => x.classList.toggle('on', x === b));
      render();
    });
    host.appendChild(b);
  });
}

function clearFilters() {
  state.q = '';
  state.country = '';
  state.city = '';
  state.category = 'All';
  state.availability = 'available';

  $('#searchInput').value = '';
  $('#searchClear').hidden = true;
  $('#countrySelect').value = '';
  buildCitySelect();
  $('#citySelect').value = '';
  $$('.chip').forEach((x) => x.classList.toggle('on', x.textContent === 'All'));
  $$('#availability button').forEach((b) => b.classList.toggle('on', b.dataset.avail === 'available'));
  render();
}

function wire() {
  const search = $('#searchInput');
  search.addEventListener('input', (e) => {
    state.q = e.target.value;
    $('#searchClear').hidden = !e.target.value;
    render();
  });
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      search.value = '';
      state.q = '';
      $('#searchClear').hidden = true;
      render();
    }
  });
  $('#searchClear').addEventListener('click', () => {
    search.value = '';
    state.q = '';
    $('#searchClear').hidden = true;
    search.focus();
    render();
  });

  $('#countrySelect').addEventListener('change', (e) => {
    state.country = e.target.value;
    state.city = '';
    buildCitySelect();
    render();
  });

  $('#citySelect').addEventListener('change', (e) => {
    state.city = e.target.value;
    render();
  });

  $$('#availability button').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.availability = btn.dataset.avail;
      $$('#availability button').forEach((b) => b.classList.toggle('on', b === btn));
      render();
      if (state.availability === 'owner') toast('Owner-connected cameras are visible only to people the owner has invited.');
      if (state.availability === 'offline') toast('Unavailable cameras are listed so the map stays honest about what is not working.');
    });
  });

  $('#clearFilters').addEventListener('click', () => {
    clearFilters();
    toast('Filters cleared.');
  });
  $('#emptyClear').addEventListener('click', clearFilters);

  $('[data-close]').addEventListener('click', () => $('#leftPanel').classList.remove('open'));
  $('#toggleLeft').addEventListener('click', () => $('#leftPanel').classList.toggle('open'));

  $$('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nav = btn.dataset.nav;
      if (nav === 'connect') {
        openModal(
          'Connect your camera',
          `<p>Owners will be able to register a camera, set its category and location, connect it through a secure server-side gateway, prove ownership and choose who may watch.</p>
           <p>The owner flow is a separate, signed-in area in the full build.</p>
           <p>Private RTSP credentials are never entered here, and no camera is ever discovered by scanning.</p>`,
          'No camera connection is possible from this page.'
        );
        return;
      }
      if (nav === 'about') {
        openModal(
          'About World Eye',
          `<p>A global camera discovery surface built around one idea: the planet is easier to understand when you can look at it.</p>
           <p>Every card on this page is a live camera in New York City's public traffic network. Cameras from other cities will appear once their operators publish feeds this build may use.</p>`,
          'Placeholder content for the visual build.'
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
    }
  });
}

/* ── boot ────────────────────────────────────────────────── */
async function boot() {
  wire();
  $('#gridCount').textContent = '…';
  try {
    await window.WORLD_EYE.loadCameras();
  } catch (err) {
    $('#grid').hidden = true;
    const empty = $('#gridEmpty');
    empty.hidden = false;
    empty.textContent = `The live camera list could not be reached — ${err.message || 'network error'}`;
    $('#gridCount').textContent = '0';
    return;
  }
  buildCountrySelect();
  buildCitySelect();
  buildChips();
  render();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}

/* ═══════════════════════════════════════════════════════════════
   WORLD EYE — voice control

   Speak (or type) a command and the console acts on it, then answers
   aloud. Speech recognition runs in the browser via the Web Speech
   API; the commands themselves are parsed here, so the same engine
   drives typed input when a microphone is unavailable.

   Everything the assistant says is read from live state — counts,
   sources and coordinates all come from the running app.
   ═══════════════════════════════════════════════════════════════ */

(function () {
  const $ = (sel) => document.querySelector(sel);

  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

  const voice = {
    listening: false,
    muted: false,
    recog: null,
    restarts: 0,
    heard: ''
  };

  /* ── console ─────────────────────────────────────────────── */
  function log(kind, text) {
    const host = $('#voiceLog');
    if (!host) return;
    const row = document.createElement('div');
    row.className = `vc-row is-${kind}`;
    row.innerHTML = `<span class="vc-k">${kind === 'you' ? 'YOU' : kind === 'ai' ? 'AI' : 'SYS'}</span><p></p>`;
    row.querySelector('p').textContent = text;
    host.appendChild(row);
    host.scrollTop = host.scrollHeight;
    while (host.children.length > 24) host.removeChild(host.firstChild);
  }

  function speak(text) {
    log('ai', text);
    setCaption(text);
    if (voice.muted || !window.speechSynthesis) return;

    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.rate = 1.03;
      utter.pitch = 0.92;
      utter.volume = 1;
      const preferred = window.speechSynthesis
        .getVoices()
        .find((v) => /Google UK English Male|Daniel|Arthur|Oliver|George/i.test(v.name));
      if (preferred) utter.voice = preferred;
      window.speechSynthesis.speak(utter);
    } catch (err) {
      /* speech output is a nicety, never a requirement */
    }
  }

  function setCaption(text) {
    const cap = $('#voiceCaption');
    if (!cap) return;
    cap.textContent = text;
    cap.classList.add('show');
    clearTimeout(setCaption.timer);
    setCaption.timer = setTimeout(() => cap.classList.remove('show'), 6000);
  }

  /* ── app access ──────────────────────────────────────────── */
  const api = {
    get ready() {
      return typeof setLayer === 'function' && typeof globe !== 'undefined' && globe;
    },
    layer(key) {
      setLayer(key);
    },
    get current() {
      return state.layer;
    },
    count(key) {
      if (key === 'cameras') return filteredCameras().length;
      const f = typeof feedOf === 'function' ? feedOf(key) : null;
      return f ? f.rows.length : 0;
    },
    source(key) {
      return (LAYERS[key] && LAYERS[key].source) || 'unknown source';
    },
    label(key) {
      return (LAYERS[key] && LAYERS[key].label) || key;
    },
    fly(lat, lng, alt) {
      flyTo(lat, lng, typeof alt === 'number' ? alt : 0.6, 1500);
    }
  };

  const LAYER_WORDS = [
    ['cameras', /(camera|cameras|traffic cam|street cam|surveillance)/],
    ['flights', /(flight|flights|aircraft|aeroplane|airplane|plane|planes|ads[- ]?b)/],
    ['news', /(news|headline|headlines|story|stories|world events)/],
    ['quakes', /(quake|quakes|earthquake|earthquakes|seismic|tremor)/],
    ['weather', /(weather|temperature|climate|forecast)/],
    ['iss', /(iss|space station|station|satellite|orbit)/]
  ];

  function layerFrom(text) {
    const hit = LAYER_WORDS.find(([, re]) => re.test(text));
    return hit ? hit[0] : null;
  }

  const NOUNS = {
    cameras: ['camera', 'cameras'],
    flights: ['aircraft', 'aircraft'],
    news: ['news story', 'news stories'],
    quakes: ['earthquake event', 'earthquake events'],
    weather: ['city', 'cities'],
    iss: ['station position', 'station positions']
  };

  function nounFor(key, n) {
    const pair = NOUNS[key] || ['item', 'items'];
    return n === 1 ? pair[0] : pair[1];
  }

  function layerReport(key) {
    const n = api.count(key);
    if (!n) return `${api.label(key)} online, linking to ${api.source(key)}. Nothing plotted yet.`;
    return `${api.label(key)} online. ${n} ${nounFor(key, n)} from ${api.source(key)}.`;
  }

  /* the layer renderer clears its pins before the new feed resolves, so the
     reply waits for the first rows instead of announcing an empty layer */
  function whenLoaded(key, done, tries) {
    const attempt = tries || 0;
    if (api.count(key) > 0) {
      done(true);
      return;
    }
    if (attempt > 60) {
      done(false);
      return;
    }
    setTimeout(() => whenLoaded(key, done, attempt + 1), 250);
  }

  function announceLayer(key) {
    whenLoaded(key, (loaded) => {
      if (loaded) speak(layerReport(key));
      else speak(`${api.label(key)} online. Linking to ${api.source(key)}; the first data is still arriving.`);
    });
  }

  /* ── places ──────────────────────────────────────────────── */
  function findPlace(query) {
    const q = String(query).trim();
    if (!q) return null;
    const n = typeof normalize === 'function' ? normalize(q) : q.toLowerCase();

    if (typeof suggest === 'function') {
      const hits = suggest(q);
      if (hits && hits.length) return hits[0];
    }
    if (typeof CITIES !== 'undefined') {
      const city = CITIES.find((c) => (typeof normalize === 'function' ? normalize(c.name) : c.name.toLowerCase()) === n);
      if (city) return { type: 'City', label: city.name, lat: city.lat, lng: city.lng, place: city };
    }
    const loose = typeof searchPool === 'function'
      ? searchPool().find((item) => (typeof normalize === 'function' ? normalize(`${item.label} ${item.hint}`) : '') .includes(n))
      : null;
    return loose || null;
  }

  /* ── commands ────────────────────────────────────────────── */
  const COMMANDS = [
    {
      match: /^(help|commands|what can you do|options)\b/,
      run: () => {
        openConsole();
        speak('Say a layer: cameras, flights, news, quakes, weather or the space station. Say a place, like go to Tokyo. Ask for a status report, or ask how many aircraft are tracked.');
        return true;
      }
    },
    {
      match: /\b(status|report|system check|how are you)\b/,
      run: () => {
        const key = api.current;
        const ok = (() => {
          const f = typeof feedOf === 'function' ? feedOf(key) : null;
          return !f || !f.error;
        })();
        speak(`${layerReport(key)} Link ${ok ? 'nominal' : 'degraded'}. All systems holding.`);
        return true;
      }
    },
    {
      match: /\b(mute|silence|quiet)\b/,
      run: () => {
        voice.muted = true;
        syncMuteButton();
        log('sys', 'Voice output muted.');
        return true;
      }
    },
    {
      match: /\b(unmute|sound on|speak up|voice on)\b/,
      run: () => {
        voice.muted = false;
        syncMuteButton();
        speak('Voice output is back on.');
        return true;
      }
    },
    {
      match: /\b(stop listening|sleep|stand down|goodbye)\b/,
      run: () => {
        stopListening();
        speak('Standing by. Tap the microphone when you need me.');
        return true;
      }
    },
    {
      match: /\b(zoom in|closer|magnify)\b/,
      run: () => {
        zoom(0.62);
        speak('Zooming in.');
        return true;
      }
    },
    {
      match: /\b(zoom out|pull back|further|wider)\b/,
      run: () => {
        zoom(1.6);
        speak('Pulling back.');
        return true;
      }
    },
    {
      match: /\b(stop spinning|stop rotation|freeze|hold still)\b/,
      run: () => {
        if (typeof controls !== 'undefined' && controls) controls.autoRotate = false;
        speak('Rotation held.');
        return true;
      }
    },
    {
      match: /\b(spin|rotate)\b/,
      run: () => {
        if (typeof controls !== 'undefined' && controls) controls.autoRotate = true;
        speak('Rotating.');
        return true;
      }
    },
    {
      match: /\b(reset view|home view|reset)\b/,
      run: () => {
        api.fly(22, 10, 2.2);
        speak('Back to orbital view.');
        return true;
      }
    },
    {
      match: /\b(how many|count|number of)\b/,
      run: (text) => {
        const key = layerFrom(text) || api.current;
        const n = api.count(key);
        speak(`${n} ${nounFor(key, n)} tracked right now.`);
        return true;
      }
    },
    {
      match: /\b(what time|current time|utc|date)\b/,
      run: () => {
        const now = new Date();
        speak(`${now.toISOString().slice(11, 19)} coordinated universal time, ${now.toISOString().slice(0, 10)}.`);
        return true;
      }
    },
    {
      match: /\b(open|go to|take me to) (the )?(public )?cameras? (page|grid|list)\b/,
      run: () => {
        speak('Opening the camera grid.');
        setTimeout(() => { location.href = 'cameras.html'; }, 900);
        return true;
      }
    },
    {
      match: /\b(close|hide) (the )?(panel|selection|detail)\b/,
      run: () => {
        if (typeof closeDetail === 'function') closeDetail();
        speak('Panel closed.');
        return true;
      }
    },
    {
      match: /^(go to|fly to|take me to|show me|locate|find|navigate to)\s+(.+)$/,
      run: (text, m) => {
        const place = findPlace(m[2]);
        if (!place) {
          speak(`I have no plotted location called ${m[2]}. Try a city or country name.`);
          return true;
        }
        api.fly(place.lat, place.lng, 0.55);
        if (place.camera && typeof selectItem === 'function') {
          setTimeout(() => selectItem('camera', place.camera), 1200);
        }
        speak(`Plotting ${place.label}.`);
        return true;
      }
    },
    {
      match: /^(show|switch to|open|display|bring up|activate)\s+(.+)$/,
      run: (text, m) => {
        const key = layerFrom(m[2]);
        if (key) {
          api.layer(key);
          announceLayer(key);
          return true;
        }
        const place = findPlace(m[2]);
        if (place) {
          api.fly(place.lat, place.lng, 0.55);
          speak(`Plotting ${place.label}.`);
          return true;
        }
        speak(`I could not find ${m[2]}.`);
        return true;
      }
    },
    {
      match: /^(select|pick|open)\s+(.+)$/,
      run: (text, m) => {
        const place = findPlace(m[2]);
        if (place && place.camera && typeof selectItem === 'function') {
          selectItem('camera', place.camera);
          speak(`Selected ${place.label}.`);
          return true;
        }
        speak('No matching camera in the current list.');
        return true;
      }
    }
  ];

  function handle(raw) {
    const text = String(raw || '').trim();
    if (!text) return;
    log('you', text);

    const clean = text.toLowerCase().replace(/^(hey |ok |okay )?(jarvis|world eye|worldeye)[, ]*/i, '').replace(/[.?!]+$/, '').trim();

    if (!api.ready) {
      log('sys', 'The globe is still starting.');
      return;
    }

    /* plain layer words: "flights", "earthquakes", "space station" */
    const bare = layerFrom(clean);
    if (/^(flights?|aircraft|news|quakes?|earthquakes?|weather|iss|space station|cameras?)$/.test(clean) && bare) {
      api.layer(bare);
      announceLayer(bare);
      return;
    }

    for (const cmd of COMMANDS) {
      const m = clean.match(cmd.match);
      if (!m) continue;
      if (cmd.run(text, m)) return;
    }

    speak('I did not catch a command in that. Say help for the list.');
  }

  function zoom(factor) {
    if (typeof globe === 'undefined' || !globe) return;
    const pov = globe.pointOfView();
    const altitude = Math.min(3.4, Math.max(0.22, pov.altitude * factor));
    globe.pointOfView({ ...pov, altitude }, 700);
  }

  /* ── microphone ──────────────────────────────────────────── */
  function buildRecognizer() {
    if (!SpeechRecognition) return null;
    const recog = new SpeechRecognition();
    recog.lang = 'en-US';
    recog.continuous = true;
    recog.interimResults = true;
    recog.maxAlternatives = 3;

    recog.addEventListener('start', () => {
      voice.listening = true;
      voice.restarts = 0;
      syncMic();
      log('sys', 'Listening.');
    });

    recog.addEventListener('result', (event) => {
      let finalText = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i];
        if (res.isFinal) {
          finalText += res[0].transcript + ' ';
        } else {
          const live = $('#voiceHeard');
          if (live) live.textContent = res[0].transcript;
        }
      }
      const liveEl = $('#voiceHeard');
      if (liveEl && event.results[event.results.length - 1].isFinal) liveEl.textContent = '';
      if (finalText.trim()) handle(finalText.trim());
    });

    recog.addEventListener('error', (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        voice.listening = false;
        syncMic();
        openConsole();
        const framed = window.self !== window.top;
        log(
          'sys',
          framed
            ? 'Microphone blocked inside this preview frame. Open the page in its own tab to speak, or type a command below.'
            : 'Microphone access was refused. Allow it in the address bar, or type a command below.'
        );
        speak('I cannot reach the microphone here. You can type commands instead.');
      } else if (event.error === 'no-speech') {
        /* silence is normal in continuous mode */
      } else if (event.error === 'network') {
        log('sys', 'Speech service unreachable from this page.');
      }
    });

    recog.addEventListener('end', () => {
      if (voice.listening && voice.restarts < 40) {
        voice.restarts += 1;
        setTimeout(() => {
          try { recog.start(); } catch (err) { /* already started */ }
        }, 350);
      } else {
        voice.listening = false;
        syncMic();
      }
    });

    return recog;
  }

  function startListening() {
    openConsole();
    if (!SpeechRecognition) {
      log('sys', 'This browser has no speech recognition. Typed commands work everywhere.');
      setStatusHint('NO MIC');
      return;
    }
    if (!voice.recog) voice.recog = buildRecognizer();
    if (!voice.recog) return;

    try {
      voice.recog.start();
      voice.listening = true;
      syncMic();
    } catch (err) {
      voice.listening = true;
      syncMic();
    }
  }

  function stopListening() {
    voice.listening = false;
    if (voice.recog) {
      try { voice.recog.stop(); } catch (err) { /* not running */ }
    }
    syncMic();
  }

  /* ── ui ──────────────────────────────────────────────────── */
  function syncMic() {
    const btn = $('#voiceBtn');
    if (!btn) return;
    btn.classList.toggle('is-on', voice.listening);
    btn.setAttribute('aria-pressed', String(voice.listening));
    const hint = $('#voiceState');
    if (hint) hint.textContent = voice.listening ? 'LISTENING' : 'VOICE';
    setStatusHint(voice.listening ? 'ONLINE' : 'IDLE');
  }

  function setStatusHint(text) {
    const el = $('#voiceStatus');
    if (el) el.textContent = text;
  }

  function syncMuteButton() {
    const btn = $('#voiceMute');
    if (btn) btn.textContent = voice.muted ? 'Unmute' : 'Mute';
  }

  function openConsole() {
    const c = $('#voiceConsole');
    if (c) c.hidden = false;
  }

  function closeConsole() {
    const c = $('#voiceConsole');
    if (c) c.hidden = true;
  }

  function toggleMic() {
    if (voice.listening) {
      stopListening();
      log('sys', 'Microphone off.');
    } else {
      startListening();
    }
  }

  function wire() {
    const btn = $('#voiceBtn');
    if (!btn) return;

    btn.addEventListener('click', toggleMic);

    const close = $('#voiceClose');
    if (close) close.addEventListener('click', closeConsole);

    const mute = $('#voiceMute');
    if (mute) mute.addEventListener('click', () => {
      voice.muted = !voice.muted;
      syncMuteButton();
      if (!voice.muted) speak('Voice output on.');
    });

    const form = $('#voiceForm');
    if (form) {
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const input = $('#voiceText');
        const value = input.value;
        input.value = '';
        handle(value);
      });
    }

    document.querySelectorAll('[data-cmd]').forEach((chip) => {
      chip.addEventListener('click', () => handle(chip.dataset.cmd));
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'v' && !event.metaKey && !event.ctrlKey && event.target.tagName !== 'INPUT') {
        toggleMic();
      }
      if (event.key === 'Escape') closeConsole();
    });

    if (window.speechSynthesis) {
      window.speechSynthesis.getVoices();
      window.speechSynthesis.addEventListener('voiceschanged', () => window.speechSynthesis.getVoices());
    }

    syncMuteButton();
    syncMic();
    log('sys', 'Voice control ready. Tap the microphone or type a command.');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wire);
  } else {
    wire();
  }

  /* exposed so the command engine can be exercised without a microphone */
  window.WORLD_VOICE = {
    handle,
    toggleMic,
    startListening,
    stopListening,
    openConsole,
    get state() {
      return { ...voice };
    }
  };
})();

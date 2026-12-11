/* KKU Event Scanner — front end. Event-agnostic: everything event-specific
 * comes from the connector's ?action=config response. */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var REQUEST_TIMEOUT_MS = 8000;
  var SYNC_EVERY_MS = 15000;
  var SAME_CODE_PAUSE_MS = 4000;

  var state = {
    api: '', key: '', eventSlug: '',
    config: null, roster: null,
    staff: '', device: '',
    session: '', current: null, busy: false,
    scanner: null, online: navigator.onLine
  };

  /* ------------------------------------------------------------ storage */
  function storeKey(name) { return 'kes:' + state.eventSlug + ':' + name; }
  function load(name, dflt) {
    try { var v = localStorage.getItem(storeKey(name)); return v == null ? dflt : JSON.parse(v); }
    catch (e) { return dflt; }
  }
  function save(name, v) { localStorage.setItem(storeKey(name), JSON.stringify(v)); }
  function loadGlobal(name, dflt) { var v = localStorage.getItem('kes:' + name); return v == null ? dflt : v; }
  function saveGlobal(name, v) { localStorage.setItem('kes:' + name, v); }

  function slugFromApi(api) {
    var m = /\/s\/([^/]+)\//.exec(api);
    return m ? m[1].slice(-10) : api.replace(/\W+/g, '').slice(-10);
  }

  /* ------------------------------------------------------------ networking */
  function withTimeout(promise) {
    return new Promise(function (resolve, reject) {
      var t = setTimeout(function () { reject(new Error('timeout')); }, REQUEST_TIMEOUT_MS);
      promise.then(function (v) { clearTimeout(t); resolve(v); }, function (e) { clearTimeout(t); reject(e); });
    });
  }
  function apiGet(params) {
    params.key = state.key;
    var qs = Object.keys(params).map(function (k) {
      return encodeURIComponent(k) + '=' + encodeURIComponent(params[k] == null ? '' : params[k]);
    }).join('&');
    var url = state.api + (state.api.indexOf('?') >= 0 ? '&' : '?') + qs;
    return withTimeout(fetch(url, { method: 'GET', redirect: 'follow' })).then(parse);
  }
  function apiPost(body) {
    body.key = state.key;
    // text/plain keeps this a "simple" request, so Apps Script needs no CORS preflight.
    return withTimeout(fetch(state.api, {
      method: 'POST', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body)
    })).then(parse);
  }
  function parse(res) {
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json().then(function (j) {
      if (!j.ok) { var e = new Error(j.error || 'Server error'); e.server = true; throw e; }
      setOnline(true);
      return j;
    });
  }
  function setOnline(v) {
    state.online = v;
    var n = $('net');
    n.textContent = v ? 'Online' : 'Offline';
    n.className = 'pill ' + (v ? 'online' : 'offline');
  }
  function isNetworkError(e) { return !e.server; }

  /* ------------------------------------------------------------ boot */
  function boot() {
    var p = new URLSearchParams(location.search);
    state.device = loadGlobal('device', '') || ('dev-' + Math.random().toString(36).slice(2, 8));
    saveGlobal('device', state.device);

    var api = p.get('api');
    var slug = p.get('event');
    var key = p.get('key') || '';
    if (!api && !slug) slug = loadGlobal('lastEvent', '');   // e.g. opened from the home-screen icon

    var ready = Promise.resolve();
    if (!api && slug) {
      // Optional short links: events.json maps a slug to its connector URL.
      ready = fetch('events.json', { cache: 'no-cache' }).then(function (r) { return r.json(); })
        .then(function (reg) { var ev = reg[slug]; if (ev) { api = ev.api; key = key || ev.key || ''; } })
        .catch(function () {});
    }
    ready.then(function () {
      if (!api && slug) { api = loadGlobal('api:' + slug, ''); key = key || loadGlobal('key:' + slug, ''); }   // remembered from an earlier visit
      if (!api) return showSetup();
      state.api = api;
      state.key = key;
      state.eventSlug = slug || slugFromApi(api);
      saveGlobal('api:' + state.eventSlug, api);
      saveGlobal('key:' + state.eventSlug, key);
      saveGlobal('lastEvent', state.eventSlug);
      state.staff = loadGlobal('staff', '');
      state.config = load('config', null);
      state.roster = load('roster', null);
      if (state.config) applyConfig();
      setOnline(navigator.onLine);
      return apiGet({ action: 'config' }).then(function (j) {
        state.config = j.config; save('config', j.config); applyConfig();
        refreshRoster(); refreshStats();
      }).catch(function (e) {
        if (!state.config) { toast(e.server ? e.message : 'Cannot reach the event. Check the link and connection.', 'bad', 8000); setOnline(false); return; }
        if (isNetworkError(e)) setOnline(false); else toast(e.message, 'bad', 6000);
      }).then(function () {
        if (!state.config) return;
        if (!state.staff) return askStaff();
        startMain();
      });
    });
  }

  function showSetup() {
    $('setup').classList.remove('hidden');
    $('setupGo').onclick = function () {
      var v = $('setupApi').value.trim();
      if (v) location.search = '?api=' + encodeURIComponent(v);
    };
  }

  function askStaff() {
    $('main').classList.add('hidden');
    $('staffPanel').classList.remove('hidden');
    $('staffName').value = state.staff;
    $('staffName').focus();
    $('staffSave').onclick = function () {
      var v = $('staffName').value.trim();
      if (!v) return;
      state.staff = v; saveGlobal('staff', v);
      $('staffPanel').classList.add('hidden');
      startMain();
    };
  }

  function applyConfig() {
    var c = state.config;
    document.title = c.eventName + ' · Check-in';
    $('eventName').textContent = c.eventName;
    var sel = $('session');
    sel.innerHTML = '';
    if (c.sessions && c.sessions.length) {
      c.sessions.forEach(function (s) { var o = document.createElement('option'); o.value = o.textContent = s; sel.appendChild(o); });
      var saved = load('session', '');
      state.session = c.sessions.indexOf(saved) >= 0 ? saved : c.sessions[0];
      sel.value = state.session;
      $('sessionWrap').classList.remove('hidden');
    } else {
      state.session = '';
      $('sessionWrap').classList.add('hidden');
    }
    updateSubline();
  }
  function updateSubline() {
    $('subline').textContent = [state.staff, state.session].filter(Boolean).join(' · ');
  }

  var mainStarted = false;
  function startMain() {
    updateSubline();
    $('main').classList.remove('hidden');
    if (mainStarted) return;
    mainStarted = true;
    $('session').onchange = function () { state.session = this.value; save('session', state.session); updateSubline(); refreshStats(); };
    $('btnSearch').onclick = function () { $('searchPanel').classList.toggle('hidden'); $('q').focus(); };
    $('q').onkeydown = function (e) {
      if (e.key === 'Enter' && this.value.trim()) { $('searchPanel').classList.add('hidden'); handleId(this.value); this.value = ''; $('results').innerHTML = ''; }
    };
    var t;
    $('q').oninput = function () { clearTimeout(t); t = setTimeout(doSearch, 300); };
    $('btnCancel').onclick = closeCard;
    $('btnCheckin').onclick = doCheckin;
    $('btnSync').onclick = function () { flushQueue(true); };
    $('btnRoster').onclick = function () { refreshRoster(true); };
    $('btnStaff').onclick = askStaff;
    window.addEventListener('online', function () { setOnline(true); flushQueue(); });
    window.addEventListener('offline', function () { setOnline(false); });
    setInterval(flushQueue, SYNC_EVERY_MS);
    updateQueueInfo();
    flushQueue();
    startScanner();
  }

  /* ------------------------------------------------------------ camera */
  function startScanner() {
    if (!window.Html5Qrcode) { $('camMsg').textContent = 'Scanner library did not load. Use the search button instead.'; return; }
    state.scanner = new Html5Qrcode('reader', { verbose: false });
    state.scanner.start({ facingMode: 'environment' }, { fps: 10, qrbox: { width: 240, height: 240 } },
      function onScan(text) {
        if (state.busy || !$('card').classList.contains('hidden')) return;
        // Same code still in front of the camera right after closing its card: ignore briefly.
        if (text === state.lastText && Date.now() - state.lastClosed < SAME_CODE_PAUSE_MS) return;
        state.lastText = text;
        handleId(text);
      },
      function () {}
    ).then(function () { $('camMsg').textContent = ''; })
      .catch(function (e) { $('camMsg').textContent = 'Camera unavailable (' + (e && e.message || e) + '). Use the search button instead.'; });
  }
  function pauseScanner() { try { state.scanner && state.scanner.pause(true); } catch (e) {} }
  function resumeScanner() { try { state.scanner && state.scanner.resume(); } catch (e) {} }

  /* QR may hold just the ID, or a URL / text containing ?id=... */
  function extractId(text) {
    text = String(text || '').trim();
    var m = /[?&](?:id|regid)=([^&#]+)/i.exec(text);
    if (m) text = decodeURIComponent(m[1]);
    return text.toUpperCase();
  }

  /* ------------------------------------------------------------ lookup */
  function handleId(raw) {
    var id = extractId(raw);
    if (!id) return;
    state.busy = true;
    pauseScanner();
    if (navigator.vibrate) navigator.vibrate(60);
    apiGet({ action: 'lookup', id: id, session: state.session }).then(function (j) {
      if (!j.found) { notFound(id); return; }
      showCard(j.person, j.checkins, j.alreadyCheckedIn || localAlready(id), false);
    }).catch(function (e) {
      if (!isNetworkError(e)) { toast(e.message, 'bad'); done(); return; }
      setOnline(false);
      var p = rosterFind(id);
      if (!p) { notFound(id, true); return; }
      showCard(p, [], rosterAlready(p) || localAlready(id), true);
    });
  }
  function done() { state.busy = false; resumeScanner(); }
  function notFound(id, offline) {
    toast('Not found: ' + id + (offline ? ' (offline list)' : ''), 'bad', 4000);
    done();
  }

  function rosterFind(id) {
    if (!state.roster) return null;
    var ppl = state.roster.people, i;
    for (i = 0; i < ppl.length; i++) if (ppl[i].id === id) return ppl[i];
    for (i = 0; i < ppl.length; i++) if (ppl[i].pin && ppl[i].pin === id) return ppl[i];
    return null;
  }
  function rosterAlready(p) { return (p.checkedSessions || []).indexOf(state.session) >= 0; }
  function localAlready(id) {
    return load('localLog', []).some(function (r) { return r.id === id && r.session === state.session; });
  }

  function showCard(person, checkins, already, offline) {
    state.current = person;
    var c = state.config;
    var band = $('tagBand');
    band.textContent = person.tag || ' ';
    band.style.background = person.tagColor || colorFor(person.tag);

    var dup = $('dupWarn');
    if (already) {
      var first = (checkins || []).filter(function (h) { return h.session === state.session; })[0];
      dup.textContent = '⚠ ALREADY CHECKED IN' + (state.session ? ' for ' + state.session : '') +
        (first ? ' at ' + fmtTime(first.time) + (first.staff ? ' by ' + first.staff : '') : '');
      dup.classList.remove('hidden');
    } else dup.classList.add('hidden');

    var sw = $('statusWarn');
    if (person.statusOk === false) {
      sw.textContent = (c.statusField || 'Status') + ': ' + (person.status || '(blank)');
      sw.classList.remove('hidden');
    } else sw.classList.add('hidden');

    $('pName').textContent = person.name || person.id;
    $('pId').textContent = person.id + (offline ? ' · offline list' : '');
    var dl = $('pFields'); dl.innerHTML = '';
    Object.keys(person.fields || {}).forEach(function (k) {
      if (k === (c.nameColumn || 'Name')) return;
      var dt = document.createElement('dt'); dt.textContent = k;
      var dd = document.createElement('dd'); dd.textContent = person.fields[k] || '–';
      dl.appendChild(dt); dl.appendChild(dd);
    });

    var hist = (checkins || []).map(function (h) {
      return (h.session ? h.session + ': ' : '') + fmtTime(h.time) + (h.items ? ' · ' + h.items : '');
    });
    $('pHistory').textContent = hist.length ? 'Earlier check-ins: ' + hist.join(' | ') : '';

    var givenBefore = {};
    (checkins || []).forEach(function (h) { String(h.items || '').split(',').forEach(function (x) { x = x.trim(); if (x) givenBefore[x] = true; }); });
    load('localLog', []).forEach(function (r) { if (r.id === person.id) (r.items || []).forEach(function (x) { givenBefore[x] = true; }); });
    var items = $('items'); items.innerHTML = '';
    if (c.items && c.items.length) {
      c.items.forEach(function (it) {
        var lab = document.createElement('label');
        var cb = document.createElement('input'); cb.type = 'checkbox'; cb.value = it; cb.checked = !givenBefore[it];
        lab.appendChild(cb);
        lab.appendChild(document.createTextNode(it + (givenBefore[it] ? ' (already given)' : '')));
        if (givenBefore[it]) lab.className = 'given';
        items.appendChild(lab);
      });
      $('itemsWrap').classList.remove('hidden');
    } else $('itemsWrap').classList.add('hidden');

    $('btnCheckin').textContent = already ? 'Record again anyway' : 'Check in';
    $('btnCheckin').disabled = false;
    $('card').classList.remove('hidden');
    $('card').scrollTop = 0;
  }

  function closeCard() {
    $('card').classList.add('hidden');
    state.current = null;
    state.lastClosed = Date.now();
    done();
  }

  /* ------------------------------------------------------------ check-in + offline queue */
  function doCheckin() {
    var p = state.current;
    if (!p) return;
    $('btnCheckin').disabled = true;
    var items = Array.prototype.slice.call(document.querySelectorAll('#items input:checked')).map(function (x) { return x.value; });
    var rec = {
      action: 'checkin', id: p.id, session: state.session, items: items,
      staff: state.staff, device: state.device,
      clientId: state.device + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      clientTime: new Date().toISOString(), source: 'online'
    };
    var log = load('localLog', []); log.push({ id: p.id, session: rec.session, items: items, t: rec.clientTime });
    save('localLog', log.slice(-2000));
    if (state.roster) { var r = rosterFind(p.id); if (r) { r.checkedSessions = (r.checkedSessions || []).concat(state.session); save('roster', state.roster); } }

    apiPost(rec).then(function (j) {
      toast((j.duplicate ? 'Recorded again: ' : '✓ Checked in: ') + p.name, j.duplicate ? 'queued' : 'ok');
      refreshStats();
    }).catch(function (e) {
      if (!isNetworkError(e)) { toast(e.message, 'bad', 5000); return; }
      setOnline(false);
      rec.source = 'offline';
      var q = load('queue', []); q.push(rec); save('queue', q);
      updateQueueInfo();
      toast('Saved on phone, will send later: ' + p.name, 'queued');
    }).then(function () { closeCard(); });
  }

  var flushing = false;
  function flushQueue(manual) {
    var q = load('queue', []);
    if (flushing || !q.length) { if (manual && !q.length) toast('Nothing waiting to send', 'ok'); return; }
    flushing = true;
    var sent = 0;
    (function next() {
      var q2 = load('queue', []);
      if (!q2.length) return finish();
      apiPost(q2[0]).then(function () {
        var q3 = load('queue', []); q3.shift(); save('queue', q3); sent++; updateQueueInfo(); next();
      }).catch(function (e) {
        if (!isNetworkError(e)) {           // server refused it; keep it aside so the queue isn't stuck
          var q3 = load('queue', []); var bad = load('rejected', []); bad.push({ rec: q3.shift(), error: e.message });
          save('queue', q3); save('rejected', bad); updateQueueInfo(); next();
        } else { setOnline(false); finish(); }
      });
    })();
    function finish() {
      flushing = false;
      if (sent) { toast('Sent ' + sent + ' saved check-in' + (sent > 1 ? 's' : ''), 'ok'); refreshStats(); }
    }
  }
  function updateQueueInfo() {
    var n = load('queue', []).length, bad = load('rejected', []).length;
    $('queueInfo').textContent = (n ? n + ' check-in' + (n > 1 ? 's' : '') + ' waiting to send. ' : 'All check-ins sent. ') +
      (bad ? bad + ' refused by server (see console).' : '') +
      (state.roster ? ' Offline list: ' + state.roster.people.length + ' people.' : '');
    if (bad) console.warn('Refused check-ins', load('rejected', []));
  }

  function refreshRoster(manual) {
    apiGet({ action: 'roster' }).then(function (j) {
      state.roster = { people: j.people, at: j.generatedAt };
      save('roster', state.roster); updateQueueInfo();
      if (manual) toast('Offline list updated: ' + j.people.length + ' people', 'ok');
    }).catch(function (e) { if (manual) toast('Could not update list: ' + e.message, 'bad'); });
  }
  function refreshStats() {
    apiGet({ action: 'stats' }).then(function (j) {
      var s = j.sessions.filter(function (x) { return x.session === state.session; })[0] || j.sessions[0];
      $('stats').textContent = (s ? s.checkedIn : 0) + ' / ' + j.total + ' checked in';
    }).catch(function () {});
  }

  /* ------------------------------------------------------------ search */
  function doSearch() {
    var q = $('q').value.trim();
    var box = $('results');
    if (q.length < 2) { box.innerHTML = ''; return; }
    apiGet({ action: 'search', q: q }).then(function (j) { renderResults(j.results, false); })
      .catch(function (e) {
        if (!isNetworkError(e)) { box.textContent = e.message; return; }
        setOnline(false);
        renderResults(searchRoster(q), true);
      });
  }
  function searchRoster(q) {
    if (!state.roster) return [];
    q = q.toLowerCase(); var d = q.replace(/\D/g, '');
    return state.roster.people.filter(function (p) {
      var hay = [p.id, p.name].concat(Object.keys(p.fields || {}).map(function (k) { return p.fields[k]; })).join(' ').toLowerCase();
      return hay.indexOf(q) >= 0 || (d.length >= 4 && hay.replace(/\D/g, '').indexOf(d) >= 0);
    }).slice(0, 20);
  }
  function renderResults(list, offline) {
    var box = $('results'); box.innerHTML = '';
    if (!list.length) { box.innerHTML = '<p class="muted">No match' + (offline ? ' in offline list' : '') + '.</p>'; return; }
    list.forEach(function (p) {
      var div = document.createElement('div'); div.className = 'hit';
      var dot = document.createElement('span'); dot.className = 'dot'; dot.style.background = p.tagColor || colorFor(p.tag);
      var who = document.createElement('div'); who.className = 'who';
      who.textContent = p.name || p.id;
      var small = document.createElement('small'); small.textContent = [p.id, p.tag].filter(Boolean).join(' · '); who.appendChild(small);
      div.appendChild(dot); div.appendChild(who);
      div.onclick = function () { $('searchPanel').classList.add('hidden'); $('q').value = ''; box.innerHTML = ''; handleId(p.id); };
      box.appendChild(div);
    });
  }

  /* ------------------------------------------------------------ utils */
  var toastTimer;
  function toast(msg, kind, ms) {
    var t = $('toast'); t.textContent = msg;
    t.className = kind === 'bad' ? 'bad' : kind === 'queued' ? 'queued' : '';
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.className = 'hidden'; }, ms || 2500);
  }
  function fmtTime(t) {
    var d = new Date(t); if (isNaN(d)) return String(t || '');
    return d.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }
  function colorFor(tag) {
    if (!tag) return '#555';
    var h = 0; for (var i = 0; i < tag.length; i++) h = (h * 31 + tag.charCodeAt(i)) % 360;
    return 'hsl(' + h + ',55%,38%)';
  }

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(function () {});
  }

  // exposed for tests only
  window.__kes = { state: state, handleId: handleId, flushQueue: flushQueue, extractId: extractId };
  boot();
})();

/**
 * Multiplayer Room & Shared Manuals Client for Bomb 2.0
 * Real-time collaboration scoped to fictional KTaNE game manuals, serial number,
 * edgework checklist, and shared room notes.
 * Uses /api/rooms (Vercel + Supabase / Memory) with automatic BroadcastChannel
 * acceleration & graceful local multi-tab fallback when running statically.
 */
(function () {
  'use strict';

  const SESSION_KEY = 'ktane_room_session_v1';
  const NAME_KEY = 'ktane_room_display_name';
  const LOCAL_ROOMS_KEY = 'ktane_local_rooms_v1';

  const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('ktane_room_sync') : null;

  let session = (() => {
    try { return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch { return null; }
  })();

  let state = {
    connected: false,
    reconnecting: false,
    localMode: false,
    autoSync: true,
    room: null,
    version: 0,
    storage: '',
    pollTimer: null,
    backoffMs: 1800,
    lastPushSig: '',
    applyingRemote: false,
    onRenderCallbacks: []
  };

  function isPlaceholderName(name, activeCode) {
    const clean = String(name || '').trim();
    if (!clean) return true;
    if (/^(agent|loading\.\.\.|preview mode|approved|trial|guest|token access)$/i.test(clean)) return true;
    if (activeCode && clean.toUpperCase() === String(activeCode).toUpperCase()) return true;
    return false;
  }
  function getDiscordDisplayName() {
    try {
      const auth = window.__bombAuthUser;
      if (auth && (auth.status === 'approved' || auth.status === 'trial') && auth.username) {
        const u = String(auth.username).trim();
        if (!isPlaceholderName(u)) return u.slice(0, 24);
      }
      const hudName = document.getElementById('__hudName')?.textContent?.trim() || '';
      if (!isPlaceholderName(hudName)) return hudName.slice(0, 24);
    } catch {}
    return '';
  }
  function getSavedName() {
    try {
      const raw = localStorage.getItem(NAME_KEY) || '';
      if (isPlaceholderName(raw)) return '';
      return raw.trim().slice(0, 24);
    } catch { return ''; }
  }
  function saveName(name, avoidCode) {
    const clean = String(name || '').trim().slice(0, 24);
    if (isPlaceholderName(clean, avoidCode)) return;
    try { localStorage.setItem(NAME_KEY, clean); } catch {}
  }
  function saveSession(s) {
    session = s;
    try {
      if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
      else localStorage.removeItem(SESSION_KEY);
    } catch {}
  }

  // ── Collect & Apply Local Fictional Game Manuals / Serial / Notes ──
  function setInputVal(id, val) {
    const el = document.getElementById(id);
    if (!el || document.activeElement === el) return false;
    if (el.value === val) return false;
    el.value = val;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  function readLocalManuals() {
    const manuals = {};
    const lsGet = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };

    const knobs = lsGet('ktane_knobs_manual');
    if (knobs) manuals.knobs = knobs;
    const wireseq = lsGet('ktane_wireseq_manual');
    if (wireseq) manuals.wireseq = wireseq;
    const circuit = lsGet('ktane_circuit_manual');
    if (circuit) manuals.circuit = circuit;
    const astroStars = lsGet('ktane_astro_stars');
    if (astroStars) manuals.astrology_stars = astroStars;
    const astroMap = lsGet('ktane_astro_map');
    if (astroMap) manuals.astrology_map = astroMap;
    const hangman = lsGet('ktane_hangman_words');
    if (hangman) manuals.hangman = hangman;
    const pianoCodes = lsGet('ktane_piano_codes');
    if (pianoCodes) manuals.piano_codes = pianoCodes;

    const btnRules = document.getElementById('buttonRulesInput')?.value;
    if (btnRules) manuals.button_rules = btnRules;
    const wofRules = document.getElementById('whosManualRulesArea')?.value;
    if (wofRules) manuals.wof_rules = wofRules;
    const laundryMan = document.getElementById('laundryManual')?.value;
    if (laundryMan) manuals.laundry_manual = laundryMan;
    const bsText = document.getElementById('battleshipText')?.value;
    if (bsText) manuals.battleship_manual = bsText;
    const srWords = document.getElementById('searchWordsTextarea')?.value;
    if (srWords) manuals.search_words = srWords;
    const memRules = document.getElementById('memoryRulesInput')?.value;
    if (memRules) manuals.memory_rules = memRules;
    const echoPairs = lsGet('bombvision_echo_pairs');
    if (echoPairs) manuals.echo_pairs = echoPairs;
    const swManual = lsGet('bombvision_wires_manual');
    if (swManual) manuals.simple_wires_manual = swManual;

    return manuals;
  }

  function collectFullLocalSyncState() {
    const prefs = window.BombState ? window.BombState.getPrefs() : {};
    const serial = (document.getElementById('serialBarInput')?.value || localStorage.getItem('ktane_bomb_serial') || '').toUpperCase();
    const sharedNotes = document.getElementById('notesSharedArea')?.value ?? (state.room?.state?.sharedNotes || '');
    const edgework = prefs?.notes?.edgework || {};
    return {
      serial,
      sharedNotes,
      edgework,
      manuals: readLocalManuals()
    };
  }

  function applyRemoteState(remoteState, activityList) {
    if (!remoteState) return;
    state.applyingRemote = true;
    const appliedLabels = [];

    try {
      // 1. Serial number
      if (typeof remoteState.serial === 'string') {
        const cur = (localStorage.getItem('ktane_bomb_serial') || '').toUpperCase();
        if (remoteState.serial !== cur) {
          if (remoteState.serial) localStorage.setItem('ktane_bomb_serial', remoteState.serial);
          else localStorage.removeItem('ktane_bomb_serial');
          const sb = document.getElementById('serialBarInput');
          if (sb && document.activeElement !== sb) {
            sb.value = remoteState.serial;
            sb.dispatchEvent(new Event('input', { bubbles: true }));
          }
          appliedLabels.push('Serial');
        }
      }

      // 2. Shared Notes
      if (typeof remoteState.sharedNotes === 'string') {
        const area = document.getElementById('notesSharedArea');
        if (area && document.activeElement !== area && area.value !== remoteState.sharedNotes) {
          area.value = remoteState.sharedNotes;
        }
      }

      // 3. Edgework
      if (remoteState.edgework && window.BombState) {
        const curEw = window.BombState.getPrefs().notes?.edgework || {};
        if (JSON.stringify(curEw) !== JSON.stringify(remoteState.edgework)) {
          window.BombState.updatePrefs({ notes: { edgework: remoteState.edgework } });
          if (typeof window.syncNotesDrawerUI === 'function') window.syncNotesDrawerUI();
        }
      }

      // 4. Shared Manuals
      const m = remoteState.manuals || {};
      const syncLs = (lsKey, val, label, onApply) => {
        if (typeof val !== 'string' || !val) return;
        if ((localStorage.getItem(lsKey) || '') !== val) {
          localStorage.setItem(lsKey, val);
          appliedLabels.push(label);
          if (onApply) onApply(val);
        }
      };

      syncLs('ktane_knobs_manual', m.knobs, 'Knobs', (val) => {
        try {
          const parsed = JSON.parse(val);
          if (parsed?.text) setInputVal('knobsManualInput', parsed.text);
        } catch {}
      });
      syncLs('ktane_wireseq_manual', m.wireseq, 'Wire Seq', (val) => {
        try {
          const parsed = JSON.parse(val);
          if (parsed?.text) setInputVal('wireRulesInput', parsed.text);
        } catch {}
      });
      syncLs('ktane_circuit_manual', m.circuit, 'Circuit', (val) => {
        setInputVal('cirManualText', val);
      });
      syncLs('ktane_astro_stars', m.astrology_stars, 'Astrology Stars', (val) => {
        setInputVal('astroStarText', val);
      });
      syncLs('ktane_astro_map', m.astrology_map, 'Astrology Sky Map');
      syncLs('ktane_hangman_words', m.hangman, 'Hangman Words', (val) => {
        setInputVal('hmWordText', val);
      });
      syncLs('ktane_piano_codes', m.piano_codes, 'Piano Codes');
      syncLs('bombvision_echo_pairs', m.echo_pairs, 'Echo Pairs', (val) => setInputVal('echoPairsInput', val));
      syncLs('bombvision_wires_manual', m.simple_wires_manual, 'Simple Wires', (val) => setInputVal('simpleWiresManualInput', val));

      if (m.button_rules && setInputVal('buttonRulesInput', m.button_rules)) appliedLabels.push('Button');
      if (m.wof_rules && setInputVal('whosManualRulesArea', m.wof_rules)) appliedLabels.push("Who's on First");
      if (m.laundry_manual && setInputVal('laundryManual', m.laundry_manual)) appliedLabels.push('Laundry');
      if (m.battleship_manual && setInputVal('battleshipText', m.battleship_manual)) appliedLabels.push('Battleship');
      if (m.search_words && setInputVal('searchWordsTextarea', m.search_words)) appliedLabels.push('Search');
      if (m.memory_rules && setInputVal('memoryRulesInput', m.memory_rules)) appliedLabels.push('Memory');

      if (appliedLabels.length) {
        try {
          window.dispatchEvent(new CustomEvent('ktane:manuals-synced', { detail: { labels: appliedLabels, state: remoteState } }));
        } catch {}
        if (window.BombUI) {
          const lastAct = Array.isArray(activityList) && activityList.length ? activityList[activityList.length - 1].text : '';
          window.BombUI.toast(lastAct ? `📥 ${lastAct}` : `📥 Synced: ${appliedLabels.join(', ')}`, 'ok', 2800);
        }
      }

      state.lastPushSig = JSON.stringify(collectFullLocalSyncState());
    } finally {
      state.applyingRemote = false;
    }
  }

  // ── Local Multi-Tab Fallback Store (when /api/rooms is unavailable locally) ──
  function getLocalRoomsMap() {
    try { return JSON.parse(localStorage.getItem(LOCAL_ROOMS_KEY) || '{}'); } catch { return {}; }
  }
  function saveLocalRoomsMap(map) {
    try { localStorage.setItem(LOCAL_ROOMS_KEY, JSON.stringify(map)); } catch {}
  }

  async function apiCall(method, action, bodyObj = null, query = '') {
    if (state.localMode) throw new Error('LOCAL_MODE');
    const url = `/api/rooms?action=${encodeURIComponent(action)}${query ? '&' + query : ''}`;
    const opts = { method, headers: {} };
    if (bodyObj) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(bodyObj);
    }
    const res = await fetch(url, opts);
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) {
      const host = (window.location && window.location.hostname) || '';
      const isLocalHost = host === 'localhost' || host === '127.0.0.1' || window.location?.protocol === 'file:';
      if (isLocalHost || res.status === 404) {
        // Static dev server returned HTML 404 -> switch cleanly to local multi-tab sync
        throw new Error('NO_API_SERVER');
      }
      const err = new Error(`Server returned HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    const data = await res.json();
    if (!res.ok) {
      const err = new Error(data.error || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function notifyUI() {
    state.onRenderCallbacks.forEach((cb) => {
      try { cb(getStatus()); } catch {}
    });
  }

  function getStatus() {
    return {
      connected: state.connected,
      reconnecting: state.reconnecting,
      localMode: state.localMode,
      autoSync: state.autoSync,
      room: state.room,
      session,
      isHost: Boolean(state.room && session && state.room.hostId === session.pid)
    };
  }

  // ── Room Actions ───────────────────────────────────────────────
  async function createRoom(displayName) {
    const explicit = String(displayName || '').trim().slice(0, 24);
    if (!isPlaceholderName(explicit)) saveName(explicit);
    const cleanName = !isPlaceholderName(explicit)
      ? explicit
      : (resolveAutoDisplayName() || 'Agent');
    const initialState = collectFullLocalSyncState();

    try {
      state.localMode = false;
      const data = await apiCall('POST', 'create', { displayName: cleanName, initialState });
      saveSession({ code: data.code, pid: data.participantId, token: data.token, displayName: cleanName });
      state.room = data.room;
      state.version = data.room.version || 1;
      state.storage = data.storage || '';
      state.connected = true;
      state.reconnecting = false;
      state.lastPushSig = JSON.stringify(initialState);
      startPolling();
      broadcastRoomUpdate();
      notifyUI();
      window.BombUI?.toast(`Room ${data.code} created`, 'ok');
      return data.room;
    } catch (e) {
      if (e.message === 'NO_API_SERVER' || e.message === 'LOCAL_MODE') {
        return createLocalRoom(cleanName, initialState);
      }
      window.BombUI?.toast(e.message || 'Could not create room', 'err');
      throw e;
    }
  }

  function createLocalRoom(cleanName, initialState) {
    state.localMode = true;
    const code = Math.random().toString(36).slice(2, 8).toUpperCase();
    const pid = 'local_' + Math.random().toString(36).slice(2, 8);
    const room = {
      code,
      hostId: pid,
      locked: false,
      closed: false,
      version: 1,
      state: initialState,
      participants: [{ id: pid, name: cleanName, isHost: true, lastSeen: Date.now() }],
      activity: [{ at: Date.now(), text: `${cleanName} created local tab room ${code}` }]
    };
    const map = getLocalRoomsMap();
    map[code] = room;
    saveLocalRoomsMap(map);
    saveSession({ code, pid, token: 'local', displayName: cleanName, local: true });
    state.room = room;
    state.version = 1;
    state.connected = true;
    state.lastPushSig = JSON.stringify(initialState);
    startPolling();
    broadcastRoomUpdate();
    notifyUI();
    window.BombUI?.toast(`Local tab room ${code} created`, 'ok');
    return room;
  }

  async function joinRoom(codeRaw, displayName, silent = false) {
    const code = String(codeRaw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    if (!code) {
      if (!silent) window.BombUI?.toast('Enter a room code first', 'err');
      return null;
    }
    const explicit = String(displayName || '').trim().slice(0, 24);
    if (!isPlaceholderName(explicit, code)) saveName(explicit, code);
    const cleanName = !isPlaceholderName(explicit, code)
      ? explicit
      : (resolveAutoDisplayName(code) || 'Agent');

    try {
      state.localMode = false;
      const existingToken = session && session.code === code ? session.token : undefined;
      const data = await apiCall('POST', 'join', { code, displayName: cleanName, token: existingToken });
      saveSession({ code: data.code, pid: data.participantId, token: data.token, displayName: cleanName });
      state.room = data.room;
      state.version = data.room.version || 1;
      state.storage = data.storage || '';
      state.connected = true;
      state.reconnecting = false;
      state.backoffMs = 1800;
      applyRemoteState(data.room.state);
      startPolling();
      broadcastRoomUpdate();
      notifyUI();
      if (!silent) window.BombUI?.toast(`Joined room ${data.code}`, 'ok');
      return data.room;
    } catch (e) {
      if (e.message === 'NO_API_SERVER' || e.message === 'LOCAL_MODE') {
        const map = getLocalRoomsMap();
        const room = map[code];
        if (!room || room.closed) {
          if (!silent) window.BombUI?.toast(`Room ${code} not found`, 'err');
          saveSession(null);
          return null;
        }
        state.localMode = true;
        const pid = (session && session.code === code && session.pid) || ('local_' + Math.random().toString(36).slice(2, 8));
        const existingLocal = room.participants.find((p) => p.id === pid);
        if (!existingLocal) {
          room.participants.push({ id: pid, name: cleanName, isHost: false, lastSeen: Date.now() });
          room.activity.push({ at: Date.now(), text: `${cleanName} joined` });
        } else {
          if (!(cleanName === 'Agent' && existingLocal.name && existingLocal.name !== 'Agent')) {
            existingLocal.name = cleanName;
          }
          existingLocal.lastSeen = Date.now();
        }
        room.version++;
        map[code] = room;
        saveLocalRoomsMap(map);
        saveSession({ code, pid, token: 'local', displayName: cleanName, local: true });
        state.room = room;
        state.version = room.version;
        state.connected = true;
        applyRemoteState(room.state);
        startPolling();
        broadcastRoomUpdate();
        notifyUI();
        if (!silent) window.BombUI?.toast(`Joined local tab room ${code}`, 'ok');
        return room;
      }
      if (e.status === 404 || e.status === 410) {
        saveSession(null);
        state.connected = false;
        state.room = null;
        notifyUI();
      }
      if (!silent) window.BombUI?.toast(e.message || 'Could not join room', 'err');
      return null;
    }
  }

  async function pushState(force = false) {
    if (!session || !state.connected || state.applyingRemote) return;
    if (state.room?.locked && state.room.hostId !== session.pid) {
      if (force) window.BombUI?.toast('Host locked manual edits in this room', 'err');
      return;
    }
    const patch = collectFullLocalSyncState();
    const sig = JSON.stringify(patch);
    if (!force && sig === state.lastPushSig) return;
    state.lastPushSig = sig;

    if (state.localMode) {
      const map = getLocalRoomsMap();
      const room = map[session.code];
      if (!room || room.closed) return;
      room.state = patch;
      room.version = (room.version || 1) + 1;
      room.activity.push({ at: Date.now(), text: `${session.displayName} synced manuals` });
      if (room.activity.length > 20) room.activity = room.activity.slice(-20);
      map[session.code] = room;
      saveLocalRoomsMap(map);
      state.room = room;
      state.version = room.version;
      broadcastRoomUpdate();
      notifyUI();
      if (force) window.BombUI?.toast('Manuals pushed to room', 'ok', 2000);
      return;
    }

    try {
      const data = await apiCall('POST', 'sync', {
        code: session.code,
        token: session.token,
        patch
      });
      state.room = data.room;
      state.version = data.version;
      state.reconnecting = false;
      broadcastRoomUpdate();
      notifyUI();
      if (force) window.BombUI?.toast('Manuals pushed to room', 'ok', 2000);
    } catch (e) {
      if (e.status === 403 || e.status === 404 || e.status === 410) {
        if (force) window.BombUI?.toast(e.message, 'err');
        if (e.status === 404 || e.status === 410) handleDisconnect(e.message);
      } else {
        state.reconnecting = true;
        notifyUI();
      }
    }
  }

  async function hostOp(op, targetPid) {
    if (!session || !state.connected) return;
    if (state.localMode) {
      const map = getLocalRoomsMap();
      const room = map[session.code];
      if (!room) return;
      if (op === 'lock') room.locked = true;
      else if (op === 'unlock') room.locked = false;
      else if (op === 'close') room.closed = true;
      else if (op === 'kick') room.participants = room.participants.filter((p) => p.id !== targetPid);
      else if (op === 'transfer') {
        room.hostId = targetPid;
        room.participants.forEach((p) => { p.isHost = p.id === targetPid; });
      }
      room.version++;
      map[session.code] = room;
      saveLocalRoomsMap(map);
      state.room = room;
      broadcastRoomUpdate();
      if (op === 'close') leaveRoom(true);
      else notifyUI();
      return;
    }

    try {
      const data = await apiCall('POST', 'host', {
        code: session.code,
        token: session.token,
        hostOp: op,
        targetPid
      });
      state.room = data.room;
      broadcastRoomUpdate();
      if (op === 'close') {
        leaveRoom(true);
        window.BombUI?.toast('Room closed', 'info');
      } else {
        notifyUI();
      }
    } catch (e) {
      window.BombUI?.toast(e.message || 'Host action failed', 'err');
    }
  }

  async function leaveRoom(silent = false) {
    stopPolling();
    const cur = session;
    saveSession(null);
    state.connected = false;
    state.reconnecting = false;
    state.room = null;
    state.version = 0;
    notifyUI();

    if (cur && !state.localMode) {
      apiCall('POST', 'leave', { code: cur.code, token: cur.token }).catch(() => {});
    } else if (cur && state.localMode) {
      const map = getLocalRoomsMap();
      const room = map[cur.code];
      if (room) {
        room.participants = room.participants.filter((p) => p.id !== cur.pid);
        room.version++;
        map[cur.code] = room;
        saveLocalRoomsMap(map);
        broadcastRoomUpdate();
      }
    }
    if (!silent) window.BombUI?.toast('Left room', 'info');
  }

  function handleDisconnect(reason) {
    stopPolling();
    saveSession(null);
    state.connected = false;
    state.reconnecting = false;
    state.room = null;
    notifyUI();
    if (reason) window.BombUI?.toast(reason, 'err', 4500);
  }

  function getDefaultName(activeCode) {
    const discordName = getDiscordDisplayName();
    const saved = getSavedName();
    if (saved && !isPlaceholderName(saved, activeCode)) return saved;
    if (discordName) return discordName;
    return '';
  }

  function resolveAutoDisplayName(activeCode) {
    return getDefaultName(activeCode) || 'Agent';
  }

  async function renameSelf(newName, silent = false) {
    if (!session || !state.connected) return;
    const cleanName = String(newName || '').trim().slice(0, 24);
    if (!cleanName) return;
    if (!isPlaceholderName(cleanName, session.code)) saveName(cleanName, session.code);
    saveSession({ ...session, displayName: cleanName });

    if (state.localMode) {
      const map = getLocalRoomsMap();
      const room = map[session.code];
      if (room) {
        const p = room.participants.find((x) => x.id === session.pid);
        if (p) p.name = cleanName;
        room.version = (room.version || 1) + 1;
        map[session.code] = room;
        saveLocalRoomsMap(map);
        state.room = room;
        state.version = room.version;
        broadcastRoomUpdate();
        notifyUI();
      }
      if (!silent) window.BombUI?.toast(`Display name updated to ${cleanName}`, 'ok', 1800);
      return;
    }

    try {
      const data = await apiCall('POST', 'rename', {
        code: session.code,
        token: session.token,
        displayName: cleanName
      });
      state.room = data.room;
      state.version = Math.max(state.version, data.version || 0);
      broadcastRoomUpdate();
      notifyUI();
      if (!silent) window.BombUI?.toast(`Display name updated to ${cleanName}`, 'ok', 1800);
    } catch (e) {
      if (!silent) window.BombUI?.toast(e.message || 'Could not update display name', 'err');
    }
  }

  let pollInFlight = null;

  async function pollOnce() {
    if (!session) return;
    if (pollInFlight) return pollInFlight;
    pollInFlight = (async () => {
      if (state.localMode) {
        const map = getLocalRoomsMap();
        const room = map[session.code];
        if (!room || room.closed) {
          handleDisconnect('Room closed by host');
          return;
        }
        if (!room.participants.some((p) => p.id === session.pid)) {
          handleDisconnect('You were removed from the room');
          return;
        }
        if (room.version !== state.version) {
          state.room = room;
          state.version = room.version;
          applyRemoteState(room.state, room.activity);
          notifyUI();
        }
        return;
      }

      try {
        const data = await apiCall('GET', 'poll', null, `code=${encodeURIComponent(session.code)}&since=${state.version}&pid=${encodeURIComponent(session.pid)}`);
        state.reconnecting = false;
        state.backoffMs = 1800;
        if (data.kicked) {
          handleDisconnect('Removed from room');
          return;
        }
        if (data.changed && data.room && (data.version || 0) >= state.version) {
          state.room = data.room;
          state.version = data.version;
          if (data.room.closed) {
            handleDisconnect('Room was closed by the host');
            return;
          }
          applyRemoteState(data.room.state, data.room.activity);
          notifyUI();
        }
      } catch (e) {
        if (e.status === 404 || e.status === 410) {
          handleDisconnect('Room expired or closed');
          return;
        }
        state.reconnecting = true;
        state.backoffMs = Math.min(10000, Math.round(state.backoffMs * 1.5));
        notifyUI();
      }
    })();
    try { return await pollInFlight; }
    finally { pollInFlight = null; }
  }

  function startPolling() {
    stopPolling();
    const tick = async () => {
      if (!session) return;
      if (!document.hidden) {
        if (state.autoSync) await pushState(false);
        await pollOnce();
      }
      state.pollTimer = setTimeout(tick, state.backoffMs);
    };
    state.pollTimer = setTimeout(tick, 1200);
  }

  function stopPolling() {
    if (state.pollTimer) {
      clearTimeout(state.pollTimer);
      state.pollTimer = null;
    }
  }

  function broadcastRoomUpdate() {
    if (channel && state.room) {
      try { channel.postMessage({ code: state.room.code, version: state.version }); } catch {}
    }
  }

  if (channel) {
    channel.onmessage = (ev) => {
      if (session && ev.data?.code === session.code && ev.data.version !== state.version) {
        pollOnce();
      }
    };
  }

  // Reconnect immediately on tab focus or network recovery
  window.addEventListener('online', () => {
    if (session) {
      state.backoffMs = 1800;
      state.reconnecting = false;
      pollOnce();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && session) pollOnce();
  });

  // Trigger quick sync when user edits serial or manuals
  let syncDebounce = null;
  document.addEventListener('input', (e) => {
    if (!session || !state.autoSync || state.applyingRemote) return;
    const id = e.target?.id || '';
    if (id === 'serialBarInput' || id === 'notesSharedArea' || /manual|rules|words|text/i.test(id)) {
      clearTimeout(syncDebounce);
      syncDebounce = setTimeout(() => pushState(false), 600);
    }
  });

  // Auto-restore room session or auto-join ?room=CODE invite link on load
  async function initRoomAutoReconnect() {
    const params = new URLSearchParams(window.location.search);
    const rawInvite = params.get('room');
    const inviteCode = rawInvite ? rawInvite.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) : '';

    if (inviteCode) {
      if (session && session.code && session.code !== inviteCode) {
        await leaveRoom(true);
      }
      const name = resolveAutoDisplayName(inviteCode);
      const joined = await joinRoom(inviteCode, name, false);
      if (joined) {
        // Strip ?room= from URL after joining so leaving later won't auto-rejoin on reload
        try {
          const url = new URL(window.location.href);
          url.searchParams.delete('room');
          window.history.replaceState({}, '', url.pathname + url.search + url.hash);
        } catch {}
      } else if (typeof window.openRoomModal === 'function') {
        window.openRoomModal(inviteCode);
      }
    } else if (session && session.code) {
      if (session.local) state.localMode = true;
      const preferredName = isPlaceholderName(session.displayName, session.code)
        ? resolveAutoDisplayName(session.code)
        : session.displayName;
      joinRoom(session.code, preferredName, true);
    }
  }

  // Upgrade placeholder participant name as soon as Discord auth status resolves
  window.addEventListener('ktane:auth-updated', () => {
    const discordName = getDiscordDisplayName();
    if (!discordName) return;
    if (session && state.connected && state.room && !getSavedName() && isPlaceholderName(session.displayName, session.code)) {
      renameSelf(discordName, true);
    } else {
      notifyUI();
    }
  });

  const IS_EMBED = (() => {
    try { return new URLSearchParams(window.location?.search || '').get('embed') === '1'; } catch { return false; }
  })();

  if (IS_EMBED) {
    window.addEventListener('storage', (ev) => {
      if (!ev.key) return;
      if (ev.key === 'ktane_bomb_serial' && typeof window.__bombSyncSerialFields === 'function') {
        window.__bombSyncSerialFields();
      } else if (/^ktane_(knobs|wireseq|circuit|astro|hangman|piano|simons)/.test(ev.key)) {
        try { window.dispatchEvent(new CustomEvent('ktane:manuals-synced', { detail: { labels: [ev.key], state: {} } })); } catch {}
      }
    });
  } else {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initRoomAutoReconnect);
    else initRoomAutoReconnect();
  }

  window.BombRooms = {
    getStatus,
    getSavedName,
    getDefaultName,
    getDiscordDisplayName,
    createRoom,
    joinRoom,
    renameSelf,
    pushState,
    hostOp,
    leaveRoom,
    setAutoSync: (v) => { state.autoSync = Boolean(v); notifyUI(); },
    subscribe: (cb) => { state.onRenderCallbacks.push(cb); cb(getStatus()); }
  };
})();

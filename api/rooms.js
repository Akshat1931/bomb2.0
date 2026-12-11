/**
 * api/rooms.js — Multiplayer Collaboration Rooms & Shared Game Manuals API
 * Scoped strictly to fictional KTaNE game companion state (serial, edgework, shared manuals, notes).
 * Backed by Supabase REST (`bomb_rooms` table) when configured, with automatic in-memory fallback.
 */
const crypto = require('crypto');
const { sign, verify } = require('../lib/session');

function cleanEnv(str) {
  return (str || '').trim().replace(/^["']|["']$/g, '');
}

const SUPABASE_URL = () => cleanEnv(process.env.SUPABASE_URL).replace(/\/+$/, '').replace(/\/rest\/v1\/?$/, '');
const SUPABASE_KEY = () => cleanEnv(process.env.SUPABASE_SERVICE_KEY);

// Fallback in-memory TTL store (for local dev or when bomb_rooms table isn't provisioned yet)
const memStore = globalThis.__bombRoomsMemStore || (globalThis.__bombRoomsMemStore = new Map());
const ROOM_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const PRESENCE_TTL_MS = 60 * 1000; // 60 seconds inactive -> dropped from active list

const ALLOWED_MANUAL_KEYS = new Set([
  'knobs', 'wireseq', 'circuit', 'astrology_stars', 'astrology_map',
  'hangman', 'button_rules', 'wof_rules', 'laundry_manual',
  'battleship_manual', 'search_words', 'memory_rules', 'piano_codes',
  'simons_table', 'complex_preset', 'echo_pairs', 'simple_wires_manual'
]);

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function makeCode() {
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += CODE_CHARS[crypto.randomInt(0, CODE_CHARS.length)];
  }
  return out;
}

function sanitizeName(name) {
  return String(name || 'Agent')
    .replace(/[\r\n\t<>]/g, '')
    .trim()
    .slice(0, 24) || 'Agent';
}

function sanitizeCode(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

function sanitizeText(val, maxLen = 120000) {
  if (val == null) return '';
  return String(val).slice(0, maxLen);
}

function sanitizeStatePatch(rawPatch, existingState) {
  const next = JSON.parse(JSON.stringify(existingState || {}));
  if (!next.manuals || typeof next.manuals !== 'object') next.manuals = {};
  if (!next.edgework || typeof next.edgework !== 'object') next.edgework = {};
  const changes = [];

  if (typeof rawPatch.serial === 'string') {
    const cleanSerial = rawPatch.serial.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
    if (cleanSerial !== (next.serial || '')) {
      next.serial = cleanSerial;
      changes.push(cleanSerial ? `Serial (${cleanSerial})` : 'cleared Serial');
    }
  }

  if (typeof rawPatch.sharedNotes === 'string') {
    const notes = sanitizeText(rawPatch.sharedNotes, 16000);
    if (notes !== (next.sharedNotes || '')) {
      next.sharedNotes = notes;
      changes.push('Shared Notes');
    }
  }

  if (rawPatch.edgework && typeof rawPatch.edgework === 'object') {
    const ew = rawPatch.edgework;
    const prev = JSON.stringify(next.edgework);
    if (ew.batteries !== undefined) next.edgework.batteries = sanitizeText(ew.batteries, 16);
    if (ew.parallel !== undefined) next.edgework.parallel = ['yes', 'no', 'unknown'].includes(ew.parallel) ? ew.parallel : 'unknown';
    if (ew.indicators !== undefined) next.edgework.indicators = sanitizeText(ew.indicators, 200);
    if (JSON.stringify(next.edgework) !== prev) changes.push('Edgework');
  }

  if (rawPatch.manuals && typeof rawPatch.manuals === 'object') {
    for (const [k, v] of Object.entries(rawPatch.manuals)) {
      if (!ALLOWED_MANUAL_KEYS.has(k)) continue;
      const strVal = typeof v === 'string' ? sanitizeText(v, 120000) : sanitizeText(JSON.stringify(v), 120000);
      if (strVal !== (next.manuals[k] || '')) {
        next.manuals[k] = strVal;
        changes.push(`${k.replace(/_/g, ' ')} manual`);
      }
    }
  }

  return { nextState: next, changes };
}

// ── Storage Abstraction (Supabase -> Memory fallback) ──────────────
async function sbFetch(path, opts = {}) {
  const url = SUPABASE_URL();
  const key = SUPABASE_KEY();
  if (!url || !key) return { ok: false, fallback: true };
  try {
    const res = await fetch(`${url}/rest/v1/${path}`, {
      ...opts,
      headers: {
        'Authorization': `Bearer ${key}`,
        'apikey': key,
        'Content-Type': 'application/json',
        ...(opts.headers || {})
      }
    });
    if (!res.ok) {
      return { ok: false, status: res.status, fallback: res.status === 404 || res.status >= 500 };
    }
    const data = await res.json().catch(() => null);
    return { ok: true, data };
  } catch (e) {
    return { ok: false, fallback: true };
  }
}

function pruneMem() {
  const now = Date.now();
  for (const [code, r] of memStore.entries()) {
    if (now - r.updatedAtMs > ROOM_TTL_MS) memStore.delete(code);
  }
}

async function loadRoom(code) {
  const res = await sbFetch(`bomb_rooms?code=eq.${encodeURIComponent(code)}&select=*`);
  if (res.ok && Array.isArray(res.data)) {
    return { room: res.data[0] || null, storage: 'supabase' };
  }
  pruneMem();
  return { room: memStore.get(code) || null, storage: 'memory' };
}

async function saveRoom(room, isNew = false) {
  const nowIso = new Date().toISOString();
  room.updated_at = nowIso;
  room.updatedAtMs = Date.now();

  if (isNew) {
    const res = await sbFetch('bomb_rooms', {
      method: 'POST',
      headers: { 'Prefer': 'return=representation' },
      body: JSON.stringify({
        code: room.code,
        host_id: room.host_id,
        locked: Boolean(room.locked),
        closed: Boolean(room.closed),
        version: room.version,
        state: room.state,
        participants: room.participants,
        activity: room.activity,
        updated_at: nowIso
      })
    });
    if (res.ok) return 'supabase';
  } else {
    const res = await sbFetch(`bomb_rooms?code=eq.${encodeURIComponent(room.code)}`, {
      method: 'PATCH',
      headers: { 'Prefer': 'return=representation' },
      body: JSON.stringify({
        host_id: room.host_id,
        locked: Boolean(room.locked),
        closed: Boolean(room.closed),
        version: room.version,
        state: room.state,
        participants: room.participants,
        activity: room.activity,
        updated_at: nowIso
      })
    });
    if (res.ok) return 'supabase';
  }

  memStore.set(room.code, room);
  return 'memory';
}

function pruneParticipants(room) {
  const now = Date.now();
  const list = Array.isArray(room.participants) ? room.participants : [];
  const active = list.filter((p) => !p.kicked && (now - (p.lastSeen || 0) < PRESENCE_TTL_MS));
  // Reassign host if previous host vanished
  if (active.length && !active.some((p) => p.id === room.host_id)) {
    room.host_id = active[0].id;
    pushActivity(room, `${active[0].name} is now host`);
  }
  room.participants = active;
}

function pushActivity(room, text) {
  if (!Array.isArray(room.activity)) room.activity = [];
  const now = Date.now();
  const prev = room.activity[room.activity.length - 1];
  if (prev && prev.text === text && now - (prev.at || 0) < 15000) return;
  room.activity.push({ at: now, text });
  if (room.activity.length > 25) room.activity = room.activity.slice(-25);
}

function publicRoomView(room) {
  return {
    code: room.code,
    hostId: room.host_id,
    locked: Boolean(room.locked),
    closed: Boolean(room.closed),
    version: room.version || 1,
    state: room.state || { serial: '', sharedNotes: '', edgework: {}, manuals: {} },
    participants: (room.participants || []).map((p) => ({
      id: p.id,
      name: p.name,
      isHost: p.id === room.host_id,
      lastSeen: p.lastSeen
    })),
    activity: room.activity || []
  };
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  let raw = '';
  await new Promise((resolve) => {
    req.on('data', (chunk) => { raw += chunk; if (raw.length > 512000) req.destroy(); });
    req.on('end', resolve);
    req.on('error', resolve);
  });
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');

  const action = (req.query.action || (req.method === 'GET' ? 'poll' : '')).toLowerCase();

  try {
    // ── CREATE ROOM ──
    if (req.method === 'POST' && action === 'create') {
      const body = await readBody(req);
      const displayName = sanitizeName(body.displayName);
      const pid = crypto.randomBytes(6).toString('hex');
      let code = makeCode();
      for (let i = 0; i < 4; i++) {
        const existing = await loadRoom(code);
        if (!existing.room) break;
        code = makeCode();
      }
      const { nextState } = sanitizeStatePatch(body.initialState || {}, {});
      const room = {
        code,
        host_id: pid,
        locked: false,
        closed: false,
        version: 1,
        state: nextState,
        participants: [{ id: pid, name: displayName, lastSeen: Date.now() }],
        activity: [{ at: Date.now(), text: `${displayName} created room ${code}` }]
      };
      const storage = await saveRoom(room, true);
      const token = sign({ code, pid });
      return res.status(200).json({ ok: true, code, participantId: pid, token, storage, room: publicRoomView(room) });
    }

    // ── JOIN / RECONNECT ROOM ──
    if (req.method === 'POST' && action === 'join') {
      const body = await readBody(req);
      const code = sanitizeCode(body.code);
      if (!code) return res.status(400).json({ error: 'Enter a valid room code.' });

      const { room, storage } = await loadRoom(code);
      if (!room) return res.status(404).json({ error: `Room ${code} not found or expired.` });
      if (room.closed) return res.status(410).json({ error: `Room ${code} was closed by the host.` });

      pruneParticipants(room);
      const displayName = sanitizeName(body.displayName);

      // Reconnect if existing signed token matches this room
      const verified = body.token ? verify(body.token) : null;
      let pid = verified && verified.code === code ? verified.pid : null;
      let existingP = pid ? room.participants.find((p) => p.id === pid) : null;

      if (!existingP) {
        pid = crypto.randomBytes(6).toString('hex');
        room.participants.push({ id: pid, name: displayName, lastSeen: Date.now() });
        pushActivity(room, `${displayName} joined`);
      } else {
        const prevName = existingP.name;
        existingP.name = (displayName === 'Agent' && prevName && prevName !== 'Agent') ? prevName : displayName;
        existingP.lastSeen = Date.now();
      }

      room.version = (room.version || 1) + 1;
      await saveRoom(room, false);
      const token = sign({ code, pid });
      return res.status(200).json({ ok: true, code, participantId: pid, token, storage, room: publicRoomView(room) });
    }

    // ── POLL ROOM ──
    if (req.method === 'GET' && action === 'poll') {
      const code = sanitizeCode(req.query.code);
      const since = Number(req.query.since || 0);
      const pid = String(req.query.pid || '');
      if (!code) return res.status(400).json({ error: 'Missing room code.' });

      const { room, storage } = await loadRoom(code);
      if (!room) return res.status(404).json({ error: 'Room not found or expired.' });

      if (pid) {
        const p = (room.participants || []).find((x) => x.id === pid);
        if (p) p.lastSeen = Date.now();
      }
      const prevCount = (room.participants || []).length;
      pruneParticipants(room);
      if (room.participants.length !== prevCount) {
        room.version = (room.version || 1) + 1;
        await saveRoom(room, false);
      }

      const kicked = pid && !(room.participants || []).some((x) => x.id === pid);
      if (since && room.version <= since && !room.closed && !kicked) {
        return res.status(200).json({ ok: true, changed: false, version: room.version, storage });
      }
      return res.status(200).json({
        ok: true,
        changed: true,
        kicked: Boolean(kicked),
        version: room.version,
        storage,
        room: publicRoomView(room)
      });
    }

    // ── SYNC STATE PATCH ──
    if (req.method === 'POST' && action === 'sync') {
      const body = await readBody(req);
      const code = sanitizeCode(body.code);
      const verified = verify(body.token);
      if (!verified || verified.code !== code) {
        return res.status(401).json({ error: 'Unauthorized room session.' });
      }

      const { room, storage } = await loadRoom(code);
      if (!room) return res.status(404).json({ error: 'Room not found.' });
      if (room.closed) return res.status(410).json({ error: 'Room has been closed.' });

      const sender = (room.participants || []).find((p) => p.id === verified.pid);
      if (!sender) return res.status(403).json({ error: 'You are no longer in this room.' });
      sender.lastSeen = Date.now();

      if (room.locked && room.host_id !== sender.id) {
        return res.status(403).json({ error: 'Host has locked shared manual edits.' });
      }

      const { nextState, changes } = sanitizeStatePatch(body.patch || {}, room.state);
      if (changes.length) {
        room.state = nextState;
        room.version = (room.version || 1) + 1;
        pushActivity(room, `${sender.name} updated ${changes.slice(0, 2).join(', ')}`);
        await saveRoom(room, false);
      }
      return res.status(200).json({ ok: true, version: room.version, storage, room: publicRoomView(room) });
    }

    // ── RENAME PARTICIPANT ──
    if (req.method === 'POST' && action === 'rename') {
      const body = await readBody(req);
      const code = sanitizeCode(body.code);
      const verified = verify(body.token);
      if (!verified || verified.code !== code) {
        return res.status(401).json({ error: 'Unauthorized room session.' });
      }
      const { room, storage } = await loadRoom(code);
      if (!room) return res.status(404).json({ error: 'Room not found.' });
      if (room.closed) return res.status(410).json({ error: 'Room has been closed.' });

      const sender = (room.participants || []).find((p) => p.id === verified.pid);
      if (!sender) return res.status(403).json({ error: 'You are no longer in this room.' });

      const newName = sanitizeName(body.displayName);
      if (newName !== sender.name) {
        const oldName = sender.name;
        sender.name = newName;
        sender.lastSeen = Date.now();
        room.version = (room.version || 1) + 1;
        pushActivity(room, `${oldName} renamed to ${newName}`);
        await saveRoom(room, false);
      }
      return res.status(200).json({ ok: true, displayName: newName, version: room.version, storage, room: publicRoomView(room) });
    }

    // ── HOST CONTROLS (lock, unlock, kick, transfer, close) ──
    if (req.method === 'POST' && action === 'host') {
      const body = await readBody(req);
      const code = sanitizeCode(body.code);
      const verified = verify(body.token);
      if (!verified || verified.code !== code) {
        return res.status(401).json({ error: 'Unauthorized room session.' });
      }

      const { room } = await loadRoom(code);
      if (!room) return res.status(404).json({ error: 'Room not found.' });
      if (room.host_id !== verified.pid) {
        return res.status(403).json({ error: 'Only the host can perform this action.' });
      }

      const op = String(body.hostOp || '');
      if (op === 'lock') {
        room.locked = true;
        pushActivity(room, 'Host locked manual edits');
      } else if (op === 'unlock') {
        room.locked = false;
        pushActivity(room, 'Host unlocked manual edits');
      } else if (op === 'kick' && body.targetPid && body.targetPid !== room.host_id) {
        const target = (room.participants || []).find((p) => p.id === body.targetPid);
        room.participants = (room.participants || []).filter((p) => p.id !== body.targetPid);
        if (target) pushActivity(room, `Host removed ${target.name}`);
      } else if (op === 'transfer' && body.targetPid) {
        const target = (room.participants || []).find((p) => p.id === body.targetPid);
        if (target) {
          room.host_id = target.id;
          pushActivity(room, `${target.name} is now host`);
        }
      } else if (op === 'close') {
        room.closed = true;
        pushActivity(room, 'Host closed the room');
      }

      room.version = (room.version || 1) + 1;
      await saveRoom(room, false);
      return res.status(200).json({ ok: true, room: publicRoomView(room) });
    }

    // ── LEAVE ROOM ──
    if (req.method === 'POST' && action === 'leave') {
      const body = await readBody(req);
      const code = sanitizeCode(body.code);
      const verified = verify(body.token);
      if (!verified || verified.code !== code) return res.status(200).json({ ok: true });

      const { room } = await loadRoom(code);
      if (!room) return res.status(200).json({ ok: true });
      const leaving = (room.participants || []).find((p) => p.id === verified.pid);
      room.participants = (room.participants || []).filter((p) => p.id !== verified.pid);
      if (leaving) pushActivity(room, `${leaving.name} left`);
      pruneParticipants(room);
      room.version = (room.version || 1) + 1;
      await saveRoom(room, false);
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ error: 'Unknown action.' });
  } catch (err) {
    console.error('Rooms API error:', err);
    return res.status(500).json({ error: 'Room server error.' });
  }
};

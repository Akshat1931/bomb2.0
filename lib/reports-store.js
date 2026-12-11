/**
 * lib/reports-store.js — Bug report storage with Supabase primary table,
 * Supabase bomb_rooms sentinel fallback, and in-memory fallback for local dev.
 */
const crypto = require('crypto');

const MEM_REPORTS = [];
const MAX_MEM = 80;
const ROOM_SENTINEL = '__BUG_REPORTS__';

function clean(str) {
  return (str || '').trim().replace(/^["']|["']$/g, '');
}

function getSbConfig() {
  const url = clean(process.env.SUPABASE_URL).replace(/\/+$/, '').replace(/\/rest\/v1\/?$/, '');
  const key = clean(process.env.SUPABASE_SERVICE_KEY);
  return { url, key, enabled: Boolean(url && key && url.startsWith('http')) };
}

function sbHeaders(key, extra = {}) {
  return {
    Authorization: `Bearer ${key}`,
    apikey: key,
    'Content-Type': 'application/json',
    ...extra
  };
}

function sanitizeScreenshot(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(s)) return '';
  if (s.length > 600000) return ''; // cap ~450KB binary
  return s;
}

function sanitizeReport(input = {}) {
  const id = 'rep_' + Date.now().toString(36) + '_' + crypto.randomBytes(3).toString('hex');
  return {
    id,
    username: String(input.username || 'Guest').trim().slice(0, 32) || 'Guest',
    discord_id: String(input.discordId || input.discord_id || '').trim().slice(0, 32),
    module_id: String(input.moduleId || input.module_id || 'general').trim().slice(0, 48),
    message: String(input.message || '').trim().slice(0, 2000),
    screenshot: sanitizeScreenshot(input.screenshotDataUrl || input.screenshot || ''),
    page_url: String(input.pageUrl || input.page_url || '').trim().slice(0, 250),
    status: 'open',
    created_at: new Date().toISOString()
  };
}

async function saveViaSentinel(sb, row, op = 'insert') {
  const res = await fetch(`${sb.url}/rest/v1/bomb_rooms?code=eq.${ROOM_SENTINEL}&select=state`, {
    headers: sbHeaders(sb.key)
  });
  if (!res.ok) return null;
  const rows = await res.json();
  let list = Array.isArray(rows) && rows[0]?.state?.reports ? rows[0].state.reports : [];
  if (op === 'insert') {
    list = [row, ...list].slice(0, 60);
  } else if (op === 'resolve') {
    list = list.map((r) => (r.id === row.id ? { ...r, status: row.status } : r));
  } else if (op === 'delete') {
    list = list.filter((r) => r.id !== row.id);
  }

  const nowIso = new Date().toISOString();
  if (!rows.length) {
    const ins = await fetch(`${sb.url}/rest/v1/bomb_rooms`, {
      method: 'POST',
      headers: sbHeaders(sb.key, { Prefer: 'return=representation' }),
      body: JSON.stringify({
        code: ROOM_SENTINEL,
        host_id: 'system',
        locked: true,
        closed: true,
        version: 1,
        state: { reports: list },
        participants: [],
        activity: [],
        updated_at: nowIso
      })
    });
    return ins.ok ? 'supabase-fallback' : null;
  }

  const patch = await fetch(`${sb.url}/rest/v1/bomb_rooms?code=eq.${ROOM_SENTINEL}`, {
    method: 'PATCH',
    headers: sbHeaders(sb.key),
    body: JSON.stringify({ state: { reports: list }, updated_at: nowIso })
  });
  return patch.ok ? 'supabase-fallback' : null;
}

async function createReport(input) {
  const row = sanitizeReport(input);
  if (!row.message && !row.screenshot) {
    throw new Error('Describe the bug or attach a screenshot.');
  }

  const sb = getSbConfig();
  if (sb.enabled) {
    try {
      const res = await fetch(`${sb.url}/rest/v1/bomb_reports`, {
        method: 'POST',
        headers: sbHeaders(sb.key, { Prefer: 'return=representation' }),
        body: JSON.stringify(row)
      });
      if (res.ok) return { report: row, storage: 'supabase' };

      const fb = await saveViaSentinel(sb, row, 'insert');
      if (fb) return { report: row, storage: fb };
    } catch {}
  }

  MEM_REPORTS.unshift(row);
  if (MEM_REPORTS.length > MAX_MEM) MEM_REPORTS.length = MAX_MEM;
  return { report: row, storage: 'memory' };
}

async function getAllReports() {
  const sb = getSbConfig();
  if (sb.enabled) {
    try {
      const res = await fetch(`${sb.url}/rest/v1/bomb_reports?select=*&order=created_at.desc&limit=60`, {
        headers: sbHeaders(sb.key)
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) return data;
      }
      const fbRes = await fetch(`${sb.url}/rest/v1/bomb_rooms?code=eq.${ROOM_SENTINEL}&select=state`, {
        headers: sbHeaders(sb.key)
      });
      if (fbRes.ok) {
        const rows = await fbRes.json();
        if (Array.isArray(rows) && rows[0]?.state?.reports) return rows[0].state.reports;
      }
    } catch {}
  }
  return [...MEM_REPORTS];
}

async function updateReportStatus(id, nextStatus) {
  const status = nextStatus === 'resolved' ? 'resolved' : 'open';
  const sb = getSbConfig();
  if (sb.enabled) {
    try {
      const res = await fetch(`${sb.url}/rest/v1/bomb_reports?id=eq.${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: sbHeaders(sb.key),
        body: JSON.stringify({ status })
      });
      if (res.ok) return true;
      await saveViaSentinel(sb, { id, status }, 'resolve');
    } catch {}
  }
  const hit = MEM_REPORTS.find((r) => r.id === id);
  if (hit) hit.status = status;
  return true;
}

async function deleteReport(id) {
  const sb = getSbConfig();
  if (sb.enabled) {
    try {
      const res = await fetch(`${sb.url}/rest/v1/bomb_reports?id=eq.${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: sbHeaders(sb.key)
      });
      if (res.ok) return true;
      await saveViaSentinel(sb, { id }, 'delete');
    } catch {}
  }
  const idx = MEM_REPORTS.findIndex((r) => r.id === id);
  if (idx >= 0) MEM_REPORTS.splice(idx, 1);
  return true;
}

module.exports = { createReport, getAllReports, updateReportStatus, deleteReport, sanitizeScreenshot };

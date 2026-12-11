/**
 * api/reports.js — Submit and list user bug reports (with optional compressed screenshot)
 */
const { createReport, getAllReports } = require('../lib/reports-store');

function clean(str) {
  return (str || '').trim().replace(/^["']|["']$/g, '');
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  let raw = '';
  await new Promise((resolve) => {
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 900000) req.destroy();
    });
    req.on('end', resolve);
    req.on('error', resolve);
  });
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');

  try {
    if (req.method === 'POST') {
      const body = await readBody(req);
      const { report, storage } = await createReport(body);
      return res.status(200).json({ ok: true, id: report.id, storage });
    }

    if (req.method === 'GET') {
      const key = clean(req.query?.key);
      if (!key || key !== clean(process.env.ADMIN_SECRET)) {
        return res.status(403).json({ error: 'Admin key required.' });
      }
      const reports = await getAllReports();
      return res.status(200).json({ ok: true, reports });
    }

    return res.status(405).json({ error: 'Method not allowed.' });
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Could not process bug report.' });
  }
};

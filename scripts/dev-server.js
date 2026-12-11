/**
 * Local development server for Bomb 2.0
 * Serves static workspace files + /api/rooms serverless handler for full local testing.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');

const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 3456);
const roomsHandler = require(path.join(ROOT, 'api/rooms.js'));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function wrapRes(nodeRes) {
  nodeRes.status = (code) => { nodeRes.statusCode = code; return nodeRes; };
  nodeRes.json = (obj) => {
    if (!nodeRes.getHeader('Content-Type')) nodeRes.setHeader('Content-Type', 'application/json');
    nodeRes.end(JSON.stringify(obj));
    return nodeRes;
  };
  nodeRes.send = (txt) => { nodeRes.end(txt); return nodeRes; };
  return nodeRes;
}

const server = http.createServer((req, res) => {
  const parsed = url.parse(req.url, true);
  req.query = parsed.query || {};

  if (parsed.pathname === '/api/rooms') {
    return roomsHandler(req, wrapRes(res));
  }

  let rel = decodeURIComponent(parsed.pathname || '/');
  if (rel === '/') rel = '/solver.html';
  const filePath = path.normalize(path.join(ROOT, rel));
  if (!filePath.startsWith(ROOT)) {
    res.statusCode = 403;
    return res.end('Forbidden');
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.statusCode = 404;
      return res.end('Not Found');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
    res.end(data);
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Bomb 2.0 dev server running at http://127.0.0.1:${PORT}/solver.html`);
});

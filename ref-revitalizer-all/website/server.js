// Small web server for DigitalOcean App Platform (or any Node host).
// It serves public/ and sends /api/<name> requests to api/<name>.js.
// It has no dependencies. Start it with: npm start
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PUBLIC = join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 8080;
const MAX_BODY = 25 * 1024 * 1024; // clips are sent as JPEG frames, so bodies can be a few MB

const API = {
  call: (await import('./api/call.js')).default,
  data: (await import('./api/data.js')).default,
  training: (await import('./api/training.js')).default,
};

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('Upload too large.'), { code: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

// Adds the helpers the api/ files expect (req.query, req.body, res.status().json()).
function addHelpers(res) {
  res.status = code => { res.statusCode = code; return res; };
  res.json = obj => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(obj)); return res; };
  return res;
}

const server = http.createServer(async (req, res) => {
  addHelpers(res);
  const url = new URL(req.url, 'http://localhost');

  const m = url.pathname.match(/^\/api\/([a-z]+)\/?$/);
  if (m) {
    const handler = API[m[1]];
    if (!handler) return res.status(404).json({ error: 'Not found.' });
    try {
      req.query = Object.fromEntries(url.searchParams);
      const raw = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) ? await readBody(req) : '';
      try { req.body = raw ? JSON.parse(raw) : {}; } catch { return res.status(400).json({ error: 'Bad JSON.' }); }
      return await handler(req, res);
    } catch (e) {
      if (!res.headersSent) return res.status(e.code === 413 ? 413 : 500).json({ error: e.message });
      return res.end();
    }
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(405).json({ error: 'Method not allowed.' });
  const path = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
  const file = normalize(join(PUBLIC, path));
  if (!file.startsWith(PUBLIC)) return res.status(403).end();
  try {
    const body = await readFile(file);
    res.setHeader('content-type', TYPES[extname(file)] || 'application/octet-stream');
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.status(404).end('Not found');
  }
});

server.requestTimeout = 120_000;
server.listen(PORT, () => console.log(`Ref Revitalizer running on port ${PORT}`));

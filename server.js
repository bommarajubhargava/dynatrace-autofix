// Standalone Node.js server for running on EC2 (outside Vercel)
import http from 'http';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import webhookHandler from './api/webhook.js';
import historyHandler from './api/history.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT ?? 3000;

const MIME = {
  '.html': 'text/html',
  '.css':  'text/css',
  '.js':   'application/javascript',
  '.json': 'application/json',
  '.png':  'image/png',
  '.ico':  'image/x-icon',
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  // API routes
  if (url.pathname === '/api/webhook') return routeToHandler(req, res, webhookHandler);
  if (url.pathname === '/api/history') return routeToHandler(req, res, historyHandler);

  // Serve static files from /public
  let filePath = join(__dirname, 'public', url.pathname === '/' ? 'index.html' : url.pathname);
  try {
    const data = readFileSync(filePath);
    const ext = filePath.match(/\.[^.]+$/)?.[0] ?? '.html';
    res.writeHead(200, { 'Content-Type': MIME[ext] ?? 'text/plain' });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
});

function routeToHandler(req, res, handler) {
  let body = '';
  req.on('data', chunk => { body += chunk; });
  req.on('end', () => {
    try { req.body = body ? JSON.parse(body) : {}; } catch { req.body = {}; }
    req.query = Object.fromEntries(new URL(req.url, `http://localhost`).searchParams);

    const _res = {
      _headers: {},
      _status: 200,
      status(code) { this._status = code; return this; },
      setHeader(k, v) { this._headers[k] = v; return this; },
      json(data) {
        res.writeHead(this._status, { 'Content-Type': 'application/json', ...this._headers });
        res.end(JSON.stringify(data));
      },
      end() { res.writeHead(this._status, this._headers); res.end(); },
    };
    handler(req, _res);
  });
}

server.listen(PORT, () => {
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), message: `AutoFix server running on port ${PORT}` }));
});

'use strict';

// Servidor local de desenvolvimento.
// Na Vercel as funcoes de api/ e a pasta public/ rodam sem este arquivo.
// Uso: npm run dev   ->  http://127.0.0.1:3000

const http = require('http');
const fs = require('fs');
const path = require('path');

loadEnvFile('.env.local');
loadEnvFile('.env');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

const ROUTES = {
  '/api/auth/login': './api/auth/[action].js',
  '/api/auth/logout': './api/auth/[action].js',
  '/api/auth/me': './api/auth/[action].js',
  '/api/users': './api/users.js',
  '/api/products': './api/products.js',
  '/api/receipts': './api/receipts.js',
  '/api/stock': './api/stock.js',
  '/api/supermarkets': './api/supermarkets/index.js',
  '/api/supermarkets/save': './api/supermarkets/[action].js',
  '/api/supermarkets/status': './api/supermarkets/[action].js',
  '/api/supermarkets/members': './api/supermarkets/[action].js',
  '/api/supermarkets/select': './api/supermarkets/[action].js',
  '/api/supermarkets/current': './api/supermarkets/[action].js'
};

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function loadEnvFile(name) {
  const file = path.join(__dirname, name);
  if (!fs.existsSync(file)) return;

  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const index = trimmed.indexOf('=');
    if (index < 0) continue;

    const key = trimmed.slice(0, index).trim();
    let value = trimmed.slice(index + 1).trim();
    if (/^".*"$/.test(value) || /^'.*'$/.test(value)) value = value.slice(1, -1);

    if (!(key in process.env)) process.env[key] = value;
  }
}

function sendStatic(res, urlPath) {
  const safePath = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, '');
  const file = path.join(PUBLIC_DIR, safePath);

  if (!file.startsWith(PUBLIC_DIR)) {
    res.statusCode = 403;
    return res.end('Proibido');
  }

  fs.readFile(file, (err, data) => {
    if (err) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      return res.end('Nao encontrado');
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  let pathname = decodeURIComponent(url.pathname);

  if (ROUTES[pathname]) {
    const handler = require(ROUTES[pathname]);
    Promise.resolve(handler(req, res)).catch((err) => {
      console.error('[dev]', err);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ error: 'Falha interna.' }));
      }
    });
    return;
  }

  if (pathname === '/') pathname = '/index.html';
  if (pathname.endsWith('/')) pathname += 'index.html';

  sendStatic(res, pathname);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Dev: http://127.0.0.1:${PORT}`);
});

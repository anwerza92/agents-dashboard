#!/usr/bin/env node
import http from 'node:http';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { TranscriptStore, watchTree } from './lib/store.js';

const [major] = process.versions.node.split('.').map(Number);
if (major < 20) {
  console.error(`Agent Office needs Node.js 20 or newer (you have ${process.versions.node}).`);
  process.exit(1);
}

const ROOT = process.env.CLAUDE_PROJECTS_DIR || path.join(os.homedir(), '.claude', 'projects');
const PORT = Number(process.env.PORT || 4317);
const HOST = '127.0.0.1';
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const TICK_MS = 4000;
const MAX_HOURS = 168;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
};

const store = new TranscriptStore(ROOT, { maxHours: MAX_HOURS });
const clients = new Map();
let scanning = null;
let rescan = false;

function hoursFrom(url) {
  const h = Number(url.searchParams.get('hours'));
  return Number.isFinite(h) && h > 0 ? Math.min(h, MAX_HOURS) : 24;
}

function send(res, client, force = false) {
  const json = JSON.stringify(store.snapshot(Date.now(), client.hours));
  const stable = json.replace(/"generatedAt":\d+,/, '');
  if (!force && stable === client.last) return;
  client.last = stable;
  res.write(`data: ${json}\n\n`);
}

async function scanOnce() {
  if (scanning) {
    rescan = true;
    return scanning;
  }
  scanning = (async () => {
    do {
      rescan = false;
      await store.scan();
    } while (rescan);
  })().finally(() => {
    scanning = null;
  });
  return scanning;
}

async function refresh() {
  await scanOnce();
  for (const [res, client] of clients) send(res, client);
}

let debounce = null;
watchTree(ROOT, () => {
  clearTimeout(debounce);
  debounce = setTimeout(refresh, 300);
});
setInterval(refresh, TICK_MS);
setInterval(() => {
  for (const res of clients.keys()) res.write(': ping\n\n');
}, 20000);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === '/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write('retry: 2000\n\n');
    const client = { hours: hoursFrom(url), last: '' };
    clients.set(res, client);
    req.on('close', () => clients.delete(res));
    await scanOnce();
    send(res, client, true);
    return;
  }

  if (url.pathname === '/api/snapshot') {
    await scanOnce();
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(store.snapshot(Date.now(), hoursFrom(url))));
    return;
  }

  const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
  const file = path.resolve(PUBLIC, rel);
  if (!file.startsWith(PUBLIC + path.sep)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const body = await fsp.readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Stop the other process or pick another port: PORT=4318 npm start`);
  } else {
    console.error(err.message);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`Agent Office running at http://localhost:${PORT}`);
  console.log(`Watching ${ROOT}`);
  if (!fs.existsSync(ROOT)) {
    console.warn('That folder does not exist yet. Start a Claude Code session, or set CLAUDE_PROJECTS_DIR to where your transcripts live.');
  }
});

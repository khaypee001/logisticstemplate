import 'dotenv/config';
import fs from 'fs';
import http from 'http';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import quoteHandler from './api/quote.js';
import trackHandler from './api/track.js';
import healthHandler from './api/health.js';
import adminHandler from './api/admin.js';
import portalHandler from './api/portal.js';
import configHandler, { getSupabaseCredentials } from './api/config.js';
import { attachRealtimeWebSocketServer } from './lib/realtime-hub.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.join(__dirname, 'public');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

app.post('/api/quote', quoteHandler);
app.get('/api/track', trackHandler);
app.get('/api/health', healthHandler);
app.get('/api/config', configHandler);
app.all('/api/admin', adminHandler);
app.all('/api/portal', portalHandler);

app.use((req, res, next) => {
  if (req.path.length > 1 && req.path.endsWith('/') && !req.path.startsWith('/api/')) {
    const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    return res.redirect(301, req.path.slice(0, -1) + query);
  }
  return next();
});

app.use(async (req, res, next) => {
  if ((req.method !== 'GET' && req.method !== 'HEAD') || req.path.startsWith('/api/')) {
    return next();
  }
  let rel = '';
  if (req.path === '/') {
    rel = 'index.html';
  } else if (req.path.endsWith('.html')) {
    rel = req.path.slice(1);
  } else if (!path.extname(req.path)) {
    rel = `${req.path.slice(1)}.html`;
  }
  if (!rel) return next();

  const resolved = path.resolve(publicDir, rel);
  if (!resolved.startsWith(publicDir + path.sep)) {
    return next();
  }

  try {
    const stat = await fs.promises.stat(resolved);
    if (!stat.isFile()) return next();
    const html = await fs.promises.readFile(resolved, 'utf8');
    const creds = getSupabaseCredentials();
    const safeConfig = JSON.stringify({
      supabaseUrl: creds.url,
      supabaseAnonKey: creds.anonKey,
    }).replace(/</g, '\\u003c');
    const output = html.replace(
      /<\/head>/i,
      `<script>window.__SWIFTMOVE_CONFIG__=${safeConfig};</script>\n</head>`
    );
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(200).send(req.method === 'HEAD' ? undefined : output);
  } catch {
    return next();
  }
});

app.use(
  express.static(publicDir, {
    extensions: ['html'],
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html') || filePath.endsWith('.css') || filePath.endsWith('.js')) {
        res.setHeader('Cache-Control', 'no-cache');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=86400');
      }
    },
  })
);

app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ ok: false, error: 'Endpoint not found' });
  }
  return res.status(404).sendFile(path.join(publicDir, '404.html'));
});

const server = http.createServer(app);
attachRealtimeWebSocketServer(server);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`SwiftMove Logistics running at http://0.0.0.0:${PORT}`);
});

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createClient, isStation } from './lib/tfnsw.js';
import { sampleAlerts, sampleDepartures } from './public/sample.js';

const root = import.meta.dirname;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const FILES = new Map(['index.html', 'style.css', 'app.js', 'stations.js', 'sample.js'].map((f) => [`/${f}`, f]));
FILES.set('/', 'index.html');

const HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'Permissions-Policy': 'geolocation=(self)',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=86400',
  'X-Content-Type-Options': 'nosniff',
};

export function createApp({ client, demo = false }) {
  const send = (res, status, body, type = 'application/json; charset=utf-8', cache = 'no-store') => {
    res.writeHead(status, { ...HEADERS, 'Content-Type': type, 'Cache-Control': cache });
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };
  const fail = (e) => {
    if (!e.code || !/^[a-z_]+$/.test(e.code)) console.error(e);
    return { error: /^[a-z_]+$/.test(e.code ?? '') ? e.code : 'internal' };
  };

  return createServer(async (req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method' });
      if (!URL.canParse(req.url, 'http://localhost')) return send(res, 400, { error: 'address' });
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/api/departures') {
        const ids = [...new Set((url.searchParams.get('stations') ?? '').split(','))].filter(Boolean);
        if (!ids.length || ids.length > 4 || !ids.every(isStation)) return send(res, 400, { error: 'stations' });
        const results = await Promise.all(ids.map(async (id) => [
          id, demo ? sampleDepartures(id) : await client.departures(id).catch(fail),
        ]));
        return send(res, 200, { stations: Object.fromEntries(results) });
      }
      if (url.pathname === '/api/alerts') {
        return send(res, 200, demo ? sampleAlerts() : await client.alerts().catch(fail));
      }
      const file = FILES.get(url.pathname);
      if (!file) return send(res, 404, { error: 'not_found' });
      return send(res, 200, await readFile(join(root, 'public', file)), TYPES[extname(file)], 'no-cache');
    } catch (e) {
      console.error(e);
      if (!res.headersSent) send(res, 500, { error: 'internal' });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = join(root, '.env');
  if (existsSync(env)) process.loadEnvFile(env);
  const demo = process.argv.includes('--demo');
  const key = process.env.TFNSW_API_KEY?.trim();
  const port = Number(process.env.PORT) || 3000;
  createApp({ client: createClient({ key, cacheDir: join(root, '.cache') }), demo }).listen(port, () => {
    console.log(`Open http://localhost:${port}`);
    if (demo) console.log('Demo mode: every time and notice shown is made up.');
    else if (!key) console.log('No TFNSW_API_KEY set, so live times are off. See README.md.');
  });
}

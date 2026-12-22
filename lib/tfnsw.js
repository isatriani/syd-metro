// Client for the Transport for NSW Trip Planner API.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { LEAVING_MS, STATIONS, byId, distanceKm, stationFromName } from '../public/stations.js';

const BASE = 'https://api.transport.nsw.gov.au/v1/tp/';
const METRO = 2; // product class
const OTHER_MODES = [1, 4, 5, 7, 9, 11];
const HOUR = 3_600_000;
const DAILY_CAP = 55_000; // stay under the free plan's 60,000 a day

export class FeedError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const list = (v) => (Array.isArray(v) ? v : v ? [v] : []);

export function sydneyDateTime(date) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-AU', {
      timeZone: 'Australia/Sydney', hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).formatToParts(date).map((x) => [x.type, x.value]),
  );
  return { date: `${p.year}${p.month}${p.day}`, time: `${p.hour}${p.minute}` };
}

export function plainText(html = '') {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', bull: '•' };
  const code = (n) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '');
  return String(html)
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<li\b[^>]*>/gi, '\n• ')
    .replace(/<br\s*\/?>|<\/(p|div|h\d|ul|ol|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&#x([\da-f]+);/gi, (_, n) => code(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => code(Number(n)))
    .replace(/&([a-z]+);/gi, (m, n) => named[n.toLowerCase()] ?? m)
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function parseDepartures(body, station, now = Date.now()) {
  return list(body?.stopEvents)
    .filter((e) => Number(e.transportation?.product?.class) === METRO)
    .map((e) => {
      const planned = e.departureTimePlanned ?? null;
      const estimated = e.departureTimeEstimated ?? null;
      const destination = plainText(e.transportation?.destination?.name ?? '');
      const end = stationFromName(destination);
      const status = list(e.realtimeStatus).join(' ');
      const place = e.location ?? {};
      const platform = `${place.properties?.platformName ?? ''} ${place.disassembledName ?? ''} ${place.name ?? ''}`
        .match(/platform\s+(\w+)/i)?.[1] ?? null;
      return {
        planned,
        estimated,
        live: Boolean(estimated),
        delayMinutes: planned && estimated ? Math.round((Date.parse(estimated) - Date.parse(planned)) / 60_000) : null,
        cancelled: e.isCancelled === true || /CANCEL/i.test(status),
        destination: end?.name ?? destination.replace(/ station.*$/i, ''),
        direction: !end || end.index === station.index ? null : end.index < station.index ? 'tallawong' : 'bankstown',
        platform,
      };
    })
    .filter((d) => Date.parse(d.estimated ?? d.planned) > now - LEAVING_MS)
    .sort((a, b) => Date.parse(a.estimated ?? a.planned) - Date.parse(b.estimated ?? b.planned));
}

export function parseAlerts(body, now = Date.now()) {
  const infos = body?.infos;
  const current = Array.isArray(infos) ? infos : list(infos?.current);
  const seen = new Set();
  const alerts = [];
  for (const info of current) {
    const title = plainText(info.subtitle || info.urlText || info.title);
    const text = plainText(info.content || info.properties?.smsText);
    const lines = list(info.affected?.lines);
    const stations = [...new Set(list(info.affected?.stops)
      .map((s) => stationFromName(s.name) ?? (s.parent?.type === 'locality' ? null : stationFromName(s.parent?.name)))
      .filter(Boolean).map((s) => s.id))];
    // Notices for one station are sometimes filed against the whole line and name it only in the text.
    if (!stations.length) {
      const named = STATIONS.filter((s) => new RegExp(`\\b${s.name} station\\b`, 'i').test(`${title} ${text}`));
      if (named.length === 1) stations.push(named[0].id);
    }
    const metroLine = lines.some((l) => Number(l.product?.class) === METRO || /sydney metro/i.test(`${l.name} ${l.operator?.name}`));
    const relevant = metroLine || /\bsydney metro\b|\bmetro (services?|trains?|line|stations?)\b/i.test(`${title} ${text}`) ||
      (lines.length === 0 && stations.length > 0);
    if (!title || !relevant) continue;

    const periods = list(info.timestamps?.validity)
      .map((v) => ({ from: Date.parse(v.from) || 0, to: Date.parse(v.to) || Infinity }))
      .sort((a, b) => a.from - b.from);
    const open = periods.filter((p) => p.to > now);
    if (periods.length && !open.length) continue;
    const period = open[0];

    const key = `${title}|${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const url = info.url || info.infoLink || '';
    const planned = /track ?work|planned|scheduled|maintenance|replac(e|ing) metro/i.test(`${title} ${text} ${info.type ?? ''} ${info.properties?.announcementType ?? ''}`);
    alerts.push({
      title,
      text: text === title ? '' : text,
      url: /^https:\/\//i.test(url) ? url : null,
      stations,
      planned,
      stationOnly: info.type === 'stopInfo',
      section: period && period.from > now ? 'upcoming' : /^(very)?low$/i.test(info.priority ?? '') ? 'info' : 'now',
      from: period?.from ? new Date(period.from).toISOString() : null,
      // The feed uses far-off end dates for "until further notice".
      to: period && period.to < now + 366 * 24 * HOUR ? new Date(period.to).toISOString() : null,
      updated: info.timestamps?.lastModification ?? null,
    });
  }
  // Tell apart notices that share a title but are about different stations.
  const titles = alerts.map((a) => a.title);
  for (const a of alerts) {
    const name = a.stations.length === 1 && byId.get(a.stations[0]).name;
    if (name && !a.title.includes(name) && titles.filter((t) => t === a.title).length > 1) a.title += `: ${name}`;
  }
  const rank = { now: 0, upcoming: 1, info: 2 };
  return alerts.sort((a, b) => rank[a.section] - rank[b.section] || (a.from ?? '').localeCompare(b.from ?? ''));
}

export function pickStop(body, station) {
  return list(body?.locations)
    .filter((l) => l.type === 'stop' && l.id && Array.isArray(l.coord))
    .map((l) => ({
      id: String(l.id),
      metro: [...list(l.modes), ...list(l.productClasses)].map(Number).includes(METRO),
      km: distanceKm(station, { lat: Number(l.coord[0]), lon: Number(l.coord[1]) }),
    }))
    .filter((l) => l.km < 1)
    .sort((a, b) => b.metro - a.metro || a.km - b.km)[0]?.id;
}

export function createClient({ key, fetch: get = globalThis.fetch, cacheDir = null, now = Date.now, gap = 220, dailyCap = DAILY_CAP }) {
  const cache = new Map();
  const stops = new Map();
  let nextSlot = 0;
  let day = '';
  let calls = 0;
  let loaded;

  // Free plan: 5 requests a second, 60,000 a day.
  async function request(path, params) {
    if (!key) throw new FeedError('no_key', 'No Transport for NSW API key is set.');
    const today = sydneyDateTime(new Date(now())).date;
    if (today !== day) [day, calls] = [today, 0];
    if (calls >= dailyCap) throw new FeedError('quota', 'The daily limit of requests has been reached.');
    calls++;
    const wait = Math.max(0, nextSlot - Date.now());
    nextSlot = Date.now() + wait + gap;
    if (wait) await new Promise((r) => setTimeout(r, wait));
    let res;
    try {
      res = await get(`${BASE}${path}?${new URLSearchParams({ outputFormat: 'rapidJSON', coordOutputFormat: 'EPSG:4326', ...params })}`, {
        headers: { Authorization: `apikey ${key}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(12_000),
      });
    } catch {
      throw new FeedError('unreachable', 'Transport for NSW did not respond.');
    }
    if (res.status === 401) throw new FeedError('bad_key', 'Transport for NSW rejected the API key.');
    if (!res.ok) throw new FeedError('upstream', `Transport for NSW returned an error (${res.status}).`);
    try {
      return await res.json();
    } catch {
      throw new FeedError('upstream', 'Transport for NSW sent a reply that could not be read.');
    }
  }

  // One request at a time per key; on failure, serve the last good answer for 5 minutes.
  async function cached(name, ttl, load) {
    const hit = cache.get(name) ?? {};
    cache.set(name, hit);
    if (hit.at && now() - hit.at < ttl) return { data: hit.data, updated: hit.at, stale: false };
    if (hit.failedAt && now() - hit.failedAt < 10_000) return fallback(hit, hit.error);
    hit.pending ??= load()
      .then((data) => Object.assign(hit, { data, at: now(), failedAt: 0 }))
      .catch((error) => { Object.assign(hit, { failedAt: now(), error }); throw error; })
      .finally(() => { hit.pending = null; });
    try {
      await hit.pending;
      return { data: hit.data, updated: hit.at, stale: false };
    } catch (error) {
      return fallback(hit, error);
    }
  }
  function fallback(hit, error) {
    if (hit.at && now() - hit.at < 300_000) return { data: hit.data, updated: hit.at, stale: true };
    throw error;
  }

  async function stopId(station) {
    const file = cacheDir && `${cacheDir}/stop-ids.json`;
    loaded ??= file
      ? readFile(file, 'utf8').then((t) => Object.entries(JSON.parse(t)).forEach(([k, v]) => stops.set(k, v))).catch(() => {})
      : Promise.resolve();
    await loaded;
    if (stops.has(station.id)) return stops.get(station.id);
    const id = pickStop(await request('stop_finder', { type_sf: 'any', name_sf: `${station.name} Station`, TfNSWSF: 'true' }), station);
    if (!id) throw new FeedError('no_stop', `Transport for NSW has no stop matching ${station.name}.`);
    stops.set(station.id, id);
    if (file) {
      await mkdir(cacheDir, { recursive: true })
        .then(() => writeFile(file, JSON.stringify(Object.fromEntries(stops))))
        .catch(() => {});
    }
    return id;
  }

  return {
    async departures(id) {
      const station = byId.get(id);
      const ttl = calls > 20_000 ? 90_000 : 30_000; // stretch the daily quota when busy
      const { data, ...meta } = await cached(`dep:${id}`, ttl, async () => {
        const at = sydneyDateTime(new Date(now()));
        const stop = await stopId(station);
        return request('departure_mon', {
          mode: 'direct', type_dm: 'stop', name_dm: stop, depArrMacro: 'dep',
          itdDate: at.date, itdTime: at.time, TfNSWDM: 'true', excludedMeans: 'checkbox',
          ...Object.fromEntries(OTHER_MODES.map((m) => [`exclMOT_${m}`, '1'])),
        });
      });
      return { ...meta, departures: parseDepartures(data, station, now()) };
    },
    async alerts() {
      const { data, ...meta } = await cached('alerts', 120_000, () => request('add_info', { filterPublicationStatus: 'current', filterMOTType: String(METRO) }));
      return { ...meta, alerts: parseAlerts(data, now()) };
    },
  };
}

export const isStation = (id) => byId.has(id);
export const stationCount = STATIONS.length;

import test from 'node:test';
import assert from 'node:assert/strict';
import { get as httpGet } from 'node:http';
import { createClient, parseAlerts, parseDepartures, pickStop, plainText, sydneyDateTime } from '../lib/tfnsw.js';
import { STATIONS, byId, nearest, stationFromName } from '../public/stations.js';
import { createApp } from '../server.js';

const now = Date.parse('2026-12-22T00:00:00Z');
const at = (min) => new Date(now + min * 60_000).toISOString();
const event = (to, planned, extra = {}, cls = 2) => ({
  departureTimePlanned: at(planned), location: { disassembledName: 'Platform 2' },
  transportation: { product: { class: cls }, destination: { name: to } }, ...extra,
});

test('nearest station and name matching', () => {
  assert.equal(STATIONS.length, 31);
  assert.equal(nearest({ lat: -33.8731, lon: 151.2069 })[0].id, 'gadigal');
  assert.equal(stationFromName('Central Station, Platform 26, Sydney').id, 'central');
  assert.equal(stationFromName('Central Coast'), undefined);
  assert.equal(stationFromName('Tallawong').id, 'tallawong');
});

test('departures: direction, delay, cancellation, other modes, trains already gone', () => {
  const out = parseDepartures({ stopEvents: [
    event('Tallawong Station', 5, { departureTimeEstimated: at(8) }),
    event('Bankstown', 4),
    event('Sydenham', 6, { realtimeStatus: ['TRIP_CANCELLED'] }),
    event('Hornsby', 1, {}, 1),
    event('Tallawong', -5),
    event('Tallawong', -2, { departureTimeEstimated: at(1) }),
  ] }, byId.get('central'), now);
  assert.deepEqual(out.map((d) => [d.destination, d.direction, d.live, d.delayMinutes, d.cancelled, d.platform]), [
    ['Tallawong', 'tallawong', true, 3, false, '2'],
    ['Bankstown', 'bankstown', false, null, false, '2'],
    ['Sydenham', 'bankstown', false, null, true, '2'],
    ['Tallawong', 'tallawong', true, 3, false, '2'],
  ]);
});

test('alerts: keeps metro notices, sorts by section, strips HTML', () => {
  const metro = { lines: [{ product: { class: 2 } }] };
  const out = parseAlerts({ infos: { current: [
    { subtitle: 'Trackwork', content: '<p>Buses <b>replace</b> metro</p>', url: 'javascript:alert(1)', affected: metro, timestamps: { validity: [{ from: at(600), to: at(900) }] } },
    { subtitle: 'Delays', priority: 'high', affected: metro, timestamps: { validity: [{ from: at(-9), to: at(9) }] } },
    { subtitle: 'Over', affected: metro, timestamps: { validity: [{ from: at(-9), to: at(-1) }] } },
    { subtitle: 'Bus diversion', affected: { lines: [{ product: { class: 5 } }], stops: [{ name: 'Epping Station' }] } },
    { subtitle: 'Lift out', priority: 'low', affected: { stops: [{ name: 'Central Station, Sydney' }] } },
  ] } }, now);
  assert.deepEqual(out.map((a) => [a.title, a.section, a.planned]), [['Delays', 'now', false], ['Trackwork', 'upcoming', true], ['Lift out', 'info', false]]);
  assert.equal(out[1].text, 'Buses replace metro');
  assert.equal(out[1].url, null);
  assert.deepEqual(out[2].stations, ['central']);
});

test('plain text and Sydney time', () => {
  assert.equal(plainText('A&nbsp;&amp; B<br>C<script>x</script>&#8217;'), 'A & B\nC’');
  assert.deepEqual(sydneyDateTime(new Date('2026-12-22T13:05:00Z')), { date: '20261223', time: '0005' });
});

test('stop lookup prefers a metro stop close to the station', () => {
  const c = byId.get('central');
  const stop = (id, lat, modes) => ({ id, type: 'stop', coord: [lat, c.lon], modes });
  assert.equal(pickStop({ locations: [stop('far', -32, [2]), stop('bus', c.lat, [5]), stop('metro', c.lat + 0.002, [1, 2])] }, c), 'metro');
  assert.equal(pickStop({ locations: [] }, c), undefined);
});

test('client shares requests, caches, and falls back to recent times', async () => {
  let time = now, fail = false;
  const urls = [];
  const client = createClient({ key: 'k', gap: 0, now: () => time, fetch: async (url, o) => {
    urls.push(url);
    assert.equal(o.headers.Authorization, 'apikey k');
    if (fail) return new Response('', { status: 503 });
    return Response.json(url.includes('stop_finder')
      ? { locations: [{ id: '1', type: 'stop', coord: [-33.8849, 151.2052], modes: [2] }] }
      : { stopEvents: [event('Bankstown', 4)] });
  } });
  await Promise.all([client.departures('central'), client.departures('central')]);
  assert.equal(urls.length, 2);
  assert.match(urls[1], /name_dm=1&/);
  time += 60_000; fail = true;
  const old = await client.departures('central');
  assert.equal(old.stale, true);
  assert.equal(old.departures.length, 1);
  time += 600_000;
  await assert.rejects(client.departures('central'), { code: 'upstream' });
});

test('client stops at the daily limit and starts again the next day', async () => {
  let time = now, sent = 0;
  const client = createClient({ key: 'k', gap: 0, dailyCap: 2, now: () => time, fetch: async () => { sent++; return new Response('', { status: 503 }); } });
  for (let i = 0; i < 4; i++, time += 11_000) await assert.rejects(client.alerts(), { code: i < 2 ? 'upstream' : 'quota' });
  assert.equal(sent, 2);
  time += 24 * 3_600_000;
  await assert.rejects(client.alerts(), { code: 'upstream' });
  assert.equal(sent, 3);
});

test('server: no key, bad input, no file access outside public', async (t) => {
  const app = createApp({ client: createClient({ key: '' }) });
  await new Promise((r) => app.listen(0, r));
  t.after(() => app.close());
  const get = (p) => fetch(`http://localhost:${app.address().port}${p}`);
  assert.equal((await (await get('/api/departures?stations=central')).json()).stations.central.error, 'no_key');
  assert.equal((await (await get('/api/alerts')).json()).error, 'no_key');
  assert.equal((await get('/api/departures?stations=nope')).status, 400);
  assert.equal((await get('/..%2f.env')).status, 404);
  assert.match(await (await get('/')).text(), /Metro near me/);
  assert.match((await get('/')).headers.get('strict-transport-security'), /^max-age=\d+$/);
  const odd = await new Promise((ok, no) => httpGet({ port: app.address().port, path: '//' }, ok).on('error', no));
  odd.resume();
  assert.equal(odd.statusCode, 400);
});

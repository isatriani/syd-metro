// Real Transport for NSW replies from 22 December 2026, trimmed. They hold no key.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseAlerts, parseDepartures, pickStop } from '../lib/tfnsw.js';
import { byId } from '../public/stations.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url)));

test('real departures: both directions, platforms, live and timetable-only trains', () => {
  const body = fixture('departures-chatswood');
  const first = Date.parse(body.stopEvents[0].departureTimePlanned);
  const out = parseDepartures(body, byId.get('chatswood'), first);
  assert.equal(out.length, body.stopEvents.length);
  assert.deepEqual([...new Set(out.map((d) => `${d.destination} ${d.direction} ${d.platform}`))].sort(),
    ['Bankstown bankstown 2', 'Tallawong tallawong 3']);
  assert.ok(out.slice(0, 6).every((d) => d.live && Number.isInteger(d.delayMinutes) && !d.cancelled));
  assert.equal(out.at(-1).live, false);
  assert.equal(out.at(-1).delayMinutes, null);
});

test('a train stays listed for the minute in which it leaves', () => {
  const body = { stopEvents: fixture('departures-chatswood').stopEvents.slice(0, 1) };
  const time = Date.parse(body.stopEvents[0].departureTimeEstimated);
  assert.equal(parseDepartures(body, byId.get('chatswood'), time + 60_000).length, 1);
  assert.equal(parseDepartures(body, byId.get('chatswood'), time + 90_000).length, 0);
});

test('real cancellation is recognised', () => {
  // No metro train was cancelled when this was recorded, so it is a light rail service relabelled as metro.
  const body = fixture('departures-cancelled-light-rail');
  const [e] = body.stopEvents;
  e.transportation.product.class = 2;
  const [d] = parseDepartures(body, byId.get('central'), Date.parse(e.departureTimePlanned));
  assert.equal(d.cancelled, true);
  assert.equal(d.live, false);
});

test('real stop search picks the station that has metro trains', () => {
  assert.equal(pickStop(fixture('stop-finder-central'), byId.get('central')), '200060');
});

test('real notices: sections, planned work, and which station they are about', () => {
  const out = parseAlerts(fixture('alerts'), Date.parse('2026-12-22T12:10:00Z'));
  assert.deepEqual(out.map((a) => [a.section, a.planned, a.stationOnly, a.stations.join(), a.title]), [
    ['now', false, true, 'central', 'Station Update - Central'],
    ['now', false, true, 'central', 'Station Update - Central'],
    ['upcoming', false, false, 'victoria-cross', 'Station entry and exit changes for New Year’s Eve: Victoria Cross'],
    ['upcoming', false, false, 'gadigal', 'Station entry and exit changes for New Year’s Eve: Gadigal'],
    ['upcoming', false, false, 'martin-place', 'Station entry and exit changes for New Year’s Eve: Martin Place'],
    ['upcoming', true, false, '', 'Buses replace metro services between Bankstown and Sydenham'],
    ['upcoming', true, false, '', 'Buses replace metro services between Sydenham and Bankstown'],
    // Lists a light rail stop in the suburb of Dulwich Hill, which is not the metro station.
    ['info', false, true, '', 'Opal sales/top up may not be available'],
  ]);
  assert.ok(out.every((a) => a.url.startsWith('https://transportnsw.info/')));
});

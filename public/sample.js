// Made-up data for the preview and `npm run demo`. Never used with a real key.
import { STATIONS, byId } from './stations.js';

const iso = (ms) => new Date(ms).toISOString();

export function sampleDepartures(id, now = Date.now()) {
  const s = byId.get(id);
  const out = [];
  for (const [direction, end, offset] of [['tallawong', STATIONS[0], 2], ['bankstown', STATIONS.at(-1), 1]]) {
    if (end.id === id) continue;
    const step = 5 * 60_000;
    let t = Math.ceil(now / step) * step + ((s.index + offset) % 5) * 60_000 - step;
    for (let n = 0; out.filter((d) => d.direction === direction).length < 6; n++, t += step) {
      const slot = Math.round(t / step);
      const late = slot % 4 === 1 ? 3 : 0;
      const live = n < 5;
      if (t + late * 60_000 < now) continue;
      out.push({
        planned: iso(t), estimated: live ? iso(t + late * 60_000) : null, live,
        delayMinutes: live ? late : null, cancelled: slot % 11 === 0,
        destination: end.name, direction, platform: direction === 'tallawong' ? '1' : '2',
      });
    }
  }
  out.sort((a, b) => Date.parse(a.estimated ?? a.planned) - Date.parse(b.estimated ?? b.planned));
  return { sample: true, updated: now, stale: false, departures: out };
}

export function sampleAlerts(now = Date.now()) {
  const h = 3_600_000;
  return {
    sample: true, updated: now, stale: false,
    alerts: [
      { section: 'now', planned: false, title: 'Allow extra travel time between Chatswood and Sydenham', text: 'An earlier signal fault at Barangaroo is causing delays of up to 5 minutes in both directions.', url: null, stations: ['barangaroo', 'martin-place', 'gadigal', 'central'], from: iso(now - h), to: null },
      { section: 'upcoming', planned: true, title: 'Buses replace metro between Tallawong and Epping', text: 'Trackwork on the weekend. Replacement buses stop at every station. Allow an extra 25 minutes.', url: null, stations: ['tallawong', 'rouse-hill', 'kellyville', 'bella-vista', 'norwest', 'hills-showground', 'castle-hill', 'cherrybrook', 'epping'], from: iso(now + 96 * h), to: iso(now + 144 * h) },
      { section: 'info', planned: false, title: 'One lift out of service at Central', text: 'Use the lift at the other end of the platform, or ask staff for help.', url: null, stations: ['central'], from: iso(now - 24 * h), to: iso(now + 72 * h) },
    ],
  };
}

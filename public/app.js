import { LEAVING_MS, STATIONS, byId, nearest } from './stations.js';

const $ = (id) => document.getElementById(id);
const preview = document.querySelector('meta[name="metro-mode"]')?.content === 'preview';
const SAVED = 'metro-station';
const OFFICIAL = 'https://transportnsw.info';

const state = { shown: [], times: {}, alerts: null };
let request = 0;

/** Build an element. Strings become text nodes, so feed text is never read as HTML. */
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.flat().filter((c) => c != null && c !== false));
  return node;
}

const zone = { timeZone: 'Australia/Sydney' };
const clock = (t) => new Intl.DateTimeFormat('en-AU', { ...zone, hour: 'numeric', minute: '2-digit' }).format(new Date(t));
const day = (t) => new Intl.DateTimeFormat('en-AU', { ...zone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(t));
const away = (km) => (km < 1 ? `${Math.max(10, Math.round(km * 100) * 10)} m away` : `${km < 10 ? km.toFixed(1) : Math.round(km)} km away`);

async function load(path) {
  if (preview) {
    const s = await import('./sample.js');
    if (path === '/api/alerts') return s.sampleAlerts();
    const ids = new URLSearchParams(path.split('?')[1]).get('stations').split(',');
    return { stations: Object.fromEntries(ids.map((id) => [id, s.sampleDepartures(id)])) };
  }
  const res = await fetch(path);
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

function problem(code) {
  const link = el('a', { href: OFFICIAL }, 'transportnsw.info');
  if (code === 'no_key' || code === 'bad_key') {
    return el('p', { className: 'empty' },
      'Live times are not connected yet, so none are shown. As a guide, trains usually run about every 4 minutes in weekday peaks, 5 minutes during the day, and 10 minutes in the evening and on weekends. For actual times, see ', link, '.');
  }
  return el('p', { className: 'empty' }, 'Live times could not be loaded just now. This page will keep trying. You can also check ', link, '.');
}

function trainRow(d) {
  const t = Date.parse(d.estimated ?? d.planned);
  const mins = Math.floor((t - Date.now()) / 60_000);
  const late = d.live && d.delayMinutes >= 1;
  const early = d.live && d.delayMinutes <= -1;
  const status = d.cancelled ? 'Cancelled'
    : !d.live ? 'Timetable only'
    : late ? `${d.delayMinutes} min late` : early ? `${-d.delayMinutes} min early` : 'On time';
  const when = late || early ? `, ${clock(t)} instead of ${clock(d.planned)}` : `, ${clock(t)}`;
  return el('li', { className: d.cancelled ? 'cancelled' : late ? 'late' : '' },
    el('span', { className: 'to' }, d.destination || 'Destination not given'),
    el('span', { className: 'due' }, d.cancelled ? 'Cancelled' : mins < 1 ? 'Now' : mins < 60 ? `${mins} min` : clock(t)),
    el('span', { className: 'note' },
      d.cancelled ? `Was due ${clock(d.planned ?? t)}` : [el('b', {}, status), when],
      d.platform ? `, platform ${d.platform}` : ''));
}

// Notices for the headline. One about a single station counts only while that station is on show.
const headlines = () => (state.alerts?.alerts ?? []).filter((a) => a.section === 'now' &&
  (!a.stationOnly || state.shown.some((s) => a.stations.includes(s.id))));

function board(station, first) {
  const data = state.times[station.id];
  const card = el('section', { className: 'board' },
    el('header', {}, el('h2', {}, station.name),
      el('span', { className: 'meta' }, [station.km != null && away(station.km), data?.updated && `updated ${clock(data.updated)}`].filter(Boolean).join(', '))));
  const notices = (state.alerts?.alerts ?? []).filter((a) => a.section === 'now' && a.stations.includes(station.id));
  // The page headline already shows the first urgent notice.
  const [top] = headlines();
  if (first) for (const a of notices.filter((n) => n !== top)) card.append(el('p', { className: 'flag' }, a.title));

  if (!data) return card.append(el('p', { className: 'empty' }, 'Loading times…')), card;
  if (data.error) return card.append(problem(data.error)), card;
  if (data.stale) card.append(el('p', { className: 'flag' }, `Transport for NSW is not responding. These times are from ${clock(data.updated)} and may be wrong.`));

  const coming = data.departures.filter((d) => Date.parse(d.estimated ?? d.planned) > Date.now() - LEAVING_MS);
  const ways = el('div', { className: 'ways' });
  for (const [direction, title, end] of [
    ['tallawong', 'Towards Tallawong', STATIONS[0]],
    ['bankstown', 'Towards Bankstown', STATIONS.at(-1)],
    [null, 'Other trains', null],
  ]) {
    const trains = coming.filter((d) => d.direction === direction).slice(0, first ? 5 : 3);
    if (end?.id === station.id || (!end && !trains.length)) continue;
    ways.append(el('div', {}, el('h3', {}, title),
      trains.length ? el('ol', {}, trains.map(trainRow)) : el('p', { className: 'empty' }, 'No trains listed at the moment.')));
  }
  card.append(ways);
  return card;
}

const SECTIONS = [['now', 'Happening now'], ['upcoming', 'Coming up'], ['info', 'Other information']];

function drawAlerts() {
  const data = state.alerts;
  const urgent = headlines();
  $('headline').hidden = !urgent.length;
  $('headline').textContent = urgent.length ? `${urgent[0].title}${urgent.length > 1 ? `, and ${urgent.length - 1} more` : ''}` : '';
  if (!data) return $('alerts').replaceChildren(el('p', {}, 'Loading notices…'));
  if (data.error) {
    return $('alerts').replaceChildren(el('p', {}, 'Notices are not available here at the moment, so there may be disruptions this page does not show. Check ', el('a', { href: OFFICIAL }, 'transportnsw.info'), '.'));
  }
  const groups = SECTIONS.map(([key, title]) => {
    const items = data.alerts.filter((a) => a.section === key);
    if (!items.length) return null;
    return el('div', {}, el('h3', {}, title), items.map((a) => {
      const dates = a.section === 'upcoming' && a.from ? `${day(a.from)}${a.to ? ` to ${day(a.to)}` : ''}` : a.to ? `Until ${day(a.to)}` : '';
      return el('article', {}, el('h4', {}, a.title),
        el('p', { className: 'meta' }, [a.planned && 'Planned work', dates].filter(Boolean).join(', ')),
        a.text && el('p', {}, a.text),
        a.url && el('a', { href: a.url, rel: 'noreferrer' }, 'More from Transport for NSW'));
    }));
  }).filter(Boolean);
  if (data.stale) groups.unshift(el('p', { className: 'flag' }, `These notices are from ${clock(data.updated)}. Newer ones could not be loaded.`));
  if (!data.alerts.length) groups.push(el('p', {}, 'Transport for NSW lists no metro disruptions or planned work right now.'));
  $('alerts').replaceChildren(...groups);
}

function drawLine() {
  const near = new Set(state.shown.map((s) => s.id));
  const affected = new Set((state.alerts?.alerts ?? []).filter((a) => a.section === 'now').flatMap((a) => a.stations));
  for (const li of $('line').children) {
    li.className = [near.has(li.dataset.id) && 'near', affected.has(li.dataset.id) && 'affected'].filter(Boolean).join(' ');
  }
}

function drawBoards() {
  // Without a working key every station has the same message, so say it once.
  const off = ['no_key', 'bad_key'].includes(state.times[state.shown[0]?.id]?.error);
  $('boards').replaceChildren(...state.shown.slice(0, off ? 1 : 3).map((s, i) => board(s, i === 0)));
}

function draw() {
  $('sample').hidden = !(state.alerts?.sample || Object.values(state.times).some((t) => t.sample));
  drawBoards();
  drawAlerts();
  drawLine();
}

async function refreshTimes() {
  if (!state.shown.length) return;
  const mine = ++request;
  const ids = state.shown.map((s) => s.id);
  try {
    const { stations } = await load(`/api/departures?stations=${ids.join(',')}`);
    if (mine !== request) return;
    Object.assign(state.times, stations);
  } catch {
    if (mine !== request) return;
    for (const id of ids) {
      const old = state.times[id];
      state.times[id] = old?.departures && Date.now() - old.updated < 300_000 ? { ...old, stale: true } : { error: 'offline' };
    }
  }
  draw();
}

async function refreshAlerts() {
  try {
    state.alerts = await load('/api/alerts');
  } catch {
    state.alerts = state.alerts?.alerts ? { ...state.alerts, stale: true } : { error: 'offline' };
  }
  draw();
}

function show(stations, message) {
  state.shown = stations;
  $('where').textContent = message;
  draw();
  const strip = $('line').parentElement;
  const stop = $('line').children[stations[0].index];
  strip.scrollLeft = stop.offsetLeft - $('line').offsetLeft - (strip.clientWidth - stop.offsetWidth) / 2;
  refreshTimes();
}

function pick(id, remember = true) {
  const station = byId.get(id);
  if (!station) return;
  $('station').value = id;
  if (remember) try { localStorage.setItem(SAVED, id); } catch { /* private mode */ }
  // The chosen station first, then the two closest to it.
  const [, ...others] = nearest(station, 3);
  show([station, ...others].map(({ km, ...s }) => s), `Showing ${station.name} and the two stations closest to it.`);
}

function locate() {
  if (preview) return ($('where').textContent = 'Location works on the real site, not in this preview. Pick a station instead.');
  if (!navigator.geolocation) return ($('where').textContent = 'This browser cannot share your location. Pick a station instead.');
  $('where').textContent = 'Finding your location…';
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      const found = nearest({ lat: coords.latitude, lon: coords.longitude }, 3);
      $('station').value = '';
      show(found, found[0].km > 30
        ? `You are about ${Math.round(found[0].km)} km from the nearest metro station, ${found[0].name}.`
        : `Your nearest station is ${found[0].name}, ${away(found[0].km)}.`);
    },
    (e) => {
      $('where').textContent = e.code === 1
        ? 'Location is turned off for this page. Pick a station instead, or allow location in your browser settings.'
        : 'Your location could not be found. Try again, or pick a station.';
    },
    { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 },
  );
}

$('station').append(...STATIONS.map((s) => el('option', { value: s.id }, s.name)));
$('line').append(...STATIONS.map((s) => {
  const li = el('li', {}, el('button', { type: 'button', onclick: () => { pick(s.id); scrollTo({ top: 0 }); } }, s.name));
  li.dataset.id = s.id;
  return li;
}));
$('station').addEventListener('change', (e) => pick(e.target.value));
$('locate').addEventListener('click', locate);

let saved = null;
try { saved = localStorage.getItem(SAVED); } catch { /* private mode */ }
pick(byId.has(saved) ? saved : 'central', false);
if (!saved && !preview) {
  $('where').textContent = 'Showing Central until you share your location or pick a station.';
  navigator.permissions?.query({ name: 'geolocation' }).then((p) => p.state === 'granted' && locate()).catch(() => {});
}
refreshAlerts();

setInterval(() => document.hidden || refreshTimes(), 30_000);
setInterval(() => document.hidden || refreshAlerts(), 120_000);
setInterval(() => document.hidden || drawBoards(), 10_000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { refreshTimes(); refreshAlerts(); }
});

import { LEAVING_MS, STATIONS, byId, distanceKm, nearest } from './stations.js';

const $ = (id) => document.getElementById(id);
const preview = document.querySelector('meta[name="metro-mode"]')?.content === 'preview';
const SAVED = 'metro-station';
const OFFICIAL = 'https://transportnsw.info';

// here: the visitor's position, once shared. id: the station on the sign.
const state = { here: null, id: null, times: {}, alerts: null };
let request = 0;

/** Build an element. Strings become text nodes, so feed text is never read as HTML. */
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.flat().filter((c) => c != null && c !== false));
  return node;
}

/** Replace a container's content only if it changed, keeping keyboard focus on the same control. */
function swap(box, ...nodes) {
  const next = box.cloneNode(false);
  next.append(...nodes.filter(Boolean));
  if (next.isEqualNode(box)) return;
  const key = box.contains(document.activeElement) && document.activeElement.dataset.key;
  box.replaceChildren(...next.childNodes);
  if (key) box.querySelector(`[data-key="${key}"]`)?.focus({ preventScroll: true });
}

const zone = { timeZone: 'Australia/Sydney' };
const clock = (t) => new Intl.DateTimeFormat('en-AU', { ...zone, hour: 'numeric', minute: '2-digit' }).format(new Date(t)).replace(/\s/, '\u00a0');
const day = (t) => new Intl.DateTimeFormat('en-AU', { ...zone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(t));
const distance = (km) => (km < 1 ? `${Math.max(10, Math.round(km * 100) * 10)} m` : `${km < 10 ? km.toFixed(1) : Math.round(km)} km`);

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

const due = (d) => Date.parse(d.estimated ?? d.planned);
const minutes = (d) => Math.floor((due(d) - Date.now()) / 60_000);
const isLate = (d) => d.live && d.delayMinutes >= 1;
const isEarly = (d) => d.live && d.delayMinutes <= -1;
const flag = (text) => el('mark', {}, text);
const wait = (d) => (minutes(d) < 1 ? 'Now' : minutes(d) < 60 ? `${minutes(d)} min` : clock(due(d)));

const coming = (data) => data.departures.filter((d) => due(d) > Date.now() - LEAVING_MS);
const DIRECTIONS = [['tallawong', STATIONS[0]], ['bankstown', STATIONS.at(-1)]];

// The two closest to the visitor, or to the station on the sign if there is no location yet.
const others = () => nearest(state.here ?? byId.get(state.id), 3).filter((s) => s.id !== state.id).slice(0, 2);
const shownIds = () => [state.id, ...others().map((s) => s.id)];

const currentNotices = () => (state.alerts?.alerts ?? []).filter((a) => a.section === 'now');
// A notice about a single station reaches the headline only while that station is on show.
const headlines = () => currentNotices().filter((a) => !a.stationOnly || shownIds().some((id) => a.stations.includes(id)));

/** What a train does differently from its column heading: another destination or platform. */
function exceptions(d, end, platform) {
  return [
    d.destination !== end?.name && `to ${d.destination || 'a destination not given'}`,
    d.platform && d.platform !== platform && `platform ${d.platform}`,
  ].filter(Boolean).join(', ');
}

function leadTrain(d, extra) {
  const mins = minutes(d);
  const figure = mins >= 1 && mins < 60
    ? el('p', { className: 'lead' }, String(mins), el('span', {}, ' min'))
    : el('p', { className: mins < 1 ? 'lead' : 'lead long' }, wait(d));
  const moved = isLate(d) || isEarly(d);
  return [figure,
    el('p', { className: 'status' },
      isLate(d) ? flag(`${d.delayMinutes} min late`) : isEarly(d) ? flag(`${-d.delayMinutes} min early`) : d.live ? 'On time' : 'Timetable only',
      el('span', {}, moved ? `${clock(due(d))}, not ${clock(d.planned)}` : clock(due(d))),
      extra && el('span', {}, extra))];
}

function laterTrain(d, extra) {
  const note = d.cancelled ? flag('Cancelled')
    : isLate(d) ? flag(`${d.delayMinutes} min late`)
    : isEarly(d) ? flag(`${-d.delayMinutes} min early`)
    : !d.live && 'Timetable only';
  const time = clock(d.cancelled ? d.planned ?? due(d) : due(d));
  return el('li', {},
    el('span', { className: 'wait' }, d.cancelled ? el('s', {}, time) : wait(d)),
    !d.cancelled && minutes(d) < 60 && el('span', { className: 'clock' }, time),
    (note || extra) && el('span', { className: 'extra' }, note, note && extra ? ' ' : '', extra));
}

function column(title, end, trains) {
  const next = trains.findIndex((d) => !d.cancelled);
  const lead = trains[next];
  const platform = (lead ?? trains[0])?.platform;
  const missed = trains.slice(0, Math.max(0, next));
  const later = lead ? trains.slice(next + 1, next + 4) : trains.slice(0, 4);
  return el('div', { className: end ? 'way' : 'way elsewhere' },
    el('h3', {}, end && el('span', {}, 'Towards '), title),
    el('p', { className: 'platform' }, platform ? `Platform ${platform}` : ''),
    lead ? leadTrain(lead, exceptions(lead, end, platform))
      : el('p', { className: 'empty' }, trains.length ? 'Every train listed is cancelled.' : 'No trains listed at the moment.'),
    missed.length > 0 && el('p', { className: 'status' }, flag(`${missed.map((d) => clock(d.planned ?? due(d))).join(' and ')} cancelled`)),
    later.length > 0 && el('ol', {}, later.map((d) => laterTrain(d, exceptions(d, end, platform)))));
}

function drawBoard() {
  const data = state.times[state.id];
  if (!data) return swap($('board'), el('p', { className: 'empty loading' }, 'Loading times…'));
  if (data.error) return swap($('board'), problem(data.error));
  const trains = coming(data);
  const elsewhere = trains.filter((d) => !d.direction);
  swap($('board'),
    data.stale && el('p', { className: 'stale' }, flag(`Transport for NSW is not responding. These times are from ${clock(data.updated)} and may be wrong.`)),
    el('div', { className: 'ways' },
      DIRECTIONS.filter(([, end]) => end.id !== state.id)
        .map(([direction, end]) => column(end.name, end, trains.filter((d) => d.direction === direction))),
      elsewhere.length > 0 && column('Other trains', null, elsewhere)),
    el('p', { className: 'updated' }, `Updated ${clock(data.updated)}`));
}

function drawTrack() {
  const { index } = byId.get(state.id);
  const stop = (s, label) => (s
    ? el('li', {}, el('button', { type: 'button', onclick: () => step(s.id, label) }, el('span', { className: 'hush' }, `${label}: `), s.name))
    : el('li', { className: 'end' }));
  $('track').replaceChildren(stop(STATIONS[index - 1], 'Previous stop'), el('li', { className: 'here', ariaHidden: 'true' }), stop(STATIONS[index + 1], 'Next stop'));
}

// Focus follows to the same side of the line, so stepping along it works from the keyboard.
function step(id, label) {
  select(id);
  const side = $('track').children[label === 'Previous stop' ? 0 : 2];
  (side.querySelector('button') ?? $('track').querySelector('button')).focus({ preventScroll: true });
}

function nearbyTimes(id) {
  const data = state.times[id];
  if (!data) return el('p', { className: 'quiet' }, 'Loading times…');
  if (data.error) return el('p', { className: 'quiet' }, 'Times not available');
  const trains = coming(data);
  return el('dl', {}, DIRECTIONS.filter(([, end]) => end.id !== id).map(([direction, end]) => {
    const next = trains.filter((d) => d.direction === direction).slice(0, 3);
    return el('div', {}, el('dt', {}, end.name), el('dd', {}, next.length
      ? next.map((d) => (d.cancelled ? flag(`${clock(d.planned ?? due(d))} cancelled`)
        : isLate(d) ? flag(`${wait(d)}, ${d.delayMinutes} late`) : el('span', {}, wait(d))))
      : 'None listed'));
  }), data.stale && el('div', {}, flag(`From ${clock(data.updated)}, may be wrong`)));
}

function drawNearby() {
  $('nearby-title').textContent = state.here ? 'Also near you' : `Closest to ${byId.get(state.id).name}`;
  swap($('nearby'), ...others().map((s) => {
    const go = el('button', { type: 'button' }, s.name);
    go.dataset.key = s.id;
    return el('li', {}, el('h3', {}, go), el('span', { className: 'quiet' }, state.here ? distance(s.km) : `${distance(s.km)} apart`), nearbyTimes(s.id));
  }));
}

const SECTIONS = [['now', 'Happening now'], ['upcoming', 'Coming up'], ['info', 'Other information']];

function drawHeadline() {
  const urgent = headlines();
  $('headline').classList.toggle('urgent', urgent.length > 0);
  $('headline').textContent = urgent.length ? `${urgent[0].title}${urgent.length > 1 ? `, and ${urgent.length - 1} more` : ''}`
    : !state.alerts ? 'Checking for disruptions'
    : state.alerts.error ? 'Disruption notices are not available'
    : state.alerts.alerts.length ? 'No disruptions here. See all notices' : 'No disruptions listed';
}

const noticeKey = (a) => `${a.title}|${a.from}|${a.text}`;

function notice(a, open) {
  const dates = a.section === 'upcoming' && a.from ? `${day(a.from)}${a.to ? ` to ${day(a.to)}` : ''}` : a.to ? `Until ${day(a.to)}` : '';
  const meta = [a.planned && 'Planned work', dates].filter(Boolean).join(', ');
  const title = [el('span', { className: 'title' }, a.title), meta && el('span', { className: 'quiet' }, meta)];
  if (!a.text && !a.url) return el('div', { className: 'notice' }, title);
  const item = el('details', { className: 'notice', open }, el('summary', {}, title),
    a.text && el('p', {}, a.text),
    a.url && el('p', {}, el('a', { href: a.url, rel: 'noreferrer' }, 'Read this notice at Transport for NSW')));
  item.dataset.key = noticeKey(a);
  return item;
}

function drawAlerts() {
  const data = state.alerts;
  if (!data) return $('alerts').replaceChildren(el('p', {}, 'Loading notices…'));
  if (data.error) {
    return $('alerts').replaceChildren(el('p', {}, 'Notices are not available at the moment, so there may be disruptions this page does not show. Check ', el('a', { href: OFFICIAL }, 'transportnsw.info'), '.'));
  }
  // Current notices start open. After that, each one stays as the visitor left it.
  const left = new Map([...$('alerts').querySelectorAll('details')].map((d) => [d.dataset.key, d.open]));
  const groups = SECTIONS.map(([key, title]) => {
    const items = data.alerts.filter((a) => a.section === key);
    return items.length > 0 && el('div', {}, el('h3', {}, title), items.map((a) => notice(a, left.get(noticeKey(a)) ?? key === 'now')));
  }).filter(Boolean);
  if (data.stale) groups.unshift(el('p', {}, flag(`These notices are from ${clock(data.updated)}. Newer ones could not be loaded.`)));
  if (!data.alerts.length) groups.push(el('p', {}, 'Transport for NSW lists no metro disruptions or planned work right now.'));
  $('alerts').replaceChildren(...groups);
}

function drawTimes() {
  $('sample').hidden = !(state.alerts?.sample || Object.values(state.times).some((t) => t.sample));
  drawBoard();
  drawNearby();
}

async function refreshTimes() {
  const mine = ++request;
  const ids = shownIds();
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
  drawTimes();
}

async function refreshAlerts() {
  const before = JSON.stringify(state.alerts);
  try {
    state.alerts = await load('/api/alerts');
  } catch {
    state.alerts = state.alerts?.alerts ? { ...state.alerts, stale: true } : { error: 'offline' };
  }
  if (JSON.stringify(state.alerts) !== before) drawAlerts();
  drawHeadline();
}

function select(id, message) {
  const station = byId.get(id);
  state.id = id;
  $('name').textContent = station.name;
  $('where').textContent = message ?? (state.here ? `${distance(distanceKm(state.here, station))} from you` : '');
  drawTrack();
  drawTimes();
  drawHeadline();
  refreshTimes();
}

function remember(id) {
  try {
    if (id) localStorage.setItem(SAVED, id);
    else localStorage.removeItem(SAVED);
  } catch { /* private mode */ }
}

function locate() {
  if (preview) return ($('where').textContent = 'Location works on the real site, not in this preview. Pick a station instead.');
  if (!navigator.geolocation) return ($('where').textContent = 'This browser cannot share your location. Pick a station instead.');
  $('where').textContent = 'Finding your location…';
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      state.here = { lat: coords.latitude, lon: coords.longitude };
      const [first] = nearest(state.here, 1);
      remember(null);
      select(first.id, first.km > 30
        ? `The nearest station is about ${Math.round(first.km)} km from you`
        : `Your nearest station, ${distance(first.km)} away`);
    },
    (e) => {
      $('where').textContent = e.code === 1
        ? 'Location is turned off for this page. Pick a station instead, or allow location in your browser settings.'
        : 'Your location could not be found. Try again, or pick a station.';
    },
    { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 },
  );
}

function openStations() {
  const near = new Set(state.here ? nearest(state.here, 3).map((s) => s.id) : []);
  const affected = new Set(currentNotices().flatMap((a) => a.stations));
  $('line').replaceChildren(...STATIONS.map((s) => {
    const go = el('button', { type: 'button', onclick: () => { $('stations').close(); remember(s.id); select(s.id); scrollTo({ top: 0 }); } },
      el('span', {}, s.name),
      near.has(s.id) && el('span', { className: 'quiet' }, distance(distanceKm(state.here, s))),
      affected.has(s.id) && flag('Disruption'));
    if (s.id === state.id) go.setAttribute('aria-current', 'true');
    return el('li', {}, go);
  }));
  $('stations').showModal();
  const current = $('line').querySelector('[aria-current]');
  current.scrollIntoView({ block: 'center' });
  current.focus({ preventScroll: true });
}

$('locate').addEventListener('click', locate);
$('choose').addEventListener('click', openStations);
$('close').addEventListener('click', () => $('stations').close());
// The dialog's content fills it, so a click on the dialog itself is on the backdrop.
$('stations').addEventListener('click', (e) => e.target === $('stations') && $('stations').close());
$('nearby').addEventListener('click', (e) => {
  const go = e.target.closest('button');
  if (!go) return;
  select(go.dataset.key);
  scrollTo({ top: 0 });
  $('choose').focus({ preventScroll: true });
});

let saved = null;
try { saved = localStorage.getItem(SAVED); } catch { /* private mode */ }
if (byId.has(saved)) select(saved);
else {
  select('central', 'Showing Central until you share your location or pick a station');
  if (!preview) navigator.permissions?.query({ name: 'geolocation' }).then((p) => p.state === 'granted' && locate()).catch(() => {});
}
drawAlerts();
refreshAlerts();

setInterval(() => document.hidden || refreshTimes(), 30_000);
setInterval(() => document.hidden || refreshAlerts(), 120_000);
setInterval(() => document.hidden || drawTimes(), 10_000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { refreshTimes(); refreshAlerts(); }
});

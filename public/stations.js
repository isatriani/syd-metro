// Stations in line order, Tallawong to Bankstown. Coordinates are from each
// station's Wikipedia page and are used only to work out which is nearest.
export const STATIONS = [
  ['tallawong', 'Tallawong', -33.691757, 150.905458],
  ['rouse-hill', 'Rouse Hill', -33.691301, 150.923669],
  ['kellyville', 'Kellyville', -33.713711, 150.935446],
  ['bella-vista', 'Bella Vista', -33.72958, 150.943535],
  ['norwest', 'Norwest', -33.734251, 150.963931],
  ['hills-showground', 'Hills Showground', -33.727995, 150.986798],
  ['castle-hill', 'Castle Hill', -33.731601, 151.007372],
  ['cherrybrook', 'Cherrybrook', -33.736514, 151.031791],
  ['epping', 'Epping', -33.773172, 151.082219],
  ['macquarie-university', 'Macquarie University', -33.777337, 151.118075],
  ['macquarie-park', 'Macquarie Park', -33.785095, 151.128391],
  ['north-ryde', 'North Ryde', -33.794676, 151.138439],
  ['chatswood', 'Chatswood', -33.797324, 151.180887],
  ['crows-nest', 'Crows Nest', -33.825406, 151.198969],
  ['victoria-cross', 'Victoria Cross', -33.837242, 151.207528],
  ['barangaroo', 'Barangaroo', -33.85931, 151.2026],
  ['martin-place', 'Martin Place', -33.86785, 151.21014],
  ['gadigal', 'Gadigal', -33.872838, 151.20876],
  ['central', 'Central', -33.8849, 151.2052],
  ['waterloo', 'Waterloo', -33.897569, 151.200119],
  ['sydenham', 'Sydenham', -33.914525, 151.166533],
  ['marrickville', 'Marrickville', -33.9143, 151.1547],
  ['dulwich-hill', 'Dulwich Hill', -33.9111, 151.1409],
  ['hurlstone-park', 'Hurlstone Park', -33.9105, 151.1319],
  ['canterbury', 'Canterbury', -33.911877, 151.118347],
  ['campsie', 'Campsie', -33.910376, 151.102579],
  ['belmore', 'Belmore', -33.917258, 151.088711],
  ['lakemba', 'Lakemba', -33.9201, 151.0757],
  ['wiley-park', 'Wiley Park', -33.923, 151.0671],
  ['punchbowl', 'Punchbowl', -33.9254, 151.0556],
  ['bankstown', 'Bankstown', -33.91787, 151.03464],
].map(([id, name, lat, lon], index) => ({ id, name, lat, lon, index }));

// The feed cuts times down to the minute, so a train can leave up to about a minute after its listed time.
export const LEAVING_MS = 75_000;

export const byId = new Map(STATIONS.map((s) => [s.id, s]));

/** Straight-line distance in kilometres. */
export function distanceKm(a, b) {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

export const nearest = (point, count = 3) =>
  STATIONS.map((s) => ({ ...s, km: distanceKm(point, s) }))
    .sort((a, b) => a.km - b.km)
    .slice(0, count);

/** Match a feed name such as "Central Station, Platform 26, Sydney" to a station. */
export function stationFromName(name = '') {
  const text = name.toLowerCase().trim();
  return STATIONS.find(({ name: n }) => {
    const s = n.toLowerCase();
    if (!text.startsWith(s)) return false;
    return /^($|,| station\b| metro\b| platform\b| \()/.test(text.slice(s.length));
  });
}

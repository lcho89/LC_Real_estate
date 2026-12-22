#!/usr/bin/env node
// MRT distance builder for the condo dashboard.
//
//   node location_data.js exits
//     Downloads LTA's MRT station exits from data.gov.sg into raw/mrt_exits.geojson.
//
//   node location_data.js build [--locations ../FetchURA/ura_locations.js]
//                               [--future ../collect/round-2/returned/mrt_stations_future.csv]
//                               [--extra project_locations_extra.csv]
//                               [--out ../FetchURA/mrt_distance.js]
//     For every project in the URA locations file (SVY21 metres, written by
//     FetchUraData.ps1), finds the nearest MRT station exit and writes
//     window.MRT_DISTANCE for the dashboard: the straight line, and the walk from
//     raw/onemap_walk.json where the walk command has fetched it. LRT stations are left out. URA sends no coordinates for some
//     new launches; those come from project_locations_extra.csv (project, lat, lon,
//     source, source_url), which is used only where URA has no location.
//
//   node location_data.js walk [--limit N]
//     Asks OneMap's routing service for walking routes to the nearest exits and caches
//     them in raw/onemap_walk.json. Needs a token in onemap_token.txt (onemap_token.ps1).
//
//   node location_data.js selftest
//     Checks the SVY21 conversion.

'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');

const HERE = __dirname;
const EXITS_DATASET = 'd_b39d3a0871985372d7e1637193335da5';
const EXITS_FILE = path.join(HERE, 'raw', 'mrt_exits.geojson');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

// ── SVY21 (EPSG:3414) forward projection: WGS84 lat/lon → northing/easting in metres.
// Transverse Mercator on WGS84 with SVY21's origin, scale and false offsets.
const SVY = { a: 6378137, f: 1 / 298.257223563, lat0: 1.366666, lon0: 103.833333, N0: 38744.572, E0: 28001.642, k: 1 };
(function init() {
  const { a, f } = SVY;
  const b = a * (1 - f), e2 = (2 * f) - f * f, n = (a - b) / (a + b);
  Object.assign(SVY, { b, e2, n,
    A0: 1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256,
    A2: 3 / 8 * (e2 + e2 ** 2 / 4 + 15 * e2 ** 3 / 128),
    A4: 15 / 256 * (e2 ** 2 + 3 * e2 ** 3 / 4),
    A6: 35 * e2 ** 3 / 3072 });
})();
const rad = d => d * Math.PI / 180;
function meridian(latR) {
  const { a, A0, A2, A4, A6 } = SVY;
  return a * (A0 * latR - A2 * Math.sin(2 * latR) + A4 * Math.sin(4 * latR) - A6 * Math.sin(6 * latR));
}
function toSVY21(lat, lon) {
  const { a, e2, k, N0, E0 } = SVY;
  const latR = rad(lat), s = Math.sin(latR), c = Math.cos(latR), t = Math.tan(latR);
  const rho = a * (1 - e2) / (1 - e2 * s * s) ** 1.5, v = a / Math.sqrt(1 - e2 * s * s), psi = v / rho;
  const w = rad(lon - SVY.lon0), M = meridian(latR), M0 = meridian(rad(SVY.lat0));
  const w2 = w * w, c2 = c * c, t2 = t * t;
  const N = N0 + k * (M - M0 + v * s * c * w2 / 2 +
    v * s * c ** 3 * w2 * w2 / 24 * (4 * psi * psi + psi - t2) +
    v * s * c ** 5 * w2 ** 3 / 720 * (8 * psi ** 4 * (11 - 24 * t2) - 28 * psi ** 3 * (1 - 6 * t2) + psi * psi * (1 - 32 * t2) - psi * 2 * t2 + t2 * t2) +
    v * s * c ** 7 * w2 ** 4 / 40320 * (1385 - 3111 * t2 + 543 * t2 * t2 - t2 ** 3));
  const E = E0 + k * v * w * c * (1 + w2 / 6 * c2 * (psi - t2) +
    w2 * w2 / 120 * c2 * c2 * (4 * psi ** 3 * (1 - 6 * t2) + psi * psi * (1 + 8 * t2) - psi * 2 * t2 + t2 * t2) +
    w2 ** 3 / 5040 * c2 ** 3 * (61 - 479 * t2 + 179 * t2 * t2 - t2 ** 3));
  return { N, E };
}
// SVY21 back to lat/lon by Newton steps on toSVY21 (millimetre accuracy after a few steps).
function fromSVY21(N, E) {
  let lat = SVY.lat0 + (N - SVY.N0) / 110574, lon = SVY.lon0 + (E - SVY.E0) / 111320;
  for (let i = 0; i < 8; i++) {
    const p = toSVY21(lat, lon);
    lat += (N - p.N) / 110574;
    lon += (E - p.E) / (111320 * Math.cos(rad(lat)));
  }
  return { lat, lon };
}
// Short-range distance on the WGS84 ellipsoid from the local radii of curvature,
// used only to check the projection (a sphere is ~0.5% off near the equator).
function ellipsoidDistance(lat1, lon1, lat2, lon2) {
  const { a, e2 } = SVY, s = Math.sin(rad((lat1 + lat2) / 2));
  const Rm = a * (1 - e2) / (1 - e2 * s * s) ** 1.5, Rn = a / Math.sqrt(1 - e2 * s * s);
  return Math.hypot(Rm * rad(lat2 - lat1), Rn * Math.cos(rad((lat1 + lat2) / 2)) * rad(lon2 - lon1));
}

// ── Helpers
function loadWindowVar(file, name) {
  const sandbox = { window: {} };
  new Function('window', fs.readFileSync(file, 'utf8'))(sandbox.window);
  if (!sandbox.window[name]) throw new Error(`${file} does not define window.${name}`);
  return sandbox.window[name];
}
function parseCsv(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); f = ''; if (row.some(x => x !== '')) rows.push(row); row = []; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  const [h, ...rest] = rows;
  return rest.map(r => Object.fromEntries(h.map((k, i) => [k, r[i] ?? ''])));
}
function get(url) {
  return new Promise((res, rej) => https.get(url, { headers: { 'User-Agent': 'sg-condo-dashboard-builder/1.0', Accept: '*/*' } }, r => {
    if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) return res(get(r.headers.location));
    let d = ''; r.setEncoding('utf8'); r.on('data', c => d += c); r.on('end', () => r.statusCode >= 200 && r.statusCode < 300 ? res(d) : rej(new Error(`HTTP ${r.statusCode} ${url.slice(0, 80)}`)));
  }).on('error', rej));
}
const titleCase = s => s.toLowerCase().replace(/(^|[\s\/-])([a-z])/g, (m, p, ch) => p + ch.toUpperCase());

// Exits whose station name is only a code (new stations, new exits).
const CODE_NAMES = { CC9: 'Paya Lebar', DT18: 'Telok Ayer', NE18: 'Punggol Coast' };

function stationsFromExits(geo, future) {
  const byCode = {};
  future.forEach(r => r.station_code.split(/\s*\/\s*/).forEach(c => { byCode[c] = r; }));
  const out = [];
  for (const f of geo.features) {
    const raw = String(f.properties.STATION_NA || '').trim();
    if (/ LRT STATION$/.test(raw)) continue;
    let name, fut = null;
    const m = raw.match(/^(.*) MRT STATION$/);
    if (m) name = titleCase(m[1]);
    else {
      const codes = raw.split(/\s*\/\s*/);
      fut = codes.map(c => byCode[c]).find(Boolean) || null;
      name = (fut && fut.station_name) || codes.map(c => CODE_NAMES[c]).find(Boolean);
      if (!name) { console.warn(`  skipped exit with unknown station "${raw}"`); continue; }
    }
    // Only code-named exits belong to new stations. A named station that is
    // already open can also appear in the future list (an interchange gaining a
    // new line, e.g. Pasir Ris on the Cross Island Line), so it is never matched.
    const [lon, lat] = f.geometry.coordinates;
    const { N, E } = toSVY21(lat, lon);
    out.push({ station: name, exit: String(f.properties.EXIT_CODE || '').replace(/^Exit\s*/i, ''),
               opens: fut && fut.status !== 'opened' ? fut.opened_or_expected : '', N, E, lat, lon });
  }
  return out;
}

// A station counts as open if it has no opening date or the date has passed.
// Any other value (e.g. 'announced' with no date) counts as not yet open.
function isOpen(opens, today) {
  if (!opens) return true;
  if (!/^\d{4}(-\d{2})?$/.test(opens)) return false;
  const [y, m] = opens.split('-').map(Number);
  const end = m ? new Date(y, m, 1) : new Date(y + 1, 0, 1);   // first day after the stated month/year
  return today >= end;
}

async function cmdExits() {
  const meta = JSON.parse(await get(`https://api-open.data.gov.sg/v1/public/api/datasets/${EXITS_DATASET}/poll-download`));
  if (!meta.data || !meta.data.url) throw new Error('data.gov.sg gave no download link');
  const body = await get(meta.data.url);
  const g = JSON.parse(body);
  fs.mkdirSync(path.dirname(EXITS_FILE), { recursive: true });
  fs.writeFileSync(EXITS_FILE, body);
  console.log(`Saved ${g.features.length} exits -> ${EXITS_FILE}`);
}

// Exits (with unopened stations placed from OpenStreetMap) and development points.
function loadInputs() {
  const locFile = path.resolve(HERE, arg('locations', '../FetchURA/ura_locations.js'));
  const futFile = path.resolve(HERE, arg('future', '../collect/round-2/returned/mrt_stations_future.csv'));
  const extraFile = path.resolve(HERE, arg('extra', 'project_locations_extra.csv'));

  const geo = JSON.parse(fs.readFileSync(EXITS_FILE, 'utf8'));
  const future = fs.existsSync(futFile) ? parseCsv(fs.readFileSync(futFile, 'utf8')) : [];
  const exits = stationsFromExits(geo, future);

  // Stations not open yet and with no LTA exits: placed from future_station_points.csv
  // (OpenStreetMap), matched to the future-station list by code, then by name.
  const pointsFile = path.resolve(HERE, arg('future-points', 'future_station_points.csv'));
  let futureAdded = 0;
  if (fs.existsSync(pointsFile)) {
    const pts = parseCsv(fs.readFileSync(pointsFile, 'utf8'));
    const withExits = new Set(exits.map(e => e.station.toLowerCase()));
    for (const r of future) {
      if (r.status === 'opened' || withExits.has(r.station_name.toLowerCase())) continue;
      const codes = r.station_code.split(/\s*\/\s*/).filter(Boolean);
      const pt = pts.find(p => p.codes && p.codes.split('/').some(c => codes.includes(c))) ||
                 (r.station_name && pts.find(p => p.name.toLowerCase() === r.station_name.toLowerCase()));
      if (!pt) continue;
      const { N, E } = toSVY21(+pt.lat, +pt.lon);
      exits.push({ station: r.station_name || pt.name, exit: '', opens: r.opened_or_expected || 'announced', N, E });
      withExits.add((r.station_name || pt.name).toLowerCase());
      futureAdded++;
    }
  }
  const L = loadWindowVar(locFile, 'URA_LOCATIONS');
  const ci = n => L.cols.indexOf(n);
  const [P, X, Y] = ['project', 'x', 'y'].map(ci);
  if ([P, X, Y].some(i => i < 0)) throw new Error('locations file needs project, x and y columns');

  // Generic URA names cover many unrelated buildings, so one location would be wrong.
  const GENERIC = /^(residential apartments|landed housing development|apartment|condominium|n\.?a\.?)$/i;
  const points = L.rows.filter(r => !GENERIC.test(r[P])).map(r => ({ project: r[P], E: +r[X], N: +r[Y], src: 'URA' }));
  const have = new Set(points.map(p => p.project));
  let extraUsed = 0;
  if (fs.existsSync(extraFile)) {
    for (const r of parseCsv(fs.readFileSync(extraFile, 'utf8'))) {
      const lat = +r.lat, lon = +r.lon;
      if (have.has(r.project) || !(lat > 1.1 && lat < 1.5 && lon > 103.5 && lon < 104.1)) continue;
      const { N, E } = toSVY21(lat, lon);
      points.push({ project: r.project, E, N, src: r.source || 'extra' });
      have.add(r.project); extraUsed++;
    }
  }
  const located = points.filter(p => p.E > 0 && p.N > 0);
  located.forEach(p => Object.assign(p, fromSVY21(p.N, p.E)));
  return { geo, exits, points: located, extraUsed, extraFile, futureAdded };
}

// ── Walking routes (OneMap routing service; needs a token from onemap_token.ps1)
const WALK_CACHE = path.join(HERE, 'raw', 'onemap_walk.json');
const WALK_MAX_STRAIGHT = 2500;   // exits further than this in a straight line are not tried
const WALK_MAX_TRIES = 5;         // routes asked for per development at most
const ll = p => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;
const walkKey = (from, to) => ll(from) + '>' + ll(to);
const loadWalkCache = () => fs.existsSync(WALK_CACHE) ? JSON.parse(fs.readFileSync(WALK_CACHE, 'utf8')) : {};
const sleep = ms => new Promise(r => setTimeout(r, ms));

// The shortest walk to an open exit. Walking is never shorter than the straight
// line, so once the next exit is further in a straight line than the best walk so
// far, no later exit can win. route() gives [metres, seconds], null for no route,
// or undefined when the answer is not known (cache-only builds).
async function shortestWalk(pt, openExits, route) {
  const cands = openExits.map(s => ({ s, d: Math.hypot(s.E - pt.E, s.N - pt.N) }))
                         .filter(c => c.d <= WALK_MAX_STRAIGHT).sort((a, b) => a.d - b.d);
  let best = null, tries = 0;
  for (const c of cands) {
    if ((best && c.d >= best.m) || tries >= WALK_MAX_TRIES) break;
    tries++;
    const r = await route(pt, c.s);
    if (r === undefined) return undefined;
    if (r && (!best || r[0] < best.m)) best = { station: c.s.station, exit: c.s.exit, m: r[0], s: r[1] };
  }
  return best;
}

function getJson(url, headers) {
  return new Promise(res => {
    const req = https.get(url, { headers: { 'User-Agent': 'sg-condo-dashboard-builder/1.0', Accept: 'application/json', ...headers } }, r => {
      let d = ''; r.setEncoding('utf8'); r.on('data', c => d += c);
      r.on('end', () => { let body = null; try { body = JSON.parse(d); } catch (e) { /* not JSON */ } res({ status: r.statusCode, body }); });
    });
    req.setTimeout(30000, () => req.destroy(new Error('timeout')));
    req.on('error', e => res({ status: 0, body: null, error: e.message }));
  });
}

async function cmdWalk() {
  const tokenFile = path.join(HERE, 'onemap_token.txt');
  const token = (process.env.ONEMAP_TOKEN || (fs.existsSync(tokenFile) ? fs.readFileSync(tokenFile, 'utf8') : '')).trim();
  if (!token) { console.log('No OneMap token. Run "pwsh -File onemap_token.ps1" in this folder first.'); process.exit(1); }
  const today = new Date();
  const { exits, points } = loadInputs();
  const open = exits.filter(s => s.lat != null && isOpen(s.opens, today));
  const cache = loadWalkCache();
  fs.mkdirSync(path.dirname(WALK_CACHE), { recursive: true });
  const save = () => fs.writeFileSync(WALK_CACHE, JSON.stringify(cache));
  const limit = +arg('limit', 0) || Infinity;   // --limit N: only the first N developments (for a trial)
  let calls = 0, errors = 0, last = 0, auth = token, done = 0;
  const started = Date.now();
  const route = async (from, to) => {
    const k = walkKey(from, to);
    if (k in cache) return cache[k];
    const wait = 260 - (Date.now() - last);   // OneMap allows 250 calls a minute
    if (wait > 0) await sleep(wait);
    last = Date.now();
    const url = `https://www.onemap.gov.sg/api/public/routingsvc/route?start=${ll(from)}&end=${ll(to)}&routeType=walk`;
    let res = await getJson(url, { Authorization: auth });
    if ((res.status === 401 || res.status === 403) && !auth.startsWith('Bearer ')) { auth = 'Bearer ' + token; res = await getJson(url, { Authorization: auth }); }
    if (res.status === 401 || res.status === 403) { save(); throw new Error('OneMap refused the token; it lasts 3 days. Run "pwsh -File onemap_token.ps1" again, then rerun walk (finished routes are kept).'); }
    if (res.status === 429) { await sleep(65000); return route(from, to); }
    calls++;
    if (res.status !== 200 || !res.body) {
      if (++errors > 40) { save(); throw new Error(`OneMap keeps failing (last status ${res.status}${res.error ? ' ' + res.error : ''}). Finished routes are kept; rerun walk later.`); }
      return null;                              // not cached: retried next run
    }
    const sum = res.body.route_summary;
    cache[k] = sum && sum.total_distance > 0 ? [Math.round(sum.total_distance), Math.round(sum.total_time || 0)] : null;
    if (calls % 25 === 0) save();
    return cache[k];
  };
  let found = 0;
  for (const pt of points) {
    if (done >= limit) break;
    const w = await shortestWalk(pt, open, route);
    if (w) found++;
    done++;
    if (done % 200 === 0) console.log(`  ${done} of ${points.length} developments, ${calls} new routes, ${Math.round((Date.now() - started) / 60000)} min`);
  }
  save();
  console.log(`Walking routes: ${found} of ${done} developments have one (${calls} new routes asked for, ${errors} failed). Cache: ${Object.keys(cache).length} routes.`);
  console.log('Now run "node location_data.js build" to put them in mrt_distance.js.');
}

async function cmdBuild() {
  const outFile = path.resolve(HERE, arg('out', '../FetchURA/mrt_distance.js'));
  const today = new Date();
  const { geo, exits, points, extraUsed, extraFile, futureAdded } = loadInputs();
  const nearest = (E, N, pred) => {
    let best = null;
    for (const s of exits) {
      if (!pred(s)) continue;
      const d = Math.hypot(s.E - E, s.N - N);
      if (!best || d < best.d) best = { ...s, d };
    }
    return best;
  };
  const cache = loadWalkCache();
  const openExits = exits.filter(s => s.lat != null && isOpen(s.opens, today));
  const cached = async (from, to) => { const k = walkKey(from, to); return k in cache ? cache[k] : undefined; };

  const rows = [];
  let walked = 0, oddCount = 0;
  for (const pt of points) {
    const any = nearest(pt.E, pt.N, () => true);
    const open = isOpen(any.opens, today) ? any : nearest(pt.E, pt.N, s => isOpen(s.opens, today));
    const soon = open === any ? null : any;
    let w = await shortestWalk(pt, openExits, cached);
    // OneMap sometimes cannot reach an exit from the nearby footpaths (often at newer
    // stations) and returns a long detour. A route over 3 times the straight line and
    // more than 500 m longer is set aside; the page then estimates the walk.
    let odd = '';
    if (w && w.m > 3 * Math.max(open.d, 100) && w.m - open.d > 500) { odd = w.m; w = null; oddCount++; }
    if (w) walked++;
    rows.push([pt.project, open.station, open.exit, Math.round(open.d),
               soon ? soon.station : '', soon ? Math.round(soon.d) : '', soon ? soon.opens : '',
               w ? w.station : '', w ? w.exit : '', w ? w.m : '', w ? Math.max(1, Math.round(w.s / 60)) : '', odd]);
  }
  const stamp = today.toISOString().slice(0, 10);
  const stations = new Set(exits.map(e => e.station)).size;
  // Typical walk / straight line, for the page to estimate walks it has no route for.
  const ratios = rows.filter(r => r[9] !== '' && r[3] >= 100).map(r => r[9] / r[3]).sort((a, b) => a - b);
  const walkRatio = ratios.length >= 50 ? +ratios[ratios.length >> 1].toFixed(3) : null;
  const payload = { updated: stamp, walkRatio, basis: walked ? 'walking route (OneMap) to the nearest MRT exit; straight line where no route is known' : 'straight line to the nearest MRT exit',
                    exitsUpdated: geo.features.map(f => f.properties.FMEL_UPD_D).sort().pop(),
                    cols: ['project', 'station', 'exit', 'dist_m', 'soon_station', 'soon_dist_m', 'soon_opens', 'walk_station', 'walk_exit', 'walk_m', 'walk_min', 'odd_walk_m'], rows };
  fs.writeFileSync(outFile, `// MRT distances - ${stamp} - ${rows.length} projects, ${stations} MRT stations, ${walked} walking routes. Generated by location-data/location_data.js.\n` +
                            `window.MRT_DISTANCE=${JSON.stringify(payload)};\n`);
  const band = [300, 500, 750, 1000, Infinity].map(t => rows.filter(r => r[3] <= t).length);
  console.log(`Wrote ${rows.length} projects -> ${outFile}`);
  console.log(`Straight line within 300 m: ${band[0]}, 500 m: ${band[1]}, 750 m: ${band[2]}, 1 km: ${band[3]}; with a closer station opening later: ${rows.filter(r => r[4]).length}`);
  if (walked) {
    const ratio = rows.filter(r => r[9] !== '').map(r => r[9] / Math.max(r[3], 1)).sort((a, b) => a - b);
    const wb = [300, 500, 750, 1000].map(t => rows.filter(r => r[9] !== '' && r[9] <= t).length);
    console.log(`Set aside as implausible detours: ${oddCount}.`);
    console.log(`Walking routes: ${walked} of ${rows.length}. Walk within 300 m: ${wb[0]}, 500 m: ${wb[1]}, 750 m: ${wb[2]}, 1 km: ${wb[3]}. Median walk / straight line: ${ratio[ratio.length >> 1].toFixed(2)}`);
  }
  console.log(`${rows.length - extraUsed} located by URA, ${extraUsed} from ${path.basename(extraFile)}; ${futureAdded} unopened stations placed from OpenStreetMap.`);
  buildAmenities(points, stamp);
}

// ── Amenities (OpenStreetMap through the Overpass API)
// One query for the whole of Singapore; nothing about the user is sent.
const AMENITIES_FILE = path.join(HERE, 'raw', 'amenities_osm.json');
const OVERPASS = 'https://overpass-api.de/api/interpreter?data=';
const AMENITY_QUERY = `[out:json][timeout:180];
area["ISO3166-1"="SG"][admin_level=2]->.sg;
( nwr["amenity"="school"](area.sg);
  nwr["shop"="mall"](area.sg);
  nwr["shop"="supermarket"](area.sg);
  nwr["amenity"~"^(food_court|marketplace)$"](area.sg); );
out center tags;`;

// MOE's school directory on data.gov.sg says which schools take primary pupils;
// OpenStreetMap gives their position (the directory has addresses only).
const MOE_DATASET = 'd_688b934f82c1059ed0a6993d2a829089';
const MOE_FILE = path.join(HERE, 'raw', 'moe_schools.csv');

// School grounds as outlines, for MOE-style distances (home to the school's boundary).
const SCHOOLS_FILE = path.join(HERE, 'raw', 'schools_osm.json');
const SCHOOL_QUERY = `[out:json][timeout:180];
area["ISO3166-1"="SG"][admin_level=2]->.sg;
nwr["amenity"="school"](area.sg);
out geom;`;

async function cmdAmenities() {
  const geom = await get(OVERPASS + encodeURIComponent(SCHOOL_QUERY));
  fs.mkdirSync(path.dirname(SCHOOLS_FILE), { recursive: true });
  fs.writeFileSync(SCHOOLS_FILE, geom);
  console.log(`Saved ${JSON.parse(geom).elements.length} school outlines -> ${SCHOOLS_FILE}`);
  const body = await get(OVERPASS + encodeURIComponent(AMENITY_QUERY));
  const j = JSON.parse(body);
  fs.mkdirSync(path.dirname(AMENITIES_FILE), { recursive: true });
  fs.writeFileSync(AMENITIES_FILE, body);
  console.log(`Saved ${j.elements.length} OpenStreetMap features -> ${AMENITIES_FILE}`);
  // data.gov.sg answers 201 while it prepares the file; ask again until it has a link.
  let meta = null;
  for (let i = 0; i < 6 && !(meta && meta.data && meta.data.url); i++) {
    if (i) await new Promise(r => setTimeout(r, 5000));
    meta = JSON.parse(await get(`https://api-open.data.gov.sg/v1/public/api/datasets/${MOE_DATASET}/poll-download`));
  }
  if (!meta.data || !meta.data.url) throw new Error('data.gov.sg gave no download link for the MOE school list');
  const csv = await get(meta.data.url);
  fs.writeFileSync(MOE_FILE, csv);
  console.log(`Saved ${parseCsv(csv).length} MOE schools -> ${MOE_FILE}`);
}

const schoolKey = s => s.toLowerCase().replace(/[’'`.]/g, '').replace(/\bsaint\b/g, 'st').replace(/&/g, ' and ')
                        .replace(/[^a-z0-9]+/g, ' ').replace(/\b(the|singapore)\b/g, ' ').replace(/\s+/g, ' ').trim();
const titleSchool = s => titleCase(s).replace(/\bChij\b/, 'CHIJ').replace(/'S\b/g, "'s");

// Sorts the raw features into the four kinds the dashboard shows. Unnamed
// features are dropped; features of one kind and name closer than 150 m are one place.
function amenityPoints() {
  const j = JSON.parse(fs.readFileSync(AMENITIES_FILE, 'utf8'));
  const kinds = { school: [], mall: [], supermarket: [], hawker: [] };
  // Primary schools: every MOE school with primary levels, placed at the
  // OpenStreetMap school of the same name.
  const primary = fs.existsSync(MOE_FILE)
    ? parseCsv(fs.readFileSync(MOE_FILE, 'utf8')).filter(r => /^PRIMARY$|P1/.test(r.mainlevel_code)).map(r => ({ key: schoolKey(r.school_name), name: titleSchool(r.school_name), post: String(r.postal_code || '').trim().padStart(6, '0') }))
    : [];
  // Outlines from raw/schools_osm.json when present (ways and multipolygons), else points.
  const withGeom = fs.existsSync(SCHOOLS_FILE);
  const src = withGeom ? JSON.parse(fs.readFileSync(SCHOOLS_FILE, 'utf8')).elements : j.elements;
  const osmSchools = [];
  for (const el of src) {
    const t = el.tags || {};
    if (t.amenity !== 'school') continue;
    const rings = [];
    if (el.geometry) rings.push(el.geometry);
    if (el.members) el.members.forEach(m => { if (m.geometry && m.role !== 'inner') rings.push(m.geometry); });
    const pts = rings.flat().filter(g => g && g.lat != null);
    const lat = el.lat ?? (el.center && el.center.lat) ?? (pts.length ? pts.reduce((a, g) => a + g.lat, 0) / pts.length : null);
    const lon = el.lon ?? (el.center && el.center.lon) ?? (pts.length ? pts.reduce((a, g) => a + g.lon, 0) / pts.length : null);
    const svyRings = rings.map(r => r.filter(g => g && g.lat != null).map(g => { const q = toSVY21(g.lat, g.lon); return [q.E, q.N]; })).filter(r => r.length >= 2);
    for (const n of [t.name, t['name:en'], t.official_name, t.alt_name]) if (n && lat != null) osmSchools.push({ key: schoolKey(n), post: t['addr:postcode'] || '', lat, lon, rings: svyRings });
  }
  const unplaced = [];
  for (const p of primary) {
    // Same words in any order, ignoring "school": "Fairfield Methodist School (Primary)"
    // is "Fairfield Methodist Primary School" in OpenStreetMap.
    const words = k => k.split(' ').filter(w => w && w !== 'school').sort().join(' ');
    const hit = osmSchools.find(o => o.key === p.key) ||
                (p.post !== '000000' && osmSchools.find(o => o.post === p.post)) ||
                osmSchools.find(o => words(o.key) === words(p.key)) ||
                osmSchools.find(o => o.key.startsWith(p.key) || p.key.startsWith(o.key + ' '));
    if (!hit) { unplaced.push(p.name); continue; }
    const { N, E } = toSVY21(hit.lat, hit.lon);
    kinds.school.push({ name: p.name, E, N, rings: hit.rings || [] });
  }
  if (primary.length) console.log(`Primary schools: ${kinds.school.length} of ${primary.length} placed, ${kinds.school.filter(x => x.rings.some(r => r.length >= 4)).length} with an outline${unplaced.length ? '; not found in OpenStreetMap: ' + unplaced.join(', ') : ''}`);
  for (const el of j.elements) {
    const t = el.tags || {}, name = (t.name || t['name:en'] || '').trim();
    const lat = el.lat ?? (el.center && el.center.lat), lon = el.lon ?? (el.center && el.center.lon);
    if (!name || lat == null) continue;
    let kind = null;
    if (t.amenity === 'school') {
      if (primary.length || !/primary school/i.test(name) || /secondary|international/i.test(name)) continue;
      kind = 'school';                       // fallback when the MOE list is missing
    }
    // Some hawker centres are tagged as malls ("... Food Centre & Shopping Mall").
    else if (t.shop === 'mall') kind = /hawker|food cent(re|er)/i.test(name) ? 'hawker' : 'mall';
    else if (t.shop === 'supermarket') kind = 'supermarket';
    else if (/^(food_court|marketplace)$/.test(t.amenity) && /hawker|food cent(re|er)|market\s*(&|and)\s*food/i.test(name)) kind = 'hawker';
    if (!kind) continue;
    const { N, E } = toSVY21(lat, lon);
    const list = kinds[kind];
    if (list.some(p => p.name.toLowerCase() === name.toLowerCase() && Math.hypot(p.E - E, p.N - N) < 150)) continue;
    list.push({ name, E, N });
  }
  return kinds;
}

function buildAmenities(points, stamp) {
  if (!fs.existsSync(AMENITIES_FILE)) { console.log('No raw/amenities_osm.json - run "node location_data.js amenities" for school and amenity distances.'); return; }
  const outFile = path.resolve(HERE, arg('amenities-out', '../FetchURA/amenity_distance.js'));
  const k = amenityPoints();
  // Schools: distance to the school's boundary (0 inside it), as MOE measures the
  // 1 km and 2 km bands; a school with no outline is measured to its point.
  const segDist = (px, py, ax, ay, bx, by) => { const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0; return Math.hypot(px - ax - t * dx, py - ay - t * dy); };
  const inside = (px, py, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) c = !c; } return c; };
  const dist = (p, E, N) => {
    if (!p.rings || !p.rings.length) return Math.hypot(p.E - E, p.N - N);
    let d = Infinity;
    for (const r of p.rings) {
      const closed = r.length >= 4 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1];
      if (closed && inside(E, N, r)) return 0;
      for (let i = 1; i < r.length; i++) d = Math.min(d, segDist(E, N, r[i - 1][0], r[i - 1][1], r[i][0], r[i][1]));
    }
    return d;
  };
  const near = (list, E, N) => { let b = null; for (const p of list) { const d = dist(p, E, N); if (!b || d < b.d) b = { name: p.name, d }; } return b; };
  const within = (list, E, N, r) => list.reduce((n, p) => n + (dist(p, E, N) <= r ? 1 : 0), 0);
  const rows = [];
  for (const pt of points) {
    if (!(pt.E > 0 && pt.N > 0)) continue;
    const s = near(k.school, pt.E, pt.N), m = near(k.mall, pt.E, pt.N), u = near(k.supermarket, pt.E, pt.N), h = near(k.hawker, pt.E, pt.N);
    const cell = x => x ? [x.name, Math.round(x.d)] : ['', ''];
    rows.push([pt.project, ...cell(s), within(k.school, pt.E, pt.N, 1000), within(k.school, pt.E, pt.N, 2000), ...cell(m), ...cell(u), ...cell(h)]);
  }
  const payload = { updated: stamp, basis: 'straight line; schools to the edge of their grounds where OpenStreetMap has an outline, other places to their point',
                    counts: Object.fromEntries(Object.entries(k).map(([n, l]) => [n, l.length])),
                    cols: ['project', 'school', 'school_m', 'schools_1km', 'schools_2km', 'mall', 'mall_m', 'supermarket', 'supermarket_m', 'hawker', 'hawker_m'], rows };
  fs.writeFileSync(outFile, `// School and amenity distances - ${stamp} - ${rows.length} projects. Generated by location-data/location_data.js from OpenStreetMap (ODbL).\n` +
                            `window.AMENITY_DISTANCE=${JSON.stringify(payload)};\n`);
  console.log(`Wrote ${rows.length} projects -> ${outFile}`);
  console.log(`Places used: ${Object.entries(payload.counts).map(([n, c]) => `${c} ${n}s`).join(', ')}`);
  console.log(`With a primary school within 1 km: ${rows.filter(r => r[3] > 0).length}`);
}

function cmdSelftest() {
  let ok = true;
  const check = (label, got, want, tol) => {
    const pass = Math.abs(got - want) <= tol;
    ok = ok && pass;
    console.log(`${pass ? 'ok  ' : 'FAIL'} ${label}: ${got.toFixed(3)} (want ${want} ± ${tol})`);
  };
  const o = toSVY21(SVY.lat0, SVY.lon0);
  check('origin northing', o.N, SVY.N0, 0.001);
  check('origin easting', o.E, SVY.E0, 0.001);
  // Projected distances should match ellipsoid distances to within 0.05% (scale factor 1, near the origin).
  for (const [a, b] of [[[1.2834, 103.8510], [1.2840, 103.8600]], [[1.3521, 103.8198], [1.4400, 103.7700]], [[1.3000, 103.9000], [1.3050, 103.9030]]]) {
    const p = toSVY21(...a), q = toSVY21(...b);
    const proj = Math.hypot(p.E - q.E, p.N - q.N), gc = ellipsoidDistance(...a, ...b);
    check(`distance ${a} → ${b}`, proj, +gc.toFixed(3), gc * 0.0005);
  }
  // Moving north raises northing only; moving east raises easting only.
  const n = toSVY21(SVY.lat0 + 0.01, SVY.lon0), e = toSVY21(SVY.lat0, SVY.lon0 + 0.01);
  check('north step easting change', n.E - SVY.E0, 0, 0.01);
  check('east step northing change', e.N - SVY.N0, 0, 0.5);
  // SVY21 back to lat/lon.
  for (const [la, lo] of [[1.2834, 103.8510], [1.4400, 103.7700], [1.3500, 103.9900]]) {
    const p = toSVY21(la, lo), q = fromSVY21(p.N, p.E);
    check(`round trip ${la},${lo} (m)`, Math.hypot((q.lat - la) * 110574, (q.lon - lo) * 111320), 0, 0.01);
  }
  if (!ok) process.exit(1);
}

const cmd = process.argv[2];
Promise.resolve(({ exits: cmdExits, amenities: cmdAmenities, walk: cmdWalk, build: cmdBuild, selftest: cmdSelftest }[cmd] ||
  (() => { console.log('Usage: node location_data.js exits|amenities|walk|build|selftest  (see the top of this file)'); process.exit(1); }))())
  .catch(e => { console.error(e.message || e); process.exit(1); });

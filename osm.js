// Daten-Kern: OpenStreetMap-Rohdaten verkleinern, Wegenetz aufbauen, Fussrouten rechnen, suchen.
// Läuft im Browser und in Node (tools/build-data.mjs).

// Ausschnitte: [Süd, West, Nord, Ost]. Sie überlappen leicht, damit Routen über die Grenze gehen.
export const AREAS = [
  { id: 'mitte', name: 'Mitte und Alexanderplatz', bbox: [52.5025, 13.3690, 52.5415, 13.4290] },
  { id: 'tiergarten', name: 'Tiergarten und Potsdamer Platz', bbox: [52.4965, 13.3240, 52.5225, 13.3790] },
  { id: 'moabit', name: 'Moabit und Hansaviertel', bbox: [52.5150, 13.3080, 52.5425, 13.3760] },
  { id: 'wedding', name: 'Wedding', bbox: [52.5380, 13.3080, 52.5660, 13.3740] },
  { id: 'gesundbrunnen', name: 'Gesundbrunnen', bbox: [52.5370, 13.3640, 52.5630, 13.4070] },
  { id: 'kreuzberg', name: 'Kreuzberg', bbox: [52.4835, 13.3680, 52.5100, 13.4500] },
  { id: 'charlottenburg', name: 'Charlottenburg', bbox: [52.4930, 13.2750, 52.5300, 13.3350] },
  { id: 'prenzlauerberg', name: 'Prenzlauer Berg', bbox: [52.5240, 13.4010, 52.5560, 13.4720] },
  { id: 'friedrichshain', name: 'Friedrichshain', bbox: [52.5000, 13.4180, 52.5310, 13.4770] },
  { id: 'schoeneberg', name: 'Schöneberg', bbox: [52.4720, 13.3330, 52.5040, 13.3780] },
];

const FOOD = ['restaurant', 'fast_food', 'cafe', 'bar', 'pub', 'biergarten', 'food_court', 'ice_cream'];
// Orte zum Machen und Einkaufen: OSM-Merkmal → Art. Untergruppen stehen in GROUPS.
const DO = { museum: 1, zoo: 1, aquarium: 1, theme_park: 1, viewpoint: 1, attraction: 1, cinema: 1, theatre: 1, planetarium: 1, escape_game: 1, trampoline_park: 1, bowling_alley: 1, amusement_arcade: 'arcade', adult_gaming_centre: 0, ice_rink: 1, miniature_golf: 1, water_park: 1 };
const SHOPS = ['mall', 'department_store', 'clothes', 'shoes', 'second_hand', 'charity', 'gift', 'books', 'electronics', 'computer', 'video_games', 'games', 'toys', 'sports', 'outdoor', 'bicycle', 'music', 'musical_instrument', 'supermarket', 'chocolate', 'confectionery', 'bag', 'jewelry', 'watches', 'perfumery', 'cosmetics', 'interior_decoration', 'anime', 'collector', 'mobile_phone'];
export const GROUPS = {
  machen: { action: ['Action', ['escape_game', 'trampoline_park', 'bowling_alley', 'arcade', 'miniature_golf', 'climbing', 'karting', 'laser_tag', 'erlebnis', 'theme_park']], museum: ['Museen', ['museum', 'planetarium']], show: ['Kino und Shows', ['cinema', 'theatre']], sehen: ['Ansehen', ['attraction', 'viewpoint', 'zoo', 'aquarium']], eis: ['Eis und Baden', ['ice_rink', 'water_park', 'swimming']] },
  kaufen: { center: ['Shoppingcenter', ['mall', 'department_store']], mode: ['Kleider und Schuhe', ['clothes', 'shoes', 'bag', 'jewelry', 'watches']], vintage: ['Vintage', ['second_hand', 'charity']], technik: ['Technik und Games', ['electronics', 'computer', 'video_games', 'games', 'mobile_phone', 'music', 'musical_instrument']], sport: ['Sport und Velo', ['sports', 'outdoor', 'bicycle']], souvenir: ['Geschenke', ['gift', 'books', 'toys', 'anime', 'collector', 'perfumery', 'cosmetics', 'interior_decoration']], snack: ['Supermarkt und Süsses', ['supermarket', 'chocolate', 'confectionery']], markt: ['Märkte', ['marketplace']] },
};
function placeKind(t) {
  if (t['disused:amenity'] || t.abandoned === 'yes') return null;
  if (FOOD.includes(t.amenity)) return ['', t.amenity];
  if (t.amenity === 'marketplace') return ['kaufen', 'marketplace'];
  if (SHOPS.includes(t.shop)) return ['kaufen', t.shop];
  const sp = (t.sport || '').split(';');
  if (t.leisure === 'laser_tag' || sp.includes('laser_tag')) return ['machen', 'laser_tag'];
  if (/^(sports_centre|sports_hall)$/.test(t.leisure || '')) { if (sp.includes('climbing') || t.climbing) return ['machen', 'climbing']; if (sp.includes('karting')) return ['machen', 'karting']; if (sp.includes('swimming')) return ['machen', 'swimming']; if (sp.includes('trampoline')) return ['machen', 'trampoline_park']; if (sp.some(s => /bowling|10pin/.test(s))) return ['machen', 'bowling_alley']; }
  for (const v of [t.leisure, t.amenity, t.tourism]) if (DO[v]) { if (v === 'attraction' && !t.wikidata && !t.wikipedia) return null; return ['machen', DO[v] === 1 ? v : DO[v]]; }
  return null;
}

const GREEN_LANDUSE = ['grass', 'forest', 'meadow', 'recreation_ground', 'cemetery', 'village_green', 'allotments'];
const GREEN_LEISURE = ['park', 'garden', 'playground', 'pitch', 'golf_course', 'nature_reserve'];
const ROADS = {
  motorway: 'gross', motorway_link: 'gross', trunk: 'gross', trunk_link: 'gross',
  primary: 'gross', primary_link: 'gross', secondary: 'gross', secondary_link: 'gross',
  tertiary: 'mittel', tertiary_link: 'mittel',
  residential: 'klein', unclassified: 'klein', living_street: 'klein', road: 'klein', pedestrian: 'fuss',
  service: 'zufahrt',
  footway: 'weg', path: 'weg', cycleway: 'weg', track: 'weg', bridleway: 'weg', steps: 'treppe',
};

const r6 = x => Math.round(x * 1e6) / 1e6;
const line = g => g.filter(Boolean).map(p => [r6(p.lon), r6(p.lat)]);
const same = (a, b) => a[0] === b[0] && a[1] === b[1];

// Teilstücke eines Umrisses zu geschlossenen Ringen verbinden
export function joinRings(parts) {
  const open = parts.filter(p => p.length > 1).map(p => p.slice()), rings = [];
  while (open.length) {
    let ring = open.pop(), hit = true;
    while (hit && !same(ring[0], ring[ring.length - 1])) {
      hit = false;
      const end = ring[ring.length - 1];
      for (let i = 0; i < open.length; i++) {
        const p = open[i];
        if (same(p[0], end)) ring = ring.concat(p.slice(1));
        else if (same(p[p.length - 1], end)) ring = ring.concat(p.slice().reverse().slice(1));
        else continue;
        open.splice(i, 1); hit = true; break;
      }
    }
    if (ring.length > 3 && same(ring[0], ring[ring.length - 1])) rings.push(ring);
  }
  return rings;
}

function inRing([x, y], ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}

function canWalk(t) {
  const h = t.highway, ok = ['yes', 'designated', 'permissive', 'official', 'destination', 'customers'];
  if (h.startsWith('motorway')) return false;
  if (ok.includes(t.foot)) return true;
  if (t.foot === 'no' || t.foot === 'private' || t.foot === 'use_sidepath') return false;
  if (['no', 'private'].includes(t.access)) return false;
  return !h.startsWith('trunk');
}

// 1 = zu Fuss, 2 = Velo, 4/8 = Einbahn fürs Velo in/gegen Zeichenrichtung
function flags(t) {
  const h = t.highway, b = t.bicycle, ok = ['yes', 'designated', 'permissive', 'official'];
  let f = canWalk(t) ? 1 : 0, bike;
  if (/^(motorway|trunk)/.test(h) || h === 'steps' || ['no', 'dismount', 'use_sidepath', 'private'].includes(b)) bike = false;
  else if (ok.includes(b)) bike = true;
  else if (['no', 'private'].includes(t.access) || ['no', 'private'].includes(t.vehicle)) bike = false;
  else bike = !['footway', 'pedestrian', 'bridleway'].includes(h);
  if (bike) {
    f |= 2;
    const free = t['oneway:bicycle'] === 'no' || /^opposite/.test(t.cycleway || '');
    if (!free) {
      if (t['oneway:bicycle'] === 'yes' || ['yes', 'true', '1'].includes(t.oneway) || (t.junction === 'roundabout' && t.oneway !== 'no')) f |= 4;
      else if (t.oneway === '-1') f |= 8;
    }
  }
  return f;
}

// Auto: Bits 1 = in Zeichenrichtung, 2 = dagegen, 4 = nur Anlieger, 8 = Zufahrt oder Parkplatzweg
function carFlags(t) {
  const h = t.highway; if (!['gross', 'mittel', 'klein', 'zufahrt'].includes(ROADS[h])) return 0;
  const a = t.motorcar || t.motor_vehicle || t.vehicle || t.access || 'yes';
  if (!['yes', 'permissive', 'designated', 'official', 'destination', 'customers', 'unknown', 'public'].includes(a)) return 0;
  if (h === 'service' && ['emergency_access', 'bus', 'drive-through'].includes(t.service)) return 0;
  const o = t['oneway:motor_vehicle'] || t['oneway:motorcar'] || t.oneway; let f = 3;
  if (o === 'reversible' || o === 'alternating') return 0;
  if (['yes', 'true', '1'].includes(o) || (o !== 'no' && (t.junction === 'roundabout' || t.junction === 'circular' || /^motorway/.test(h)))) f = 1; else if (o === '-1') f = 2;
  if (['destination', 'customers'].includes(a)) f |= 4;
  if (h === 'service') f |= 8;
  return f;
}
const LIMIT = { gross: 50, mittel: 50, klein: 50, zufahrt: 10 };
function maxSpeed(t) {
  const m = t.maxspeed, n = parseInt(m); if (n > 0) return n;
  if (/walk/.test(m || '') || t.highway === 'living_street') return 7;
  if (m === 'none') return 120; if (/zone:?30/i.test((m || '') + (t['zone:maxspeed'] || '') + (t['source:maxspeed'] || ''))) return 30;
  return 0; // unbekannt
}

function toPark(e, t, pt) {
  if (['private', 'no', 'permit', 'residents'].includes(t.access)) return null;
  const p = { id: e.type[0] + e.id, k: t.amenity === 'parking' ? 'parken' : 'laden', n: t.name || '', x: r6(pt[0]), y: r6(pt[1]) };
  const put = (k, v) => { if (v) p[k] = v; };
  put('art', t.parking); put('fee', t.fee === 'no' ? 'nein' : t.fee ? 'ja' : ''); put('preis', t.charge);
  put('hoch', t.maxheight); put('max', t.maxstay); put('oh', t.opening_hours); put('cap', t.capacity);
  put('kunden', t.access === 'customers'); put('op', t.operator);
  return p;
}

function areaKind(t) {
  if (t.building && t.building !== 'no') return 'haus';
  if (t.natural === 'water') return 'wasser';
  if (GREEN_LEISURE.includes(t.leisure) || GREEN_LANDUSE.includes(t.landuse) || t.natural === 'wood') return 'gruen';
  return null;
}

const yes = v => v === 'yes' || v === 'only';

function toPoi(e, t, pt, [g, k]) {
  const p = { id: e.type[0] + e.id, n: t.name || t.brand || '', k, x: r6(pt[0]), y: r6(pt[1]) };
  const put = (k, v) => { if (v) p[k] = v; };
  put('cu', t.cuisine && t.cuisine.toLowerCase().split(/[;,]/).map(s => s.trim().replace(/ /g, '_')).filter(Boolean).map(s => ALIAS[s] || s).filter((s, i, a) => a.indexOf(s) === i));
  put('g', g);
  put('ayce', (t.all_you_can_eat === 'yes' || t.buffet === 'yes' || (!g && /all.you.can.eat|running sushi|\bbuffet\b/i.test(t.name || ''))) && 1);
  if (g === 'machen' && t.fee === 'no') p.pr = 0;
  put('oh', t.opening_hours);
  put('tel', t['contact:phone'] || t.phone);
  put('web', t['contact:website'] || t.website);
  put('menu', t['website:menu'] || t['menu:url']);
  const street = t['addr:street'];
  put('adr', street && [street + (t['addr:housenumber'] ? ' ' + t['addr:housenumber'] : ''), t['addr:postcode']].filter(Boolean).join(', '));
  put('veg', yes(t['diet:vegetarian']) || yes(t['diet:vegan']));
  put('vgn', yes(t['diet:vegan']));
  put('hal', yes(t['diet:halal']));
  put('out', yes(t.outdoor_seating));
  put('rs', t.wheelchair === 'yes');
  return p;
}

export function toPack(elements, area, date) {
  const pack = { v: 1, id: area.id, date, roads: [], rails: [], areas: [], pois: [], parks: [], turns: [], lines: [], stops: [] };
  const seen = new Set(), routes = new Map();
  for (const e of elements) {
    const key = e.type[0] + e.id;
    if (seen.has(key)) continue;
    const t = e.tags || {};
    let g = null;
    if (e.type === 'way') { g = line(e.geometry || []); if (g.length < 2) continue; }
    const food = placeKind(t);
    if (food || t.amenity === 'parking' || t.amenity === 'charging_station') {
      let pt = null;
      if (e.type === 'node') pt = [e.lon, e.lat];
      else {
        const all = g || (e.members || []).flatMap(m => line(m.geometry || []));
        if (all.length) {
          const xs = all.map(p => p[0]), ys = all.map(p => p[1]);
          pt = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
        }
      }
      if (pt && food && (t.name || t.brand)) pack.pois.push(toPoi(e, t, pt, food));
      if (pt && !food) { const p = toPark(e, t, pt); if (p) pack.parks.push(p); }
    }
    if (e.type === 'way') {
      if (ROADS[t.highway] && e.nodes && e.nodes.length === g.length)
        pack.roads.push([e.id, ROADS[t.highway], t.name || '', flags(t), e.nodes, g, carFlags(t), maxSpeed(t), ['roundabout', 'circular'].includes(t.junction) ? 1 : 0, '']);
      else if (t.railway && t.tunnel !== 'yes') pack.rails.push([e.id, g]);
    }
    if (e.type === 'relation' && t.type === 'route' && /^(subway|light_rail)$/.test(t.route) && t.ref) { const o = routes.get(t.ref); if (!o || e.id < o.id) routes.set(t.ref, e); }
    if (e.type === 'node' && t.name) {
      const st = /^(station|halt)$/.test(t.railway || '') ? (t.station === 'subway' || t.subway === 'yes' ? 'U' : t.station === 'light_rail' || t.light_rail === 'yes' ? 'S' : '') : t.railway === 'tram_stop' ? 'T' : t.highway === 'bus_stop' ? 'B' : '';
      if (st) pack.stops.push([key, st, t.name, r6(e.lon), r6(e.lat)]);
    }
    if (e.type === 'relation' && t.type === 'restriction' && t.restriction && !/motorcar|motor_vehicle/.test(t.except || '')) {
      const m = r => (e.members || []).filter(x => x.role === r), via = m('via'), k = /^(no|only)_/.exec(t.restriction)?.[1];
      if (k && via.length === 1 && via[0].type === 'node') for (const a of m('from')) for (const b of m('to')) pack.turns.push([`${key}_${a.ref}_${b.ref}`, k === 'only' ? 1 : 0, a.ref, via[0].ref, b.ref]);
    }
    const kind = areaKind(t);
    if (kind && e.type === 'way' && g.length > 3 && same(g[0], g[g.length - 1])) pack.areas.push([key, kind, t.name || '', [g], ...(kind === 'haus' ? [Math.min(370, Math.max(3, Math.round(parseFloat(t.height) || parseFloat(t['building:levels']) * 3.2 || 12)))] : [])]);
    if (kind && kind !== 'haus' && e.type === 'relation') {
      const m = role => joinRings((e.members || []).filter(x => x.type === 'way' && (x.role || 'outer') === role).map(x => line(x.geometry || [])));
      const inner = m('inner');
      m('outer').forEach((o, i) => pack.areas.push([key + '_' + i, kind, t.name || '', [o, ...inner.filter(r => inRing(r[0], o))]]));
    }
    seen.add(key);
  }
  for (const [ref, e] of routes) for (const m of e.members || []) if (m.type === 'way' && !/platform|stop/.test(m.role || '')) { const g = line(m.geometry || []); if (g.length > 1) pack.lines.push([`${m.ref}_${ref}`, ref, /^#[0-9a-f]{6}$/i.test(e.tags.colour || '') ? e.tags.colour : e.tags.route === 'subway' ? '#0b4ea2' : '#00843d', g]); }
  // Haltestellen gleichen Namens zusammenfassen
  const st = new Map(); for (const s of pack.stops) { const k = s[1] + s[2], o = st.get(k); if (!o || !o.some(x => meters([x[3], x[4]], [s[3], s[4]]) < 350)) st.set(k, [...(o || []), s]); } pack.stops = [...st.values()].flat();
  nameSidewalks(pack.roads);
  return pack;
}

// Namenlose Gehwege bekommen den Namen der Strasse, neben der sie verlaufen
function nameSidewalks(roads) {
  const cell = .0006, grid = new Map(), key = (x, y) => Math.floor(x / cell / 1.6) + ',' + Math.floor(y / cell);
  for (const r of roads) if (r[2] && !['weg', 'treppe'].includes(r[1])) for (let i = 1; i < r[5].length; i++) {
    const a = r[5][i - 1], b = r[5][i], n = Math.max(1, Math.ceil(meters(a, b) / 30));
    for (let k = 0; k < n; k++) { const c = key(a[0] + (b[0] - a[0]) * (k + .5) / n, a[1] + (b[1] - a[1]) * (k + .5) / n); if (!grid.has(c)) grid.set(c, []); grid.get(c).push([a, b, r[2]]); }
  }
  for (const r of roads) {
    if (r[2] || r[1] !== 'weg') continue; const g = r[5], votes = {}; let tot = 0;
    for (let i = 1; i < g.length; i++) {
      const a = g[i - 1], b = g[i], len = meters(a, b), p = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; tot += len; let best = 28, name = '';
      const X = Math.floor(p[0] / cell / 1.6), Y = Math.floor(p[1] / cell), kx = Math.cos(p[1] * Math.PI / 180) * 111195, ky = 111195;
      for (let x = X - 1; x <= X + 1; x++) for (let y = Y - 1; y <= Y + 1; y++) for (const [c, d, n] of grid.get(x + ',' + y) || []) {
        let t = Math.abs(bearing(a, b) - bearing(c, d)) % 180; if (t > 90) t = 180 - t; if (t > 22) continue;
        const ax = (c[0] - p[0]) * kx, ay = (c[1] - p[1]) * ky, dx = (d[0] - c[0]) * kx, dy = (d[1] - c[1]) * ky, l = dx * dx + dy * dy, u = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0, m = Math.hypot(ax + u * dx, ay + u * dy);
        if (m < best) { best = m; name = n; }
      }
      if (name) votes[name] = (votes[name] || 0) + len;
    }
    const w = Object.entries(votes).sort((a, b) => b[1] - a[1])[0]; if (w && w[1] > tot * .55) r[9] = w[0];
  }
}

// Mehrere Stadtteile zusammenlegen, doppelte Objekte an den Rändern entfernen
export function mergePacks(packs) {
  const out = { roads: [], rails: [], areas: [], pois: [], parks: [], turns: [], lines: [], stops: [] };
  for (const k of Object.keys(out)) {
    const seen = new Set();
    for (const p of packs) for (const x of p[k] || []) {
      const id = k === 'pois' || k === 'parks' ? x.id : x[0];
      if (!seen.has(id)) { seen.add(id); out[k].push(x); }
    }
  }
  return out;
}

export function meters(a, b) {
  const k = Math.PI / 180, x = (b[0] - a[0]) * k * Math.cos((a[1] + b[1]) / 2 * k), y = (b[1] - a[1]) * k;
  return Math.hypot(x, y) * 6371000;
}
const bearing = (a, b) => Math.atan2((b[0] - a[0]) * Math.cos(a[1] * Math.PI / 180), b[1] - a[1]) * 180 / Math.PI;

export const SPEED = { fuss: 75, velo: 230 }; // Meter pro Minute, gemütlich

export function buildGraph(roads, mode = 'fuss') {
  const bike = mode === 'velo', bit = bike ? 2 : 1, one = [];
  const index = new Map(), pts = [], ea = [], eb = [], len = [], cost = [], way = [];
  const node = (id, p) => { let i = index.get(id); if (i === undefined) { i = pts.length; index.set(id, i); pts.push(p); } return i; };
  roads.forEach((r, w) => {
    if (!(r[3] & bit)) return;
    const dir = bike ? (r[3] & 4 ? 1 : r[3] & 8 ? -1 : 0) : 0;
    const f = bike ? { gross: 1.5, mittel: 1.2, klein: 1.05, zufahrt: 1.2, fuss: 1.4 }[r[1]] || 1 : r[1] === 'treppe' ? 1.5 : r[1] === 'gross' ? 1.25 : 1;
    for (let i = 1; i < r[4].length; i++) {
      const a = node(r[4][i - 1], r[5][i - 1]), b = node(r[4][i], r[5][i]);
      if (a === b) continue;
      const d = meters(pts[a], pts[b]);
      ea.push(a); eb.push(b); len.push(d); cost.push(d * f); way.push(w); one.push(dir);
    }
  });
  const n = pts.length, start = new Int32Array(n + 1);
  for (let i = 0; i < ea.length; i++) { start[ea[i] + 1]++; start[eb[i] + 1]++; }
  for (let i = 0; i < n; i++) start[i + 1] += start[i];
  const adj = new Int32Array(ea.length * 2), fill = start.slice();
  for (let i = 0; i < ea.length; i++) { adj[fill[ea[i]]++] = i; adj[fill[eb[i]]++] = i; }
  // zusammenhängende Teile bestimmen, damit niemand auf einem abgeschnittenen Innenhof startet
  const comp = new Int32Array(n).fill(-1), size = [];
  for (let s = 0; s < n; s++) {
    if (comp[s] >= 0) continue;
    const c = size.length, stack = [s]; comp[s] = c; let k = 0;
    while (stack.length) {
      const u = stack.pop(); k++;
      for (let j = start[u]; j < start[u + 1]; j++) {
        const e = adj[j], v = ea[e] === u ? eb[e] : ea[e];
        if (comp[v] < 0) { comp[v] = c; stack.push(v); }
      }
    }
    size.push(k);
  }
  return { mode, one, pts, ea, eb, len, cost, way, start, adj, comp, size, roads };
}

// nächster Punkt auf einem begehbaren Weg
export function snap(g, p, minSize = 0) {
  const kx = Math.cos(p[1] * Math.PI / 180) * 111195, ky = 111195;
  let best = null, bd = Infinity;
  for (let e = 0; e < g.ea.length; e++) {
    if (g.size[g.comp[g.ea[e]]] < minSize) continue;
    const a = g.pts[g.ea[e]], b = g.pts[g.eb[e]];
    const ax = (a[0] - p[0]) * kx, ay = (a[1] - p[1]) * ky, dx = (b[0] - a[0]) * kx, dy = (b[1] - a[1]) * ky;
    const l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
    const x = ax + t * dx, y = ay + t * dy, d = x * x + y * y;
    if (d < bd) { bd = d; best = { e, t, p: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])] }; }
  }
  if (best) best.d = Math.sqrt(bd);
  return best;
}

class Heap {
  constructor() { this.k = []; this.v = []; }
  push(k, v) {
    let i = this.k.length; this.k.push(k); this.v.push(v);
    while (i) { const p = (i - 1) >> 1; if (this.k[p] <= k) break; this.k[i] = this.k[p]; this.v[i] = this.v[p]; i = p; }
    this.k[i] = k; this.v[i] = v;
  }
  pop() {
    const top = this.v[0], k = this.k.pop(), v = this.v.pop(), n = this.k.length;
    if (n) {
      let i = 0;
      for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && this.k[c + 1] < this.k[c]) c++; if (this.k[c] >= k) break; this.k[i] = this.k[c]; this.v[i] = this.v[c]; i = c; }
      this.k[i] = k; this.v[i] = v;
    }
    return top;
  }
}

export function route(g, from, to, avoid = null) {
  const min = Math.min(200, Math.max(0, ...g.size));
  const s = snap(g, from, min), z = snap(g, to, min);
  if (!s || !z) return { error: 'leer' };
  if (s.d > 400) return { error: 'start' };
  if (z.d > 400) return { error: 'ziel' };
  if (g.comp[g.ea[s.e]] !== g.comp[g.ea[z.e]]) return { error: 'getrennt' };
  const { pts, ea, eb, cost, start, adj, one } = g, n = pts.length;
  let nodes = [], edges = [];
  if (s.e === z.e && (!one[s.e] || (z.t - s.t) * one[s.e] >= 0)) edges = [s.e];
  else {
    const dist = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), done = new Uint8Array(n), heap = new Heap();
    const seed = (u, c) => { if (c < dist[u]) { dist[u] = c; heap.push(c + meters(pts[u], z.p), u); } };
    if (one[s.e] !== 1) seed(ea[s.e], cost[s.e] * s.t);
    if (one[s.e] !== -1) seed(eb[s.e], cost[s.e] * (1 - s.t));
    const ga = ea[z.e], gb = eb[z.e]; let end = -1, best = Infinity;
    while (heap.k.length) {
      if (heap.k[0] >= best) break;
      const u = heap.pop(); if (done[u]) continue; done[u] = 1;
      if (u === ga && one[z.e] !== -1 && dist[u] + cost[z.e] * z.t < best) { best = dist[u] + cost[z.e] * z.t; end = u; }
      if (u === gb && one[z.e] !== 1 && dist[u] + cost[z.e] * (1 - z.t) < best) { best = dist[u] + cost[z.e] * (1 - z.t); end = u; }
      for (let j = start[u]; j < start[u + 1]; j++) {
        const e = adj[j], fwd = ea[e] === u;
        if (one[e] && (one[e] === 1) !== fwd) continue;
        const v = fwd ? eb[e] : ea[e], c = dist[u] + cost[e] * (avoid?.has(e) ? 1.8 : 1);
        if (c < dist[v]) { dist[v] = c; prev[v] = e; heap.push(c + meters(pts[v], z.p), v); }
      }
    }
    if (end < 0) return { error: 'getrennt' };
    for (let u = end; ;) { nodes.push(u); const e = prev[u]; if (e < 0) break; edges.push(e); u = ea[e] === u ? eb[e] : ea[e]; }
    nodes.reverse(); edges.reverse();
    edges = [s.e, ...edges, z.e];
  }
  const coords = [s.p, ...nodes.map(i => pts[i]), z.p];
  let total = 0; const seg = [];
  for (let i = 1; i < coords.length; i++) { const d = meters(coords[i - 1], coords[i]); seg.push(d); total += d; }
  return { coords, edges, dist: total, min: Math.max(1, Math.round(total / SPEED[g.mode])), steps: describe(g, coords, edges, seg), gapStart: s.d, gapEnd: z.d };
}

// ---------- Auto ----------
// Sucht über gerichtete Strassenstücke, damit Abbiegeverbote gelten. Kosten in Sekunden.
export function buildCar(roads, turns = []) {
  const index = new Map(), pts = [], ea = [], eb = [], len = [], sec = [], way = [], dir = [], wid = [], lim = [];
  const node = (id, p) => { let i = index.get(id); if (i === undefined) { i = pts.length; index.set(id, i); pts.push(p); } return i; };
  roads.forEach((r, w) => {
    const c = r[6]; if (!c || !(c & 3)) return; const max = r[7] || LIMIT[r[1]], v = c & 8 ? 8 : Math.min(max * .62, 60) , f = c & 4 ? 6 : c & 8 ? 2 : r[1] === 'gross' ? 1 : r[1] === 'mittel' ? 1.05 : 1.2;
    for (let i = 1; i < r[4].length; i++) { const a = node(r[4][i - 1], r[5][i - 1]), b = node(r[4][i], r[5][i]); if (a === b) continue; const d = meters(pts[a], pts[b]); ea.push(a); eb.push(b); len.push(d); sec.push([d / v * 3.6, f]); way.push(w); wid.push(r[0]); dir.push(c & 3); lim.push(r[7] || 0); }
  });
  const n = pts.length, start = new Int32Array(n + 1); for (let i = 0; i < ea.length; i++) { start[ea[i] + 1]++; start[eb[i] + 1]++; } for (let i = 0; i < n; i++) start[i + 1] += start[i];
  const adj = new Int32Array(ea.length * 2), fill = start.slice(); for (let i = 0; i < ea.length; i++) { adj[fill[ea[i]]++] = i; adj[fill[eb[i]]++] = i; }
  const rules = new Map(); for (const [, only, from, via, to] of turns) { const v = index.get(via); if (v === undefined) continue; if (!rules.has(v)) rules.set(v, []); rules.get(v).push([only, from, to]); }
  const g = { mode: 'auto', roads, pts, ea, eb, len, sec, way, wid, dir, lim, start, adj, rules };
  // nur Strassen, die man erreicht und wieder verlassen kann
  const seen = f => { const s = new Uint8Array(n), st = [hub]; s[hub] = 1; while (st.length) { const u = st.pop(); for (let j = start[u]; j < start[u + 1]; j++) { const e = adj[j], fw = ea[e] === u, v = fw ? eb[e] : ea[e]; if (!(dir[e] & (fw === f ? 1 : 2)) || s[v]) continue; s[v] = 1; st.push(v); } } return s; };
  let hub = 0, best = -1; g.good = new Uint8Array(n);
  for (let t = 0; t < 30 && n; t++) { hub = Math.floor(n * ((t * .618 + .5) % 1)); const a = seen(true), b = seen(false); let c = 0; for (let i = 0; i < n; i++) c += a[i] &= b[i]; if (c > best) { best = c; g.good = a; } if (best > n * .6) break; }
  return g;
}
export function allowed(g, e1, v, e2) {
  if (e1 === e2) return g.start[v + 1] - g.start[v] === 1; // wenden nur in der Sackgasse
  const r = g.rules.get(v); if (!r) return true; let only = false, ok = false;
  for (const [o, from, to] of r) { if (from !== g.wid[e1]) continue; if (o) { only = true; if (to === g.wid[e2]) ok = true; } else if (to === g.wid[e2] && from !== to) return false; }
  return !only || ok;
}
function snapCar(g, p) {
  const kx = Math.cos(p[1] * Math.PI / 180) * 111195, ky = 111195; let best = null, bd = Infinity;
  for (let e = 0; e < g.ea.length; e++) {
    if (!g.good[g.ea[e]] || !g.good[g.eb[e]]) continue; const a = g.pts[g.ea[e]], b = g.pts[g.eb[e]], ax = (a[0] - p[0]) * kx, ay = (a[1] - p[1]) * ky; if (Math.abs(ax) > 900 || Math.abs(ay) > 900) continue;
    const dx = (b[0] - a[0]) * kx, dy = (b[1] - a[1]) * ky, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0, d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d < bd) { bd = d; best = { e, t, d, p: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])] }; }
  }
  return best;
}
export function routeCar(g, from, to) {
  if (!g.ea.length) return { error: 'alt' }; const s = snapCar(g, from), z = snapCar(g, to); if (!s) return { error: 'start' }; if (!z) return { error: 'ziel' }; if (s.d > 400) return { error: 'start' }; if (z.d > 400) return { error: 'ziel' };
  const { pts, ea, eb, sec, start, adj, dir } = g, N = ea.length * 2, D = new Float64Array(N).fill(Infinity), T = new Float64Array(N), P = new Int32Array(N).fill(-1), done = new Uint8Array(N), H = new Heap();
  // Zustand: Strassenstück * 2 + (0 = Richtung b, 1 = Richtung a)
  const est = u => meters(pts[u], z.p) / 60 * 3.6 * .95, W = e => sec[e][0] * sec[e][1], can = (e, r) => dir[e] & (r ? 2 : 1);
  if (s.e === z.e && can(s.e, z.t >= s.t ? 0 : 1)) return finish(g, s, z, [s.e * 2 + (z.t >= s.t ? 0 : 1)], sec[s.e][0] * Math.abs(z.t - s.t));
  for (const r of [0, 1]) if (can(s.e, r)) { const q = r ? s.t : 1 - s.t, x = s.e * 2 + r; D[x] = W(s.e) * q; T[x] = sec[s.e][0] * q; H.push(D[x] + est(r ? ea[s.e] : eb[s.e]), x); }
  let best = Infinity, end = -1, bt = 0, er = 0;
  while (H.k.length) {
    if (H.k[0] >= best) break; const x = H.pop(); if (done[x]) continue; done[x] = 1; const e = x >> 1, r = x & 1, v = r ? ea[e] : eb[e], u = r ? eb[e] : ea[e];
    for (let j = start[v]; j < start[v + 1]; j++) {
      const e2 = adj[j], r2 = ea[e2] === v ? 0 : 1; if (!can(e2, r2) || !allowed(g, e, v, e2)) continue;
      const w = r2 ? ea[e2] : eb[e2]; let pen = 0;
      if (e === e2) pen = 40; else if (start[v + 1] - start[v] > 2) { let t = bearing(pts[v], pts[w]) - bearing(pts[u], pts[v]); t = ((t + 540) % 360) - 180; pen = Math.abs(t) < 35 ? 1 : t < 0 ? 11 : 6; if (Math.abs(t) > 150) pen = 25; }
      if (e2 === z.e) { const q = r2 ? 1 - z.t : z.t, c = D[x] + pen + W(e2) * q; if (c < best) { best = c; end = x; er = r2; bt = T[x] + pen + sec[e2][0] * q; } }
      const y = e2 * 2 + r2, c = D[x] + pen + W(e2); if (c < D[y]) { D[y] = c; T[y] = T[x] + pen + sec[e2][0]; P[y] = x; H.push(c + est(w), y); }
    }
  }
  if (end < 0) return { error: 'getrennt' }; const ch = [z.e * 2 + er]; for (let x = end; x >= 0; x = P[x]) ch.push(x); return finish(g, s, z, ch.reverse(), bt);
}
function finish(g, s, z, chain, secs) {
  const edges = chain.map(x => x >> 1), coords = [s.p]; for (let i = 0; i < chain.length - 1; i++) coords.push(g.pts[chain[i] & 1 ? g.ea[edges[i]] : g.eb[edges[i]]]); coords.push(z.p);
  let total = 0; const seg = []; for (let i = 1; i < coords.length; i++) { const d = meters(coords[i - 1], coords[i]); seg.push(d); total += d; }
  return { coords, edges, chain, dist: total, sec: secs, min: Math.max(1, Math.round(secs / 60)), steps: describe(g, coords, edges, seg), limits: edges.map(e => g.lim[e]), gapEnd: z.d };
}
// Beste Kombination aus Fahrt, Parkplatz, Gebühr und Fussweg
export function carPlan(car, foot, from, poi, parks, opt = {}) {
  return bestParking(foot, poi, parks.filter(p => !p.kunden && !['street_side', 'lane'].includes(p.art) || opt.all), { n: 5, ...opt }).map(x => ({ ...x, r: routeCar(car, from, [x.p.x, x.p.y]) })).filter(x => !x.r.error).map(x => ({ ...x, total: x.r.min + x.min, rank: x.r.sec / 60 + x.score })).sort((a, b) => a.rank - b.rank).slice(0, 3);
}

const COMPASS = ['Norden', 'Nordosten', 'Osten', 'Südosten', 'Süden', 'Südwesten', 'Westen', 'Nordwesten'];

function describe(g, coords, edges, seg) {
  let runs = []; const car = g.mode === 'auto';
  const along = (i, dir) => { // Punkt rund 15 m vor oder nach der Abzweigung, glättet Zacken
    let d = 0, j = i;
    while (j + dir >= 0 && j + dir < coords.length && d < 15) { d += meters(coords[j], coords[j + dir]); j += dir; }
    return coords[j];
  };
  edges.forEach((e, i) => {
    const r = g.roads[g.way[e]], name = r[2] || r[9] || (r[1] === 'treppe' ? '#treppe' : '');
    const last = runs[runs.length - 1], rb = car && r[8];
    if (last && last.rb && rb) { last.d += seg[i]; last.b = i + 1; return; }
    if (car && last && !rb && !last.rb && last.name === name) { // gleiche Strasse, aber Abbiegen an einer Kreuzung
      let t = bearing(coords[i], along(i, 1)) - bearing(along(i, -1), coords[i]); t = Math.abs(((t + 540) % 360) - 180); const v = g.ea[e] === g.ea[edges[i - 1]] || g.ea[e] === g.eb[edges[i - 1]] ? g.ea[e] : g.eb[e];
      if (t > 50 && (last.d > 25 || !last.cut) && g.start[v + 1] - g.start[v] > 2) { runs.push({ name, d: seg[i], a: i, b: i + 1, cut: 1 }); return; }
    }
    if (last && last.name === name && !last.rb === !rb) { last.d += seg[i]; last.b = i + 1; } else runs.push({ name, d: seg[i], a: i, b: i + 1, rb: rb ? 1 : 0 });
  });
  // kurze namenlose Stücke (Überwege, Gehwegecken) gehören zum vorherigen Abschnitt
  const out = [];
  for (const r of runs) {
    const last = out[out.length - 1];
    if (last && !r.rb && !last.rb && !r.cut && ((r.d < (car ? 20 : 40) && r.name === '') || r.name === last.name || (r.d < (car ? 7 : 16) && r.name !== '#treppe'))) { last.d += r.d; last.b = r.b; }
    else if (last && !r.rb && !last.rb && last.d < 15 && out.length === 1 && last.name === '') { r.d += last.d; r.a = last.a; out[0] = r; }
    else out.push(r);
  }
  const steps = out.map((r, i) => {
    const what = r.name === '#treppe' ? 'die Treppe' : r.name || (car ? 'die Zufahrt' : g.mode === 'velo' ? 'den Weg' : 'den Fussweg');
    const b = bearing(coords[r.a], along(r.a, 1));
    if (r.rb) { let n = 0; for (let k = r.a; k < r.b; k++) { const v = g.ea[edges[k]] === g.ea[edges[k + 1]] || g.ea[edges[k]] === g.eb[edges[k + 1]] ? g.ea[edges[k]] : g.eb[edges[k]]; for (let j = g.start[v]; j < g.start[v + 1]; j++) { const e = g.adj[j]; if (!g.roads[g.way[e]][8] && g.dir[e] & (g.ea[e] === v ? 1 : 2)) { n++; break; } } } const nx = out[i + 1]; return { t: `Im Kreisverkehr die ${Math.max(1, n)}. Ausfahrt nehmen${nx?.name ? ` auf ${nx.name}` : ''}`, d: r.d, at: coords[r.a], dir: 'kreis' }; }
    if (i && out[i - 1].rb) return { t: `Weiter auf ${what}`, d: r.d, at: coords[r.a], dir: 'gerade' };
    if (!i) return { t: `Nach ${COMPASS[Math.round(((b + 360) % 360) / 45) % 8]} auf ${what}`, d: r.d, at: coords[r.a], dir: 'start' };
    let turn = b - bearing(along(r.a, -1), coords[r.a]); turn = ((turn + 540) % 360) - 180;
    const abs = Math.abs(turn), side = turn > 0 ? 'rechts' : 'links';
    const dir = abs < 25 ? 'gerade' : side;
    const word = abs < 25 ? `Geradeaus auf ${what}` : abs < 55 ? `Leicht ${side} auf ${what}` : abs < 150 ? `${side === 'links' ? 'Links' : 'Rechts'} abbiegen auf ${what}` : `Umkehren auf ${what}`;
    return { t: word, d: r.d, at: coords[r.a], dir };
  });
  steps.push({ t: 'Ziel erreicht', d: 0, at: coords[coords.length - 1], dir: 'ziel' });
  return steps;
}

// ---------- Suche ----------
export const norm = s => (s || '').toLowerCase().replace(/ß/g, 'ss').replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/strasse\b/g, 'str').replace(/str\./g, 'str').replace(/[^a-z0-9]+/g, ' ').trim();

export const KINDS = { restaurant: 'Restaurant', fast_food: 'Imbiss', cafe: 'Café', bar: 'Bar', pub: 'Kneipe', biergarten: 'Biergarten', food_court: 'Food Court', ice_cream: 'Eisdiele',
  museum: 'Museum', zoo: 'Zoo', aquarium: 'Aquarium', theme_park: 'Freizeitpark', viewpoint: 'Aussicht', attraction: 'Sehenswürdigkeit', cinema: 'Kino', theatre: 'Theater', planetarium: 'Planetarium', escape_game: 'Escape Room', trampoline_park: 'Trampolinhalle', bowling_alley: 'Bowling', arcade: 'Games und VR', ice_rink: 'Eisbahn', miniature_golf: 'Minigolf', water_park: 'Erlebnisbad', swimming: 'Schwimmbad', climbing: 'Klettern', karting: 'Kartbahn', laser_tag: 'Lasertag', erlebnis: 'Erlebnis',
  mall: 'Shoppingcenter', department_store: 'Kaufhaus', clothes: 'Kleider', shoes: 'Schuhe', second_hand: 'Second Hand', charity: 'Second Hand', gift: 'Geschenke', books: 'Bücher', electronics: 'Elektronik', computer: 'Computer', video_games: 'Videospiele', games: 'Spiele', toys: 'Spielwaren', sports: 'Sport', outdoor: 'Outdoor', bicycle: 'Velos', music: 'Musik', musical_instrument: 'Instrumente', supermarket: 'Supermarkt', chocolate: 'Schokolade', confectionery: 'Süssigkeiten', bag: 'Taschen', jewelry: 'Schmuck', watches: 'Uhren', perfumery: 'Parfüm', cosmetics: 'Kosmetik', interior_decoration: 'Deko', anime: 'Anime', collector: 'Sammlerladen', mobile_phone: 'Handys', marketplace: 'Markt' };

export const CUISINES = {
  german: 'Deutsch', regional: 'Regional', italian: 'Italienisch', pizza: 'Pizza', turkish: 'Türkisch', kebab: 'Döner', sushi: 'Sushi', japanese: 'Japanisch',
  vietnamese: 'Vietnamesisch', chinese: 'Chinesisch', thai: 'Thailändisch', korean: 'Koreanisch', asian: 'Asiatisch', indian: 'Indisch', burger: 'Burger',
  american: 'Amerikanisch', mexican: 'Mexikanisch', greek: 'Griechisch', spanish: 'Spanisch', tapas: 'Tapas', french: 'Französisch', arab: 'Arabisch',
  lebanese: 'Libanesisch', falafel: 'Falafel', sandwich: 'Sandwich', coffee_shop: 'Kaffee', cake: 'Kuchen', bakery: 'Bäckerei', breakfast: 'Frühstück',
  ice_cream: 'Eis', steak_house: 'Steak', barbecue: 'Grill', seafood: 'Meeresfrüchte', fish: 'Fisch', chicken: 'Poulet', noodle: 'Nudeln', ramen: 'Ramen',
  international: 'International', mediterranean: 'Mediterran', russian: 'Russisch', austrian: 'Österreichisch', bavarian: 'Bayerisch', swiss: 'Schweizerisch',
  currywurst: 'Currywurst', sausage: 'Wurst', friture: 'Pommes', ethiopian: 'Äthiopisch', syrian: 'Syrisch', persian: 'Persisch', israeli: 'Israelisch',
  african: 'Afrikanisch', georgian: 'Georgisch', peruvian: 'Peruanisch', salad: 'Salat', soup: 'Suppe', bubble_tea: 'Bubble Tea', donut: 'Donuts', pasta: 'Pasta',
};
Object.assign(CUISINES, { argentinian: 'Argentinisch', cuban: 'Kubanisch', european: 'Europäisch', fine_dining: 'Gehobene Küche', fish_and_chips: 'Fish and Chips', crepe: 'Crêpes', hawaiian: 'Hawaiianisch', indonesian: 'Indonesisch', jewish: 'Jüdisch', juice: 'Säfte', middle_eastern: 'Nahöstlich', moroccan: 'Marokkanisch', nepalese: 'Nepalesisch', oriental: 'Orientalisch', pancake: 'Pfannkuchen', pastry: 'Gebäck', portuguese: 'Portugiesisch', tea: 'Tee', venezuelan: 'Venezolanisch', waffle: 'Waffeln', dumpling: 'Teigtaschen', tacos: 'Tacos', canteen: 'Kantine', hot_dog: 'Hotdog', brazilian: 'Brasilianisch', turkmen: 'Turkmenisch', afghan: 'Afghanisch', ukrainian: 'Ukrainisch', polish: 'Polnisch', malaysian: 'Malaysisch', taiwanese: 'Taiwanisch', balkan: 'Balkan', croatian: 'Kroatisch', cheese: 'Käse', chocolate: 'Schokolade' });
const ALIAS = { grill: 'barbecue', bbq: 'barbecue', fries: 'friture', italian_pizza: 'pizza', dumplings: 'dumpling', coffee: 'coffee_shop', cafe: 'coffee_shop', doner: 'kebab', 'döner': 'kebab', burgers: 'burger', noodles: 'noodle', sandwiches: 'sandwich', vietnam: 'vietnamese', deutsch: 'german', steak: 'steak_house', tee: 'tea', cakes: 'cake', arabic: 'arab', crepes: 'crepe', 'crêpe': 'crepe', wok: 'asian' };
// ---------- Budget ----------
// Richtwert pro Person mit Getränk, nach Art und Küche. OpenStreetMap kennt keine Preise.
const COST = { fast_food: 10, ice_cream: 5, cafe: 10, bar: 15, pub: 18, biergarten: 18, food_court: 14, restaurant: 22 };
const COST_CU = { steak_house: 45, fine_dining: 100, french: 40, sushi: 26, japanese: 26, seafood: 35, burger: 17, pizza: 17, vietnamese: 17, kebab: 11, falafel: 11, indian: 19, thai: 19, chinese: 19, italian: 23, german: 25, regional: 25, korean: 23, ramen: 18 };
export function price(p) {
  if (p.pr !== undefined) return { v: p.pr, sure: true }; if (p.g) return null;
  const c = (p.cu || []).map(x => COST_CU[x]).filter(Boolean); let v = p.k === 'restaurant' && c.length ? (c.includes(100) ? 100 : c[0]) : COST[p.k]; return v ? { v, sure: false } : null;
}
export const cuisineName = c => CUISINES[c] || (c[0].toUpperCase() + c.slice(1)).replace(/_/g, ' ');

// Gericht → Küchen, in denen es das üblicherweise gibt. OpenStreetMap kennt keine Speisekarten.
const DISHES = {
  eisbein: 'german regional', haxe: 'german bavarian', schnitzel: 'german austrian regional', bulette: 'german regional', koenigsberger: 'german regional',
  currywurst: 'currywurst sausage', bratwurst: 'sausage german', doener: 'kebab turkish', kebab: 'kebab turkish', duerum: 'kebab turkish', lahmacun: 'turkish kebab',
  sushi: 'sushi japanese', maki: 'sushi japanese', ramen: 'ramen japanese', pho: 'vietnamese', bun: 'vietnamese', sommerrolle: 'vietnamese', curry: 'indian thai',
  pizza: 'pizza italian', pasta: 'pasta italian', spaghetti: 'italian pasta', lasagne: 'italian', burger: 'burger american', pommes: 'friture burger',
  taco: 'mexican', burrito: 'mexican', falafel: 'falafel arab lebanese syrian', hummus: 'arab lebanese israeli syrian', schawarma: 'arab lebanese syrian',
  bibimbap: 'korean', dumplings: 'chinese dumpling', nudeln: 'noodle chinese vietnamese italian', steak: 'steak_house', kaffee: 'coffee_shop', kuchen: 'cake coffee_shop',
  fruehstueck: 'breakfast', eis: 'ice_cream', gyros: 'greek', tapas: 'tapas spanish', paella: 'spanish',
};

export function dishCuisines(q) {
  const s = norm(q), set = new Set();
  if (s.length < 3) return set;
  for (const [d, c] of Object.entries(DISHES)) if (d.startsWith(s)) c.split(' ').forEach(x => set.add(x));
  for (const [c, n] of Object.entries(CUISINES)) if (norm(n).startsWith(s)) set.add(c);
  return set;
}

export function search(q, pois, streets) {
  const every = /^all.?you|^buffet$/.test(norm(q));
  const s = norm(q); if (s.length < 2) return { pois: [], streets: [], dish: false };
  const cu = dishCuisines(q), hits = [];
  for (const p of pois) {
    const n = p._n || (p._n = norm(p.n));
    const score = n.startsWith(s) ? 0 : (' ' + n).includes(' ' + s) ? 1 : n.includes(s) ? 2 : every && p.ayce ? 1 : norm(KINDS[p.k]).startsWith(s) ? 3 : cu.size && p.cu && p.cu.some(c => cu.has(c)) ? 3 : -1;
    if (score >= 0) hits.push([score, p]);
  }
  hits.sort((a, b) => a[0] - b[0]);
  return { pois: hits.map(h => h[1]), dish: cu.size > 0 && hits.some(h => h[0] === 3 && !h[1].g), streets: streets.filter(x => (' ' + x._n).includes(' ' + s)).slice(0, 6) };
}

// Die besten Parkplätze: kurzer Fussweg zählt, Gebühr oder unbekannte Gebühr kostet Punkte
export function bestParking(g, poi, parks, { maxMin = 15, free = false, n = 3 } = {}) {
  const at = [poi.x, poi.y];
  return parks.filter(p => p.k === 'parken' && (!free || p.fee === 'nein'))
    .map(p => ({ p, air: meters(at, [p.x, p.y]) })).filter(c => c.air < maxMin * SPEED.fuss).sort((a, b) => a.air - b.air).slice(0, 14)
    .map(c => ({ ...c, r: route(g, [c.p.x, c.p.y], at) })).filter(c => !c.r.error && c.r.min <= maxMin)
    .map(c => ({ p: c.p, min: c.r.min, dist: c.r.dist, score: c.r.dist / SPEED.fuss + (c.p.fee === 'nein' ? 0 : c.p.fee ? 3 : 2) }))
    .sort((a, b) => a.score - b.score).slice(0, n);
}

// Food-Tour: immer das nächstgelegene Lokal als Nächstes
export function tour(g, from, stops) {
  const left = stops.slice(), legs = []; let at = from;
  while (left.length) {
    left.sort((a, b) => meters(at, [a.x, a.y]) - meters(at, [b.x, b.y]));
    const p = left.shift(), r = route(g, at, [p.x, p.y]);
    if (r.error) { legs.push({ p, error: r.error }); continue; }
    legs.push({ p, r }); at = [p.x, p.y];
  }
  return legs;
}

export function streetIndex(roads) {
  const m = new Map();
  for (const r of roads) if (r[2]) { const e = m.get(r[2]); if (!e || r[5].length > e.g.length) m.set(r[2], { n: r[2], g: r[5], _n: norm(r[2]) }); }
  return [...m.values()].map(e => ({ n: e.n, _n: e._n, p: e.g[e.g.length >> 1] })).sort((a, b) => a.n.localeCompare(b.n, 'de'));
}

export async function gzip(text) { return new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).blob(); }
export async function gunzipJson(blob) {
  const h = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  if (h[0] !== 0x1f || h[1] !== 0x8b) return JSON.parse(await blob.text());
  return new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).json();
}

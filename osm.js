// Daten-Kern: OpenStreetMap-Rohdaten verkleinern, Wegenetz aufbauen, Fussrouten rechnen, suchen.
// Läuft im Browser und in Node (tools/build-data.mjs).

// Ausschnitte: [Süd, West, Nord, Ost]. Sie überlappen leicht, damit Routen über die Grenze gehen.
export const AREAS = [
  { id: 'mitte', name: 'Mitte und Alexanderplatz', bbox: [52.5025, 13.3690, 52.5415, 13.4290] },
  { id: 'tiergarten', name: 'Tiergarten und Potsdamer Platz', bbox: [52.4965, 13.3240, 52.5225, 13.3790] },
  { id: 'moabit', name: 'Moabit und Hansaviertel', bbox: [52.5150, 13.3080, 52.5425, 13.3760] },
  { id: 'wedding', name: 'Wedding', bbox: [52.5380, 13.3080, 52.5660, 13.3740] },
  { id: 'gesundbrunnen', name: 'Gesundbrunnen', bbox: [52.5370, 13.3640, 52.5630, 13.4070] },
];

const FOOD = ['restaurant', 'fast_food', 'cafe', 'bar', 'pub', 'biergarten', 'food_court', 'ice_cream'];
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

// Drei Abfragen statt einer grossen: der Dienst antwortet eher und der Fortschritt ist sichtbar.
export function overpassQueries(bbox) {
  const b = `(${bbox.join(',')})`, head = '[out:json][timeout:90];(';
  return [
    ['Strassen und Wege', `${head}way[highway]${b};);out body geom;`],
    ['Restaurants, Parkplätze und Parks', `${head}nwr[amenity~"^(${FOOD.join('|')})$"]${b};nwr[amenity~"^(parking|charging_station)$"]${b};way[natural=water]${b};relation[natural=water]${b};way[leisure~"^(${GREEN_LEISURE.join('|')})$"]${b};relation[leisure=park]${b};way[landuse~"^(${GREEN_LANDUSE.join('|')})$"]${b};way[natural=wood]${b};way[railway~"^(rail|light_rail)$"]${b};);out body geom;`],
    ['Gebäude', `${head}way[building]${b};);out geom;`],
  ];
}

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

function toPoi(e, t, pt) {
  const p = { id: e.type[0] + e.id, n: t.name || t.brand || '', k: t.amenity, x: r6(pt[0]), y: r6(pt[1]) };
  const put = (k, v) => { if (v) p[k] = v; };
  put('cu', t.cuisine && t.cuisine.toLowerCase().split(/[;,]/).map(s => s.trim()).filter(Boolean));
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
  const pack = { v: 1, id: area.id, date, roads: [], rails: [], areas: [], pois: [], parks: [] };
  const seen = new Set();
  for (const e of elements) {
    const key = e.type[0] + e.id;
    if (seen.has(key)) continue;
    const t = e.tags || {};
    let g = null;
    if (e.type === 'way') { g = line(e.geometry || []); if (g.length < 2) continue; }
    const food = FOOD.includes(t.amenity);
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
      if (pt && food && (t.name || t.brand)) pack.pois.push(toPoi(e, t, pt));
      if (pt && !food) { const p = toPark(e, t, pt); if (p) pack.parks.push(p); }
    }
    if (e.type === 'way') {
      if (ROADS[t.highway] && e.nodes && e.nodes.length === g.length)
        pack.roads.push([e.id, ROADS[t.highway], t.name || '', flags(t), e.nodes, g]);
      else if (t.railway && t.tunnel !== 'yes') pack.rails.push([e.id, g]);
    }
    const kind = areaKind(t);
    if (kind && e.type === 'way' && g.length > 3 && same(g[0], g[g.length - 1])) pack.areas.push([key, kind, t.name || '', [g]]);
    if (kind && kind !== 'haus' && e.type === 'relation') {
      const m = role => joinRings((e.members || []).filter(x => x.type === 'way' && (x.role || 'outer') === role).map(x => line(x.geometry || [])));
      const inner = m('inner');
      m('outer').forEach((o, i) => pack.areas.push([key + '_' + i, kind, t.name || '', [o, ...inner.filter(r => inRing(r[0], o))]]));
    }
    seen.add(key);
  }
  return pack;
}

// Mehrere Stadtteile zusammenlegen, doppelte Objekte an den Rändern entfernen
export function mergePacks(packs) {
  const out = { roads: [], rails: [], areas: [], pois: [], parks: [] };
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

export function route(g, from, to) {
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
        const v = fwd ? eb[e] : ea[e], c = dist[u] + cost[e];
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
  return { coords, dist: total, min: Math.max(1, Math.round(total / SPEED[g.mode])), steps: describe(g, coords, edges, seg), gapStart: s.d, gapEnd: z.d };
}

const COMPASS = ['Norden', 'Nordosten', 'Osten', 'Südosten', 'Süden', 'Südwesten', 'Westen', 'Nordwesten'];

function describe(g, coords, edges, seg) {
  let runs = [];
  edges.forEach((e, i) => {
    const r = g.roads[g.way[e]], name = r[2] || (r[1] === 'treppe' ? '#treppe' : '');
    const last = runs[runs.length - 1];
    if (last && last.name === name) { last.d += seg[i]; last.b = i + 1; } else runs.push({ name, d: seg[i], a: i, b: i + 1 });
  });
  // kurze namenlose Stücke (Überwege, Gehwegecken) gehören zum vorherigen Abschnitt
  const out = [];
  for (const r of runs) {
    const last = out[out.length - 1];
    if (last && ((r.d < 40 && r.name === '') || r.name === last.name)) { last.d += r.d; last.b = r.b; }
    else if (last && last.d < 15 && out.length === 1 && last.name === '') { r.d += last.d; r.a = last.a; out[0] = r; }
    else out.push(r);
  }
  const along = (i, dir) => { // Punkt rund 15 m vor oder nach der Abzweigung, glättet Zacken
    let d = 0, j = i;
    while (j + dir >= 0 && j + dir < coords.length && d < 15) { d += meters(coords[j], coords[j + dir]); j += dir; }
    return coords[j];
  };
  const steps = out.map((r, i) => {
    const what = r.name === '#treppe' ? 'die Treppe' : r.name || (g.mode === 'velo' ? 'den Weg' : 'den Fussweg');
    const b = bearing(coords[r.a], along(r.a, 1));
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

export const KINDS = { restaurant: 'Restaurant', fast_food: 'Imbiss', cafe: 'Café', bar: 'Bar', pub: 'Kneipe', biergarten: 'Biergarten', food_court: 'Food Court', ice_cream: 'Eisdiele' };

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
  const s = norm(q); if (s.length < 2) return { pois: [], streets: [], dish: false };
  const cu = dishCuisines(q), hits = [];
  for (const p of pois) {
    const n = p._n || (p._n = norm(p.n));
    const score = n.startsWith(s) ? 0 : (' ' + n).includes(' ' + s) ? 1 : n.includes(s) ? 2 : cu.size && p.cu && p.cu.some(c => cu.has(c)) ? 3 : -1;
    if (score >= 0) hits.push([score, p]);
  }
  hits.sort((a, b) => a[0] - b[0]);
  return { pois: hits.map(h => h[1]), dish: hits.some(h => h[0] === 3), streets: streets.filter(x => (' ' + x._n).includes(' ' + s)).slice(0, 6) };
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

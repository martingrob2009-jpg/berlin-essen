// Baut aus einem .osm-Auszug die Stadtteil-Dateien in data/.
// Aufruf: node tools/build-data.mjs berlin.osm [Datum]
import { readFileSync, createReadStream, mkdirSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import { gzipSync, createGunzip } from 'node:zlib';
import { AREAS, toPack } from '../osm.js';

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const dec = s => s.replace(/&(#x?[0-9a-fA-F]+|\w+);/g, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m);

export async function readOsm(file) {
  const raw = createReadStream(file), nodes = new Map(), ways = new Map(), rels = [];
  let cur = null;
  const attr = (s, k) => { const m = s.match(new RegExp(`\\s${k}=(?:"([^"]*)"|'([^']*)')`)); return m && dec(m[1] ?? m[2]); };
  const close = () => { cur = null; };
  for await (const l of createInterface({ input: file.endsWith('.gz') ? raw.pipe(createGunzip()) : raw })) {
    const m = l.match(/^\s*<(\/?)(node|way|relation|nd|member|tag)\b/); if (!m) continue;
    if (m[1]) { close(); continue; }
    const k = m[2];
    if (k === 'tag') { if (cur) (cur.tags ??= {})[attr(l, 'k')] = attr(l, 'v'); }
    else if (k === 'nd') cur.nodes.push(+attr(l, 'ref'));
    else if (k === 'member') cur.members.push({ type: attr(l, 'type'), ref: +attr(l, 'ref'), role: attr(l, 'role') });
    else {
      cur = { type: k, id: +attr(l, 'id') };
      if (k === 'node') { cur.lat = +attr(l, 'lat'); cur.lon = +attr(l, 'lon'); nodes.set(cur.id, cur); }
      if (k === 'way') { cur.nodes = []; ways.set(cur.id, cur); }
      if (k === 'relation') { cur.members = []; rels.push(cur); }
      if (l.trimEnd().endsWith('/>')) close();
    }
  }
  const out = [];
  for (const n of nodes.values()) if (n.tags) out.push(n);
  for (const w of ways.values()) { w.nodes = w.nodes.filter(i => nodes.has(i)); w.geometry = w.nodes.map(i => { const n = nodes.get(i); return { lat: n.lat, lon: n.lon }; }); if (w.tags) out.push(w); }
  for (const r of rels) { for (const m of r.members) if (m.type === 'way' && ways.has(m.ref)) m.geometry = ways.get(m.ref).geometry; if (r.tags) out.push(r); }
  return out;
}

const hits = (e, [s, w, n, o]) => {
  const pts = e.type === 'node' ? [e] : e.geometry || e.members.flatMap(m => m.geometry || []);
  let a = 90, b = -90, c = 180, d = -180;
  for (const p of pts) { a = Math.min(a, p.lat); b = Math.max(b, p.lat); c = Math.min(c, p.lon); d = Math.max(d, p.lon); }
  return pts.length && b >= s && a <= n && d >= w && c <= o;
};

// Geprüfte Tipps mit Preis: an den Ort aus OpenStreetMap hängen, sonst über die Adresse setzen
export function addTips(packs, elements, tips) {
  const at = e => { const g = e.type === 'node' ? [e] : e.geometry || []; return g.length ? [g.reduce((a, p) => a + p.lon, 0) / g.length, g.reduce((a, p) => a + p.lat, 0) / g.length] : null; };
  const nr = s => String(s || '').toLowerCase().replace(/\s/g, ''), log = [];
  tips.forEach((t, i) => {
    const re = new RegExp(t.re, 'i'), info = { tx: t.t, ...(t.pr !== undefined && { pr: t.pr }), ...(t.ayce && { ayce: 1 }), ...(t.tip && { tip: 1 }), ...(t.st && { st: t.st }), ...(t.q && { q: t.q }) }; let n = 0;
    for (const { pack } of packs) for (const p of pack.pois) if (re.test(p.n) && (p.g || 'essen') === t.g) { Object.assign(p, info); n++; }
    if (!n && (t.adr || t.pos)) {
      const c = !t.adr ? [] : elements.filter(e => e.tags?.['addr:street'] === t.adr[0] && nr(e.tags['addr:housenumber']).split(/[,;–-]/).some(h => h === nr(t.adr[1]) || parseInt(h) === t.adr[1])), inside = p => p && packs.some(({ area: { bbox: b } }) => p[1] >= b[0] && p[1] <= b[2] && p[0] >= b[1] && p[0] <= b[3]), pt = [t.pos, ...c.map(at)].find(inside);
      if (pt) for (const { area, pack } of packs) { const [s, w, nn, o] = area.bbox; if (pt[1] >= s && pt[1] <= nn && pt[0] >= w && pt[0] <= o) { pack.pois.push({ id: 't' + i + '_' + t.re.length, n: t.n, k: t.k, ...(t.g !== 'essen' && { g: t.g }), ...(t.cu && { cu: t.cu }), x: +pt[0].toFixed(6), y: +pt[1].toFixed(6), ...(t.adr && { adr: t.adr.join(' ') }), ...info }); n++; } }
    }
    log.push(`TIPP ${n ? 'ok ' + n : 'FEHLT'} ${t.n}`);
  });
  return log;
}

export function buildAll(elements, areas, date, tips = []) {
  const packs = areas.map(area => ({ area, pack: toPack(elements.filter(e => hits(e, area.bbox)), area, date) }));
  addTips(packs, elements, tips).forEach(l => console.log(l)); return packs;
}

if (process.argv[1]?.endsWith('build-data.mjs')) {
  const [file, date = new Date().toISOString()] = process.argv.slice(2);
  const els = await readOsm(file); mkdirSync('data', { recursive: true });
  const index = {};
  for (const { area, pack } of buildAll(els, AREAS, date, JSON.parse(readFileSync(new URL('./tips.json', import.meta.url))))) {
    if (!pack.pois.length || !pack.roads.length) throw new Error(`Keine Daten für ${area.name}`);
    const gz = gzipSync(JSON.stringify(pack), { level: 9 });
    writeFileSync(`data/${area.id}.json.gz`, gz);
    index[area.id] = { date, bytes: gz.length, hash: createHash('sha1').update(JSON.stringify({ ...pack, date: 0 })).digest('hex').slice(0, 16) };
    console.log(area.name, pack.pois.length, 'Lokale', pack.roads.length, 'Wege', (gz.length / 1e6).toFixed(1), 'MB');
  }
  writeFileSync('data/index.json', JSON.stringify(index));
}

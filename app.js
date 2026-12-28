import * as ml from './maplibre-gl.js';
import * as O from './osm.js';
import { get, put, del, clear } from './db.js';
import * as C from './cards.js';
import * as D from './diary.js';
import * as B from './backup.js';
import * as L from './live.js';
import * as K from './look.js';

ml.setWorkerUrl(new URL('./maplibre-gl-worker.js', import.meta.url).href);
const $ = s => document.querySelector(s), body = $('#body');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const fmtM = m => m < 950 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`;
const fmtB = b => b < 1e6 ? `${Math.max(1, Math.round(b / 1e3))} KB` : b < 1e9 ? `${(b / 1e6).toFixed(1).replace('.', ',')} MB` : `${(b / 1e9).toFixed(1).replace('.', ',')} GB`;
const fmtD = d => new Date(d).toLocaleDateString('de-CH', { day: 'numeric', month: 'long', year: 'numeric' });
let toastT; const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 5000); };

// ---------- Zustand ----------
let data = O.mergePacks([]), packs = {}, streets = [], graphs = {}, user = { places: {}, car: null }, remote = null;
let pos = null, watch = null, follow = false, cur = null, busy = null, view = 'list', nav = null, pickStart = null;
const flt = { mode: '', kind: '', open: false, veg: false, vgn: false, cu: '', max: 0, ayce: false, tip: false };
const setMode = m => { Object.assign(flt, { mode: m, kind: '', veg: false, vgn: false, cu: '', max: 0, ayce: false, tip: false, out: false }); chips(); };
const parkFlt = { free: false, maxMin: 10 };
const graph = m => graphs[m] || (graphs[m] = m === 'auto' ? O.buildCar(data.roads, data.turns) : O.buildGraph(data.roads, m));
const oldest = () => Object.values(packs).map(p => p.date).sort()[0];
const place = id => user.places[id] || {};
const saveUser = () => put('user', 'main', user).catch(() => toast('Speichern hat nicht geklappt. Ist der Speicher voll?'));

// ---------- Öffnungszeiten ----------
let OH = null; const ohCache = new Map();
const LOC = { lat: 52.52, lon: 13.4, address: { country_code: 'de', state: 'Berlin' } };
function hours(p) {
  if (!p.oh || !OH) return null;
  if (!ohCache.has(p.oh)) { let o = null; try { o = new OH(p.oh, LOC, { locale: 'de' }); } catch { /* unlesbare Angabe */ } ohCache.set(p.oh, o); }
  return ohCache.get(p.oh);
}
function status(p) {
  const o = hours(p); if (!o) return null;
  try {
    const now = new Date();
    if (o.getUnknown(now)) return { unklar: true };
    const next = o.getNextChange(now, new Date(+now + 9 * 864e5)), open = o.getState(now);
    const when = next && (next.toDateString() === now.toDateString() ? '' : next.toLocaleDateString('de-CH', { weekday: 'short' }) + ' ') + next.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' });
    return { open, when };
  } catch { return null; }
}
const isOpen = p => { const o = hours(p); if (!o) return false; try { const n = new Date(); return o.getState(n) && !o.getUnknown(n); } catch { return false; } };
const statusHtml = p => { const s = status(p); return !s ? '<span class="mute">Öffnungszeiten unbekannt</span>' : s.unklar ? '<span class="mute">Öffnung heute unklar</span>' : s.open ? `<span class="offen">Offen${s.when ? ' bis ' + s.when : ''}</span>` : `<span class="zu">Geschlossen</span>${s.when ? ` <span class="mute">öffnet ${s.when}</span>` : ''}`; };

// ---------- Karte ----------
const fc = f => ({ type: 'FeatureCollection', features: f });
const src = () => ({ type: 'geojson', data: fc([]), tolerance: .3 });
const font = ['Roboto', 'sans-serif'];
let look = { theme: 'auto', d3: false, bahn: true };
const sys = matchMedia('(prefers-color-scheme: dark)'), night = () => look.theme === 'nacht' || (look.theme === 'auto' && sys.matches);
// Ohne WebGL2 gibt es keine Karte, Suche, Listen und Wegbeschreibung laufen trotzdem
let noMap = false;
function makeMap(o) {
  try { return new ml.Map(o); } catch {
    noMap = true; $('#map').textContent = ''; let c = o.center, z = o.zoom;
    const nix = () => {}, move = v => { if (v.center) c = v.center; if (v.zoom) z = v.zoom; };
    return { addControl: nix, on: nix, once: (e, f) => f(), touchZoomRotate: { disableRotation: nix, enableRotation: nix }, getSource: () => ({ setData: nix }), getLayer: nix, setLayoutProperty: nix, setPaintProperty: nix, touchPitch: { enable: nix, disable: nix }, getCenter: () => ({ toArray: () => c }), getZoom: () => z, easeTo: move, fitBounds: nix };
  }
}
const map = makeMap({
  container: 'map', center: [13.3777, 52.5163], zoom: 14.8, minZoom: 10, maxZoom: 19.5, maxPitch: 65, attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false,
  style: { version: 8, sources: Object.fromEntries(['areas', 'names', 'rails', 'roads', 'bahn', 'pois', 'stops', 'land', 'parks', 'route', 'marks'].map(k => [k, src()])), layers: K.layers(K.PAL.tag, font) },
});
if (!noMap) K.addImages(map);
map.addControl(new ml.AttributionControl({ compact: true, customAttribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap-Mitwirkende</a>' }), 'bottom-left');
map.touchZoomRotate.disableRotation();
const loaded = new Promise(r => map.once('load', r));
const set = (id, f) => map.getSource(id)?.setData(fc(f));
const pt = (p, props) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: p }, properties: props });
const ln = (g, props = {}) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: g }, properties: props });

function drawBase() {
  set('areas', data.areas.map(a => ({ type: 'Feature', geometry: { type: 'Polygon', coordinates: a[3] }, properties: { k: a[1], h: a[4] || 12 } })));
  const mid = g => { const xs = g.map(p => p[0]), ys = g.map(p => p[1]), a = [Math.min(...xs), Math.min(...ys)], b = [Math.max(...xs), Math.max(...ys)]; return { c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], d: O.meters(a, b) }; };
  const nm = new Set(); set('names', data.areas.filter(a => a[2] && a[1] !== 'haus').map(a => ({ a, m: mid(a[3][0]) })).filter(x => x.m.d > 160).sort((x, y) => y.m.d - x.m.d).filter(x => !nm.has(x.a[2]) && nm.add(x.a[2])).map(x => pt(x.m.c, { k: x.a[1], n: x.a[2] })));
  const per = {}; data.lines.forEach(l => (per[l[0].split('_')[0]] ||= []).push(l)); set('bahn', Object.values(per).flatMap(v => v.sort((a, b) => a[1].localeCompare(b[1])).map((l, i) => ln(l[3], { col: l[2], o: i - (v.length - 1) / 2 }))));
  set('stops', data.stops.map(x => pt([x[3], x[4]], { k: x[1], n: x[2].replace(/ \(Berlin\)/, '') }))); set('land', K.LAND.map(x => pt([x[2], x[3]], { i: x[0], n: x[1] })));
  set('rails', data.rails.map(r => ln(r[1])));
  set('roads', data.roads.map(r => ln(r[5], { c: r[1], n: r[2] })));
  set('parks', data.parks.map(p => pt([p.x, p.y], { id: p.id, k: p.k })));
}
let shownKey = '', visitedIds = new Set();
const thumbUrls = new Map();
const thumbUrl = e => { const k = e.id + (e.upd || ''); if (!thumbUrls.has(k)) thumbUrls.set(k, URL.createObjectURL(e.thumb)); return thumbUrls.get(k); };
let photoMarkers = [];
function photoMarks(items) {
  photoMarkers.forEach(m => m.remove()); photoMarkers = []; if (noMap) return;
  for (const i of items) { const b = document.createElement('button'); b.className = 'photo'; b.dataset.visit = i.id; b.setAttribute('aria-label', i.name); b.innerHTML = (i.thumb ? `<img src="${thumbUrl({ ...i, upd: i.thumb.size })}" alt="">` : '') + (i.n > 1 ? `<i>${i.n}</i>` : ''); photoMarkers.push(new ml.Marker({ element: b, anchor: 'bottom' }).setLngLat(i.at).addTo(map)); }
}
function viewFoodMap() {
  const l = D.mapItems(); photoMarks(l);
  body.innerHTML = `<button class="back" data-go="diary">‹ Tagebuch</button><h1>Meine Berlin-Food-Karte</h1><p class="mute">${l.length} ${l.length === 1 ? 'Ort' : 'Orte'}. Tippe auf ein Foto.</p><div class="strip">${l.map(i => `<button data-visit="${i.id}">${i.thumb ? `<img src="${thumbUrl({ ...i, upd: i.thumb.size })}" alt="${esc(i.name)}">` : `<span>${esc(i.name)}</span>`}</button>`).join('')}</div>`;
}
function drawPois(list) {
  const key = flt.mode + list.map(p => p.id + (place(p.id).fav ? '*' : '') + (visitedIds.has(p.id) ? '+' : '')).join();
  if (key === shownKey) return; shownKey = key;
  set('pois', list.map(p => pt([p.x, p.y], { id: p.id, n: p.n, col: K.hue(p), i: K.glyph(p), s: (place(p.id).fav ? -9 : p.tip ? -5 : p.tx ? -4 : p.oh ? 0 : 3) + (p.x * 1e5 % 1), f: !!place(p.id).fav, v: visitedIds.has(p.id) })));
}
let gpsDot = null;
function drawMarks() {
  const m = [];
  if (user.car) m.push(pt(user.car.p, { k: 'auto' }));
  if (cur) m.push(pt([cur.x, cur.y], { k: 'ziel' }));
  if (!noMap) { if (pos) { if (!gpsDot) { const e = document.createElement('div'); e.className = 'dot'; gpsDot = new ml.Marker({ element: e }); } gpsDot.setLngLat(pos.p).addTo(map); } else { gpsDot?.remove(); } }
  set('marks', m);
}
const drawRoute = gs => set('route', gs.map(g => ln(g)));

// ---------- Fenster unten ----------
let size = 'mid';
function sheet(s) { size = s; document.body.classList.toggle('high', s === 'high'); if (!noMap) map.resize?.(); const h = innerHeight - 72; document.documentElement.style.setProperty('--sheet', { low: '150px', mid: Math.round(h * .42) + 'px', high: Math.round(h - 130) + 'px' }[s]); }
let gy = null;
$('#grip').onpointerdown = e => { gy = e.clientY; e.target.setPointerCapture(e.pointerId); };
$('#grip').onpointerup = e => {
  const d = gy - e.clientY, o = ['low', 'mid', 'high'], i = o.indexOf(size); gy = null;
  sheet(Math.abs(d) < 12 ? (size === 'mid' ? 'high' : 'mid') : o[Math.max(0, Math.min(2, i + Math.sign(d)))]);
};
$('#grip').onclick = e => { if (e.detail === 0) sheet(size === 'mid' ? 'high' : 'mid'); };
addEventListener('resize', () => sheet(size));

const here = () => pos ? pos.p : map.getCenter().toArray();
// Eigener Preis aus dem Tagebuch schlägt geprüften Preis, der schlägt die Schätzung
function cost(p) { const own = D.ofPlace(p.id).filter(e => e.price).map(e => e.price); return own.length ? { v: own.reduce((a, b) => a + b, 0) / own.length, own: true } : O.price(p); }
const costText = p => { const c = cost(p); return !c ? '' : c.own ? `du: ${Math.round(c.v)} €` : c.v === 0 ? 'gratis' : c.sure ? `${c.v % 1 ? c.v.toFixed(2).replace('.', ',') : c.v} €` : `ca. ${c.v} €`; };
const cuText = p => (p.cu || []).slice(0, 3).map(O.cuisineName).join(', ');

function filtered() {
  const q = $('#q').value.trim(), s = q.length > 1 ? O.search(q, data.pois, streets) : null;
  let l = s ? s.pois : data.pois;
  if (!s) l = l.filter(p => (p.g || '') === flt.mode);
  if (flt.kind && flt.mode) { const k = O.GROUPS[flt.mode][flt.kind][1]; l = l.filter(p => k.includes(p.k)); }
  else if (flt.kind) l = l.filter(p => flt.kind === 'bar' ? ['bar', 'pub', 'biergarten'].includes(p.k) : flt.kind === 'cafe' ? ['cafe', 'ice_cream'].includes(p.k) : flt.kind === 'fast_food' ? ['fast_food', 'food_court'].includes(p.k) : p.k === flt.kind);
  if (flt.veg) l = l.filter(p => p.veg); if (flt.vgn) l = l.filter(p => p.vgn); if (flt.out) l = l.filter(p => p.out);
  if (flt.ayce) l = l.filter(p => p.ayce); if (flt.tip) l = l.filter(p => p.tip); if (flt.max) l = l.filter(p => { const c = cost(p); return c && c.v <= (flt.max < 0 ? 0 : flt.max); });
  if (flt.cu) l = l.filter(p => p.cu && p.cu.includes(flt.cu));
  if (flt.open) l = l.filter(isOpen);
  return { l, s };
}
const near = l => { const h = here(); return l.map(p => ({ p, d: O.meters(h, [p.x, p.y]) })).sort((a, b) => a.d - b.d); };
const poiRow = ({ p, d }) => `<button class="row" data-poi="${esc(p.id)}"><span class="r">${fmtM(d)}</span><b>${place(p.id).fav ? '★ ' : ''}${esc(p.n)}</b><span class="mute">${esc([p.tip && 'Tipp', O.KINDS[p.k], cuText(p), p.ayce && 'All you can eat', costText(p)].filter(Boolean).join(' · '))}</span><br>${statusHtml(p)}</button>`;

function render() {
  $('#filters').hidden = view !== 'list' || !Object.keys(packs).length;
  document.querySelectorAll('#nav button').forEach(b => b.setAttribute('aria-current', b.dataset.go === ({ favs: 'list', tour: 'list', poi: 'list', nav: 'list', parkOne: 'park', foodmap: 'diary' }[view] || view)));
  ['parks', 'parks-t'].forEach(l => map.getLayer(l) && map.setLayoutProperty(l, 'visibility', view === 'park' ? 'visible' : 'none'));
  if (view !== 'cards') C.hide(); if (view !== 'diary') D.hide(); if (view !== 'live') L.hide(); if (view !== 'foodmap') photoMarks([]);
  visitedIds = D.visited();
  const f = filtered(); drawPois(f.l); drawMarks();
  const top = body.scrollTop;
  ({ list: () => viewList(f), favs: viewFavs, park: viewPark, areas: viewAreas, poi: viewPoi, parkOne: viewParkOne, nav: viewNav, tour: viewTour, cards: () => C.show(toast), diary: () => D.show(), live: () => L.show(), foodmap: viewFoodMap })[view]();
  body.scrollTop = top;
}
function go(v, s) { view = v; body.scrollTop = 0; if (s) sheet(s); render(); body.scrollTop = 0; }

function viewList({ l, s }) {
  if (!Object.keys(packs).length) { body.innerHTML = `<h1>Berlin auf dein Handy laden</h1><p>Lade einmal im WLAN die Stadtteile, die du brauchst. Danach funktionieren Karte, Suche und Routen ohne Internet.</p><div class="btns"><button class="btn main" data-go="areas">Stadtteile auswählen</button></div>`; return; }
  const rows = (s && s.pois.length && !s.dish ? l.slice(0, 60).map(p => ({ p, d: O.meters(here(), [p.x, p.y]) })) : near(l).slice(0, 60)).map(poiRow).join('');
  const st = s && s.streets.length ? '<h2>Strassen</h2>' + s.streets.map((x, i) => `<button class="row" data-street="${i}"><b>${esc(x.n)}</b></button>`).join('') : '';
  const what = s ? ['Treffer', 'Treffer'] : { '': ['Lokal', 'Lokale'], machen: ['Ort', 'Orte'], kaufen: ['Laden', 'Läden'] }[flt.mode];
  body.innerHTML = `<h1>${l.length} ${what[l.length === 1 ? 0 : 1]}</h1>${flt.max && !flt.mode ? '<p class="mute">„ca.“ ist nur ein Richtwert nach Küche, pro Person mit Getränk. Preise ohne „ca.“ sind nachgeschaut oder von dir.</p>' : ''}${flt.max && flt.mode ? '<p class="mute">Orte ohne bekannten Eintritt sind ausgeblendet.</p>' : ''}${flt.ayce ? '<p class="mute">Preise und Zeiten können sich ändern, ruf vorher kurz an.</p>' : ''}${s?.dish ? '<p class="mute">Treffer nach Küche. Ob ein Lokal das Gericht wirklich hat, siehst du auf der Speisekarte.</p>' : ''}${flt.open ? '<p class="mute">Lokale ohne bekannte Öffnungszeiten sind ausgeblendet.</p>' : ''}${st && !l.length ? st : ''}${rows || (st ? '' : '<p>Nichts gefunden. Nimm einen Filter weg oder such nach etwas anderem.</p>')}${l.length ? st : ''}${l.length > 60 ? '<p class="mute">Die 60 nächsten. Verschieb die Karte oder such genauer.</p>' : ''}`;
}

function viewPoi() {
  const p = cur, u = place(p.id), web = x => /^https?:\/\//i.test(x) ? x : 'https://' + x;
  const o = hours(p); let oh = p.oh;
  if (o) try { oh = o.prettifyValue({ conf: { locale: 'de', rule_sep_string: '\n', print_semicolon: false } }); } catch { /* Rohtext bleibt */ }
  const tags = [p.vgn ? 'vegan' : p.veg ? 'vegetarisch' : '', p.hal && 'halal', p.out && 'Plätze draussen', p.rs && 'rollstuhlgängig'].filter(Boolean).join(', ');
  const dl = [['Zeiten', oh && esc(oh).replace(/\n/g, '<br>')], ['Adresse', esc(p.adr)], ['Telefon', p.tel && `<a href="tel:${esc(p.tel.split(';')[0].replace(/[^+\d]/g, ''))}">${esc(p.tel)}</a>`], ['Website', p.web && `<a href="${esc(web(p.web))}" target="_blank" rel="noopener">${esc(p.web.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''))}</a>`], ['Speisekarte', p.menu && `<a href="${esc(web(p.menu))}" target="_blank" rel="noopener">online ansehen</a>`], ['Gut zu wissen', tags]].filter(x => x[1]);
  body.innerHTML = `<button class="back" data-go="list">‹ Zurück zur Liste</button><h1>${esc(p.n)}</h1><p class="mute">${esc([O.KINDS[p.k], cuText(p), pos && fmtM(O.meters(pos.p, [p.x, p.y]))].filter(Boolean).join(' · '))}</p><p>${statusHtml(p)}</p>${costText(p) || p.tx ? `<p>${[costText(p) && `<b>${esc(costText(p))}</b> pro Person${cost(p).sure || cost(p).own || !cost(p).v ? '' : ' (Schätzung nach Küche)'}`, p.ayce && 'All you can eat', esc(p.tx)].filter(Boolean).join('. ')}</p>${p.st ? `<p class="mute">Nachgeschaut: ${esc(p.st)}${p.q ? `, <a href="${esc(web(p.q))}" target="_blank" rel="noopener">Quelle</a>` : ''}</p>` : ''}` : ''}
  <div class="btns"><button class="btn main" data-act="route">Route</button><button class="btn" data-act="drive">Mit dem Auto</button><button class="btn" data-act="fav" aria-pressed="${!!u.fav}">${u.fav ? '★ Gemerkt' : '☆ Merken'}</button><button class="btn" data-act="parken">Parkplätze</button></div>
  <dl>${dl.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('')}</dl>
  <h2>Meine Besuche</h2><div class="strip">${D.ofPlace(p.id).map(e => `<button data-visit="${e.id}">${e.thumb ? `<img src="${thumbUrl(e)}" alt="${esc(e.dish || 'Besuch')}">` : `<span>${esc(e.dish || 'Besuch')}</span>`}</button>`).join('')}</div><button class="btn" data-act="visit">Besuch mit Foto eintragen</button><h2><label for="note">Meine Notiz</label></h2><textarea id="note" placeholder="Was war gut? Was kostet es?">${esc(u.note)}</textarea>
  <p class="mute">Stand der Daten: ${oldest() ? fmtD(oldest()) : 'unbekannt'}. Zeiten können veraltet sein, besonders an Feiertagen. Ruf im Zweifel an.</p><div id="near"></div>`;
  $('#note').oninput = e => { user.places[p.id] = { ...place(p.id), note: e.target.value, p }; saveUser(); };
}

function viewFavs() {
  const l = Object.values(user.places).filter(u => u.p && (u.fav || u.note));
  body.innerHTML = `<h1>Favoriten</h1>${l.length ? `${l.filter(u => u.fav).length > 1 ? '<div class="btns"><button class="btn main" data-act="tour">Food-Tour daraus machen</button></div>' : ''}${near(l.map(u => u.p)).map(x => poiRow(x) + (place(x.p.id).note ? `<p>${esc(place(x.p.id).note)}</p>` : '')).join('')}` : '<p>Noch nichts gemerkt. Öffne einen Ort und tippe auf „Merken“. Ab zwei Favoriten kann die App eine Food-Tour planen.</p>'}<p class="mute">Favoriten und Notizen liegen nur auf diesem Gerät. Wenn du die Browserdaten löschst, sind sie weg.</p>`;
}

const parkTitle = p => p.n || (p.k === 'laden' ? 'Ladestation' : { underground: 'Tiefgarage', 'multi-storey': 'Parkhaus', street_side: 'Parkplätze am Strassenrand', lane: 'Parkplätze am Strassenrand' }[p.art] || 'Parkplatz');
const parkInfo = p => [p.k === 'parken' && (p.fee === 'nein' ? 'kostenlos' : p.fee ? 'kostenpflichtig' + (p.preis ? ': ' + p.preis : ', Preis unbekannt') : 'Gebühr unbekannt'), p.hoch && `Einfahrt ${p.hoch} m`, p.max && `max. ${p.max}`, p.kunden && 'nur für Kunden', p.cap && `${p.cap} Plätze`].filter(Boolean).join(' · ');
const parkRow = (p, r) => `<button class="row" data-park="${esc(p.id)}"><span class="r">${r}</span><b>${esc(parkTitle(p))}</b><span class="mute">${esc(parkInfo(p))}</span></button>`;
function viewPark() {
  const l = near(data.parks.filter(p => !parkFlt.free || p.k === 'laden' || p.fee === 'nein')).slice(0, 50);
  body.innerHTML = `<h1>Parken</h1><div class="btns">${user.car ? '<button class="btn main" data-act="toCar">Zu meinem Auto</button><button class="btn" data-act="carOff">Standort löschen</button>' : '<button class="btn main" data-act="carHere">Auto steht hier</button>'}</div>
  <label class="opt"><input type="checkbox" id="pfree" ${parkFlt.free ? 'checked' : ''}> Nur sicher kostenlose Parkplätze</label>
  <p class="mute">P = Parkplatz, E = Ladestation. Viele Gebühren und Einfahrtshöhen fehlen in OpenStreetMap. Es gilt immer das Schild vor Ort. Innerhalb des S-Bahn-Rings gilt die Umweltzone.</p>${l.map(({ p, d }) => parkRow(p, fmtM(d))).join('') || '<p>Keine Parkplätze gefunden.</p>'}`;
  $('#pfree').onchange = e => { parkFlt.free = e.target.checked; render(); };
}
function viewParkOne() {
  const p = cur;
  body.innerHTML = `<button class="back" data-go="park">‹ Alle Parkplätze</button><h1>${esc(parkTitle(p))}</h1><p>${esc(parkInfo(p))}</p>${p.oh ? `<p>Zeiten: ${esc(p.oh)}</p>` : ''}${p.op ? `<p class="mute">Betreiber: ${esc(p.op)}</p>` : ''}<div class="btns"><button class="btn main" data-act="drive">Mit dem Auto hin</button><button class="btn" data-act="route">Zu Fuss oder Velo</button></div><p class="mute">Es gilt das Schild vor Ort. Angaben von ${oldest() ? fmtD(oldest()) : 'unbekannt'}.</p>`;
}
function nearParking() {
  const box = $('#near'); box.innerHTML = '<h2>Die besten Parkplätze</h2><p>Wird berechnet …</p>'; box.scrollIntoView();
  setTimeout(() => {
    const l = O.bestParking(graph('fuss'), cur, data.parks, parkFlt);
    box.innerHTML = `<h2>Die besten Parkplätze</h2><label class="opt">Höchstens <select id="pmax">${[5, 10, 15, 20].map(m => `<option ${m === parkFlt.maxMin ? 'selected' : ''} value="${m}">${m} Minuten</option>`).join('')}</select> zu Fuss</label><label class="opt"><input type="checkbox" id="pf2" ${parkFlt.free ? 'checked' : ''}> Nur sicher kostenlos</label>${l.map(x => parkRow(x.p, `${x.min} Min. zu Fuss`)).join('') || '<p>Keine passenden Parkplätze gefunden.</p>'}`;
    $('#pmax').onchange = e => { parkFlt.maxMin = +e.target.value; nearParking(); };
    $('#pf2').onchange = e => { parkFlt.free = e.target.checked; nearParking(); };
  }, 20);
}

// ---------- Routen ----------
const ERR = { alt: 'Für die Autonavigation braucht die App neue Kartendaten. Tippe unter „Offline“ auf „Neue Daten laden“ oder warte kurz im WLAN.', parken: 'In der Nähe habe ich keinen Parkplatz gefunden, den man mit dem Auto erreicht.', leer: 'Hier sind keine Wege gespeichert. Lade zuerst den Stadtteil.', start: 'Dein Start liegt ausserhalb der geladenen Stadtteile.', ziel: 'Das Ziel liegt ausserhalb der geladenen Stadtteile.', getrennt: 'Keine Verbindung gefunden. Lade den Stadtteil dazwischen.' };
// Auto zu einem Lokal: Parkplatz wählen, hinfahren, Rest zu Fuss
function startDrive(p) {
  if (!pos) locate(); lock?.release?.();
  nav = { mode: 'auto', to: [p.x, p.y], name: p.n || parkTitle(p), poi: p.k === 'parken' || p.k === 'laden' ? null : p, from: pos ? pos.p : null, live: !!pos, r: null, pick: 0 };
  if (nav.from) calc(true); go('nav', 'mid'); navigator.wakeLock?.request('screen').then(l => { lock = l; }).catch(() => {});
}
function calcCar(fit) {
  const g = graph('auto'); nav.alt = null; said = ''; nav.step = 0; nav.at = Date.now();
  if (!g.ea.length) nav.r = { error: 'alt' };
  else if (nav.poi && !nav.park) { nav.plans = O.carPlan(g, graph('fuss'), nav.from, nav.poi, data.parks, parkFlt); if (!nav.plans.length) nav.plans = O.carPlan(g, graph('fuss'), nav.from, nav.poi, data.parks, { ...parkFlt, maxMin: 20, all: true }); const x = nav.plans[nav.pick]; if (x) { nav.r = x.r; nav.park = x.p; nav.walk = x.min; nav.to = [x.p.x, x.p.y]; } else nav.r = { error: 'parken' }; }
  else nav.r = O.routeCar(g, nav.from, nav.to);
  if (nav.r.error) return drawRoute([]); nav.left = nav.r.dist; drawRoute([nav.r.coords]); if (fit) fitTo(nav.r.coords);
}
function startRoute(target, name) {
  if (!pos) { locate(); }
  nav = { to: target, name, mode: nav?.mode === 'velo' ? 'velo' : 'fuss', from: pos ? pos.p : null, live: !!pos, r: null };
  if (nav.from) calc(true); go('nav', 'mid');
  navigator.wakeLock?.request('screen').then(l => { lock?.release?.(); lock = l; }).catch(() => {}); // Bildschirm bleibt an
}
function calc(fit) {
  if (nav.mode === 'auto') return calcCar(fit);
  nav.r = O.route(graph(nav.mode), nav.from, nav.to); nav.alt = null; said = '';
  if (!nav.r.error && nav.r.dist > 250) { const a = O.route(graph(nav.mode), nav.from, nav.to, new Set(nav.r.edges)), alt = nav.r.edges.filter(e => a.edges?.includes(e)).length; if (!a.error && alt < nav.r.edges.length * .8 && Math.abs(a.dist - nav.r.dist) > 40) nav.alt = a; } nav.step = 0; nav.left = nav.r.dist; nav.at = Date.now();
  if (nav.r.error) { drawRoute([]); return; }
  drawRoute([nav.r.coords]); if (fit) fitTo(nav.r.coords);
}
function fitTo(c, top = 130) { const b = new ml.LngLatBounds(c[0], c[0]); c.forEach(p => b.extend(p)); map.fitBounds(b, { padding: { top, bottom: innerHeight * .42 + 30, left: 40, right: 40 }, maxZoom: 17, duration: 500 }); }
function progress() {
  if (!nav || !nav.live || !nav.r || nav.r.error || !pos) return;
  const c = nav.r.coords; let bi = 0, bd = 1e9, bt = 0;
  const kx = Math.cos(pos.p[1] * Math.PI / 180) * 111195, ky = 111195;
  for (let i = 0; i < c.length - 1; i++) {
    const ax = (c[i][0] - pos.p[0]) * kx, ay = (c[i][1] - pos.p[1]) * ky, dx = (c[i + 1][0] - c[i][0]) * kx, dy = (c[i + 1][1] - c[i][1]) * ky, l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0, d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d < bd) { bd = d; bi = i; bt = t; }
  }
  if (bd > Math.max(50, pos.acc * 1.5) && Date.now() - nav.at > 10000) { nav.from = pos.p; calc(false); toast('Route neu berechnet.'); return; }
  nav.lim = nav.r.limits?.[bi] || 0;
  let left = O.meters(c[bi], c[bi + 1]) * (1 - bt); for (let i = bi + 1; i < c.length - 1; i++) left += O.meters(c[i], c[i + 1]);
  nav.left = left; const done = nav.r.dist - left; let sum = 0, k = 0;
  nav.r.steps.forEach((s, i) => { if (sum <= done + 5) k = i; sum += s.d; });
  nav.step = left < 25 ? nav.r.steps.length - 1 : Math.min(k, nav.r.steps.length - 2);
  const nx = nav.r.steps[nav.step + 1], gap = nav.r.steps.slice(0, nav.step + 1).reduce((a, s) => a + s.d, 0) - done;
  if (O.meters(pos.p, nav.from) > 25 && !nav.moved) { nav.moved = true; follow = true; } // Karte folgt, sobald du losgehst
  const far = { velo: 70, auto: 160 }[nav.mode] || 35, close = { velo: 25, auto: 45 }[nav.mode] || 0;
  if (left < 25) speak('Ziel erreicht'); else if (nx && nx.dir !== 'ziel' && gap < close) speak(`Jetzt ${nx.t[0].toLowerCase() + nx.t.slice(1)}`, `${nav.step}b`); else if (nx && nx.dir !== 'ziel' && gap < far && said !== `${nav.step}b`) speak(`In ${Math.max(10, Math.round(gap / 10) * 10)} Metern ${nx.t[0].toLowerCase() + nx.t.slice(1)}`, `${nav.step}a`);
}
const arrive = min => new Date(Date.now() + min * 6e4).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' });
function viewCar() {
  const { r } = nav, head = `<button class="back" data-act="navEnd">‹ Fahrt beenden</button><h1>${esc(nav.name)}</h1><div class="btns"><button class="btn" data-act="voice" aria-pressed="${voice}">Stimme ${voice ? 'an' : 'aus'}</button><button class="btn" data-act="pick">Start wählen</button></div>`;
  if (!r) return body.innerHTML = head + `<p>${pickStart ? 'Tippe auf der Karte auf deinen Startpunkt.' : 'Ich suche deinen Standort.'}</p>`; if (r.error) return body.innerHTML = head + `<p>${ERR[r.error]}</p>`;
  const min = Math.max(1, Math.round(r.sec / 60 * nav.left / Math.max(1, r.dist)));
  body.innerHTML = head + `<p>${nav.live && nav.left < 25 ? '<b>Angekommen.</b>' : `<b>${min} Min.</b> · ${fmtM(nav.left)} · Ankunft ${arrive(min)}`}${nav.live && nav.lim ? ` · <span class="lim" aria-label="Tempolimit laut Karte">${nav.lim}</span>` : ''}</p>${nav.park ? `<p>Parken: <b>${esc(parkTitle(nav.park))}</b>, ${esc(parkInfo(nav.park))}. Dann ${nav.walk} Min. zu Fuss.</p><div class="btns"><button class="btn" data-act="walk">Ab hier zu Fuss</button>${nav.plans.map((x, i) => i === nav.pick ? '' : `<button class="btn" data-plan="${i}">${esc(parkTitle(x.p))}: ${x.r.min} + ${x.min} Min.</button>`).join('')}</div>` : ''}<ol class="steps">${r.steps.map((s, i) => `<li class="${nav.live && i === nav.step ? 'now' : ''}"><span>${esc(s.t)}</span><span class="mute">${s.d ? fmtM(s.d) : ''}</span></li>`).join('')}</ol><p class="mute">Zeit ohne Stau und Parkplatzsuche. Neue Sperrungen und Baustellen kennt die App nicht. Es gelten die Schilder. Lass den Beifahrer das Handy bedienen.</p>`;
}
function viewNav() {
  if (nav.mode === 'auto') return viewCar();
  const { r, mode } = nav;
  const head = `<button class="back" data-act="navEnd">‹ Route beenden</button><h1>${esc(nav.name)}</h1><div class="btns"><button class="btn ${mode === 'fuss' ? 'main' : ''}" data-mode="fuss" aria-pressed="${mode === 'fuss'}">Zu Fuss</button><button class="btn ${mode === 'velo' ? 'main' : ''}" data-mode="velo" aria-pressed="${mode === 'velo'}">Velo</button><button class="btn" data-act="voice" aria-pressed="${voice}">Stimme ${voice ? 'an' : 'aus'}</button><button class="btn" data-act="pick">Start wählen</button></div>`;
  if (!r) { body.innerHTML = head + `<p>${pickStart ? 'Tippe auf der Karte auf deinen Startpunkt.' : 'Ich suche deinen Standort. Du kannst den Start auch auf der Karte antippen.'}</p>`; return; }
  if (r.error) { body.innerHTML = head + `<p>${ERR[r.error]}</p>`; return; }
  body.innerHTML = head + `${pickStart ? '<p>Tippe auf der Karte auf deinen Startpunkt.</p>' : ''}<p><b>${Math.max(1, Math.round(nav.left / O.SPEED[mode]))} Min.</b> · ${fmtM(nav.left)} · Ankunft ${new Date(Date.now() + nav.left / O.SPEED[mode] * 6e4).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' })}</p>${nav.alt ? `<button class="btn" data-act="alt">Andere Route: ${nav.alt.min} Min., ${fmtM(nav.alt.dist)}</button>` : ''}<ol class="steps">${r.steps.map((s, i) => `<li class="${nav.live && i === nav.step ? 'now' : ''}"><span>${esc(s.t)}</span><span class="mute">${s.d ? fmtM(s.d) : ''}</span></li>`).join('')}</ol><p class="mute">Achte auf Baustellen und Absperrungen, die kennt die App nicht.</p>`;
}
let legs = [];
function viewTour() {
  const ok = legs.filter(l => l.r), sum = ok.reduce((a, l) => a + l.r.dist, 0);
  body.innerHTML = `<button class="back" data-go="favs">‹ Favoriten</button><h1>Food-Tour</h1><p><b>${ok.length} Stopps</b> · ${fmtM(sum)} · ${ok.reduce((a, l) => a + l.r.min, 0)} Min. zu Fuss ${pos ? 'ab deinem Standort' : 'ab der Kartenmitte'}</p>${legs.map((l, i) => l.r ? `<button class="row" data-poi="${esc(l.p.id)}"><span class="r">${l.r.min} Min.</span><b>${i + 1}. ${esc(l.p.n)}</b>${statusHtml(l.p)}</button>` : `<p>${esc(l.p.n)}: ${ERR[l.error]}</p>`).join('')}`;
}

// ---------- Regenradar ----------
let radarT = 0;
async function toggleRadar(on) {
  clearInterval(radarT); $('#radar').hidden = !on; if (map.getLayer('radar')) { map.removeLayer('radar'); map.removeSource('radar'); }
  if (!on) return; if (noMap) return toast('Dieser Browser kann die Karte nicht zeichnen.'); if (!navigator.onLine) { $('#radar').hidden = true; return toast('Das Regenradar braucht Internet.'); }
  const W = 12.7, E = 14.1, S = 52.2, N = 52.85, m = (x, y) => [x * 111319.490793, Math.log(Math.tan((90 + y) * Math.PI / 360)) * 6378137], [a, b] = m(W, S), [c, d] = m(E, N);
  try {
    const r = await fetch(`https://maps.dwd.de/geoserver/dwd/wms?service=WMS&version=1.1.1&request=GetMap&layers=dwd:Niederschlagsradar&styles=&srs=EPSG:3857&bbox=${[a, b, c, d]}&width=700&height=${Math.round(700 * (d - b) / (c - a))}&format=image/png&transparent=true&t=${Math.floor(Date.now() / 3e5)}`, { signal: AbortSignal.timeout(20000) }), bl = await r.blob(); if (!r.ok || !bl.type.startsWith('image')) throw 0;
    map.addSource('radar', { type: 'image', url: await new Promise(ok => { const f = new FileReader(); f.onload = () => ok(f.result); f.readAsDataURL(bl); }), coordinates: [[W, N], [E, N], [E, S], [W, S]] }); map.addLayer({ id: 'radar', type: 'raster', source: 'radar', paint: { 'raster-opacity': .55 } }, 'route-g');
    go('list', 'low'); follow = false; map.easeTo({ center: [13.4, 52.52], zoom: 10.6, pitch: 0 }); $('#radar').textContent = `Regenradar ${new Date().toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' })} · DWD · ausblenden`;
    radarT = setTimeout(() => { toggleRadar(false); toast('Das Regenradar ist nicht mehr aktuell und wurde ausgeblendet.'); }, 15 * 6e4);
  } catch { $('#radar').hidden = true; toast('Das Regenradar lädt gerade nicht. Versuch es später nochmals.'); }
}
$('#radar').onclick = () => toggleRadar(false);

// ---------- Stimme ----------
let voice = false, said = '', lock = null;
function speak(t, id = t) { if (!voice || !('speechSynthesis' in window) || id === said) return; said = id; const u = new SpeechSynthesisUtterance(t); u.lang = 'de-DE'; speechSynthesis.cancel(); speechSynthesis.speak(u); }

// ---------- Standort ----------
function gpsOff() { if (watch !== null) navigator.geolocation.clearWatch(watch); watch = null; pos = null; follow = false; if (nav) nav.live = false; $('#gps').classList.remove('on'); drawMarks(); render(); toast('Standort ist aus.'); }
function locate() {
  if (!navigator.geolocation) return toast('Dieses Gerät gibt keinen Standort weiter.');
  follow = true; if (pos) return map.easeTo({ center: pos.p, zoom: Math.max(map.getZoom(), 16) });
  if (watch !== null) return;
  watch = navigator.geolocation.watchPosition(g => {
    const first = !pos; pos = { p: [g.coords.longitude, g.coords.latitude], acc: g.coords.accuracy };
    $('#gps').classList.add('on'); drawMarks();
    if (nav && !nav.r && !pickStart) { nav.from = pos.p; nav.live = true; calc(true); render(); } else if (nav?.live) { progress(); if (view === 'nav') render(); }
    if (follow && (first || nav?.live)) map.easeTo({ center: pos.p, zoom: Math.max(map.getZoom(), first ? 15 : 16) });
    if (first && view === 'list') render();
  }, e => { navigator.geolocation.clearWatch(watch); watch = null; toast(e.code === 1 ? 'Standort ist gesperrt. Erlaub ihn in den Browser-Einstellungen für diese Seite.' : 'Standort nicht gefunden. Geh ans Fenster oder nach draussen und versuch es nochmals.'); }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 60000 });
}

// ---------- Stadtteile laden ----------
async function loadRemote() {
  try { const r = await fetch('data/index.json', { cache: 'no-store', signal: AbortSignal.timeout(10000) }); remote = r.ok ? await r.json() : null; } catch { remote = null; }
}
async function download(area, quiet) {
  if (busy) return quiet || toast('Es lädt schon ein Stadtteil. Warte kurz.');
  if (!navigator.onLine) return toast('Zum Laden brauchst du Internet.');
  busy = { id: area.id, t: 'Verbindung wird aufgebaut', f: .05 }; render();
  const say = (t, f = busy.f) => { busy.t = t; busy.f = f; if (view === 'areas') render(); };
  try {
    await loadRemote(); if (!remote?.[area.id]) throw new Error('server');
    say('Karte wird geladen', .3);
    const r = await fetch(`data/${area.id}.json.gz?d=${encodeURIComponent(remote[area.id].date)}`); if (!r.ok) throw new Error('server');
    let blob = await r.blob(); say('Karte wird gespeichert', .85); const pack = await O.gunzipJson(blob);
    if (!pack.roads?.length) throw new Error('leer');
    blob = await O.gzip(JSON.stringify(pack));
    await put('packs', area.id, { date: pack.date, blob, n: pack.pois.length, hash: remote[area.id].hash });
    navigator.storage?.persist?.(); busy = null; if (quiet) return true; await loadPacks(); render();
    toast(`${area.name} ist jetzt offline verfügbar.`);
  } catch (e) {
    busy = null; render(); if (quiet) return false;
    toast(e.name === 'QuotaExceededError' ? 'Nicht genug Speicher frei. Lösch einen Stadtteil oder mach Platz auf dem Handy.' : e.message === 'offline' ? 'Die Verbindung ist abgebrochen. Versuch es nochmals.' : 'Das Laden hat nicht geklappt, der Server antwortet nicht. Versuch es in ein paar Minuten nochmals.');
  }
}
// Aktualisiert geladene Stadtteile von selbst: im WLAN immer, über Mobilfunk nur mit Hinweis
const fresher = (r, p) => r.date > p.date || (r.date === p.date && r.hash !== p.hash);
let syncing = false, lastSync = 0, told = false;
async function autoSync() {
  if (syncing || busy || !navigator.onLine || document.hidden || Date.now() - lastSync < 30 * 6e4 || !Object.keys(packs).length) return; syncing = true;
  try {
    await loadRemote(); if (!remote) return; lastSync = Date.now(); const c = navigator.connection, mobile = c && (c.type === 'cellular' || c.saveData); let n = 0;
    for (const a of O.AREAS) {
      const p = packs[a.id], r = remote[a.id]; if (!p || !r || !fresher(r, p)) continue;
      if (p.hash && p.hash === r.hash) { await put('packs', a.id, { ...(await get('packs', a.id)), date: r.date }); p.date = r.date; continue; } // nichts geändert, nichts laden
      if (mobile) { if (!told) toast('Neue Karten verfügbar. Die App lädt sie im nächsten WLAN.'); told = true; return; }
      if (nav) { lastSync = 0; return; } // nicht mitten in einer Route
      if (await download(a, true)) n++;
    }
    await put('user', 'sync', Date.now()); syncAt = Date.now();
    if (n && !nav) { await loadPacks(); if (!['cards', 'diary', 'live'].includes(view)) render(); toast(n === 1 ? 'Ein Stadtteil wurde aktualisiert.' : `${n} Stadtteile wurden aktualisiert.`); }
  } catch { /* nächster Versuch später */ } finally { syncing = false; }
}
let syncAt = 0;
async function loadPacks() {
  packs = {}; const all = [];
  for (const a of O.AREAS) { const r = await get('packs', a.id); if (!r) continue; try { all.push(await O.gunzipJson(r.blob)); packs[a.id] = { hash: r.hash, date: r.date, bytes: r.blob.size, n: r.n }; } catch { /* beschädigt: wird als nicht geladen gezeigt */ } }
  data = O.mergePacks(all); streets = O.streetIndex(data.roads); graphs = {}; shownKey = '\0'; await loaded; drawBase(); chips();
  if (!noMap && all.length) { const t = setTimeout(() => toast('Die Karte wird gezeichnet …'), 1500); map.once('idle', () => clearTimeout(t)); }
}
let free = null;
async function viewAreas() {
  const draw = () => {
    const total = Object.values(packs).reduce((a, p) => a + p.bytes, 0);
    body.innerHTML = `<h1>Offline-Karten</h1><p class="mute">${total ? fmtB(total) + ' belegt' : 'Noch nichts geladen'}${free ? ' · ' + fmtB(free) + ' für die App verfügbar' : ''}${syncAt ? '<br>Zuletzt abgeglichen: ' + new Date(syncAt).toLocaleString('de-CH', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : ''}</p><p class="mute">Im WLAN hält die App geladene Stadtteile selbst aktuell. Lade nur, was du brauchst, dann startet sie schneller.</p>${O.AREAS.map(a => {
      const p = packs[a.id], r = remote?.[a.id], neu = p && r && r.hash !== p.hash;
      return `<div class="area"><b>${a.name}</b><br><span class="mute">${p ? `${p.n} Orte · ${fmtB(p.bytes)} · Stand ${fmtD(p.date)}` : r ? `${fmtB(r.bytes)} zum Laden` : 'Grösse steht nach dem Laden hier'}</span>${busy?.id === a.id ? `<div class="bar"><i style="width:${busy.f * 100}%"></i></div><p>${esc(busy.t)} …</p>` : `<div class="btns"><button class="btn ${p && !neu ? '' : 'main'}" data-load="${a.id}" ${busy ? 'disabled' : ''}>${p ? (neu ? 'Neue Daten laden' : 'Aktualisieren') : 'Laden'}</button>${p ? `<button class="btn red" data-del="${a.id}">Löschen</button>` : ''}</div>`}</div>`;
    }).join('')}<h2>Datenschutz</h2><p>Dein Standort bleibt auf diesem Handy. Die App sendet ihn nirgendwohin und kennt weder Konto noch Werbung noch Statistik. Favoriten, Notizen, Tagebuch mit Fotos, Autostandort und Sammelkarten liegen nur im Speicher dieses Browsers.</p><p class="mute">Wer dein entsperrtes Handy in der Hand hat, kann sie sehen. Wetter und Verkehr fragt die App immer für ganz Berlin ab, bei Bus und Bahn nur die Haltestellen, die du eintippst. Diese Dienste und GitHub sehen wie jede Website deine IP-Adresse.</p><div class="btns"><button class="btn red" data-act="wipe">Meine Daten löschen</button></div><p class="mute">Karten und Lokale: © OpenStreetMap-Mitwirkende, Lizenz ODbL.</p>`;
  };
  draw(); const e = await navigator.storage?.estimate?.(); if (e && view === 'areas') { const f = e.quota - e.usage; if (f !== free) { free = f; const t = body.scrollTop; draw(); body.scrollTop = t; } }
}

// ---------- Bedienung ----------
let lastMode = '';
function chips() {
  const count = {}; data.pois.forEach(p => p.cu?.forEach(c => count[c] = (count[c] || 0) + 1));
  const cs = Object.keys(count).filter(c => count[c] > 1 || O.CUISINES[c]).sort((a, b) => O.cuisineName(a).localeCompare(O.cuisineName(b), 'de'));
  const chip = (k, v, n, on) => `<button class="chip" data-f="${k}" data-v="${v}" aria-pressed="${on}">${n}</button>`;
  const left = flt.mode === lastMode ? $('#chips').scrollLeft : 0; lastMode = flt.mode;
  $('#cats').innerHTML = [['', 'essen', 'Essen'], ['machen', 'machen', 'Machen'], ['kaufen', 'kaufen', 'Einkaufen']].map(([m, i, t]) => `<button class="chip" data-area="${m}" aria-pressed="${flt.mode === m}">${K.icon(i)}${t}</button>`).join('') + `<button class="chip" data-act="favs">${K.icon('stern')}Favoriten</button>`;
  $('#chips').innerHTML = chip('open', '', 'Jetzt offen', flt.open) + `<select class="chip ${flt.max ? 'on' : ''}" id="max" aria-label="Budget pro Person">${[[0, 'Budget'], ...(flt.mode ? [[-1, 'Gratis'], [15, 'Bis 15 €'], [25, 'Bis 25 €'], [40, 'Bis 40 €']] : [[10, 'Bis 10 €'], [15, 'Bis 15 €'], [20, 'Bis 20 €'], [30, 'Bis 30 €'], [50, 'Bis 50 €']])].map(([v, t]) => `<option value="${v}" ${v === flt.max ? 'selected' : ''}>${t}</option>`).join('')}</select>` + (flt.mode ? (flt.mode === 'machen' ? chip('tip', '', 'Tipps', flt.tip) : '') + Object.entries(O.GROUPS[flt.mode]).map(([v, [n]]) => chip('kind', v, n, flt.kind === v)).join('') : chip('ayce', '', 'All you can eat', flt.ayce) + `<select class="chip ${flt.cu ? 'on' : ''}" id="cu" aria-label="Küche"><option value="">Küche</option>${cs.map(c => `<option value="${esc(c)}" ${c === flt.cu ? 'selected' : ''}>${esc(O.cuisineName(c))} (${count[c]})</option>`).join('')}</select>` + [['restaurant', 'Restaurants'], ['fast_food', 'Imbiss'], ['cafe', 'Cafés'], ['bar', 'Bars']].map(([v, n]) => chip('kind', v, n, flt.kind === v)).join('') + chip('veg', '', 'Vegetarisch', flt.veg) + chip('vgn', '', 'Vegan', flt.vgn) + chip('out', '', 'Terrasse', flt.out));
  if (flt.mode === 'kaufen') $('#max').remove();
  $('#chips').scrollLeft = left;
  if ($('#max')) $('#max').onchange = e => { flt.max = +e.target.value; chips(); go('list'); };
  if ($('#cu')) $('#cu').onchange = e => { flt.cu = e.target.value; chips(); go('list'); };
}
$('#chips').onclick = e => {
  const b = e.target.closest('[data-f]'); if (!b) return; const k = b.dataset.f;
  if (k === 'kind') flt.kind = flt.kind === b.dataset.v ? '' : b.dataset.v; else flt[k] = !flt[k];
  chips(); go('list');
};
let qt; $('#q').oninput = () => { clearTimeout(qt); qt = setTimeout(() => { if ($('#q').value.length > 1 && (flt.kind || flt.mode || flt.tip || flt.ayce || flt.max)) setMode(''); go('list', $('#q').value ? 'high' : 'mid'); }, 180); };
$('#q').onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };
const findPoi = id => data.pois.find(p => p.id === id) || user.places[id]?.p || D.entries().find(e => e.p?.id === id)?.p;
function openPlace(p, v) { cur = p; nav = null; drawRoute([]); go(v, 'mid'); follow = false; map.easeTo({ center: [p.x, p.y], zoom: Math.max(map.getZoom(), 16), offset: [0, -innerHeight * .15] }); }
document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if (d.go) { lock?.release?.(); lock = null; if (d.go !== 'poi') cur = null; nav = null; pickStart = null; drawRoute([]); if (d.go === 'areas' && navigator.onLine) loadRemote().then(() => view === 'areas' && render()); return go(d.go, d.go === 'areas' ? 'high' : 'mid'); }
  if (d.visit) { D.open(d.visit); return go('diary', 'mid'); }
  if (d.poi) return openPlace(findPoi(d.poi), 'poi');
  if (d.park) return openPlace(data.parks.find(p => p.id === d.park), 'parkOne');
  if (d.street) { const s = O.search($('#q').value, data.pois, streets).streets[d.street]; follow = false; sheet('low'); return map.easeTo({ center: s.p, zoom: 16.5 }); }
  if (d.area !== undefined) { $('#q').value = ''; setMode(d.area); return go('list'); }
  if (d.plan) { nav.pick = +d.plan; const x = nav.plans[nav.pick]; nav.r = x.r; nav.park = x.p; nav.walk = x.min; nav.to = [x.p.x, x.p.y]; nav.step = 0; nav.left = x.r.dist; nav.at = Date.now(); drawRoute([x.r.coords]); fitTo(x.r.coords); return render(); }
  if (d.mode) { nav.mode = d.mode; if (nav.from) calc(true); return render(); }
  if (d.load) return download(O.AREAS.find(a => a.id === d.load));
  if (d.del) { if (confirm('Diesen Stadtteil vom Handy löschen? Favoriten und Notizen bleiben.')) del('packs', d.del).then(loadPacks).then(render); return; }
  ({
    route: () => startRoute([cur.x, cur.y], cur.n || parkTitle(cur)),
    fav: () => { user.places[cur.id] = { ...place(cur.id), fav: !place(cur.id).fav, p: cur }; saveUser(); render(); },
    parken: nearParking,
    visit: () => { D.start(cur); go('diary', 'mid'); $('#diary').scrollTop = 0; },
    favs: () => go('favs', 'mid'),
    wipe: async () => { if (!confirm('Favoriten, Notizen, Tagebuch, Autostandort und alle Sammelkarten endgültig löschen? Die Karten von Berlin bleiben.')) return; await clear('user'); await clear('cards'); await clear('food'); D.reset(); user = { places: {}, car: null }; C.reset(); shownKey = '\0'; render(); toast('Alles Persönliche ist gelöscht.'); },
    pick: () => { pickStart = true; sheet('low'); toast('Tippe auf der Karte auf deinen Startpunkt.'); render(); },
    drive: () => startDrive(cur),
    walk: () => { const p = nav.poi, at = nav.park; nav = null; startRoute([p.x, p.y], p.n); if (!pos) { nav.from = [at.x, at.y]; calc(true); render(); } },
    voice: () => { voice = !voice; said = ''; if (voice) speak('Die Stimme ist an.'); else window.speechSynthesis?.cancel(); render(); },
    alt: () => { const a = nav.r; nav.r = nav.alt; nav.alt = a; nav.step = 0; nav.left = nav.r.dist; nav.at = Date.now(); drawRoute([nav.r.coords]); fitTo(nav.r.coords); progress(); render(); },
    navEnd: () => { lock?.release?.(); lock = null; window.speechSynthesis?.cancel(); nav = null; pickStart = null; drawRoute([]); go(cur ? (cur.k === 'parken' || cur.k === 'laden' ? 'parkOne' : 'poi') : 'list', 'mid'); },
    carHere: () => { const p = pos ? pos.p : map.getCenter().toArray(); user.car = { p, at: Date.now() }; saveUser(); render(); toast(pos ? 'Parkplatz an deinem Standort gespeichert.' : 'Parkplatz in der Kartenmitte gespeichert, weil dein Standort noch nicht bekannt ist.'); },
    carOff: () => { user.car = null; saveUser(); render(); },
    toCar: () => { cur = null; startRoute(user.car.p, 'Mein Auto'); },
    tour: () => { legs = O.tour(graph('fuss'), here(), Object.values(user.places).filter(u => u.fav).map(u => u.p)); const ok = legs.filter(l => l.r).map(l => l.r.coords); go('tour', 'mid'); drawRoute(ok); if (ok.length) fitTo(ok.flat()); },
  })[d.act]?.();
});
$('#gps').onclick = () => pos && follow && !nav ? gpsOff() : locate();
map.on('error', e => toast('Die Karte meldet einen Fehler: ' + (e.error?.message || 'unbekannt').slice(0, 90)));
map.on('dragstart', () => { follow = false; });
map.on('moveend', () => { if (!pos && (view === 'list' || view === 'park')) render(); });
map.on('click', e => {
  if (pickStart) { pickStart = null; nav.from = e.lngLat.toArray(); nav.live = false; calc(true); return go('nav', 'mid'); }
  const r = 14, box = [[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]];
  const hit = layer => map.queryRenderedFeatures(box, { layers: [layer] }).map(f => ({ f, d: map.project(f.geometry.coordinates).dist(e.point) })).sort((a, b) => a.d - b.d)[0]?.f.properties.id;
  if (view === 'park') { const id = hit('parks'); if (id) return openPlace(data.parks.find(p => p.id === id), 'parkOne'); }
  const seen = map.queryRenderedFeatures([[e.point.x - 4, e.point.y - 4], [e.point.x + 4, e.point.y + 4]], { layers: ['pins', 'stops', 'land'] })[0];
  if (seen?.layer.id === 'stops') { L.openStop(seen.properties.n); return go('live', 'mid'); }
  if (seen?.layer.id === 'land') { const n = O.norm(seen.properties.n), p = data.pois.filter(p => p.g === 'machen' && O.norm(p.n).includes(n))[0]; return p ? openPlace(p, 'poi') : (cur = { id: 'land_' + n, n: seen.properties.n, k: 'attraction', g: 'machen', x: seen.geometry.coordinates[0], y: seen.geometry.coordinates[1] }, go('poi', 'mid')); }
  const id = (seen?.layer.id === 'pins' && seen.properties.id) || hit('pois'); if (id) openPlace(findPoi(id), 'poi'); else if (view === 'list' && size !== 'low') sheet('low');
});
const net = () => { $('#net').textContent = navigator.onLine ? '' : 'Offline'; $('#net').className = navigator.onLine ? '' : 'off'; };
addEventListener('online', net); addEventListener('offline', net); net();

// ---------- Start ----------
if ('serviceWorker' in navigator) { const old = !!navigator.serviceWorker.controller; navigator.serviceWorker.addEventListener('controllerchange', () => old && toast('Neue Version geladen. Schliess die App und öffne sie wieder.')); }
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => toast('Offline-Modus nicht möglich. Öffne die Seite über https.'));
sheet('mid'); chips();
// ---------- Aussehen und Ebenen ----------
for (const b of document.querySelectorAll('[data-ic]')) b.insertAdjacentHTML('afterbegin', K.icon(b.dataset.ic));
function applyLook(move) {
  const n = night(); document.body.classList.toggle('dark', n); document.querySelector('meta[name=theme-color]').content = n ? '#10142a' : '#ffffff';
  if (!noMap) {
    for (const [l, k, v] of K.paints(K.PAL[n ? 'nacht' : 'tag'])) map.setPaintProperty(l, k, v); map.setLayoutProperty('land', 'icon-image', ['concat', 'w-', ['get', 'i'], n ? '-nacht' : '-tag']);
    const vis = (l, on) => map.setLayoutProperty(l, 'visibility', on ? 'visible' : 'none'); vis('haus3', look.d3); vis('haus', !look.d3); for (const l of ['bahn', 'bahn-c', 'stops']) vis(l, look.bahn);
    if (look.d3) { map.touchZoomRotate.enableRotation(); map.touchPitch.enable(); } else { map.touchZoomRotate.disableRotation(); map.touchPitch.disable(); }
    if (move) map.easeTo({ pitch: look.d3 ? 58 : 0, bearing: look.d3 ? -18 : 0, zoom: look.d3 ? Math.max(15.4, map.getZoom()) : map.getZoom(), duration: 900 });
  }
  $('#menu').innerHTML = `<h2>Karte</h2><div class="seg" role="group" aria-label="Farben">${[['auto', 'Automatisch'], ['tag', 'Tag'], ['nacht', 'Nacht']].map(([v, t]) => `<button data-look="${v}" aria-pressed="${look.theme === v}">${t}</button>`).join('')}</div>${[['d3', 'Gebäude in 3D'], ['bahn', 'U- und S-Bahn-Linien'], ['radar', 'Regenradar']].map(([k, t]) => `<button class="sw" data-sw="${k}" role="switch" aria-checked="${k === 'radar' ? !$('#radar').hidden : look[k]}">${t}<i></i></button>`).join('')}`;
}
$('#layers').onclick = () => { const m = $('#menu'); m.hidden = !m.hidden; if (!m.hidden) applyLook(); };
$('#menu').onclick = e => {
  const b = e.target.closest('button'); if (!b) return; if (b.dataset.look) look.theme = b.dataset.look; const k = b.dataset.sw;
  if (k === 'radar') { $('#menu').hidden = true; return toggleRadar($('#radar').hidden); } if (k) look[k] = !look[k]; put('user', 'look', look); applyLook(k === 'd3'); if (k === 'd3' && look.d3) toast('Mit zwei Fingern drehst und kippst du die Karte.');
};
map.on('movestart', () => { $('#menu').hidden = true; }); sys.addEventListener('change', () => applyLook());
// Würfel: zufälliger Ort, passend zu Bereich, Budget und Filtern
$('#dice').onclick = () => {
  const h = here(), l = filtered().l.filter(p => O.meters(h, [p.x, p.y]) < 2500).sort(() => Math.random() - .5).slice(0, 150), open = l.filter(isOpen), pool = open.length ? open : l; if (!pool.length) return toast('Hier in der Nähe passt nichts. Nimm einen Filter weg.');
  openPlace(pool[Math.floor(Math.random() * pool.length)], 'poi'); toast(open.length ? 'Wie wäre es damit? Hat gerade offen.' : 'Wie wäre es damit? Schau zuerst, wann es öffnet.');
};
try { look = { ...look, ...(await get('user', 'look')) }; } catch { /* Standard bleibt */ }
await loaded; applyLook(look.d3);
try { user = { places: {}, car: null, ...(await get('user', 'main')) }; } catch { toast('Der Browser erlaubt kein Speichern. Im Privatmodus geht die App nicht offline.'); }
D.setup({
  toast, pois: () => data.pois, pos: () => pos && pos.p, openPoi: p => openPlace(p, 'poi'),
  changed: () => { shownKey = '\0'; visitedIds = D.visited(); drawPois(filtered().l); },
  showMap: at => { go('foodmap', 'low'); follow = false; const l = at ? [at] : D.mapItems().map(i => i.at); if (l.length === 1) map.easeTo({ center: l[0], zoom: 16 }); else if (l.length) fitTo(l, 210); },
  newCard: async (b, preset) => { await C.fromPhoto(b, preset); go('cards', 'mid'); $('#cards').scrollTop = 0; },
  share: async (b, n) => { C.shareFile(new File([await toJpeg(b)], n, { type: 'image/jpeg' }), 'Foto gespeichert.'); },
  backup: async pw => { toast('Sicherung wird erstellt …'); try { const b = await B.make(pw); await C.shareFile(new File([b], `berlin-tagebuch-${new Date().toISOString().slice(0, 10)}${pw ? '-geschuetzt' : ''}.bin`, { type: 'application/octet-stream' }), 'Sicherung gespeichert.'); } catch { toast('Die Sicherung hat nicht geklappt.'); } },
  restore: async (f, pw) => { try { const n = await B.load(f, pw); user = { places: {}, car: null, ...(await get('user', 'main')) }; D.reset(); C.reset(); await D.load(); shownKey = '\0'; render(); toast(n ? `Sicherung geladen: ${n} Einträge übernommen.` : 'Alles aus der Sicherung ist schon da.'); } catch (e) { toast({ passwort: 'Diese Sicherung ist geschützt. Gib zuerst das Passwort ein.', falsch: 'Das Passwort stimmt nicht.' }[e.message] || 'Diese Datei ist keine gültige Sicherung.'); } },
});
async function toJpeg(b) { const i = await createImageBitmap(b), c = Object.assign(document.createElement('canvas'), { width: i.width, height: i.height }); c.getContext('2d').drawImage(i, 0, 0); return C.blobOf(c, 'image/jpeg', .9); }
await D.load().catch(() => {}); await loadPacks(); if (Object.keys(packs).length) sheet('low'); render();
if (noMap) toast('Dieser Browser kann die Karte nicht zeichnen. Suche und Wegbeschreibung gehen trotzdem. Am besten Chrome aktualisieren.');
import('./opening_hours.js').then(m => { OH = m.default; if (['list', 'poi', 'favs'].includes(view) && document.activeElement?.id !== 'note') render(); });
syncAt = await get('user', 'sync') || 0;
L.setup({ radar: () => toggleRadar(true) });
$('#wx').onclick = () => { cur = null; go('live', 'mid'); $('#live').scrollTop = 0; };
setTimeout(autoSync, 4000); addEventListener('online', () => setTimeout(autoSync, 3000)); document.addEventListener('visibilitychange', autoSync); navigator.connection?.addEventListener?.('change', () => { lastSync = 0; autoSync(); }); setInterval(autoSync, 10 * 6e4);

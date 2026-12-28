// Food-Tagebuch: Besuche mit Fotos, Bewertungen und Erinnerungen. Alles bleibt auf dem Gerät.
import { all, put, del } from './db.js';
import { readPhoto, blobOf } from './cards.js';
import { AREAS, norm, cuisineName, meters } from './osm.js';
const $ = s => document.querySelector(s), box = $('#diary');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
export const PARTS = { geschmack: 'Geschmack', service: 'Service', ambiente: 'Ambiente', preis: 'Preis-Leistung' };
let list = [], ready = null, api = null, mode = 'feed', cur = null, dirty = false, urls = [];
const f0 = () => ({ q: '', lokal: '', monat: '', teil: '', kueche: '', lieb: false }); let flt = f0();

export const setup = a => { api = a; };
export const load = () => ready || (ready = all('food').then(l => { list = l; sortList(); }));
const sortList = () => list.sort((a, b) => b.tag.localeCompare(a.tag) || b.at - a.at);
export const entries = () => list;
export const reset = () => { list = []; ready = null; cur = null; mode = 'feed'; };
export const visited = () => new Set(list.filter(e => e.p).map(e => e.p.id));
const url = b => { const u = URL.createObjectURL(b); urls.push(u); return u; };
const freeUrls = () => { urls.forEach(u => URL.revokeObjectURL(u)); urls = []; };
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const day = t => new Date(t + 'T12:00').toLocaleDateString('de-CH', { weekday: 'long', day: 'numeric', month: 'long' });
const month = t => new Date(t.slice(0, 7) + '-15').toLocaleDateString('de-CH', { month: 'long', year: 'numeric' });
const euro = n => n.toLocaleString('de-CH', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }) + ' €';
const point = e => e.p ? [e.p.x, e.p.y] : e.pos;
export function district(pt) { const a = pt && AREAS.find(({ bbox: [s, w, n, o] }) => pt[1] >= s && pt[1] <= n && pt[0] >= w && pt[0] <= o); return a ? a.name : ''; }
export function score(e) { const v = Object.keys(PARTS).map(k => e.r?.[k]).filter(Boolean); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0; }
const scoreText = e => { const s = score(e); return s ? `★ ${s.toFixed(1).replace('.', ',')}` : ''; };

// Vorschläge kommen aus der Küche des Lokals und aus früheren Einträgen, nicht aus dem Bild
const TYPICAL = { german: 'Eisbein,Schnitzel,Königsberger Klopse,Buletten,Currywurst,Kartoffelsuppe', regional: 'Eisbein,Schnitzel,Buletten', kebab: 'Döner,Dürüm,Gemüse-Kebap,Lahmacun', turkish: 'Döner,Lahmacun,Adana Kebap,Pide', italian: 'Pizza Margherita,Spaghetti Carbonara,Lasagne,Tiramisu', pizza: 'Pizza Margherita,Pizza Salami', sushi: 'Sushi-Platte,Lachs-Nigiri,California Roll,Maki', japanese: 'Ramen,Sushi-Platte,Gyoza', vietnamese: 'Pho Bo,Bun Bo Nam Bo,Sommerrollen', chinese: 'Gebratene Nudeln,Peking-Ente,Dumplings', thai: 'Pad Thai,Grünes Curry', korean: 'Bibimbap,Bulgogi', indian: 'Butter Chicken,Palak Paneer,Naan', burger: 'Cheeseburger,Pommes', american: 'Burger,Spareribs', mexican: 'Tacos,Burrito', currywurst: 'Currywurst mit Pommes', coffee_shop: 'Cappuccino,Kuchen', cake: 'Käsekuchen', ice_cream: 'Eisbecher', arab: 'Falafel,Schawarma', lebanese: 'Hummus,Falafel', greek: 'Gyros,Moussaka', steak_house: 'Rumpsteak' };
function suggest(p) {
  const s = new Set(); list.filter(e => e.p && p && e.p.id === p.id && e.dish).forEach(e => s.add(e.dish));
  (p?.cu || []).forEach(c => (TYPICAL[c] || '').split(',').filter(Boolean).forEach(d => s.add(d)));
  if (p && !s.size && ['cafe', 'ice_cream'].includes(p.k)) TYPICAL[p.k === 'cafe' ? 'coffee_shop' : 'ice_cream'].split(',').forEach(d => s.add(d));
  return [...s].slice(0, 8);
}

function filtered() {
  const s = norm(flt.q);
  return list.filter(e => (!flt.lokal || e.p?.id === flt.lokal) && (!flt.monat || e.tag.startsWith(flt.monat)) && (!flt.teil || district(point(e)) === flt.teil) && (!flt.kueche || e.p?.cu?.includes(flt.kueche)) && (!flt.lieb || e.lieb) && (!s || norm([e.dish, e.p?.n, e.text].join(' ')).includes(s)));
}
const active = () => Object.entries(flt).some(([k, v]) => k !== 'q' && v);

function feedHtml() {
  freeUrls(); const l = filtered(); let m = '';
  return l.map((e, i) => {
    const h = month(e.tag), head = h !== m ? `<h2 class="month">${h}</h2>` : ''; m = h;
    return `${head}<button class="visit" data-d="open" data-v="${e.id}">${e.imgs.length ? `<img src="${url(e.imgs[0])}" alt="${esc(e.dish || 'Foto vom Essen')}" ${i > 1 ? 'loading="lazy"' : ''} decoding="async">` : '<span class="noimg"></span>'}<span class="cap"><b>${esc(e.dish || e.p?.n || 'Ohne Namen')}</b><span>${esc([e.dish && e.p?.n, day(e.tag)].filter(Boolean).join(', '))}</span></span><span class="badge">${[e.lieb && '♥', scoreText(e)].filter(Boolean).join(' ')}</span>${e.imgs.length > 1 ? `<span class="count">${e.imgs.length} Fotos</span>` : ''}</button>`;
  }).join('') || '<p>Kein Eintrag passt. Nimm einen Filter weg.</p>';
}
function viewFeed() {
  const opt = (k, label, vals) => `<select data-flt="${k}" aria-label="${label}"><option value="">${label}</option>${vals.map(([v, t]) => `<option value="${esc(v)}" ${flt[k] === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
  const uniq = a => [...new Map(a.filter(x => x && x[0]).map(x => [x[0], x])).values()], az = (a, b) => a[1].localeCompare(b[1], 'de');
  const places = new Set(list.filter(e => e.p).map(e => e.p.id)).size, sum = list.reduce((a, e) => a + (e.price || 0), 0);
  box.innerHTML = `<header><h1>Mein Berlin auf dem Teller</h1>${list.length ? `<p class="mute">${list.length} ${list.length === 1 ? 'Eintrag' : 'Einträge'}${places ? `, ${places} ${places === 1 ? 'Lokal' : 'Lokale'}` : ''}${sum ? `, ${euro(sum)}` : ''}</p>` : '<p>Fotografier dein Essen, schreib dazu, wo und wie es war, und blättere später darin wie in einem Reisetagebuch.</p>'}</header>
  <div class="btns"><button class="btn main" data-d="new">Neuer Eintrag</button>${list.some(point) ? '<button class="btn" data-d="map">Food-Karte</button>' : ''}</div>
  ${list.length ? `<input id="dq" type="search" placeholder="Gericht, Lokal oder Erinnerung" aria-label="Tagebuch durchsuchen" value="${esc(flt.q)}"><details ${active() ? 'open' : ''}><summary>Filtern</summary><div class="two">${opt('lokal', 'Alle Lokale', uniq(list.map(e => e.p && [e.p.id, e.p.n])).sort(az))}${opt('monat', 'Alle Monate', uniq(list.map(e => [e.tag.slice(0, 7), month(e.tag)])))}${opt('teil', 'Alle Stadtteile', uniq(list.map(e => { const d = district(point(e)); return d && [d, d]; })).sort(az))}${opt('kueche', 'Alle Küchen', uniq(list.flatMap(e => (e.p?.cu || []).map(c => [c, cuisineName(c)]))).sort(az))}</div><label class="opt"><input type="checkbox" id="dl" ${flt.lieb ? 'checked' : ''}> Nur Lieblingsgerichte</label></details><div id="feed">${feedHtml()}</div>` : ''}
  <h2>Sichern</h2><p class="mute">Die Sicherung enthält Tagebuch, Fotos, Favoriten und Sammelkarten in einer Datei. Du kannst sie selbst in Google Drive oder auf den Laptop legen. Mit Passwort kann sie sonst niemand lesen. Vergisst du es, ist die Datei verloren.</p><label class="f">Passwort (freiwillig)<input id="pw" type="password" autocomplete="off"></label><div class="btns"><button class="btn" data-d="backup">Sicherung erstellen</button><label class="btn file">Sicherung laden<input type="file" id="restore"></label></div>`;
  const re = () => { $('#feed').innerHTML = feedHtml(); reveal(); };
  if (list.length) { $('#dq').oninput = e => { flt.q = e.target.value; re(); }; $('#dl').onchange = e => { flt.lieb = e.target.checked; re(); }; box.querySelectorAll('[data-flt]').forEach(s => s.onchange = () => { flt[s.dataset.flt] = s.value; re(); }); reveal(); }
  $('#restore').onchange = async e => { const f = e.target.files[0]; if (!f) return; e.target.value = ''; await api.restore(f, $('#pw').value); };
}
// Bilder gleiten beim Scrollen herein
let io = null;
function reveal() { io?.disconnect(); io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { root: box, rootMargin: '0px 0px -6% 0px' }); box.querySelectorAll('.visit').forEach(v => io.observe(v)); }

function viewOne() {
  freeUrls(); const e = cur, pt = point(e), parts = Object.entries(PARTS).filter(([k]) => e.r?.[k]);
  box.innerHTML = `<button class="back" data-d="feed">‹ Tagebuch</button>${e.imgs.length ? `<div class="reel" tabindex="0" aria-label="Fotos">${e.imgs.map((b, i) => `<img src="${url(b)}" alt="${esc(e.dish || 'Essen')}, Foto ${i + 1}">`).join('')}</div>` : ''}${e.imgs.length > 1 ? `<p class="mute">${e.imgs.length} Fotos, zum Blättern wischen</p>` : ''}
  <h1>${e.lieb ? '<span class="heart">♥</span> ' : ''}${esc(e.dish || e.p?.n || 'Ohne Namen')}</h1><p class="mute">${esc([day(e.tag) + ' ' + e.tag.slice(0, 4), district(pt)].filter(Boolean).join(', '))}</p>${e.p ? `<p><button class="link" data-d="poi">${esc(e.p.n)}</button></p>` : ''}${e.price ? `<p>${euro(e.price)}</p>` : ''}
  ${parts.length ? `<div class="scores">${parts.map(([k, n]) => `<span>${n}</span><i style="--v:${e.r[k] * 20}%"></i><b>${e.r[k]}</b>`).join('')}</div>` : ''}${e.text ? `<p class="memo">${esc(e.text).replace(/\n/g, '<br>')}</p>` : ''}
  <div class="btns"><button class="btn main" data-d="edit">Bearbeiten</button>${e.imgs.length ? '<button class="btn" data-d="card">Sammelkarte machen</button><button class="btn" data-d="share">Foto teilen</button>' : ''}${pt ? '<button class="btn" data-d="mapone">Auf der Karte</button>' : ''}<button class="btn red" data-d="del">Löschen</button></div>`;
}

const starRow = (k, n) => `<div class="rate"><span id="l${k}">${n}</span><div class="stars" role="group" aria-labelledby="l${k}">${[1, 2, 3, 4, 5].map(i => `<button data-d="star" data-k="${k}" data-v="${i}" aria-label="${i} von 5" aria-pressed="${i <= (cur.r[k] || 0)}">★</button>`).join('')}</div></div>`;
function viewEdit() {
  freeUrls(); const e = cur, sug = suggest(e.p).filter(d => d !== e.dish);
  box.innerHTML = `<button class="back" data-d="cancel">‹ ${e.neu ? 'Verwerfen' : 'Zurück'}</button><h1>${e.neu ? 'Neuer Eintrag' : 'Eintrag bearbeiten'}</h1>
  <div class="extra">${e.imgs.map((b, i) => `<span><img src="${url(b)}" alt="Foto ${i + 1}"><button data-d="xdel" data-v="${i}" aria-label="Foto ${i + 1} entfernen">×</button></span>`).join('')}</div><div class="btns"><label class="btn main file">Foto machen<input type="file" accept="image/*" capture="environment" data-shot></label><label class="btn file">Aus Galerie<input type="file" accept="image/*" multiple data-shot></label></div>
  <label class="f">Lokal<input id="dp" value="${esc(e.p?.n)}" placeholder="Name suchen" autocomplete="off"></label><div id="dpl"></div>
  <form id="df"><label class="f">Gericht<input name="dish" value="${esc(e.dish)}" autocomplete="off"></label><div class="chips" id="dsug">${sug.map(d => `<button type="button" class="chip" data-d="dish" data-v="${esc(d)}">${esc(d)}</button>`).join('')}</div><div class="two"><label class="f">Preis in €<input name="price" inputmode="decimal" value="${e.price ? String(e.price).replace('.', ',') : ''}" autocomplete="off"></label><label class="f">Datum<input name="tag" type="date" value="${e.tag}" max="${today()}"></label></div><label class="f">Erinnerung<textarea name="text" placeholder="Mit wem warst du da? Was bleibt?">${esc(e.text)}</textarea></label></form>
  ${Object.entries(PARTS).map(([k, n]) => starRow(k, n)).join('')}<label class="opt"><input type="checkbox" id="dlieb" ${e.lieb ? 'checked' : ''}> Lieblingsgericht</label><div class="btns end"><button class="btn main" data-d="save">Speichern</button></div>`;
  $('#df').onsubmit = ev => ev.preventDefault(); $('#df').oninput = keep; $('#dlieb').onchange = ev => { cur.lieb = ev.target.checked; dirty = true; };
  const dp = $('#dp'), hits = () => {
    const s = norm(dp.value), at = api.pos() || (e.p && [e.p.x, e.p.y]); if (e.p && dp.value === e.p.n) return $('#dpl').innerHTML = '';
    let l = api.pois(); if (s) l = l.filter(p => norm(p.n).includes(s)); else if (!at) l = [];
    if (at) l = l.map(p => [meters(at, [p.x, p.y]), p]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
    $('#dpl').innerHTML = l.slice(0, 5).map(p => `<button class="row" data-d="pick" data-v="${esc(p.id)}"><b>${esc(p.n)}</b><span class="mute">${esc(p.adr || '')}</span></button>`).join('');
  };
  dp.oninput = () => { if (e.p && dp.value !== e.p.n) { e.p = null; dirty = true; } hits(); }; dp.onfocus = hits;
}
function keep() { const f = $('#df'); if (!f || !cur) return; dirty = true; cur.dish = f.dish.value.trim(); cur.text = f.text.value.trim(); cur.tag = f.tag.value || cur.tag; const n = parseFloat(f.price.value.replace(',', '.')); cur.price = n > 0 ? Math.round(n * 100) / 100 : 0; }

export function start(p) {
  if (cur?.neu && dirty && !confirm('Du hast einen angefangenen Eintrag. Verwerfen?')) { mode = 'edit'; return; }
  cur = { id: Date.now().toString(36), at: Date.now(), tag: today(), imgs: [], p: p || null, pos: null, dish: '', text: '', price: 0, r: {}, lieb: false, neu: true }; dirty = false; mode = 'edit';
}
async function save() {
  keep(); if (!cur.imgs.length && !cur.dish && !cur.p) return api.toast('Füg ein Foto, ein Gericht oder ein Lokal hinzu.');
  if (!cur.p && !cur.pos && api.pos()) cur.pos = api.pos();
  try {
    if (cur.imgs.length) cur.thumb = await thumb(cur.imgs[0]); else delete cur.thumb;
    const e = { ...cur, upd: Date.now() }; delete e.neu; delete e._p; await put('food', e.id, e); const i = list.findIndex(x => x.id === e.id); if (i < 0) list.push(e); else list[i] = e; sortList();
    navigator.storage?.persist?.(); cur = e; dirty = false; mode = 'one'; api.changed(); show(true); api.toast('Im Tagebuch gespeichert.');
  } catch { api.toast('Speichern hat nicht geklappt. Ist der Speicher voll?'); }
}
async function thumb(b) { const i = await createImageBitmap(b), s = Math.min(i.width, i.height), c = Object.assign(document.createElement('canvas'), { width: 160, height: 160 }); c.getContext('2d').drawImage(i, (i.width - s) / 2, (i.height - s) / 2, s, s, 0, 0, 160, 160); i.close?.(); return blobOf(c, 'image/webp', .8); }

// ein Eintrag pro Ort für die Food-Karte, das neueste Foto gewinnt
export function mapItems() { const m = new Map(); for (const e of filtered()) { const p = point(e); if (!p) continue; const k = e.p?.id || e.id, o = m.get(k); if (o) { o.n++; o.thumb ||= e.thumb; } else m.set(k, { id: e.id, at: p, n: 1, thumb: e.thumb, name: e.p?.n || e.dish || 'Essen' }); } return [...m.values()]; }
export const ofPlace = id => list.filter(e => e.p?.id === id);
export function open(id) { cur = list.find(e => e.id === id); mode = cur ? 'one' : 'feed'; }

let feedTop = 0;
export async function show(top) {
  box.hidden = false; await load(); if (box.hidden) return;
  const y = box.scrollTop; ({ feed: viewFeed, one: viewOne, edit: viewEdit })[mode](); box.scrollTop = top ? 0 : y;
}
export function hide() { box.hidden = true; }

box.addEventListener('click', async ev => {
  const b = ev.target.closest('[data-d]'); if (!b) return; const a = b.dataset.d, v = b.dataset.v;
  if (a === 'new') { start(); return show(true); }
  if (a === 'open') { feedTop = box.scrollTop; open(v); return show(true); }
  if (a === 'feed') { cur = null; mode = 'feed'; await show(); box.scrollTop = feedTop; return; }
  if (a === 'edit') { cur = { ...cur, imgs: [...cur.imgs], r: { ...cur.r } }; dirty = false; mode = 'edit'; return show(true); }
  if (a === 'cancel') { if (dirty && !confirm('Änderungen verwerfen?')) return; dirty = false; if (cur.neu) { cur = null; mode = 'feed'; } else open(cur.id); return show(true); }
  if (a === 'star') { const n = +v; cur.r[b.dataset.k] = cur.r[b.dataset.k] === n ? 0 : n; dirty = true; b.parentNode.querySelectorAll('button').forEach((x, i) => x.setAttribute('aria-pressed', i < cur.r[b.dataset.k])); return; }
  if (a === 'xdel') { keep(); cur.imgs.splice(+v, 1); return show(); }
  if (a === 'pick') { keep(); cur.p = api.pois().find(p => p.id === v); return show(); }
  if (a === 'dish') { $('#df').dish.value = v; keep(); return; }
  if (a === 'save') return save();
  if (a === 'del') { if (!confirm('Diesen Eintrag mit allen Fotos endgültig löschen?')) return; await del('food', cur.id); list = list.filter(e => e.id !== cur.id); cur = null; mode = 'feed'; api.changed(); return show(true); }
  if (a === 'poi') return api.openPoi(cur.p);
  if (a === 'map') return api.showMap(null); if (a === 'mapone') return api.showMap(point(cur));
  if (a === 'card') return api.newCard(cur.imgs[0], { name: cur.dish || cur.p?.n || '', marke: cur.p?.n || '', land: district(point(cur)), ml: cur.price ? euro(cur.price) : '', design: score(cur) ? scoreText(cur) + ' von 5' : '' });
  if (a === 'share') return api.share(cur.imgs[Math.round(($('.reel').scrollLeft / $('.reel').clientWidth) || 0)], (cur.dish || 'Essen').replace(/[^\p{L}\d]+/gu, '-') + '.jpg');
  if (a === 'backup') return api.backup($('#pw').value);
});
box.addEventListener('change', async ev => {
  if (!('shot' in (ev.target.dataset || {}))) return; const fs = [...ev.target.files], me = cur; ev.target.value = ''; keep(); let bad = false;
  for (const f of fs) try { me.imgs.push(await blobOf(await readPhoto(f, 1600), 'image/webp', .84)); } catch { bad = true; }
  if (bad) api.toast('Ein Bild liess sich nicht öffnen.'); if (me === cur && mode === 'edit') { keep(); show(); }
});

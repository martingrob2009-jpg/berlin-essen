// Dosen-Sammlung: Foto, Freistellen, Sammelkarte, Duplikate, Export. Läuft komplett auf dem Gerät.
import { all, put, del } from './db.js';
const $ = s => document.querySelector(s), box = $('#cards');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');

const BRANDS = ['Monster Energy', 'Red Bull', 'Rockstar', 'Relentless', 'Reign', 'Effect', 'Rhino\'s', 'Burn', 'Prime', 'Club-Mate', 'fritz-kola', 'Rivella', 'Coca-Cola'];
// Beschriftung je Kartenart: Dose oder Gericht aus dem Tagebuch
const LABEL = { dose: { marke: 'Marke', name: 'Sorte oder Name', land: 'Herkunftsland', ml: 'Dosengrösse', design: 'Design, z. B. Limited Edition' }, gericht: { marke: 'Lokal', name: 'Gericht', land: 'Stadtteil', ml: 'Preis', design: 'Bewertung' } };
const dish = c => c.art === 'gericht';
const SIZES = ['250 ml', '330 ml', '355 ml', '473 ml', '500 ml', '553 ml'];
const SHAPES = { hoch: ['Hohe Dose', .4], normal: ['Normale Dose', .56], foto: ['Ganzes Foto', .75] };
const LAYOUTS = { klassisch: 'Klassisch', voll: 'Vollbild', museum: 'Museum' };
const EFFECTS = { ohne: 'Ohne', holo: 'Holo', gold: 'Gold', sterne: 'Glitzer' };
const COLORS = { Schwarz: '#23262b', Weiss: '#dfe5ea', Silber: '#98a2ab', Rot: '#c92b2b', Orange: '#e2741d', Gelb: '#e3bd1c', Grün: '#4aa52b', Türkis: '#1ba79b', Blau: '#2b66cf', Violett: '#7b41bd', Pink: '#d9478f', Braun: '#7b5434' };

let cards = [], ready = null, mode = 'grid', cur = null, say = () => {}, q = '', art = '', brand = '', land = '', sort = 'neu', urls = [], dirty = false;
const load = () => ready || (ready = all('cards').then(l => { cards = l; }));

// ---------- Bild auswerten ----------
const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.round(w), height: Math.round(h) });
export const blobOf = (c, type = 'image/webp', q = .88) => new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('bild')), type, q));

// Neu zeichnen entfernt alle Zusatzdaten der Kamera, auch GPS-Koordinaten im Foto
export async function readPhoto(file, max = 1400) {
  const b = await createImageBitmap(file, { imageOrientation: 'from-image' }), f = Math.min(1, max / Math.max(b.width, b.height));
  const c = canvas(b.width * f, b.height * f); c.getContext('2d').drawImage(b, 0, 0, c.width, c.height); b.close?.(); return c;
}

// Dose im Foto suchen: Was unterscheidet sich vom Bildrand, und was davon hängt in der Mitte zusammen?
export function findCan(img, ratio) {
  if (ratio === SHAPES.foto[1]) return { cx: img.width / 2, cy: img.height / 2, h: Math.min(img.height, img.width / ratio), rot: 0, ok: true };
  const w = 96, h = Math.max(24, Math.round(w * img.height / img.width)), c = canvas(w, h), x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, w, h); const d = x.getImageData(0, 0, w, h).data, px = i => [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]];
  const m = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const ref = []; for (let k = -3; k <= 3; k++) { const r = Math.min(h - 1, Math.max(0, y + k)) * w; ref.push(px(r + 1), px(r + 4), px(r + w - 2), px(r + w - 5)); }
    for (let i = 0; i < w; i++) { const p = px(y * w + i); let best = 1e9; for (const r of ref) best = Math.min(best, Math.abs(p[0] - r[0]) + Math.abs(p[1] - r[1]) + Math.abs(p[2] - r[2])); m[y * w + i] = best > 66 ? 1 : 0; }
  }
  const seen = new Uint8Array(w * h); let top = null;
  for (let s = 0; s < w * h; s++) {
    if (!m[s] || seen[s]) continue; const st = [s]; seen[s] = 1; let n = 0, mid = 0, a = w, b = 0, e = h, f = 0;
    while (st.length) {
      const i = st.pop(), X = i % w, Y = (i / w) | 0; n++; if (Math.abs(X - w / 2) < w / 5) mid++;
      a = Math.min(a, X); b = Math.max(b, X); e = Math.min(e, Y); f = Math.max(f, Y);
      for (const j of [i - 1, i + 1, i - w, i + w, i - 2, i + 2, i - 2 * w, i + 2 * w]) if (j >= 0 && j < w * h && m[j] && !seen[j] && Math.abs(j % w - X) < 3) { seen[j] = 1; st.push(j); }
    }
    const score = mid * 2 + n; if (!top || score > top.score) top = { score, n, a, b: b + 1, e, f: f + 1 };
  }
  const k = img.width / w; let cx = img.width / 2, cy = img.height / 2, H = Math.min(img.height * .86, img.width * .86 / ratio), ok = false;
  if (top && top.n > w * h * .04 && top.b - top.a < w * .94 && (top.f - top.e) > h * .25) {
    cx = (top.a + top.b) / 2 * k; cy = (top.e + top.f) / 2 * k; H = Math.max((top.f - top.e) * k, (top.b - top.a) * k / ratio) * 1.01; ok = true;
  }
  return { cx, cy, h: H, rot: 0, ok };
}

export function canPath(x, w, h, shape) {
  x.beginPath();
  if (shape === 'foto') { x.roundRect(0, 0, w, h, w * .06); return; }
  const neck = w * (shape === 'hoch' ? .1 : .12), nh = w * .2, lip = w * .05;
  x.moveTo(neck, lip); x.quadraticCurveTo(w / 2, -lip * .4, w - neck, lip);
  x.bezierCurveTo(w - neck, nh * .5, w, nh * .55, w, nh * 1.1); x.lineTo(w, h - nh * .8);
  x.bezierCurveTo(w, h - nh * .3, w - neck, h - nh * .35, w - neck, h - lip);
  x.quadraticCurveTo(w / 2, h + lip * .4, neck, h - lip);
  x.bezierCurveTo(neck, h - nh * .35, 0, h - nh * .3, 0, h - nh * .8); x.lineTo(0, nh * 1.1);
  x.bezierCurveTo(0, nh * .55, neck, nh * .5, neck, lip); x.closePath();
}

export function cutOut(img, fit, shape) {
  const r = SHAPES[shape][1], h = 900, w = h * r, c = canvas(w, h), x = c.getContext('2d'), s = h / fit.h;
  canPath(x, w, h, shape); x.clip(); x.translate(w / 2, h / 2); x.rotate(fit.rot); x.scale(s, s); x.drawImage(img, -fit.cx, -fit.cy);
  return c;
}

function hsl(r, g, b) { r /= 255; g /= 255; b /= 255; const M = Math.max(r, g, b), m = Math.min(r, g, b), l = (M + m) / 2, D = M - m; let h = 0; if (D) h = M === r ? ((g - b) / D + 6) % 6 : M === g ? (b - r) / D + 2 : (r - g) / D + 4; return [h * 60, D ? D / (1 - Math.abs(2 * l - 1)) : 0, l]; }
const colorName = (r, g, b) => { const [h, s, l] = hsl(r, g, b); if (l < .15 || (l < .22 && s < .35)) return 'Schwarz'; if (s < .17) return l > .8 ? 'Weiss' : l > .34 ? 'Silber' : 'Schwarz'; if (l > .92) return 'Weiss'; if (h < 14 || h >= 345) return 'Rot'; if (h < 42) return l < .36 ? 'Braun' : 'Orange'; if (h < 68) return 'Gelb'; if (h < 160) return 'Grün'; if (h < 192) return 'Türkis'; if (h < 252) return 'Blau'; if (h < 292) return 'Violett'; return 'Pink'; };
export function analyse(cut) {
  const c = canvas(24, 48), x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(cut, 0, 0, 24, 48); const d = x.getImageData(0, 0, 24, 48).data, n = {};
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) { const k = colorName(d[i], d[i + 1], d[i + 2]); n[k] = (n[k] || 0) + 1; }
  const tot = Object.values(n).reduce((a, b) => a + b, 0) || 1, farben = Object.entries(n).sort((a, b) => b[1] - a[1]).filter(e => e[1] / tot > .07).slice(0, 3).map(e => e[0]);
  // grober Bild-Fingerabdruck fürs Erkennen doppelter Designs
  const g = canvas(8, 12), y = g.getContext('2d', { willReadFrequently: true }); y.drawImage(cut, 0, 0, 8, 12); const e = y.getImageData(0, 0, 8, 12).data, sig = [];
  for (let i = 0; i < e.length; i += 4) sig.push(e[i], e[i + 1], e[i + 2]);
  return { farben, sig };
}

// Vergleicht Fingerabdrücke ohne Helligkeit und mit etwas Spielraum beim Ausschnitt
export function photoDiff(a, b) {
  const flat = s => { const m = [0, 1, 2].map(c => { let t = 0; for (let i = c; i < s.length; i += 3) t += s[i]; return t / (s.length / 3); }); return s.map((v, i) => v - m[i % 3] * .5); };
  const A = flat(a), B = flat(b), W = 8, H = 12; let best = 1e9;
  for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) { let t = 0, n = 0; for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) for (let c = 0; c < 3; c++) { t += Math.abs(A[(y * W + x) * 3 + c] - B[((y + dy) * W + x + dx) * 3 + c]); n++; } best = Math.min(best, t / n); }
  return best;
}

export function findDuplicate(card, list) {
  if (dish(card)) return null; list = list.filter(c => !dish(c));
  for (const c of list) {
    if (c.id === card.id) continue;
    if (card.code && plain(c.code) === plain(card.code)) return [c, 'gleicher Strichcode'];
    if (norm(card.name) && norm(c.marke) === norm(card.marke) && norm(c.name) === norm(card.name) && (!card.ml || !c.ml || norm(c.ml) === norm(card.ml)) && (!norm(card.land) || !norm(c.land) || norm(c.land) === norm(card.land))) return [c, 'gleiche Marke und Sorte'];
  }
  for (const c of list) {
    if (c.id === card.id || !c.sig || !card.sig || c.form !== card.form || (card.code && c.code)) continue;
    if (photoDiff(card.sig, c.sig) < 30) return [c, 'das Foto sieht ähnlich aus'];
  }
  return null;
}

// ---------- Dosenliste ----------
// Liste echter Dosen mit Strichcode, liegt in der App und geht offline
let cat = null;
const catalog = async () => cat ||= await fetch('drinks.json').then(r => r.json()).then(j => j.items).catch(() => []);
// bekannte Monster-Sorten nach Dosenfarbe, als Vorschlag wenn kein Strichcode da ist
const TONES = { Schwarz: ['Original', 'Zero Sugar', 'Nitro Super Dry'], Grün: ['Original', 'Ultra Paradise', 'Aussie Lemonade'], Weiss: ['Ultra White'], Silber: ['Ultra White'], Rot: ['Ultra Red', 'Ultra Watermelon', 'Assault'], Violett: ['Ultra Violet'], Pink: ['Ultra Rosá', 'Ultra Strawberry Dreams', 'Pipeline Punch'], Blau: ['Mango Loco', 'Ultra Blue', 'Ultra Fiesta Mango'], Türkis: ['Pacific Punch', 'Ultra Blue'], Gelb: ['Ultra Gold', 'The Doctor'], Orange: ['Khaotic', 'Ultra Peachy Keen', 'Ultra Sunrise'] };
const isMonster = c => norm(c.marke).startsWith('monster');
const plain = s => String(s || '').replace(/^0+/, '');

// ---------- Strichcode ----------
const canScan = 'BarcodeDetector' in window;
async function scan(img) {
  if (!canScan) return null;
  const det = new BarcodeDetector({ formats: FORMATS });
  // gerade, gedreht und vergrössert versuchen, gebogene Dosen sind schwer zu lesen
  for (const t of [0, 1, 2]) try {
    let c = img; if (t === 1) { c = canvas(img.height, img.width); const x = c.getContext('2d'); x.translate(c.width, 0); x.rotate(Math.PI / 2); x.drawImage(img, 0, 0); }
    if (t === 2) { c = canvas(1400, 1400 * img.height / img.width); c.getContext('2d').drawImage(img, img.width * .2, img.height * .2, img.width * .6, img.height * .6, 0, 0, c.width, c.height); }
    const r = await det.detect(c); if (r[0]?.rawValue) return r[0].rawValue;
  } catch { return null; }
  return null;
}
const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];
// Live-Scanner: Kamera läuft, bis ein Code gelesen ist
async function liveScan() {
  let st; try { st = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 } }, audio: false }); } catch { return say('Die Kamera ist gesperrt. Erlaub sie in den Browser-Einstellungen für diese Seite.'); }
  const o = document.createElement('div'); o.className = 'scan'; o.innerHTML = '<video playsinline muted></video><p>Halt den Strichcode in den Rahmen</p><i></i><button class="btn">Abbrechen</button>'; document.body.append(o);
  const v = o.querySelector('video'); v.srcObject = st; await v.play().catch(() => {}); let on = true; const stop = () => { on = false; st.getTracks().forEach(t => t.stop()); o.remove(); document.removeEventListener('visibilitychange', stop); }; o.querySelector('button').onclick = stop; document.addEventListener('visibilitychange', stop);
  const det = new BarcodeDetector({ formats: FORMATS }); let last = '';
  while (on) { try { const r = await det.detect(v), c = r[0]?.rawValue; if (c && c === last) { stop(); navigator.vibrate?.(60); keepForm(); dirty = true; return useCode(c); } last = c || last; } catch { /* Bild noch nicht bereit */ } await new Promise(r => setTimeout(r, 160)); }
}
async function lookup(code) {
  const own = cards.find(c => c.code && plain(c.code) === plain(code)); if (own) return { marke: own.marke, name: own.name, ml: own.ml, land: own.land };
  const hit = (await catalog()).find(x => x[0] === plain(code)); if (hit) return { marke: hit[1], name: hit[2], ml: hit[3], land: hit[4] };
  if (!navigator.onLine) return null;
  try {
    const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=brands,product_name,product_name_de,quantity`, { signal: AbortSignal.timeout(12000), credentials: 'omit', referrerPolicy: 'no-referrer' });
    const p = (await r.json()).product; if (!p) return null;
    let marke = (p.brands || '').split(',')[0].trim(); const known = BRANDS.find(b => norm(marke) && (norm(b).startsWith(norm(marke)) || norm(marke).startsWith(norm(b)))); if (known) marke = known;
    let name = (p.product_name_de || p.product_name || '').trim(); const w = marke.split(' ')[0]; if (name.length > w.length + 2 && norm(name).startsWith(norm(marke))) name = name.replace(new RegExp('^' + marke.replace(/[^a-z0-9 ]/gi, '.') + '\\s*', 'i'), '') || name;
    return { marke, name, ml: (p.quantity || '').replace(/\bml\b/i, 'ml').trim() };
  } catch { return null; }
}

// ---------- Karte zeichnen ----------
const F = 'system-ui, Roboto, sans-serif';
function fitText(x, t, w, size, weight, min = 20) { do x.font = `${weight} ${size}px ${F}`; while (x.measureText(t).width > w && --size > min); let s = t; while (x.measureText(s).width > w && s.length > 2) s = s.slice(0, -2) + '…'; return s; }
const mix = (hex, to, a) => { const p = i => parseInt(hex.slice(i, i + 2), 16); return `rgb(${[1, 3, 5].map((i, k) => Math.round(p(i) * (1 - a) + to[k] * a)).join()})`; };
const accent = c => COLORS[c.farbe] || COLORS[c.farben?.[0]] || COLORS.Grün;

function foil(x, W, H, e, seed) {
  if (e === 'ohne') return; x.save();
  if (e === 'holo') {
    const g = x.createLinearGradient(0, 0, W, H); for (let i = 0; i <= 12; i++) g.addColorStop(i / 12, `hsla(${i * 75 % 360},95%,62%,.5)`);
    x.globalCompositeOperation = 'soft-light'; x.fillStyle = g; x.fillRect(0, 0, W, H); x.globalAlpha = .35; x.globalCompositeOperation = 'overlay'; x.fillRect(0, 0, W, H);
  } else if (e === 'gold') {
    const g = x.createLinearGradient(0, H, W, 0); ['#6b4a08', '#f7dc7a', '#a9780f', '#fff2b0', '#8f640c', '#f3d068'].forEach((c, i) => g.addColorStop(i / 5, c));
    x.globalCompositeOperation = 'overlay'; x.globalAlpha = .55; x.fillStyle = g; x.fillRect(0, 0, W, H);
  }
  let s = seed % 9973 + 7; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647;
  if (e !== 'gold') {
    x.globalCompositeOperation = 'screen'; x.globalAlpha = 1;
    for (let i = 0; i < (e === 'sterne' ? 170 : 40); i++) { const a = rnd() * W, b = rnd() * H, r = 1.5 + rnd() * (e === 'sterne' ? 9 : 5); x.fillStyle = `rgba(255,255,255,${.25 + rnd() * .6})`; x.beginPath(); for (let k = 0; k < 8; k++) { const R = k % 2 ? r * .22 : r, t = k * Math.PI / 4; x.lineTo(a + Math.cos(t) * R, b + Math.sin(t) * R); } x.fill(); }
  }
  x.restore();
}

export async function drawCard(card, cutBlob = card.cut, W = 750) {
  const H = W * 1.4, c = canvas(750, 1050), x = c.getContext('2d'), col = accent(card), img = cutBlob instanceof HTMLCanvasElement ? cutBlob : await createImageBitmap(cutBlob);
  const art = (bx, by, bw, bh) => { const s = Math.min(bw / img.width, bh / img.height), w = img.width * s, h = img.height * s; x.save(); x.shadowColor = '#0009'; x.shadowBlur = 34; x.shadowOffsetY = 16; x.drawImage(img, bx + (bw - w) / 2, by + (bh - h) / 2, w, h); x.restore(); };
  const no = '#' + String(card.nr || 1).padStart(3, '0'), marke = card.marke || 'Ohne Marke', name = card.name || 'Unbenannt';
  const info = (dish(card) ? [['Ort', card.land], ['Preis', card.ml], ['Urteil', card.design]] : [['Land', card.land], ['Grösse', card.ml], ['Design', [card.farben?.join(', '), card.design].filter(Boolean).join(' · ')]]).filter(i => i[1]);
  const clip = r => { x.beginPath(); x.roundRect(0, 0, 750, 1050, r); x.clip(); }; clip(38); x.textBaseline = 'alphabetic';
  const seed = [...String(card.id)].reduce((a, ch) => a + ch.charCodeAt(0) * 31, 0);
  if (card.layout === 'museum') {
    x.fillStyle = '#f4f1e8'; x.fillRect(0, 0, 750, 1050); x.fillStyle = mix(col, [255, 255, 255], .72); x.fillRect(48, 48, 654, 650); x.save(); x.beginPath(); x.rect(48, 48, 654, 650); x.clip(); foil(x, 750, 1050, card.effekt, seed); x.restore(); art(80, 72, 590, 602);
    x.fillStyle = col; x.fillRect(48, 722, 12, 84); x.fillStyle = '#1b1d1c'; x.fillText(fitText(x, name, 620, 48, 700), 82, 764); x.fillStyle = '#555b57'; x.fillText(fitText(x, `${marke}, Objekt ${no}`, 620, 29, 400), 82, 804);
    info.forEach(([k, v], i) => { const y = 862 + i * 50; x.fillStyle = '#6a716c'; x.font = `400 25px ${F}`; x.fillText(k, 82, y); x.fillStyle = '#1b1d1c'; x.fillText(fitText(x, v, 470, 27, 600), 220, y); });
  } else if (card.layout === 'voll') {
    const g = x.createRadialGradient(375, 420, 60, 375, 480, 760); g.addColorStop(0, mix(col, [255, 255, 255], .35)); g.addColorStop(.45, col); g.addColorStop(1, mix(col, [6, 8, 10], .86)); x.fillStyle = g; x.fillRect(0, 0, 750, 1050);
    foil(x, 750, 1050, card.effekt, seed); art(70, 44, 610, 800); const s = x.createLinearGradient(0, 640, 0, 1050); s.addColorStop(0, '#0000'); s.addColorStop(.55, '#000c'); x.fillStyle = s; x.fillRect(0, 640, 750, 410);
    x.fillStyle = '#fff'; x.fillText(fitText(x, name, 650, 62, 800), 50, 922); x.fillStyle = '#ffffffd0'; x.fillText(fitText(x, marke, 520, 32, 500), 50, 966); x.fillText(fitText(x, [card.land, card.ml].filter(Boolean).join(', '), 650, 27, 400), 50, 1008); x.font = `700 30px ${F}`; x.textAlign = 'right'; x.fillText(no, 700, 966); x.textAlign = 'left';
  } else {
    x.fillStyle = mix(col, [10, 14, 14], .35); x.fillRect(0, 0, 750, 1050); foil(x, 750, 1050, card.effekt, seed);
    x.fillStyle = '#12171a'; x.beginPath(); x.roundRect(28, 28, 694, 994, 22); x.fill(); x.fillStyle = '#fff'; x.fillText(fitText(x, name, 520, 46, 750), 56, 88); x.font = `600 30px ${F}`; x.textAlign = 'right'; x.fillStyle = mix(col, [255, 255, 255], .45); x.fillText(no, 694, 86); x.textAlign = 'left';
    x.save(); x.beginPath(); x.roundRect(52, 112, 646, 640, 12); x.clip(); const g = x.createLinearGradient(0, 112, 0, 752); g.addColorStop(0, mix(col, [255, 255, 255], .5)); g.addColorStop(1, mix(col, [0, 0, 0], .45)); x.fillStyle = g; x.fillRect(52, 112, 646, 640); foil(x, 750, 1050, card.effekt, seed + 5); art(80, 134, 590, 596); x.restore();
    x.fillStyle = col; x.fillRect(52, 770, 646, 52); x.fillStyle = hsl(...[1, 3, 5].map(i => parseInt(col.slice(i, i + 2), 16)))[2] > .6 || ['Gelb', 'Weiss'].includes(card.farbe) ? '#14181a' : '#fff'; x.fillText(fitText(x, marke, 610, 31, 700), 70, 807);
    info.forEach(([k, v], i) => { const y = 872 + i * 50; x.fillStyle = '#9fb0b3'; x.font = `400 25px ${F}`; x.fillText(k, 62, y); x.fillStyle = '#fff'; x.fillText(fitText(x, v, 480, 27, 600), 205, y); });
  }
  img.close?.(); if (W === 750) return c; const o = canvas(W, H); const y = o.getContext('2d'); y.imageSmoothingQuality = 'high'; y.drawImage(c, 0, 0, W, H); return o;
}

// ---------- Ansichten ----------
const url = b => { const u = URL.createObjectURL(b); urls.push(u); return u; };
const freeUrls = () => { urls.forEach(u => URL.revokeObjectURL(u)); urls = []; };
const chip = (a, v, t, on) => `<button class="chip" data-c="${a}" data-v="${esc(v)}" aria-pressed="${on}">${esc(t)}</button>`;
const pickBtns = id => `<div class="btns"><label class="btn main file">Foto machen<input type="file" accept="image/*" capture="environment" data-in="${id}"></label><label class="btn file">Aus Galerie<input type="file" accept="image/*" data-in="${id}"></label></div>`;

function list() {
  const s = norm(q);
  return cards.filter(c => (!art || dish(c) === (art === 'gericht')) && (!brand || c.marke === brand) && (!land || c.land === land) && (!s || norm([c.marke, c.name, c.land, c.ml, c.design, c.notiz, c.code, ...(c.farben || [])].join(' ')).includes(s)))
    .sort((a, b) => sort === 'name' ? (a.name || '').localeCompare(b.name || '', 'de') : sort === 'marke' ? (a.marke + a.name).localeCompare(b.marke + b.name, 'de') : b.nr - a.nr);
}
function gridHtml() {
  freeUrls(); const l = list(), n = l.reduce((a, c) => a + (c.anzahl || 1), 0);
  return `<p class="mute">${l.length} ${l.length === 1 ? 'Karte' : 'Karten'}${n > l.length ? `, ${n} Dosen` : ''}</p><div class="grid">${l.map(c => `<button class="mini" data-c="open" data-v="${c.id}"><img src="${url(c.thumb)}" alt="${esc([c.marke, c.name].join(' '))}">${c.anzahl > 1 ? `<i>${c.anzahl}×</i>` : ''}</button>`).join('')}</div>${!l.length ? '<p>Keine Karte passt. Nimm einen Filter weg.</p>' : ''}`;
}
function viewGrid() {
  const bs = [...new Set(cards.filter(c => !dish(c)).map(c => c.marke).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de')), ls = [...new Set(cards.map(c => c.land).filter(Boolean))].sort();
  if (!bs.includes('Monster Energy')) bs.unshift('Monster Energy');
  box.innerHTML = `<h1>Sammelkarten</h1>${cards.length ? `<input id="cq" type="search" placeholder="Sorte, Farbe, Land oder Notiz" aria-label="Sammlung durchsuchen" value="${esc(q)}"><div class="chips">${chip('art', '', 'Alle', !brand && !art)}${cards.some(dish) ? chip('art', 'gericht', 'Gerichte', art === 'gericht') + chip('art', 'dose', 'Dosen', art === 'dose') : ''}${bs.map(b => chip('brand', b, b, brand === b)).join('')}</div><div class="two"><select id="cl" aria-label="Land"><option value="">Alle Länder</option>${ls.map(x => `<option ${x === land ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select><select id="cs" aria-label="Sortierung">${[['neu', 'Neueste zuerst'], ['name', 'Nach Sorte'], ['marke', 'Nach Marke']].map(([v, t]) => `<option value="${v}" ${v === sort ? 'selected' : ''}>${t}</option>`).join('')}</select></div><div id="cgrid">${gridHtml()}</div>` : '<p>Fotografier eine Dose und mach daraus eine Sammelkarte. Am besten steht sie allein vor einem einfarbigen Hintergrund.</p>'}<div class="add">${pickBtns('new')}</div>`;
  if (!cards.length) return;
  const re = () => { $('#cgrid').innerHTML = gridHtml(); };
  $('#cq').oninput = e => { q = e.target.value; re(); }; $('#cl').onchange = e => { land = e.target.value; re(); }; $('#cs').onchange = e => { sort = e.target.value; re(); };
}

let photo = null, fit = null;
async function startNew(file, keep) {
  try { photo = await readPhoto(file); } catch { return say('Das Bild lässt sich nicht öffnen. Nimm ein anderes Foto.'); }
  if (!keep) cur = { id: Date.now().toString(36), nr: Math.max(0, ...cards.map(c => c.nr)) + 1, neu: true, form: 'hoch', layout: 'klassisch', effekt: 'holo', marke: brand || '', anzahl: 1, extra: [], at: Date.now() };
  dirty = true; fit = findCan(photo, SHAPES[cur.form][1]); mode = 'fit'; show();
  if (!cur.code) { const c = await scan(photo); if (c) useCode(c); }
}
export async function fromPhoto(blob, preset) {
  await load(); photo = await readPhoto(blob); cur = { id: Date.now().toString(36), nr: Math.max(0, ...cards.map(c => c.nr)) + 1, neu: true, art: 'gericht', form: 'foto', layout: 'museum', effekt: 'holo', anzahl: 1, extra: [], at: Date.now(), ...preset };
  dirty = true; fit = findCan(photo, SHAPES.foto[1]); mode = 'fit';
}
async function useCode(code) {
  cur.code = code; const me = cur, r = await lookup(code);
  if (me !== cur) return;
  keepForm(); me.code = code;
  if (r) { for (const k of ['marke', 'name', 'ml', 'land']) if (r[k] && !me[k]) me[k] = r[k]; say(`Erkannt: ${[r.marke, r.name].filter(Boolean).join(' ')}. Bitte kurz prüfen.`); }
  else say(navigator.onLine ? 'Strichcode gelesen, aber die Dose ist nicht in der Datenbank. Füll die Angaben selbst aus.' : 'Strichcode gespeichert. Ohne Internet füllst du Marke und Sorte selbst aus.');
  if (mode === 'edit') show();
}

function viewFit() {
  box.innerHTML = `<button class="back" data-c="cancel">‹ Abbrechen</button><h1>${dish(cur) ? 'Ausschnitt wählen' : 'Dose ausschneiden'}</h1><p class="mute">${dish(cur) || cur.form === 'foto' ? 'Schieb das Foto, bis dir der Ausschnitt gefällt.' : (fit.ok ? 'Die Dose ist automatisch erkannt.' : 'Ich konnte die Dose nicht sicher finden.') + ' Schieb das Foto, bis sie in den Umriss passt.'} Der Rest fällt weg.</p><canvas id="fc" aria-label="Foto mit Dosenumriss"></canvas>${dish(cur) ? '' : `<div class="chips">${Object.entries(SHAPES).map(([k, v]) => chip('shape', k, v[0], cur.form === k)).join('')}</div>`}<label class="sl">Grösse<input type="range" id="fz" min="0" max="100"></label><label class="sl">Drehen<input type="range" id="fr" min="-25" max="25" step=".5" value="${fit.rot * 180 / Math.PI}"></label><div class="btns"><button class="btn main" data-c="cut">Weiter</button></div>`;
  const c = $('#fc'), W = 640, H = 760, x = c.getContext('2d'); c.width = W; c.height = H; const r = SHAPES[cur.form][1], h = Math.min(H * .9, W * .9 / r), w = h * r;
  const lo = Math.log(Math.min(photo.height, photo.width / r) * .15), hi = Math.log(Math.max(photo.height, photo.width / r) * 1.6), z = $('#fz'); z.value = 100 - (Math.log(fit.h) - lo) / (hi - lo) * 100;
  const draw = () => {
    const s = h / fit.h; x.setTransform(1, 0, 0, 1, 0, 0); x.fillStyle = '#111'; x.fillRect(0, 0, W, H); x.save(); x.translate(W / 2, H / 2); x.rotate(fit.rot); x.scale(s, s); x.drawImage(photo, -fit.cx, -fit.cy); x.restore();
    x.save(); x.translate((W - w) / 2, (H - h) / 2); canPath(x, w, h, cur.form); x.strokeStyle = '#f4c81e'; x.lineWidth = 5; x.stroke(); x.rect(W, -H, -2 * W, 3 * H); x.fillStyle = '#000a'; x.fill('evenodd'); x.restore();
  };
  draw(); z.oninput = () => { fit.h = Math.exp(lo + (100 - z.value) / 100 * (hi - lo)); draw(); }; $('#fr').oninput = e => { fit.rot = e.target.value * Math.PI / 180; draw(); };
  const P = new Map(); let last = null;
  c.onpointerdown = e => { c.setPointerCapture(e.pointerId); P.set(e.pointerId, [e.clientX, e.clientY]); last = null; };
  c.onpointerup = c.onpointercancel = e => { P.delete(e.pointerId); last = null; };
  c.onpointermove = e => {
    if (!P.has(e.pointerId)) return; P.set(e.pointerId, [e.clientX, e.clientY]); const a = [...P.values()], m = [a.reduce((s, p) => s + p[0], 0) / a.length, a.reduce((s, p) => s + p[1], 0) / a.length], D = a.length > 1 ? Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]) : 0;
    if (last) { const k = W / c.clientWidth * fit.h / h, dx = (m[0] - last.m[0]) * k, dy = (m[1] - last.m[1]) * k, co = Math.cos(-fit.rot), si = Math.sin(-fit.rot); fit.cx -= dx * co - dy * si; fit.cy -= dx * si + dy * co; if (D && last.D) { fit.h = Math.min(Math.exp(hi), Math.max(Math.exp(lo), fit.h * last.D / D)); z.value = 100 - (Math.log(fit.h) - lo) / (hi - lo) * 100; } draw(); }
    last = { m, D };
  };
}

let prevT;
const preview = () => { clearTimeout(prevT); prevT = setTimeout(async () => { const me = cur, c = await drawCard(cur); const p = $('#prev'); if (!p || me !== cur) return; c.className = 'full'; p.querySelector('canvas')?.remove(); p.prepend(c); p.dataset.fx = cur.effekt; dupHint(); }, 60); };
function dupHint() { const d = findDuplicate(cur, cards), h = $('#dup'); if (h) h.innerHTML = d ? `<p><b>Hast du schon?</b> ${esc([d[0].marke, d[0].name].filter(Boolean).join(' ')) || 'Karte'} #${String(d[0].nr).padStart(3, '0')} (${d[1]}).</p>${cur.neu ? `<div class="btns"><button class="btn" data-c="plus" data-v="${d[0].id}">Dort +1 zählen</button></div>` : ''}` : ''; }
function keepForm() { const f = $('#cf'); if (f) for (const e of f.elements) if (e.name) cur[e.name] = e.type === 'number' ? Math.max(1, +e.value || 1) : e.value.trim(); }

function viewEdit() {
  freeUrls(); const c = cur, inp = (n, l, o = '') => `<label class="f">${l}<input name="${n}" value="${esc(c[n])}" autocomplete="off" ${o}></label>`;
  box.innerHTML = `<button class="back" data-c="cancel">‹ ${c.neu ? 'Verwerfen' : 'Zurück'}</button><div id="prev"></div><h2>Layout</h2><div class="chips">${Object.entries(LAYOUTS).map(([k, v]) => chip('layout', k, v, c.layout === k)).join('')}</div><h2>Effekt</h2><div class="chips">${Object.entries(EFFECTS).map(([k, v]) => chip('effekt', k, v, c.effekt === k)).join('')}</div><h2>Kartenfarbe</h2><div class="dots">${Object.entries(COLORS).map(([k, v]) => `<button data-c="farbe" data-v="${k}" aria-label="${k}" aria-pressed="${c.farbe === k}" style="background:${v}"></button>`).join('')}</div>
  <h2>Angaben</h2>${dish(c) ? '' : `<div class="btns">${canScan && navigator.mediaDevices ? '<button class="btn main" data-c="live">Strichcode scannen</button>' : ''}<label class="btn file">${canScan ? 'Strichcode fotografieren' : 'Strichcode geht in diesem Browser nicht'}<input type="file" accept="image/*" capture="environment" data-in="code" ${canScan ? '' : 'disabled'}></label></div><p class="mute">Der Strichcode füllt Marke und Sorte aus, bei vielen Monster-Dosen auch offline. Ist die Dose nicht in der Liste, geht nur die Nummer an Open Food Facts, nie dein Foto oder Standort.</p>`}
  <form id="cf">${Object.entries(LABEL[dish(c) ? 'gericht' : 'dose']).map(([k, l]) => inp(k, l, dish(c) ? '' : { marke: 'list="lb"', name: 'list="ln"', land: 'list="ll"', ml: 'list="ls"' }[k] || '')).join('')}${dish(c) ? '' : inp('code', 'Strichcode', 'inputmode="numeric"') + inp('anzahl', 'Anzahl', 'type="number" min="1" inputmode="numeric"')}<label class="f">Notiz<textarea name="notiz">${esc(c.notiz)}</textarea></label></form>
  <div class="chips" id="sorts"></div><datalist id="ln"></datalist><datalist id="lb">${BRANDS.map(b => `<option value="${esc(b)}">`).join('')}</datalist><datalist id="ls">${SIZES.map(b => `<option value="${b}">`).join('')}</datalist><datalist id="ll">${['Deutschland', 'Schweiz', 'Österreich', 'Polen', 'USA', 'Japan', 'Niederlande', 'Grossbritannien', 'Irland', 'Italien', 'Spanien', 'Frankreich', 'Mexiko'].map(b => `<option value="${b}">`).join('')}</datalist>
  <h2>Weitere Fotos</h2><div class="extra">${(c.extra || []).map((b, i) => `<span><img src="${url(b)}" alt="Foto ${i + 1}"><button data-c="xdel" data-v="${i}" aria-label="Foto ${i + 1} löschen">×</button></span>`).join('')}</div><label class="btn file">Foto hinzufügen<input type="file" accept="image/*" data-in="extra"></label>
  <div id="dup"></div><div class="btns end"><button class="btn main" data-c="save">${c.neu ? 'In die Sammlung' : 'Speichern'}</button>${c.neu ? '' : '<button class="btn" data-c="export">Als Bild</button><button class="btn red" data-c="del">Löschen</button>'}</div>`;
  $('#cf').onsubmit = e => e.preventDefault(); $('#cf').oninput = () => { dirty = true; keepForm(); preview(); sorts(); }; sorts();
  tilt($('#prev')); preview();
}

async function sorts() {
  if (dish(cur)) return; const me = cur, l = await catalog(); if (me !== cur || !$('#sorts')) return;
  const names = [...new Set(l.filter(x => !cur.marke || norm(x[1]) === norm(cur.marke)).map(x => x[2]))]; $('#ln').innerHTML = names.slice(0, 400).map(n => `<option value="${esc(n)}">`).join('');
  const tips = !cur.name && (isMonster(cur) || !cur.marke) ? [...new Set((cur.farben || []).flatMap(f => TONES[f] || []))].slice(0, 7) : [];
  $('#sorts').innerHTML = tips.length ? `<span class="mute">Monster? Nach Farbe:</span>${tips.map(t => chip('sort', t, t, false)).join('')}` : '';
}

// Holo-Glanz folgt dem Finger
function tilt(el) {
  const move = e => { const r = el.getBoundingClientRect(), a = (e.clientX - r.left) / r.width, b = (e.clientY - r.top) / r.height; el.style.setProperty('--x', a * 100 + '%'); el.style.setProperty('--y', b * 100 + '%'); el.style.setProperty('--rx', (.5 - b) * 16 + 'deg'); el.style.setProperty('--ry', (a - .5) * 20 + 'deg'); };
  el.onpointermove = move; el.onpointerleave = el.onpointerup = () => ['--rx', '--ry'].forEach(k => el.style.setProperty(k, '0deg'));
}

async function save() {
  keepForm(); if (!cur.name && !cur.marke) return say('Gib der Karte noch eine Marke oder eine Sorte.');
  try {
    cur.thumb = await blobOf(await drawCard(cur, cur.cut, 300)); const c = { ...cur, upd: Date.now() }; delete c.neu; await put('cards', c.id, c);
    const i = cards.findIndex(k => k.id === c.id); if (i < 0) cards.push(c); else cards[i] = c;
    navigator.storage?.persist?.(); done(); say('Karte gespeichert.');
  } catch { say('Speichern hat nicht geklappt. Ist der Speicher voll?'); }
}
const done = () => { cur = null; photo = null; dirty = false; mode = 'grid'; show(); };
async function exportCard() {
  keepForm(); const b = await blobOf(await drawCard(cur), 'image/png'), n = ([cur.marke, cur.name].filter(Boolean).join(' ') || 'Karte').replace(/[^\p{L}\d _-]/gu, '').replace(/ +/g, '-') + '.png', f = new File([b], n, { type: 'image/png' });
  return shareFile(f, 'Karte als Bild gespeichert.');
}
export async function shareFile(f, msg) {
  if (navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f] }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(f), download: f.name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 20000); say(msg);
}

export async function show(toast) {
  if (toast) say = toast; box.hidden = false; await load(); if (box.hidden) return;
  const top = mode === 'edit' && $('#cf') ? box.scrollTop : 0; ({ grid: viewGrid, fit: viewFit, edit: viewEdit })[mode](); box.scrollTop = top;
}
export function hide() { box.hidden = true; }
export function reset() { cards = []; ready = null; cur = null; mode = 'grid'; }

box.addEventListener('click', async e => {
  const b = e.target.closest('[data-c]'); if (!b) return; const a = b.dataset.c, v = b.dataset.v;
  if (a === 'brand') { brand = v; art = ''; return viewGrid(); }
  if (a === 'art') { art = v; brand = ''; return viewGrid(); }
  if (a === 'open') { cur = { ...cards.find(c => c.id === v) }; dirty = false; mode = 'edit'; return show(); }
  if (a === 'cancel') { if (!dirty || confirm('Änderungen verwerfen?')) done(); return; }
  if (a === 'shape') { cur.form = v; fit = { ...findCan(photo, SHAPES[v][1]), rot: fit.rot }; return viewFit(); }
  if (a === 'cut') { const c = cutOut(photo, fit, cur.form), r = analyse(c); cur.cut = await blobOf(c); cur.farben = r.farben; cur.sig = r.sig; cur.farbe = r.farben.find(f => !['Schwarz', 'Weiss', 'Silber'].includes(f)) || r.farben[0]; mode = 'edit'; return show(); }
  if (['layout', 'effekt', 'farbe'].includes(a)) { keepForm(); cur[a] = v; dirty = true; b.parentNode.querySelectorAll('[data-c]').forEach(x => x.setAttribute('aria-pressed', x === b)); return preview(); }
  if (a === 'plus') { const c = cards.find(k => k.id === v); c.anzahl = (c.anzahl || 1) + 1; c.upd = Date.now(); await put('cards', c.id, c); done(); return say(`Gezählt: Du hast jetzt ${c.anzahl} davon.`); }
  if (a === 'xdel') { keepForm(); cur.extra = cur.extra.filter((_, i) => i !== +v); dirty = true; return show(); }
  if (a === 'live') return liveScan();
  if (a === 'sort') { keepForm(); cur.name = v; cur.marke ||= 'Monster Energy'; dirty = true; return show(); }
  if (a === 'save') return save(); if (a === 'export') return exportCard();
  if (a === 'del' && confirm('Diese Karte endgültig löschen?')) { await del('cards', cur.id); cards = cards.filter(c => c.id !== cur.id); done(); }
});
box.addEventListener('change', async e => {
  const i = e.target.dataset?.in; if (!i || !e.target.files[0]) return; const f = e.target.files[0]; e.target.value = '';
  if (i === 'new') return startNew(f);
  keepForm(); dirty = true;
  try {
    if (i === 'extra') { cur.extra = [...(cur.extra || []), await blobOf(await readPhoto(f, 1000), 'image/webp', .8)]; return show(); }
    const c = await scan(await readPhoto(f, 2000)); if (c) return useCode(c); say('Kein Strichcode gefunden. Geh näher ran und halt ihn gerade.');
  } catch { say('Das Bild lässt sich nicht öffnen.'); }
});

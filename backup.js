// Sicherung in einer Datei: Kopf als JSON, danach die Bilder. Auf Wunsch mit AES-256 verschlüsselt.
import { all, get, put } from './db.js';
const enc = new TextEncoder(), dec = new TextDecoder(), MAGIC = 'BERLIN1\n', LOCK = 'BERLIN1X';
const key = async (pw, salt) => crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
export async function make(pw) {
  const blobs = [], strip = v => v instanceof Blob ? (blobs.push(v), { $b: blobs.length - 1, s: v.size, t: v.type }) : Array.isArray(v) ? v.map(strip) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, strip(x)])) : v;
  const head = enc.encode(JSON.stringify(strip({ v: 1, at: Date.now(), user: await get('user', 'main') || null, food: await all('food'), cards: await all('cards') }))), len = new Uint8Array(4); new DataView(len.buffer).setUint32(0, head.length);
  const plain = new Blob([MAGIC, len, head, ...blobs]); if (!pw) return plain;
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  return new Blob([LOCK, salt, iv, await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(pw, salt), await plain.arrayBuffer())]);
}
export async function load(file, pw) {
  let buf = new Uint8Array(await file.arrayBuffer()); const tag = dec.decode(buf.subarray(0, 8));
  if (tag === LOCK) { if (!pw) throw new Error('passwort'); try { buf = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.subarray(24, 36) }, await key(pw, buf.subarray(8, 24)), buf.subarray(36))); } catch { throw new Error('falsch'); } }
  if (dec.decode(buf.subarray(0, 8)) !== MAGIC) throw new Error('datei');
  const n = new DataView(buf.buffer, buf.byteOffset + 8, 4).getUint32(0), head = JSON.parse(dec.decode(buf.subarray(12, 12 + n))); let at = 12 + n; const pos = {};
  const sizes = {}; const scan = v => { if (v && typeof v === 'object') { if ('$b' in v) sizes[v.$b] = v; else Object.values(v).forEach(scan); } }; scan(head);
  for (let i = 0; i in sizes; i++) { pos[i] = new Blob([buf.subarray(at, at + sizes[i].s)], { type: /^image\/(webp|png|jpeg)$/.test(sizes[i].t) ? sizes[i].t : 'image/webp' }); at += sizes[i].s; }
  if (at !== buf.length) throw new Error('datei');
  const fill = v => Array.isArray(v) ? v.map(fill) : v && typeof v === 'object' ? ('$b' in v ? pos[v.$b] : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)]))) : v, d = fill(head);
  // zusammenführen: Neueres gewinnt, nichts wird gelöscht
  let c = 0; for (const s of ['food', 'cards']) for (const e of d[s] || []) { const old = await get(s, e.id); if (!old || (e.upd || 0) > (old.upd || 0)) { await put(s, e.id, e); c++; } }
  if (d.user) { const u = await get('user', 'main') || { places: {}, car: null }; for (const [k, p] of Object.entries(d.user.places || {})) u.places[k] = { ...p, ...u.places[k] }; u.car ||= d.user.car; await put('user', 'main', u); }
  return c;
}

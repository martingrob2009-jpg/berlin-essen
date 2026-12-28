// Holt Dosen mit Strichcode aus Open Food Facts (ODbL) und schreibt data/drinks.json.
import { mkdirSync, writeFileSync } from 'node:fs';
const UA = { 'User-Agent': 'berlin-essen/1.0 (https://github.com/martingrob2009-jpg/berlin-essen)' };
const BRANDS = { 'monster-energy': 'Monster Energy', monster: 'Monster Energy', 'red-bull': 'Red Bull', rockstar: 'Rockstar' };
const wait = ms => new Promise(r => setTimeout(r, ms));
async function page(tag, n) {
  const u = `https://world.openfoodfacts.org/api/v2/search?brands_tags=${tag}&fields=code,product_name,product_name_de,product_name_en,quantity,countries_tags,categories_tags,unique_scans_n&page_size=100&page=${n}`;
  for (let i = 0; i < 4; i++) { try { const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(60000) }); if (r.ok) return await r.json(); console.log(tag, n, r.status); } catch (e) { console.log(tag, n, e.message); } await wait(15000 * (i + 1)); }
  return null;
}
const out = new Map();
for (const [tag, brand] of Object.entries(BRANDS)) {
  for (let n = 1; n <= 12; n++) {
    const j = await page(tag, n); if (!j) break;
    for (const p of j.products || []) {
      const name = (p.product_name_de || p.product_name || p.product_name_en || '').replace(/\s+/g, ' ').trim(), code = String(p.code || '').replace(/^0+/, '');
      if (!name || !/^\d{7,13}$/.test(code) || out.has(code)) continue;
      if (tag === 'monster' && !/monster|ultra|juice|energy|punch|mango|loco/i.test(name) && !(p.categories_tags || []).some(c => /energy/.test(c))) continue;
      const land = (p.countries_tags || []).length === 1 ? p.countries_tags[0].replace(/^en:/, '') : '';
      out.set(code, [code, brand, name.slice(0, 80), (p.quantity || '').slice(0, 20), land, p.unique_scans_n || 0]);
    }
    if ((j.products || []).length < 100) break; await wait(7000);
  }
  await wait(7000);
}
const l = [...out.values()].sort((a, b) => b[5] - a[5]).map(x => x.slice(0, 5)), monster = l.filter(x => x[1] === 'Monster Energy').length;
console.log('DRINKS', l.length, 'davon Monster', monster); for (const x of l.slice(0, 25)) console.log('DOSE', x.join(' ; '));
if (monster < 20) throw new Error('Zu wenige Treffer, Liste wird nicht ersetzt');
mkdirSync('data', { recursive: true }); writeFileSync('data/drinks.json', JSON.stringify({ date: new Date().toISOString(), items: l }));

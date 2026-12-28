// Live-Daten: Wetter, Warnungen, Bus und Bahn, Autobahn. Alle Abfragen gelten für Berlin, nie für deinen Standort.
import { get, put } from './db.js';
const $ = s => document.querySelector(s), box = $('#live');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const time = t => new Date(t).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' });
const WX = [[0, 'Klar', '☀️'], [1, 'Fast klar', '🌤️'], [2, 'Teils bewölkt', '⛅'], [3, 'Bewölkt', '☁️'], [48, 'Nebel', '🌫️'], [57, 'Nieselregen', '🌦️'], [67, 'Regen', '🌧️'], [77, 'Schnee', '🌨️'], [82, 'Regenschauer', '🌧️'], [86, 'Schneeschauer', '🌨️'], [99, 'Gewitter', '⛈️']];
const wx = (c, night) => { const w = WX.find(x => c <= x[0]) || WX[3]; return [w[1], night && c < 2 ? '🌙' : w[2]]; };
const json = async (u, ms = 15000) => { const r = await fetch(u, { signal: AbortSignal.timeout(ms), credentials: 'omit' }); if (!r.ok) throw new Error(r.status); return r.json(); };
const age = t => Date.now() - (t || 0), LIVE = 20 * 6e4;
let S = { w: null, a: null, r: null }, trip = { from: null, to: null, res: null, dep: null, at: 0, err: '' }, api = null, busy = false, tick = null;

export async function setup(a) { api = a; const o = await get('user', 'live').catch(() => null); if (o) { S = { ...S, ...o.S }; trip.from = o.from; trip.to = o.to; } pill(); refresh(); }
const keep = () => put('user', 'live', { S, from: trip.from, to: trip.to }).catch(() => {});

export async function refresh(force) {
  if (!navigator.onLine || busy || document.hidden) return; busy = true;
  const jobs = [];
  if (force || age(S.w?.at) > 10 * 6e4) jobs.push(json('https://api.open-meteo.com/v1/forecast?latitude=52.52&longitude=13.40&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,is_day&hourly=temperature_2m,precipitation_probability,weather_code,is_day&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_gusts_10m_max&timezone=Europe%2FBerlin&forecast_days=14').then(d => { S.w = { at: Date.now(), d }; }));
  if (force || age(S.a?.at) > 10 * 6e4) jobs.push(json('https://api.brightsky.dev/alerts?lat=52.52&lon=13.40').then(d => { S.a = { at: Date.now(), l: d.alerts.map(x => ({ t: x.event_de || x.event_en, h: x.headline_de, d: x.description_de || '', i: x.instruction_de || '', von: x.onset, bis: x.expires, s: x.severity })) }; }));
  if (force || age(S.r?.at) > 10 * 6e4) jobs.push(Promise.all(['A100', 'A111', 'A113', 'A115'].flatMap(r => ['warning', 'closure'].map(k => json(`https://verkehr.autobahn.de/o/autobahn/${r}/services/${k}`).then(d => (d[k] || []).map(x => ({ r, k, t: x.title, s: x.subtitle, d: (x.description || []).filter(Boolean).slice(0, 4).join(' '), f: !!x.future })))))).then(l => { S.r = { at: Date.now(), l: [...new Map(l.flat().filter(x => !x.f).map(x => [x.t, x])).values()] }; }));
  await Promise.allSettled(jobs); busy = false; keep(); pill(); if (!box.hidden) show();
}
export const rainSoon = () => { const d = S.w?.d; if (!d || age(S.w.at) > 3 * 36e5) return null; const i = nowIdx(d); return Math.max(...d.hourly.precipitation_probability.slice(i, i + 3)); };
// Zeiten der Wetterdaten sind Berliner Ortszeit
const berlinNow = () => new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Berlin' }).replace(' ', 'T').slice(0, 13);
const nowIdx = d => Math.max(0, d.hourly.time.findIndex(t => t.slice(0, 13) === berlinNow()));
const activeAlerts = () => (S.a?.l || []).filter(x => !x.bis || new Date(x.bis) > new Date());
function pill() {
  const b = $('#wx'), w = S.w; if (!b) return; const ok = w && age(w.at) < 3 * 36e5; b.hidden = false;
  b.innerHTML = ok ? `${activeAlerts().length ? '<b class="warn" aria-label="Warnung">!</b>' : ''}${wx(w.d.current.weather_code, !w.d.current.is_day)[1]} ${Math.round(w.d.current.temperature_2m)}°` : 'Live';
}

const stamp = (t, src) => `<p class="mute">${age(t) < LIVE && navigator.onLine ? `Aktualisiert ${time(t)}` : `<b class="old">Nicht live.</b> Stand ${new Date(t).toLocaleString('de-CH', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}`}, Quelle: ${src}</p>`;
function weather() {
  if (!S.w) return '<p>Das Wetter kommt, sobald du Internet hast.</p>';
  const d = S.w.d, c = d.current, i = nowIdx(d), h = [...Array(24).keys()].map(k => i + k).filter(k => k < d.hourly.time.length), old = age(S.w.at) > 3 * 36e5, [t, ic] = wx(c.weather_code, !c.is_day), rain = rainSoon();
  const today = berlinNow().slice(0, 10), days = d.daily.time.map((x, k) => [x, k]).filter(x => x[0] >= today);
  return `${old ? '' : `<div class="now"><span class="big">${ic}</span><div><b>${Math.round(c.temperature_2m)}°</b> ${t}<br><span class="mute">gefühlt ${Math.round(c.apparent_temperature)}°, Wind ${Math.round(c.wind_speed_10m)} km/h</span></div></div>${rain !== null ? `<p>${rain >= 50 ? `In den nächsten drei Stunden regnet es wahrscheinlich (${rain} %). Nimm lieber ein Lokal mit Plätzen drinnen.` : c.temperature_2m >= 16 ? 'Es bleibt voraussichtlich trocken. Gutes Wetter für eine Terrasse, dafür gibt es bei den Lokalen den Filter „Terrasse“.' : `Regenrisiko in den nächsten drei Stunden: ${rain} %.`}</p>` : ''}`}
  <div class="hours">${h.map(k => `<div><span>${d.hourly.time[k].slice(11, 13)} Uhr</span><i>${wx(d.hourly.weather_code[k], !d.hourly.is_day[k])[1]}</i><b>${Math.round(d.hourly.temperature_2m[k])}°</b><span>${d.hourly.precipitation_probability[k] ?? '–'} %</span></div>`).join('')}</div>${stamp(S.w.at, 'Open-Meteo')}<div class="btns"><button class="btn" data-l="radar">Regenradar auf der Karte</button></div>
  <details><summary>14 Tage</summary><table>${days.map(([x, k]) => `<tr><td>${new Date(x + 'T12:00').toLocaleDateString('de-CH', { weekday: 'short', day: 'numeric', month: 'numeric' })}</td><td>${wx(d.daily.weather_code[k])[1]}</td><td>${Math.round(d.daily.temperature_2m_min[k])}° bis ${Math.round(d.daily.temperature_2m_max[k])}°</td><td>${d.daily.precipitation_probability_max[k] ?? '–'} %</td><td>${Math.round(d.daily.wind_gusts_10m_max[k])} km/h</td></tr>`).join('')}</table><p class="mute">Regenrisiko und Böen. Ab etwa einer Woche ist die Vorhersage unsicher.</p></details>`;
}
function alerts() { const l = activeAlerts(); return l.length ? l.map(x => `<details class="alert ${['severe', 'extreme'].includes(x.s) ? 'hart' : ''}"><summary>${esc(x.h || x.t)}</summary><p>${time(x.von)} bis ${x.bis ? new Date(x.bis).toLocaleString('de-CH', { weekday: 'long', hour: '2-digit', minute: '2-digit' }) : 'auf Weiteres'}</p><p>${esc(x.d)}</p><p>${esc(x.i)}</p></details>`).join('') + stamp(S.a.at, 'Deutscher Wetterdienst') : ''; }

const delay = (s, c) => c ? '<b class="zu">fällt aus</b>' : s === null || s === undefined ? '<span class="mute">ohne Live-Angabe</span>' : s >= 60 ? `<b class="zu">+${Math.round(s / 60)} Min.</b>` : '<span class="offen">pünktlich</span>';
function transit() {
  const f = (k, l) => `<label class="f">${l}<input id="s${k}" value="${esc(trip[k]?.n)}" placeholder="Haltestelle" autocomplete="off"></label><div id="h${k}"></div>`, fresh = age(trip.at) < 3 * 6e4 && navigator.onLine;
  let out = trip.err ? `<p>${trip.err}</p>` : '';
  if (trip.at && !fresh && !trip.err) out = '<p>Die Abfahrten sind veraltet. Tippe nochmals auf Anzeigen.</p>';
  if (fresh && trip.res) out = trip.res.map(j => { const l = j.legs.filter(x => !x.walking), a = j.legs[0], z = j.legs.at(-1), dep = a.departure || a.plannedDeparture, arr = z.arrival || z.plannedArrival; return `<div class="ride"><b>${time(dep)} bis ${time(arr)}</b> <span class="mute">${Math.round((new Date(arr) - new Date(dep)) / 6e4)} Min., ${l.length < 2 ? 'direkt' : l.length - 1 + '-mal umsteigen'}</span>${l.map(x => `<div><span class="line">${esc(x.line?.name)}</span> ${time(x.departure || x.plannedDeparture)} ${esc(short(x.origin.name))} Richtung ${esc(short(x.direction || x.destination.name))}${x.departurePlatform ? `, Gleis ${esc(x.departurePlatform)}` : ''} ${delay(x.departureDelay, x.cancelled)}</div>`).join('')}</div>`; }).join('') || '<p>Keine Verbindung gefunden.</p>';
  if (fresh && trip.dep) out = trip.dep.map(x => `<div class="ride"><span class="line">${esc(x.line?.name)}</span> <b>${time(x.when || x.plannedWhen)}</b> ${esc(short(x.direction))} ${delay(x.delay, x.cancelled)}</div>`).join('') || '<p>In der nächsten Stunde fährt hier nichts.</p>';
  if (fresh && (trip.res || trip.dep)) out += `<p class="mute">Abgefragt ${time(trip.at)}, Quelle: VBB über transport.rest</p>`;
  return `<h2>Bus und Bahn</h2>${f('from', 'Von')}${f('to', 'Nach (leer lassen für alle Abfahrten)')}<div class="btns"><button class="btn main" data-l="go">Anzeigen</button>${trip.to ? '<button class="btn" data-l="swap">Umkehren</button>' : ''}</div><div id="rides">${out}</div>`;
}
const short = n => String(n || '').replace(/ \(Berlin\)/g, '').replace(/ Bhf$/, '');
function roads() {
  const r = S.r, ok = r && age(r.at) < LIVE && navigator.onLine;
  return `<h2>Strassenverkehr</h2>${ok ? (r.l.length ? r.l.slice(0, 12).map(x => `<details><summary>${x.k === 'closure' ? 'Sperrung' : 'Warnung'}: ${esc(x.t)}</summary><p>${esc(x.s)}</p><p>${esc(x.d)}</p></details>`).join('') : '<p>Auf den Berliner Autobahnen sind keine Warnungen und Sperrungen gemeldet.</p>') + stamp(r.at, 'Autobahn GmbH') : '<p>Verkehrsmeldungen gibt es nur mit Internet.</p>'}<p class="mute">Unfälle und Staus auf Stadtstrassen kann die App nicht zeigen, weil es dafür keine aktuelle freie Quelle gibt. Die Stadt zeigt sie auf ihrer Seite.</p><div class="btns"><a class="btn file" href="https://viz.berlin.de/" target="_blank" rel="noopener">Verkehrslage Berlin öffnen</a></div>`;
}
export function show() {
  box.hidden = false; const y = box.scrollTop, act = document.activeElement?.id, open = [...box.querySelectorAll('details')].map(d => d.open);
  if (act === 'sfrom' || act === 'sto') return;
  box.innerHTML = `<button class="back" data-go="list">‹ Orte</button><h1>Berlin jetzt</h1>${alerts()}${weather()}${transit()}${roads()}`;
  box.querySelectorAll('details').forEach((d, i) => { d.open = !!open[i]; }); box.scrollTop = y;
  for (const k of ['from', 'to']) { let t; $('#s' + k).oninput = e => { const v = e.target.value.trim(); trip[k] = null; clearTimeout(t); if (v.length < 3) { $('#h' + k).innerHTML = ''; return; } t = setTimeout(() => stops(k, v), 350); }; }
  clearInterval(tick); tick = setInterval(() => { if (box.hidden) return clearInterval(tick); if (trip.at && !document.hidden && navigator.onLine) rides(); refresh(); }, 60000);
}
export async function openStop(n) { trip.from = null; trip.to = null; trip.dep = trip.res = null; trip.err = `Abfahrten für ${esc(n)} werden geladen …`; try { const l = await json(`https://v6.bvg.transport.rest/locations?query=${encodeURIComponent(n)}&results=1&poi=false&addresses=false&language=de`); if (!l[0]) throw 0; trip.from = { id: l[0].id, n: short(l[0].name) }; trip.err = ''; await rides(); } catch { trip.err = navigator.onLine ? 'Der Fahrplandienst antwortet gerade nicht.' : `${esc(n)}: Abfahrten gibt es nur mit Internet.`; if (!box.hidden) show(); } setTimeout(() => $('#rides')?.scrollIntoView({ block: 'center' }), 60); }
export function hide() { box.hidden = true; clearInterval(tick); }
async function stops(k, v) {
  try { const l = await json(`https://v6.bvg.transport.rest/locations?query=${encodeURIComponent(v)}&results=5&poi=false&addresses=false&language=de`), h = $('#h' + k); if (!h || $('#s' + k).value.trim() !== v) return; h.innerHTML = l.filter(x => x.type === 'stop').map(x => `<button class="row" data-l="stop" data-k="${k}" data-v="${esc(x.id)}" data-n="${esc(short(x.name))}">${esc(short(x.name))}</button>`).join('') || '<p>Keine Haltestelle gefunden.</p>'; }
  catch { const h = $('#h' + k); if (h) h.innerHTML = `<p>${navigator.onLine ? 'Der Fahrplandienst antwortet gerade nicht.' : 'Dafür brauchst du Internet.'}</p>`; }
}
async function rides() {
  if (!trip.from) { trip.err = 'Wähl zuerst eine Haltestelle aus der Liste.'; return show(); }
  if (!navigator.onLine) { trip.err = 'Dafür brauchst du Internet.'; return show(); }
  try {
    const u = 'https://v6.bvg.transport.rest/';
    if (trip.to) { const j = await json(`${u}journeys?from=${trip.from.id}&to=${trip.to.id}&results=4&stopovers=false&remarks=false&language=de`, 25000); trip.dep = null; const arr = x => new Date(x.legs.at(-1).arrival || x.legs.at(-1).plannedArrival); trip.res = j.journeys.sort((a, b) => arr(a) - arr(b)); }
    else { const j = await json(`${u}stops/${trip.from.id}/departures?duration=60&results=14&remarks=false&language=de`, 25000); trip.res = null; trip.dep = j.departures; }
    trip.at = Date.now(); trip.err = '';
  } catch { trip.err = 'Der Fahrplandienst antwortet gerade nicht. Versuch es gleich nochmals.'; }
  keep(); if (!box.hidden) show();
}
box.addEventListener('click', e => {
  const b = e.target.closest('[data-l]'); if (!b) return; const a = b.dataset.l;
  if (a === 'stop') { trip[b.dataset.k] = { id: b.dataset.v, n: b.dataset.n }; trip.res = trip.dep = null; trip.at = 0; trip.err = ''; keep(); document.activeElement?.blur(); return show(); }
  if (a === 'go') { if (!$('#sto').value.trim()) trip.to = null; else if (!trip.to) { trip.err = 'Wähl das Ziel aus der Liste.'; return show(); } $('#rides').innerHTML = '<p>Wird geladen …</p>'; return rides(); }
  if (a === 'swap') { [trip.from, trip.to] = [trip.to, trip.from]; return rides(); }
  if (a === 'radar') return api.radar();
});
addEventListener('online', () => refresh()); document.addEventListener('visibilitychange', () => refresh()); setInterval(() => refresh(), 5 * 6e4);

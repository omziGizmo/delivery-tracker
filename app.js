'use strict';
/* Delivery Tracker — all data lives in localStorage on this device. Money is stored in pence. */

const VERSION = '1.5.0';
const KEY = 'deliveryTracker.v1';
const DAY = 86400000;
const LEVELS = [
  { id: 'reserve', name: 'Reserve', short: 'R', frac: 0.04 },
  { id: 'quarter', name: '¼', short: '¼', frac: 0.25 },
  { id: 'half', name: '½', short: '½', frac: 0.5 },
  { id: 'three', name: '¾', short: '¾', frac: 0.75 },
  { id: 'full', name: 'Full', short: 'F', frac: 1 },
];
const DAYNAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAYFULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const $ = (id) => document.getElementById(id);
const app = $('app');

/* ---------------- state ---------------- */
// Each weekday's goal in whole pounds (index 0 = Sunday); the seven always add up to the weekly goal.
function distribute(total, weights) {
  const base = weights.reduce((a, n) => a + n, 0);
  const raw = weights.map((w) => (base ? w / base * total : total / weights.length));
  const out = raw.map(Math.floor);
  let left = total - out.reduce((a, n) => a + n, 0);
  raw.map((r, k) => [r - out[k], k]).sort((x, y) => y[0] - x[0]).forEach(([, k]) => { if (left > 0) { out[k]++; left--; } });
  return out;
}
const WEEK7 = [1, 1, 1, 1, 1, 1, 1];
const nums7 = (s) => Array.isArray(s) && s.length === 7 && s.every((n) => Number.isFinite(n) && n >= 0);
function fixSettings(s) {
  s.weeklyGoal = Math.max(0, Math.round((+s.weeklyGoal || 0) / 100)) * 100;
  const W = s.weeklyGoal / 100;
  const ok = nums7(s.dayGoals) && s.dayGoals.every(Number.isInteger) && s.dayGoals.reduce((a, n) => a + n, 0) === W;
  if (nums7(s.split)) s.dayGoals = distribute(W, s.split);   // older versions stored percentages in `split`
  else if (!ok) s.dayGoals = distribute(W, WEEK7);
  delete s.split; delete s.dailyGoal;
  s.sound = s.sound !== false;
  return s;
}
function blank() {
  return { v: 1, settings: { weeklyGoal: 75000, weekStart: 1, sound: true, dayGoals: distribute(750, WEEK7) }, shifts: [], fuel: [], level: null };
}
function normalise(d) {
  const b = blank();
  if (!d || typeof d !== 'object' || !Array.isArray(d.shifts) || !Array.isArray(d.fuel)) return null;
  return {
    v: 1,
    settings: fixSettings(Object.assign(b.settings, d.settings || {})),
    shifts: d.shifts.filter((s) => s && typeof s.start === 'number' && Array.isArray(s.deliveries)),
    fuel: d.fuel.filter((f) => f && typeof f.ts === 'number' && typeof f.amount === 'number'),
    level: LEVELS.some((l) => l.id === d.level) ? d.level : null,
  };
}
function load() {
  try { return normalise(JSON.parse(localStorage.getItem(KEY))) || blank(); } catch (e) { return blank(); }
}
let state = load();
function save() { localStorage.setItem(KEY, JSON.stringify(state)); }
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/* ---------------- helpers ---------------- */
function money(p) {
  const s = (Math.abs(p) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (p < 0 ? '-£' : '£') + s;
}
function parseMoney(str) {
  const n = parseFloat(String(str).replace(/[£,\s]/g, ''));
  return isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
}
function dayKey(ts) {
  const d = new Date(ts);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function weekStartOf(ts) {
  const d = new Date(ts); d.setHours(0, 0, 0, 0);
  const back = (d.getDay() - state.settings.weekStart + 7) % 7;
  d.setDate(d.getDate() - back);
  return d.getTime();
}
function addDays(ts, n) { const d = new Date(ts); d.setDate(d.getDate() + n); return d.getTime(); }
function duration(ms, live) {
  const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  if (h) return h + 'h ' + String(m).padStart(2, '0') + 'm';
  return live ? m + 'm ' + String(s % 60).padStart(2, '0') + 's' : m + 'm';
}
const timeOf = (ts) => new Date(ts).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const dateOf = (ts) => new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const activeShift = () => state.shifts.find((s) => !s.end) || null;
const shiftTotal = (s) => s.deliveries.reduce((a, d) => a + d.amount, 0);
const refNow = () => { const a = activeShift(); return a ? a.start : Date.now(); };
function shiftsOfDay(key) { return state.shifts.filter((s) => dayKey(s.start) === key); }
function shiftsOfWeek(ws) { return state.shifts.filter((s) => weekStartOf(s.start) === ws); }
const sum = (arr, f) => arr.reduce((a, x) => a + f(x), 0);
const dayGoal = (ts) => state.settings.dayGoals[new Date(ts).getDay()] * 100;
const weekBanked = (ws) => sum(shiftsOfWeek(ws).filter((s) => s.end), shiftTotal);

/* two-tap confirm for destructive buttons */
function arm(btn, label, fn) {
  if (btn.classList.contains('arm')) { btn.classList.remove('arm'); clearTimeout(btn._t); btn.textContent = btn._label; fn(); return; }
  btn._label = btn.textContent; btn.textContent = label; btn.classList.add('arm');
  btn._t = setTimeout(() => { btn.classList.remove('arm'); btn.textContent = btn._label; }, 3000);
}

function setGoal(prefix, panel, value, goal) {
  const pct = goal > 0 ? value / goal : (value > 0 ? 1 : 0);
  const over = value > goal;
  $(prefix + '-fill').style.width = Math.min(100, pct * 100) + '%';
  $(prefix + '-text').textContent = over ? 'OVERDRIVE +' + money(value - goal) : goal > 0 ? money(value) + ' / ' + money(goal) : 'NO GOAL SET';
  $(prefix + '-pct').textContent = goal > 0 ? Math.floor(pct * 100) + '%' : '';
  panel.classList.toggle('over', over);
}

/* ---------------- sounds ---------------- */
// Which file plays for each moment. 'key' (keypad tap) and 'count' (count-up tick) have no sound yet.
// gain: volume multiplier; skip: seconds of silence at the start of the file to jump past.
const ADD_SOUND = { url: 'sounds/add.wav', gain: 3.5, skip: 0.04 };   // quiet file with 40ms of lead-in
const SOUNDS = {
  add: ADD_SOUND, goal: ADD_SOUND, total: ADD_SOUND,
  nav: { url: 'sounds/nav.mp3', gain: 1, skip: 0.22 },                // 0.22s of silence before the click
};
let actx = null; const buffers = {};
function audioInit() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (actx || !AC) return;
  // 'ambient' lets sounds mix with music or sat-nav instead of pausing them, and obeys the silent switch.
  try { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; } catch (e) { /* older iOS */ }
  actx = new AC();
  [...new Set(Object.values(SOUNDS).map((s) => s.url))].forEach((url) => {
    fetch(url).then((r) => r.arrayBuffer()).then((data) => actx.decodeAudioData(data, (b) => { buffers[url] = b; }, () => {})).catch(() => {});
  });
}
function audioWake() { audioInit(); if (actx && actx.state !== 'running') actx.resume().catch(() => {}); }
function play(name) {
  const cfg = SOUNDS[name], b = cfg && buffers[cfg.url];
  if (!state.settings.sound || !actx || !b) return;
  audioWake();
  const src = actx.createBufferSource(), gain = actx.createGain();
  src.buffer = b; gain.gain.value = cfg.gain;
  src.connect(gain); gain.connect(actx.destination);
  src.start(0, cfg.skip);
}
document.addEventListener('pointerdown', audioInit, { once: true });
document.addEventListener('click', audioWake, true);

/* ---------------- shift screen ---------------- */
let entry = '';
function renderEntry() {
  const el = $('entry-text');
  el.textContent = '£ ' + (entry || '0.00');
  el.classList.toggle('empty', !entry);
}
function pressKey(k) {
  if (k === '.') { if (entry.includes('.')) return; entry = (entry || '0') + '.'; }
  else {
    const [i, f] = entry.split('.');
    if (f !== undefined) { if (f.length >= 2) return; }
    else if (i === '0') { entry = ''; }
    else if (i.length >= 4) return;
    entry += k;
  }
  renderEntry();
}
function renderTimer() {
  const a = activeShift();
  $('st-time').textContent = a ? duration(Date.now() - a.start, true) : '0m';
}
function renderShift() {
  const a = activeShift();
  app.classList.toggle('on-shift', !!a);
  $('shift-title').textContent = a ? 'ON SHIFT' : 'OFF SHIFT';
  $('shift-title').classList.toggle('live', !!a);
  $('end-shift').hidden = !a;
  renderTimer();
  const today = sum(shiftsOfDay(dayKey(refNow())), shiftTotal);
  $('st-today').textContent = money(today);
  $('st-week').textContent = money(weekBanked(weekStartOf(refNow())));
  const dg = dayGoal(refNow());
  $('dg-target').textContent = dg ? money(dg) : 'DAY OFF';
  setGoal('dg', $('daily-goal'), today, dg);
  const last = a && a.deliveries[a.deliveries.length - 1];
  const u = $('undo-last');
  u.hidden = !last;
  if (last) u.innerHTML = 'LAST ' + money(last.amount) + '<u>UNDO</u>';
  const n = shiftsOfDay(dayKey(Date.now())).length;
  $('off-hint').textContent = n ? 'Shifts today: ' + n + '. Start another to log more deliveries.' : 'Start a shift to log deliveries.';
  renderEntry();
}
function renderTodayList() {
  const rows = [];
  shiftsOfDay(dayKey(refNow())).forEach((s) => s.deliveries.forEach((d) => rows.push({ s, d })));
  rows.sort((x, y) => y.d.ts - x.d.ts);
  const list = $('today-list');
  list.innerHTML = rows.length ? '' : '<div class="empty-list">No deliveries logged today.</div>';
  rows.forEach(({ s, d }) => {
    const el = document.createElement('div'); el.className = 'item';
    el.innerHTML = '<div class="main"><span>' + timeOf(d.ts) + '</span></div><span class="amt">' + money(d.amount) + '</span><button class="del" aria-label="Delete">✕</button>';
    el.querySelector('.del').onclick = (e) => arm(e.currentTarget, '?', () => {
      s.deliveries = s.deliveries.filter((x) => x.id !== d.id); save(); renderAll(); renderTodayList();
    });
    list.appendChild(el);
  });
}

$('keypad').addEventListener('click', (e) => { const k = e.target.dataset.k; if (k) pressKey(k); });
$('key-back').onclick = () => { entry = entry.slice(0, -1); renderEntry(); };
$('add-delivery').onclick = () => {
  const a = activeShift(), amt = parseMoney(entry);
  if (!a || !amt) return;
  const dg = dayGoal(a.start), before = sum(shiftsOfDay(dayKey(a.start)), shiftTotal);
  a.deliveries.push({ id: uid(), ts: Date.now(), amount: amt });
  play(dg > 0 && before < dg && before + amt >= dg ? 'goal' : 'add');
  entry = ''; save(); renderShift();
};
$('undo-last').onclick = () => { const a = activeShift(); if (a && a.deliveries.pop()) { save(); renderShift(); } };
$('start-shift').onclick = () => {
  if (activeShift()) return;
  state.shifts.push({ id: uid(), start: Date.now(), end: null, deliveries: [] });
  entry = ''; save(); renderAll();
};
$('st-today-btn').onclick = () => { renderTodayList(); $('sheet-today').hidden = false; };
$('sheet-today').addEventListener('click', (e) => { if (e.target.id === 'sheet-today' || 'close' in e.target.dataset) $('sheet-today').hidden = true; });

/* ---------------- end of shift ---------------- */
let raf = 0;
$('end-shift').onclick = (e) => arm(e.currentTarget, 'TAP TO CONFIRM', endShift);
function endShift() {
  const a = activeShift(); if (!a) return;
  const ws = weekStartOf(a.start), from = weekBanked(ws), earned = shiftTotal(a), goal = state.settings.weeklyGoal;
  a.end = Date.now(); save();
  $('end-time').textContent = duration(a.end - a.start);
  $('end-count').textContent = a.deliveries.length;
  $('end-shift-fig').textContent = money(earned);
  const fig = $('end-week-fig'), panel = $('end-goal');
  const paint = (v) => {
    fig.textContent = money(Math.round(v));
    fig.classList.toggle('over', goal > 0 && v > goal);
    setGoal('end', panel, Math.round(v), goal);
  };
  fig.classList.remove('pop'); paint(from);
  $('end-backup').textContent = 'BACK UP DATA'; $('end-backup').classList.remove('did');
  $('end-backup-msg').textContent = backupAge();
  $('shift-end').hidden = false;
  renderAll();
  const dur = earned ? Math.min(2600, 1200 + earned / 6) : 0, t0 = performance.now() + 650;
  cancelAnimationFrame(raf);
  const step = (t) => {
    const k = dur ? Math.min(1, Math.max(0, (t - t0) / dur)) : 1;
    paint(from + earned * (1 - Math.pow(1 - k, 3)));   // ease-out lerp
    if (k < 1) raf = requestAnimationFrame(step); else { void fig.offsetWidth; fig.classList.add('pop'); if (earned) play('total'); }
  };
  raf = requestAnimationFrame(step);
}
$('end-done').onclick = () => { cancelAnimationFrame(raf); $('shift-end').hidden = true; renderAll(); };

/* ---------------- weekly ---------------- */
let weekOffset = 0;
function renderWeekly() {
  const cur = weekStartOf(refNow());
  const ws = weekStartOf(addDays(cur, weekOffset * 7) + DAY / 2);
  const we = addDays(ws, 6);
  $('wk-label').textContent = weekOffset === 0 ? 'THIS WEEK' : dateOf(ws).toUpperCase() + ' – ' + dateOf(we).toUpperCase();
  $('wk-next').disabled = weekOffset >= 0;
  const shifts = shiftsOfWeek(ws), banked = weekBanked(ws), goal = state.settings.weeklyGoal;
  const all = sum(shifts, shiftTotal), live = all - banked;
  $('wk-total').textContent = money(banked);
  setGoal('wg', $('weekly-goal'), banked, goal);
  if (live > 0) $('wg-text').textContent += '  ·  +' + money(live) + ' this shift';

  const days = [];
  for (let i = 0; i < 7; i++) { const ts = addDays(ws, i); days.push({ ts, goal: dayGoal(ts), total: sum(shiftsOfDay(dayKey(ts)).filter((s) => weekStartOf(s.start) === ws), shiftTotal) }); }
  const max = Math.max(...days.map((d) => Math.max(d.total, d.goal)), 1), todayK = dayKey(refNow());
  $('wk-days').innerHTML = days.map((d) =>
    '<div class="day' + (d.total > d.goal ? ' over' : '') + (dayKey(d.ts) === todayK ? ' today' : '') + '">' +
    '<em>' + (d.total ? '£' + Math.round(d.total / 100) : '') + '</em>' +
    '<div class="col"><i style="height:' + (d.total / max * 100) + '%"></i>' + (d.goal ? '<u style="bottom:' + (d.goal / max * 100) + '%"></u>' : '') + '</div>' +
    '<small>' + DAYNAMES[new Date(d.ts).getDay()].toUpperCase() + '</small></div>').join('');

  const now = Date.now();
  const ms = sum(shifts, (s) => (s.end || now) - s.start), count = sum(shifts, (s) => s.deliveries.length);
  const best = days.reduce((a, d) => (d.total > a.total ? d : a), { total: 0 });
  const dailyOD = sum(days, (d) => Math.max(0, d.total - d.goal));
  const tiles = [
    ['WEEKLY OVERDRIVE', goal > 0 && banked > goal ? '+' + money(banked - goal) : '—', banked > goal],
    ['DAILY OVERDRIVE', dailyOD ? '+' + money(dailyOD) : '—', dailyOD > 0],
    ['TIME ON SHIFT', ms ? duration(ms) : '—'],
    ['PER HOUR', ms > 60000 && all ? money(Math.round(all / (ms / 3600000))) : '—'],
    ['DELIVERIES', count || '—'],
    ['AVG DELIVERY', count ? money(Math.round(all / count)) : '—'],
    ['BEST DAY', best.total ? DAYNAMES[new Date(best.ts).getDay()] + ' ' + money(best.total) : '—'],
    ['SHIFTS', shifts.length || '—'],
  ];
  $('wk-tiles').innerHTML = tiles.map((t) => '<div class="tile"><small>' + t[0] + '</small><b' + (t[2] ? ' class="od"' : '') + '>' + t[1] + '</b></div>').join('');
}
$('wk-prev').onclick = () => { weekOffset--; renderWeekly(); };
$('wk-next').onclick = () => { if (weekOffset < 0) weekOffset++; renderWeekly(); };

/* ---------------- car / fuel ---------------- */
// A cycle starts at a refuel logged from Reserve and ends at the next refuel logged from Reserve.
function fuelCycles() {
  const entries = state.fuel.slice().sort((a, b) => a.ts - b.ts);
  const cycles = []; let cur = null;
  entries.forEach((f) => {
    if (f.before === 'reserve') { if (cur) cur.end = f.ts; cur = { start: f.ts, end: null, fuel: f.amount, earn: 0 }; cycles.push(cur); }
    else if (cur) cur.fuel += f.amount;
  });
  state.shifts.forEach((s) => s.deliveries.forEach((d) => {
    const c = cycles.find((c) => d.ts >= c.start && (c.end === null || d.ts < c.end));
    if (c) c.earn += d.amount;
  }));
  cycles.forEach((c) => { c.cp1d = c.earn > 0 ? Math.round(c.fuel / c.earn * 10000) : null; });
  return cycles;
}
function drawGauge(level) {
  const frac = level ? LEVELS.find((l) => l.id === level).frac : 0;
  const arc = 'M12 66A48 48 0 0 1 108 66';
  const a = Math.PI * (1 - frac), nx = 60 + 34 * Math.cos(a), ny = 66 - 34 * Math.sin(a);
  let ticks = '';
  for (let i = 0; i <= 4; i++) { const t = Math.PI * (1 - i / 4); ticks += '<line x1="' + (60 + 40 * Math.cos(t)) + '" y1="' + (66 - 40 * Math.sin(t)) + '" x2="' + (60 + 34 * Math.cos(t)) + '" y2="' + (66 - 34 * Math.sin(t)) + '" stroke="#fff" stroke-opacity=".5" stroke-width="1.5"/>'; }
  $('gauge-svg').innerHTML =
    '<defs><linearGradient id="gg" x1="0" x2="1"><stop offset="0" stop-color="#ff4d5e"/><stop offset=".35" stop-color="#ff3fa4"/><stop offset="1" stop-color="#ffd9ec"/></linearGradient></defs>' +
    '<path d="' + arc + '" fill="none" stroke="rgba(255,255,255,.14)" stroke-width="9" stroke-linecap="round"/>' +
    (level ? '<path d="' + arc + '" fill="none" stroke="url(#gg)" stroke-width="9" stroke-linecap="round" pathLength="100" stroke-dasharray="' + (frac * 100) + ' 100"/>' : '') +
    ticks +
    (level ? '<line x1="60" y1="66" x2="' + nx + '" y2="' + ny + '" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/>' : '') +
    '<circle cx="60" cy="66" r="4" fill="#fff"/>' +
    '<text x="8" y="73" font-size="9" font-weight="700" fill="#b9a6c4" font-family="sans-serif">R</text><text x="106" y="73" font-size="9" font-weight="700" fill="#b9a6c4" font-family="sans-serif">F</text>';
  $('gauge-label').textContent = level ? LEVELS.find((l) => l.id === level).name.toUpperCase() : '—';
}
const cp = (v) => (v === null || v === undefined ? '—' : money(v));
function renderCar() {
  const cycles = fuelCycles(), cur = cycles.length && !cycles[cycles.length - 1].end ? cycles[cycles.length - 1] : null;
  const done = cycles.filter((c) => c.end), rated = done.filter((c) => c.cp1d !== null);
  drawGauge(state.level);
  $('level-pick').innerHTML = LEVELS.map((l) => '<button data-l="' + l.id + '"' + (state.level === l.id ? ' class="on"' : '') + '>' + l.name.toUpperCase() + '</button>').join('');
  $('cy-earn').textContent = money(cur ? cur.earn : 0);
  $('cy-fuel').textContent = money(cur ? cur.fuel : 0);
  $('cy-net').textContent = money(cur ? cur.earn - cur.fuel : 0);
  $('cy-cp1d').textContent = cp(cur ? cur.cp1d : null);
  $('cy-hint').textContent = !cur ? 'Log a refuel with Reserve as the before-level to start your first fuel cycle.'
    : state.level === 'reserve' ? 'At reserve. Log your refuel to close this cycle and fix its CP1D.'
    : 'Cycle started ' + dateOf(cur.start) + '. CP1D is provisional until your next refuel from Reserve.';
  $('fs-prev').textContent = cp(done.length ? done[done.length - 1].cp1d : null);
  const tf = sum(rated, (c) => c.fuel), te = sum(rated, (c) => c.earn);
  $('fs-avg').textContent = cp(te ? Math.round(tf / te * 10000) : null);
  $('fs-best').textContent = cp(rated.length ? Math.min(...rated.map((c) => c.cp1d)) : null);
  $('fs-worst').textContent = cp(rated.length ? Math.max(...rated.map((c) => c.cp1d)) : null);
  $('fs-total').textContent = money(sum(state.fuel, (f) => f.amount));

  const hc = $('hist-cycles');
  hc.innerHTML = cycles.length ? '' : '<div class="empty-list">No fuel cycles yet.</div>';
  cycles.slice().reverse().forEach((c) => {
    const el = document.createElement('div'); el.className = 'item';
    el.innerHTML = '<div class="main"><b>' + dateOf(c.start) + ' – ' + (c.end ? dateOf(c.end) : 'now') + '</b><span>Earned ' + money(c.earn) + ' · Fuel ' + money(c.fuel) + ' · After fuel ' + money(c.earn - c.fuel) + '</span></div><span class="amt">' + cp(c.cp1d) + (c.end ? '' : '*') + '</span>';
    hc.appendChild(el);
  });
  const hf = $('hist-fuel');
  hf.innerHTML = state.fuel.length ? '' : '<div class="empty-list">No refuels logged yet.</div>';
  const nm = (id) => (LEVELS.find((l) => l.id === id) || { name: '?' }).name;
  state.fuel.slice().sort((a, b) => b.ts - a.ts).forEach((f) => {
    const el = document.createElement('div'); el.className = 'item';
    el.innerHTML = '<div class="main"><b>' + nm(f.before) + ' → ' + nm(f.after) + '</b><span>' + dateOf(f.ts) + ', ' + timeOf(f.ts) + '</span></div><span class="amt">' + money(f.amount) + '</span><button class="del" aria-label="Delete">✕</button>';
    el.querySelector('.del').onclick = (e) => arm(e.currentTarget, '?', () => { state.fuel = state.fuel.filter((x) => x.id !== f.id); save(); renderCar(); });
    hf.appendChild(el);
  });
}
function fillFuelForm() {
  const opts = (sel) => LEVELS.map((l) => '<option value="' + l.id + '"' + (l.id === sel ? ' selected' : '') + '>' + l.name + '</option>').join('');
  $('fuel-before').innerHTML = opts(state.level && state.level !== 'full' ? state.level : 'reserve');
  $('fuel-after').innerHTML = opts('full');
}
$('add-fuel').onclick = () => {
  const before = $('fuel-before').value, after = $('fuel-after').value, amount = parseMoney($('fuel-amount').value);
  const idx = (id) => LEVELS.findIndex((l) => l.id === id), err = $('fuel-err');
  err.hidden = true;
  if (!amount) { err.textContent = 'Enter the amount spent.'; err.hidden = false; return; }
  if (idx(after) <= idx(before)) { err.textContent = 'The level after refuelling must be higher than before.'; err.hidden = false; return; }
  state.fuel.push({ id: uid(), ts: Date.now(), before, after, amount });
  state.level = after; save();
  $('fuel-amount').value = ''; $('fuel-amount').blur();
  fillFuelForm(); renderCar();
};
$('level-pick').addEventListener('click', (e) => { const l = e.target.dataset.l; if (l) { state.level = l; save(); fillFuelForm(); renderCar(); } });
document.querySelector('.tabs').addEventListener('click', (e) => {
  const t = e.target.dataset.tab; if (!t) return;
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b === e.target));
  $('car-fuel').hidden = t !== 'fuel'; $('car-history').hidden = t !== 'history';
});

/* ---------------- settings ---------------- */
function renderSettings() {
  $('set-weekly').value = (state.settings.weeklyGoal / 100).toFixed(0);
  $('set-weekstart').innerHTML = [1, 2, 3, 4, 5, 6, 0].map((d) => '<option value="' + d + '"' + (d === state.settings.weekStart ? ' selected' : '') + '>' + DAYFULL[d] + '</option>').join('');
  $('set-sound').value = state.settings.sound ? 'on' : 'off';
  renderSplit();
  $('version').textContent = 'Delivery Tracker ' + VERSION;
  if (!$('backup-msg').textContent) $('backup-msg').textContent = backupAge();
}

/* daily goals: one slider per day in pounds, always adding up to the weekly goal */
const pins = new Set();
function setSplit(d, v) {
  const sp = state.settings.dayGoals, W = state.settings.weeklyGoal / 100, idx = [0, 1, 2, 3, 4, 5, 6];
  const free = idx.filter((i) => i !== d && !pins.has(i));
  const locked = sum(idx.filter((i) => i !== d && pins.has(i)), (i) => sp[i]);
  v = free.length ? Math.max(0, Math.min(W - locked, Math.round(v) || 0)) : W - locked;
  const shares = distribute(W - locked - v, free.map((i) => sp[i]));
  free.forEach((i, k) => { sp[i] = shares[k]; });
  sp[d] = v; pins.add(d);
}
function updateSplit(skip) {
  const W = state.settings.weeklyGoal / 100;
  document.querySelectorAll('.split-row').forEach((row) => {
    const d = +row.dataset.d, v = state.settings.dayGoals[d], r = row.querySelector('input[type=range]'), t = row.querySelector('.money input');
    r.max = W; r.value = v; r.style.setProperty('--p', (W ? v / W * 100 : 0) + '%');
    if (t !== skip) t.value = v;
    row.classList.toggle('off', v === 0);
    const pin = row.querySelector('.pin');
    pin.classList.toggle('on', pins.has(d)); pin.textContent = pins.has(d) ? '🔒' : '🔓';
  });
}
function renderSplit() {
  const order = [0, 1, 2, 3, 4, 5, 6].map((i) => (i + state.settings.weekStart) % 7);
  $('split').innerHTML = order.map((d) => '<div class="split-row" data-d="' + d + '"><span class="dn">' + DAYNAMES[d].toUpperCase() + '</span><input type="range" min="0" step="1" aria-label="' + DAYFULL[d] + ' goal"><span class="money"><em>£</em><input inputmode="numeric" maxlength="5" aria-label="' + DAYFULL[d] + ' goal in pounds"></span><button class="pin" aria-label="Lock ' + DAYFULL[d] + '"></button></div>').join('');
  updateSplit();
}
$('split').addEventListener('input', (e) => {
  if (e.target.type !== 'range') return;
  setSplit(+e.target.closest('.split-row').dataset.d, +e.target.value); updateSplit();
});
$('split').addEventListener('change', (e) => {
  if (e.target.type !== 'range') { setSplit(+e.target.closest('.split-row').dataset.d, parseFloat(e.target.value)); updateSplit(); }
  save(); renderShift(); renderWeekly();
});
$('split').addEventListener('click', (e) => {
  const b = e.target.closest('.pin'); if (!b) return;
  const d = +b.closest('.split-row').dataset.d;
  if (pins.has(d)) pins.delete(d); else pins.add(d);
  updateSplit();
});
$('split-even').onclick = () => { state.settings.dayGoals = distribute(state.settings.weeklyGoal / 100, WEEK7); pins.clear(); save(); renderAll(); };
$('set-weekly').onchange = (e) => {
  // whole pounds only; the days keep their proportions when the weekly goal changes
  const W = Math.round(parseMoney(e.target.value) / 100);
  state.settings.dayGoals = distribute(W, state.settings.dayGoals); state.settings.weeklyGoal = W * 100;
  pins.clear(); save(); renderAll();
};
$('set-sound').onchange = (e) => { state.settings.sound = e.target.value === 'on'; save(); play('add'); };
$('set-weekstart').onchange = (e) => { state.settings.weekStart = +e.target.value; weekOffset = 0; save(); renderAll(); };
const BK = 'deliveryTracker.lastBackup';
function backupAge() {
  const t = +localStorage.getItem(BK);
  if (!t) return 'Never backed up.';
  const d = Math.floor((Date.now() - t) / DAY);
  return 'Last backup: ' + (d < 1 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago') + '.';
}
// Opens the share sheet (Save to Files / iCloud Drive on iPhone); falls back to a plain download elsewhere.
async function backup() {
  const name = 'delivery-tracker-' + dayKey(Date.now()) + '.json';
  const file = new File([JSON.stringify(state, null, 1)], name, { type: 'application/json' });
  let shared = false;
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); shared = true; }
  } catch (e) { if (e && e.name === 'AbortError') return false; }
  if (!shared) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  localStorage.setItem(BK, Date.now());
  return true;
}
$('export').onclick = async () => { if (await backup()) $('backup-msg').textContent = 'Backup saved. ' + backupAge(); };
$('end-backup').onclick = async () => {
  const b = $('end-backup');
  if (await backup()) { b.textContent = 'BACKED UP ✓'; b.classList.add('did'); $('end-backup-msg').textContent = ''; }
};
$('import').onclick = () => $('import-file').click();
$('import-file').onchange = (e) => {
  const f = e.target.files[0]; if (!f) return;
  const r = new FileReader();
  r.onload = () => {
    let d = null; try { d = normalise(JSON.parse(r.result)); } catch (x) { /* handled below */ }
    if (!d) { $('backup-msg').textContent = 'That file is not a Delivery Tracker backup.'; return; }
    state = d; save(); weekOffset = 0; fillFuelForm(); renderAll();
    $('backup-msg').textContent = 'Backup restored.';
  };
  r.readAsText(f); e.target.value = '';
};
$('reset').onclick = (e) => arm(e.currentTarget, 'TAP AGAIN TO ERASE EVERYTHING', () => { state = blank(); save(); weekOffset = 0; fillFuelForm(); renderAll(); });

/* ---------------- navigation & boot ---------------- */
function show(name) {
  ['shift', 'weekly', 'car', 'settings'].forEach((s) => { $('screen-' + s).hidden = s !== name; });
  document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.screen === name));
  if (name === 'weekly') weekOffset = 0;
  renderAll();
}
$('nav').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { play('nav'); show(b.dataset.screen); } });
function renderAll() { renderShift(); renderWeekly(); renderCar(); renderSettings(); }

fillFuelForm();
renderAll();
setInterval(renderTimer, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) renderAll(); });
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  // Check for a new version every time the app comes to the front, and switch to it as soon as it is ready.
  const had = !!navigator.serviceWorker.controller; let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !reloaded) { reloaded = true; location.reload(); } });
  navigator.serviceWorker.register('sw.js').then((reg) => {
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(() => {});
}

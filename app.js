'use strict';
/* Delivery Tracker — all data lives in localStorage on this device. Money is stored in pence. */

const VERSION = '1.11.0';
const KEY = 'deliveryTracker.v1';
const DAY = 86400000;
// Gauge positions used by versions before 1.6, kept so old saved data still loads.
const OLD_LEVELS = { reserve: 0.05, quarter: 0.25, half: 0.5, three: 0.75, full: 1 };
const frac01 = (v, dflt) => (typeof v === 'number' && isFinite(v) ? Math.max(0, Math.min(1, v)) : v in OLD_LEVELS ? OLD_LEVELS[v] : dflt);
const DAYNAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAYFULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const $ = (id) => document.getElementById(id);
const app = $('app');

/* ---------------- state ---------------- */
// Each weekday's goal in whole pounds (index 0 = Sunday); the seven always add up to the weekly goal.
function distribute(total, weights, unit) {
  // share out in multiples of `unit` (e.g. £5) when the total allows it, otherwise to the pound
  if (unit > 1 && total % unit === 0) return distribute(total / unit, weights).map((n) => n * unit);
  const base = weights.reduce((a, n) => a + n, 0);
  const raw = weights.map((w) => (base ? w / base * total : total / weights.length));
  const out = raw.map(Math.floor);
  let left = total - out.reduce((a, n) => a + n, 0);
  raw.map((r, k) => [r - out[k], k]).sort((x, y) => y[0] - x[0]).forEach(([, k]) => { if (left > 0) { out[k]++; left--; } });
  return out;
}
// No day's goal may exceed DAY_CAP, so the weekly goal tops out at seven capped days.
const DAY_CAP = 200, WEEK_CAP = DAY_CAP * 7, DEFAULT_WEEK = 600;
// Standard split of the weekly goal, returned with index 0 = Sunday. Monday to Thursday are always equal.
//  - Up to £800: weekdays 1 share, Friday and Saturday 3 shares, Sunday 2 (£600 gives 50 50 50 50 150 150 100).
//  - Above £800 Friday and Saturday sit at the £200 cap and the other five days share the rest equally
//    (£1,000 gives 120 on Mon-Thu and Sun, 200 on Fri and Sat).
function defaultDays(W) {
  W = Math.max(0, Math.min(WEEK_CAP, W));
  const f5 = (n) => Math.floor(n / 5) * 5;
  let w, fs, sun;
  if (W / 12 * 3 <= DAY_CAP) {
    w = Math.min(f5(W / 4), Math.round(W / 12 / 5) * 5);
    const rest = W - 4 * w;
    fs = Math.min(DAY_CAP, f5(rest * 3 / 8)); sun = rest - 2 * fs;
  } else {
    fs = DAY_CAP;
    const rest = W - 2 * fs;
    w = f5(rest / 5); sun = rest - 4 * w;
    if (sun > DAY_CAP) { w = Math.ceil((rest - DAY_CAP) / 4); sun = rest - 4 * w; }
  }
  return [sun, w, w, w, w, fs, fs];
}
// Like distribute, but no share may exceed `cap`; anything over is passed on to the days still under it.
function distributeCapped(total, weights, unit, cap) {
  const out = weights.map(() => 0);
  let idx = weights.map((_, i) => i), left = total;
  while (idx.length) {
    const sh = distribute(left, idx.map((i) => weights[i]), unit);
    const over = idx.filter((i, k) => sh[k] > cap);
    if (!over.length) { idx.forEach((i, k) => { out[i] = sh[k]; }); break; }
    over.forEach((i) => { out[i] = cap; left -= cap; });
    idx = idx.filter((i) => !over.includes(i));
  }
  return out;
}
const nums7 = (s) => Array.isArray(s) && s.length === 7 && s.every((n) => Number.isFinite(n) && n >= 0);
function fixSettings(s) {
  // one-off: move data saved before 1.9 onto the new £600 default and its standard split
  if (s.defaultsV !== 2) { s.weeklyGoal = DEFAULT_WEEK * 100; s.dayGoals = defaultDays(DEFAULT_WEEK); s.defaultsV = 2; delete s.split; }
  s.weeklyGoal = Math.min(WEEK_CAP, Math.max(0, Math.round((+s.weeklyGoal || 0) / 100))) * 100;
  const W = s.weeklyGoal / 100;
  const ok = nums7(s.dayGoals) && s.dayGoals.every((n) => Number.isInteger(n) && n <= DAY_CAP) && s.dayGoals.reduce((a, n) => a + n, 0) === W;
  if (nums7(s.split)) s.dayGoals = distributeCapped(W, s.split, 1, DAY_CAP);   // older versions stored percentages in `split`
  else if (!ok) s.dayGoals = defaultDays(W);
  delete s.split; delete s.dailyGoal;
  s.sound = s.sound !== false;
  return s;
}
function blank() {
  return { v: 1, settings: { weeklyGoal: DEFAULT_WEEK * 100, weekStart: 1, sound: true, defaultsV: 2, dayGoals: defaultDays(DEFAULT_WEEK) }, shifts: [], fuel: [], food: [], maint: [], personal: [], level: 1 };
}
function normalise(d) {
  const b = blank();
  if (!d || typeof d !== 'object' || !Array.isArray(d.shifts) || !Array.isArray(d.fuel)) return null;
  return {
    v: 1,
    // defaultsV must come from the saved data itself, not from the blank template, or the one-off migration is skipped
    settings: fixSettings(Object.assign(b.settings, d.settings || {}, { defaultsV: (d.settings || {}).defaultsV })),
    shifts: d.shifts.filter((s) => s && typeof s.start === 'number' && Array.isArray(s.deliveries)),
    fuel: d.fuel.filter((f) => f && typeof f.ts === 'number' && typeof f.amount === 'number').map((f) => ({ id: f.id || uid(), ts: f.ts, amount: f.amount, before: frac01(f.before, 0.05) })),
    food: (Array.isArray(d.food) ? d.food : []).filter((f) => f && typeof f.ts === 'number' && typeof f.amount === 'number'),
    personal: (Array.isArray(d.personal) ? d.personal : []).filter((f) => f && typeof f.ts === 'number' && typeof f.amount === 'number'),
    maint: (Array.isArray(d.maint) ? d.maint : []).filter((f) => f && typeof f.ts === 'number' && typeof f.amount === 'number'),
    level: frac01(d.level, 1),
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
// Time actually worked: paused stretches are left out. `paused` is the total paused so far, `pausedAt` is set while paused.
const worked = (s) => (s.end || s.pausedAt || Date.now()) - s.start - (s.paused || 0);
const shiftTotal = (s) => s.deliveries.reduce((a, d) => a + d.amount, 0);
// Every shift belongs to one day, fixed when it starts (`day`); running, pausing or ending past midnight never moves it.
const dayTs = (key) => { const p = key.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2], 12).getTime(); };   // noon of that day
const shiftDay = (s) => s.day || dayKey(s.start);
// The day the next shift will count towards. You can pick it on the start screen (today or up to 6 days back);
// otherwise it is today, or the day of a shift that ended in the last 3 hours (so a restart after midnight stays put).
let picked = null;
function startDay() {
  const today = dayKey(Date.now()), back = (k) => Math.round((dayTs(today) - dayTs(k)) / DAY);
  if (picked && Date.now() - picked.at < 6 * 3600000 && back(picked.day) >= 0 && back(picked.day) <= 6) return picked.day;
  picked = null;
  const last = state.shifts.filter((s) => s.end).sort((a, b) => b.end - a.end)[0];
  return last && Date.now() - last.end < 3 * 3600000 && back(shiftDay(last)) >= 0 ? shiftDay(last) : today;
}
const refNow = () => { const a = activeShift(); return dayTs(a ? shiftDay(a) : startDay()); };
function shiftsOfDay(key) { return state.shifts.filter((s) => shiftDay(s) === key); }
function shiftsOfWeek(ws) { return state.shifts.filter((s) => weekStartOf(dayTs(shiftDay(s))) === ws); }
const sum = (arr, f) => arr.reduce((a, x) => a + f(x), 0);
const dayGoal = (ts) => state.settings.dayGoals[new Date(ts).getDay()] * 100;
const weekBanked = (ws) => sum(shiftsOfWeek(ws).filter((s) => s.end), shiftTotal);

/* two-tap confirm for destructive buttons */
function arm(btn, label, fn) {
  if (btn.classList.contains('arm')) { btn.classList.remove('arm'); clearTimeout(btn._t); btn.innerHTML = btn._label; fn(); return; }
  btn._label = btn.innerHTML; btn.textContent = label; btn.classList.add('arm');
  btn._t = setTimeout(() => { btn.classList.remove('arm'); btn.innerHTML = btn._label; }, 3000);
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
  confirm: { url: 'sounds/confirm.mp3', gain: 1, skip: 0.07 },        // starting or confirming something
  end: { url: 'sounds/end.mp3', gain: 1, skip: 0.11 },                // stopping, pausing, Done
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
  $('st-time').textContent = a ? duration(worked(a), true) : '0m';
}
function renderShift() {
  const a = activeShift();
  app.classList.toggle('on-shift', !!a);
  const paused = !!(a && a.pausedAt);
  $('shift-title').textContent = a ? (paused ? 'PAUSED' : 'ON SHIFT') : 'OFF SHIFT';
  $('shift-title').classList.toggle('live', !!a && !paused);
  $('shift-ctl').hidden = !a;
  const pb = $('pause-shift');
  pb.classList.toggle('resume', paused);
  pb.setAttribute('aria-label', paused ? 'Resume shift' : 'Pause shift');
  pb.innerHTML = paused ? '<svg viewBox="0 0 24 24"><path d="M7 4.5v15a1 1 0 0 0 1.500.900l12.500-7.500a1 1 0 0 0 0-1.800L8.500 3.600A1 1 0 0 0 7 4.500z" fill="currentColor"/></svg>'
    : '<svg viewBox="0 0 24 24"><rect x="5" y="4" width="5" height="16" rx="1.500" fill="currentColor"/><rect x="14" y="4" width="5" height="16" rx="1.500" fill="currentColor"/></svg>';
  renderTimer();
  const today = sum(shiftsOfDay(dayKey(refNow())), shiftTotal);
  $('st-today').textContent = money(today);
  $('st-week').textContent = money(weekBanked(weekStartOf(refNow())));
  const dg = dayGoal(refNow());
  $('dg-target').textContent = dg ? money(dg) : 'DAY OFF';
  setGoal('dg', $('daily-goal'), today, dg);
  $('sw-target').textContent = money(state.settings.weeklyGoal);
  setGoal('sw', $('shift-weekly-goal'), weekBanked(weekStartOf(refNow())), state.settings.weeklyGoal);
  const last = a && a.deliveries[a.deliveries.length - 1];
  const u = $('undo-last');
  u.hidden = !last;
  if (last) u.innerHTML = 'LAST ' + money(last.amount) + '<u>UNDO</u>';
  const day = dayKey(refNow()), ago = Math.round((dayTs(dayKey(Date.now())) - dayTs(day)) / DAY);
  const dname = DAYNAMES[new Date(dayTs(day)).getDay()].toUpperCase();
  $('st-today-lbl').textContent = (ago === 0 ? 'TODAY' : dname) + ' ›';
  $('day-label').textContent = dname + ' ' + dateOf(dayTs(day)).toUpperCase() + (ago === 0 ? ' · TODAY' : ago === 1 ? ' · YESTERDAY' : '');
  $('day-prev').disabled = ago >= 6; $('day-next').disabled = ago <= 0;
  const n = shiftsOfDay(day).length;
  $('off-hint').textContent = n ? 'Shifts already on this day: ' + n + '. Another shift adds to the same day.' : 'Start a shift to log deliveries.';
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
  const dg = dayGoal(dayTs(shiftDay(a))), before = sum(shiftsOfDay(shiftDay(a)), shiftTotal);
  a.deliveries.push({ id: uid(), ts: Date.now(), amount: amt });
  play(dg > 0 && before < dg && before + amt >= dg ? 'goal' : 'add');
  entry = ''; save(); renderShift();
};
$('undo-last').onclick = () => { const a = activeShift(); if (a && a.deliveries.pop()) { save(); renderShift(); } };
$('start-shift').onclick = () => {
  if (activeShift()) return;
  state.shifts.push({ id: uid(), start: Date.now(), day: startDay(), end: null, deliveries: [] });
  picked = null;
  play('confirm');
  entry = ''; save(); renderAll();
};
const pickDay = (step) => {
  const day = dayKey(addDays(dayTs(startDay()), step)), ago = Math.round((dayTs(dayKey(Date.now())) - dayTs(day)) / DAY);
  if (activeShift() || ago < 0 || ago > 6) return;
  picked = { day, at: Date.now() }; play('nav'); renderAll();
};
$('day-prev').onclick = () => pickDay(-1);
$('day-next').onclick = () => pickDay(1);
$('st-today-btn').onclick = () => { renderTodayList(); $('sheet-today').hidden = false; };
$('sheet-today').addEventListener('click', (e) => { if (e.target.id === 'sheet-today' || 'close' in e.target.dataset) $('sheet-today').hidden = true; });

/* ---------------- end of shift ---------------- */
let raf = 0;
$('pause-shift').onclick = () => {
  const a = activeShift(); if (!a) return;
  if (a.pausedAt) { a.paused = (a.paused || 0) + (Date.now() - a.pausedAt); a.pausedAt = null; play('confirm'); }
  else { a.pausedAt = Date.now(); play('end'); }
  save(); renderShift();
};
$('end-shift').onclick = (e) => { play(e.currentTarget.classList.contains('arm') ? 'confirm' : 'end'); arm(e.currentTarget, 'END SHIFT?', endShift); };
function endShift() {
  const a = activeShift(); if (!a) return;
  const ws = weekStartOf(dayTs(shiftDay(a))), from = weekBanked(ws), earned = shiftTotal(a), goal = state.settings.weeklyGoal;
  a.end = Date.now();
  if (a.pausedAt) { a.paused = (a.paused || 0) + (a.end - a.pausedAt); a.pausedAt = null; }
  save();
  $('end-time').textContent = duration(worked(a));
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
$('end-done').onclick = () => { play('end'); cancelAnimationFrame(raf); $('shift-end').hidden = true; renderAll(); };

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
  for (let i = 0; i < 7; i++) { const ts = addDays(ws, i); days.push({ ts, goal: dayGoal(ts), total: sum(shiftsOfDay(dayKey(ts)), shiftTotal) }); }
  const max = Math.max(...days.map((d) => Math.max(d.total, d.goal)), 1), todayK = dayKey(refNow());
  $('wk-days').innerHTML = days.map((d) =>
    '<div class="day' + (d.total > d.goal ? ' over' : '') + (dayKey(d.ts) === todayK ? ' today' : '') + '">' +
    '<em>' + (d.total ? '£' + Math.round(d.total / 100) : '') + '</em>' +
    '<div class="col"><i style="height:' + (d.total / max * 100) + '%"></i>' + (d.goal ? '<u style="bottom:' + (d.goal / max * 100) + '%"></u>' : '') + '</div>' +
    '<small>' + DAYNAMES[new Date(d.ts).getDay()].toUpperCase() + '</small></div>').join('');

  const now = Date.now();
  const ms = sum(shifts, worked), count = sum(shifts, (s) => s.deliveries.length);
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
  const ids = new Set(); shifts.forEach((s) => s.deliveries.forEach((d) => ids.add(d.id)));
  const fuelUsed = fuelUsedFor(ids), food = sum(state.food.filter((f) => weekStartOf(f.ts) === ws), (f) => f.amount);
  const inWeek = (list) => sum(list.filter((f) => weekStartOf(f.ts) === ws), (f) => f.amount), maint = inWeek(state.maint), pers = inWeek(state.personal);
  const costRow = (icon, label, value, cls) => '<div><svg class="ic"><use href="#i-' + icon + '"/></svg><span>' + label + '</span><b' + (cls ? ' class="' + cls + '"' : '') + '>' + value + '</b></div>';
  $('wk-costs').innerHTML = costRow('scooter', 'EARNED', money(all)) + costRow('pump', 'FUEL USED (EST.)', fuelUsed ? '-' + money(fuelUsed) : '—') +
    costRow('food', 'FOOD & DRINK', food ? '-' + money(food) : '—') + costRow('car', 'CAR MAINTENANCE', maint ? '-' + money(maint) : '—') +
    costRow('cash', 'PERSONAL', pers ? '-' + money(pers) : '—') + costRow('bars', 'KEPT', money(all - fuelUsed - food - maint - pers), 'boxed');
  $('wk-tiles').innerHTML = tiles.map((t) => '<div class="tile"><small>' + t[0] + '</small><b' + (t[2] ? ' class="od"' : '') + '>' + t[1] + '</b></div>').join('');
}
$('wk-prev').onclick = () => { weekOffset--; renderWeekly(); };
$('wk-next').onclick = () => { if (weekOffset < 0) weekOffset++; renderWeekly(); };

/* ---------------- car / fuel ---------------- */
// Every fill-up is a fill to full, so the cost of a fill-up is exactly the fuel burned since the previous one.
// A "tank" runs from one fill-up to the next. Between fill-ups the fuel used is estimated from the level slider.
const fuelFills = () => state.fuel.slice().sort((a, b) => a.ts - b.ts);
function tankCost(fills) {            // estimated cost of a whole tank, from the fill-ups logged so far
  let est = null;
  fills.forEach((f) => { const used = 1 - f.before; if (used >= 0.25) est = f.amount / used; else if (est === null) est = f.amount; });
  return est;
}
function fuelCycles() {
  const fills = fuelFills(), cycles = [];
  for (let i = 1; i < fills.length; i++) cycles.push({ start: fills[i - 1].ts, end: fills[i].ts, fuel: fills[i].amount });
  if (fills.length) cycles.push({ start: fills[fills.length - 1].ts, end: null, fuel: Math.round((1 - state.level) * tankCost(fills)) });
  cycles.forEach((c) => { c.earn = 0; c.items = []; });
  state.shifts.forEach((s) => s.deliveries.forEach((d) => {
    const c = cycles.find((c) => d.ts >= c.start && (c.end === null || d.ts < c.end));
    if (c) { c.earn += d.amount; c.items.push(d); }
  }));
  cycles.forEach((c) => { c.cp1d = c.earn > 0 ? Math.round(c.fuel / c.earn * 10000) : null; });
  return cycles;
}
// Fuel cost attributed to a set of deliveries: each tank's cost is shared across its deliveries by earnings.
function fuelUsedFor(ids) {
  return Math.round(sum(fuelCycles(), (c) => (c.earn > 0 ? c.fuel * sum(c.items.filter((d) => ids.has(d.id)), (d) => d.amount) / c.earn : 0)));
}
function drawGauge(frac) {
  const arc = 'M12 66A48 48 0 0 1 108 66';
  const a = Math.PI * (1 - frac), nx = 60 + 34 * Math.cos(a), ny = 66 - 34 * Math.sin(a);
  let ticks = '';
  for (let i = 0; i <= 4; i++) { const t = Math.PI * (1 - i / 4); ticks += '<line x1="' + (60 + 40 * Math.cos(t)) + '" y1="' + (66 - 40 * Math.sin(t)) + '" x2="' + (60 + 34 * Math.cos(t)) + '" y2="' + (66 - 34 * Math.sin(t)) + '" stroke="#fff" stroke-opacity=".5" stroke-width="1.5"/>'; }
  $('gauge-svg').innerHTML =
    '<defs><linearGradient id="gg" x1="0" x2="1"><stop offset="0" stop-color="#ff4d5e"/><stop offset=".35" stop-color="#ff3fa4"/><stop offset="1" stop-color="#ffd9ec"/></linearGradient></defs>' +
    '<path d="' + arc + '" fill="none" stroke="rgba(255,255,255,.14)" stroke-width="9" stroke-linecap="round"/>' +
    (frac > 0.01 ? '<path d="' + arc + '" fill="none" stroke="url(#gg)" stroke-width="9" stroke-linecap="round" pathLength="100" stroke-dasharray="' + (frac * 100) + ' 100"/>' : '') +
    ticks +
    '<line x1="60" y1="66" x2="' + nx + '" y2="' + ny + '" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/>' +
    '<circle cx="60" cy="66" r="4" fill="#fff"/>' +
    '<text x="8" y="73" font-size="9" font-weight="700" fill="#b9a6c4" font-family="sans-serif">R</text><text x="106" y="73" font-size="9" font-weight="700" fill="#b9a6c4" font-family="sans-serif">F</text>';
  const pct = Math.round(frac * 100);
  $('gauge-label').textContent = pct <= 10 ? 'RESERVE' : pct >= 100 ? 'FULL' : pct + '%';
}
const cp = (v) => (v === null || v === undefined ? '—' : money(v));
function renderCar() {
  const cycles = fuelCycles(), cur = cycles.length ? cycles[cycles.length - 1] : null;
  const done = cycles.filter((c) => c.end), rated = done.filter((c) => c.cp1d !== null);
  const pct = Math.round(state.level * 100), slider = $('level');
  drawGauge(state.level);
  slider.value = pct; slider.style.setProperty('--p', pct + '%');
  $('cy-earn').textContent = money(cur ? cur.earn : 0);
  $('cy-fuel').textContent = money(cur ? cur.fuel : 0);
  $('cy-net').textContent = money(cur ? cur.earn - cur.fuel : 0);
  $('cy-cp1d').textContent = cp(cur ? cur.cp1d : null);
  $('cy-hint').textContent = !cur ? 'Log your first fill-up to start tracking. Then slide the fuel level down as the tank drops to see your CP1D so far.'
    : 'Filled up ' + dateOf(cur.start) + '. A full tank is costed at about ' + money(Math.round(tankCost(fuelFills()))) + '. The CP1D here is an estimate from the slider; it becomes exact when you next fill up.';
  $('fs-prev').textContent = cp(done.length ? done[done.length - 1].cp1d : null);
  const tf = sum(rated, (c) => c.fuel), te = sum(rated, (c) => c.earn);
  $('fs-avg').textContent = cp(te ? Math.round(tf / te * 10000) : null);
  $('fs-best').textContent = cp(rated.length ? Math.min(...rated.map((c) => c.cp1d)) : null);
  $('fs-worst').textContent = cp(rated.length ? Math.max(...rated.map((c) => c.cp1d)) : null);
  $('fs-total').textContent = money(sum(state.fuel, (f) => f.amount));

  const hc = $('hist-cycles');
  hc.innerHTML = cycles.length ? '' : '<div class="empty-list">No tanks tracked yet.</div>';
  cycles.slice().reverse().forEach((c) => {
    const el = document.createElement('div'); el.className = 'item';
    el.innerHTML = '<div class="main"><b>' + dateOf(c.start) + ' – ' + (c.end ? dateOf(c.end) : 'now') + '</b><span>Earned ' + money(c.earn) + ' · Fuel ' + money(c.fuel) + (c.end ? '' : ' (est.)') + ' · After fuel ' + money(c.earn - c.fuel) + '</span></div><span class="amt">' + cp(c.cp1d) + (c.end ? '' : '*') + '</span>';
    hc.appendChild(el);
  });
  const hf = $('hist-fuel');
  hf.innerHTML = state.fuel.length ? '' : '<div class="empty-list">No fill-ups logged yet.</div>';
  fuelFills().reverse().forEach((f) => {
    const el = document.createElement('div'); el.className = 'item';
    el.innerHTML = '<div class="main"><b>Fill-up from ' + (f.before <= 0.1 ? 'reserve' : Math.round(f.before * 100) + '%') + '</b><span>' + dateOf(f.ts) + ', ' + timeOf(f.ts) + '</span></div><span class="amt">' + money(f.amount) + '</span><button class="del" aria-label="Delete">✕</button>';
    el.querySelector('.del').onclick = (e) => arm(e.currentTarget, '?', () => { state.fuel = state.fuel.filter((x) => x.id !== f.id); save(); renderAll(); });
    hf.appendChild(el);
  });
}
$('add-fuel').onclick = () => {
  const amount = parseMoney($('fuel-amount').value), err = $('fuel-err');
  err.hidden = true;
  if (!amount) { err.textContent = 'Enter what the fill-up cost.'; err.hidden = false; return; }
  state.fuel.push({ id: uid(), ts: Date.now(), amount, before: state.level });
  state.level = 1; save(); play('confirm');
  $('fuel-amount').value = ''; $('fuel-amount').blur();
  renderAll();
};
$('level').addEventListener('input', (e) => { state.level = +e.target.value / 100; renderCar(); });
$('level').addEventListener('change', () => { save(); renderWeekly(); });

/* ---------------- expenses: car maintenance and personal ---------------- */
const esc = (t) => String(t).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
const sameMonth = (ts) => { const d = new Date(ts), n = new Date(refNow()); return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth(); };
const sameWeek = (ts) => weekStartOf(ts) === weekStartOf(refNow());
// A simple list of described costs. `key` is where it lives in the saved data; `pfx` is the id prefix of its controls.
function ledger(key, pfx, fallback, tiles) {
  const render = () => {
    const all = state[key].slice().sort((a, b) => b.ts - a.ts);
    ['a', 'b'].forEach((t, i) => { $(pfx + '-' + t).textContent = money(sum(all.filter((m) => tiles[i](m.ts)), (m) => m.amount)); });
    const list = $(pfx + '-list');
    list.innerHTML = all.length ? '' : '<div class="empty-list">Nothing logged yet.</div>';
    all.forEach((m) => {
      const el = document.createElement('div'); el.className = 'item';
      el.innerHTML = '<div class="main"><b>' + esc(m.note || fallback) + '</b><span>' + new Date(m.ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + '</span></div><span class="amt">' + money(m.amount) + '</span><button class="del" aria-label="Delete">✕</button>';
      el.querySelector('.del').onclick = (e) => arm(e.currentTarget, '?', () => { state[key] = state[key].filter((x) => x.id !== m.id); save(); renderAll(); });
      list.appendChild(el);
    });
  };
  $('add-' + pfx).onclick = () => {
    const amount = parseMoney($(pfx + '-amount').value), err = $(pfx + '-err');
    err.hidden = true;
    if (!amount) { err.textContent = 'Enter the amount spent.'; err.hidden = false; return; }
    state[key].push({ id: uid(), ts: Date.now(), amount, note: $(pfx + '-note').value.trim().slice(0, 30) }); save(); play('confirm');
    $(pfx + '-amount').value = ''; $(pfx + '-note').value = ''; $(pfx + '-amount').blur();
    renderAll();
  };
  return render;
}
const renderMaint = ledger('maint', 'maint', 'Car maintenance', [sameMonth, () => true]);
const renderPersonal = ledger('personal', 'pers', 'Personal', [sameWeek, sameMonth]);
// Sub-tabs: buttons in #<id> switch between panes named <prefix>-<tab>.
function tabs(id, prefix, names) {
  $(id).addEventListener('click', (e) => {
    const t = e.target.dataset.tab; if (!t) return;
    play('nav');
    $(id).querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === e.target));
    names.forEach((n) => { $(prefix + '-' + n).hidden = n !== t; });
  });
}
tabs('car-tabs', 'car', ['fuel', 'history']);
tabs('exp-tabs', 'exp', ['food', 'maint', 'pers']);

/* ---------------- food & drink ---------------- */
let foodKind = 'food';
function renderFood() {
  const ws = weekStartOf(refNow()), today = dayKey(refNow());
  const week = state.food.filter((f) => weekStartOf(f.ts) === ws).sort((a, b) => b.ts - a.ts);
  $('food-today').textContent = money(sum(week.filter((f) => dayKey(f.ts) === today), (f) => f.amount));
  $('food-week').textContent = money(sum(week, (f) => f.amount));
  const list = $('food-list');
  list.innerHTML = week.length ? '' : '<div class="empty-list">Nothing logged this week.</div>';
  week.forEach((f) => {
    const el = document.createElement('div'); el.className = 'item';
    el.innerHTML = '<div class="main"><b>' + (f.kind === 'drink' ? 'Drink' : 'Food') + '</b><span>' + DAYNAMES[new Date(f.ts).getDay()] + ' ' + dateOf(f.ts) + ', ' + timeOf(f.ts) + '</span></div><span class="amt">' + money(f.amount) + '</span><button class="del" aria-label="Delete">✕</button>';
    el.querySelector('.del').onclick = (e) => arm(e.currentTarget, '?', () => { state.food = state.food.filter((x) => x.id !== f.id); save(); renderAll(); });
    list.appendChild(el);
  });
}
$('food-kind').addEventListener('click', (e) => {
  const k = e.target.dataset.kind; if (!k) return;
  foodKind = k; document.querySelectorAll('#food-kind button').forEach((b) => b.classList.toggle('on', b === e.target));
});
$('add-food').onclick = () => {
  const amount = parseMoney($('food-amount').value), err = $('food-err');
  err.hidden = true;
  if (!amount) { err.textContent = 'Enter the amount spent.'; err.hidden = false; return; }
  state.food.push({ id: uid(), ts: Date.now(), amount, kind: foodKind }); save(); play('confirm');
  $('food-amount').value = ''; $('food-amount').blur();
  renderAll();
};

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
const pins = new Set(), STEP = 5;   // sliders move in £5 steps; typing an amount is still exact
function setSplit(d, v) {
  const sp = state.settings.dayGoals, W = state.settings.weeklyGoal / 100, idx = [0, 1, 2, 3, 4, 5, 6];
  const free = idx.filter((i) => i !== d && !pins.has(i));
  const locked = sum(idx.filter((i) => i !== d && pins.has(i)), (i) => sp[i]);
  // this day can go no higher than the cap, and no lower than what the other unlocked days cannot absorb
  const lo = Math.max(0, W - locked - DAY_CAP * free.length), hi = Math.min(DAY_CAP, W - locked);
  if (lo > hi) return;
  v = Math.max(lo, Math.min(hi, Math.round(v) || 0));
  const shares = distributeCapped(W - locked - v, free.map((i) => sp[i]), STEP, DAY_CAP);
  free.forEach((i, k) => { sp[i] = shares[k]; });
  sp[d] = v; pins.add(d);
}
function updateSplit(skip) {
  const W = state.settings.weeklyGoal / 100;
  document.querySelectorAll('.split-row').forEach((row) => {
    const d = +row.dataset.d, v = state.settings.dayGoals[d], r = row.querySelector('input[type=range]'), t = row.querySelector('.money input');
    const max = Math.min(W, DAY_CAP);
    r.max = max; r.value = v; r.style.setProperty('--p', (max ? v / max * 100 : 0) + '%');
    if (t !== skip) t.value = v;
    row.classList.toggle('off', v === 0);
    const pin = row.querySelector('.pin');
    pin.classList.toggle('on', pins.has(d)); pin.textContent = pins.has(d) ? '🔒' : '🔓';
  });
}
function renderSplit() {
  const order = [0, 1, 2, 3, 4, 5, 6].map((i) => (i + state.settings.weekStart) % 7);
  $('split').innerHTML = order.map((d) => '<div class="split-row" data-d="' + d + '"><span class="dn">' + DAYNAMES[d].toUpperCase() + '</span><input type="range" min="0" step="' + STEP + '" aria-label="' + DAYFULL[d] + ' goal"><span class="money"><em>£</em><input inputmode="numeric" maxlength="5" aria-label="' + DAYFULL[d] + ' goal in pounds"></span><button class="pin" aria-label="Lock ' + DAYFULL[d] + '"></button></div>').join('');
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
$('split-even').onclick = () => { state.settings.dayGoals = defaultDays(state.settings.weeklyGoal / 100); pins.clear(); save(); renderAll(); };
$('set-weekly').onchange = (e) => {
  // whole pounds only; changing the weekly goal resets the days to the standard split
  const W = Math.min(WEEK_CAP, Math.round(parseMoney(e.target.value) / 100));
  state.settings.dayGoals = defaultDays(W); state.settings.weeklyGoal = W * 100;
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
    state = d; save(); weekOffset = 0; renderAll();
    $('backup-msg').textContent = 'Backup restored.';
  };
  r.readAsText(f); e.target.value = '';
};
$('reset').onclick = (e) => arm(e.currentTarget, 'TAP AGAIN TO ERASE EVERYTHING', () => { state = blank(); save(); weekOffset = 0; renderAll(); });

/* ---------------- navigation & boot ---------------- */
function show(name) {
  ['shift', 'weekly', 'car', 'expenses', 'settings'].forEach((s) => { $('screen-' + s).hidden = s !== name; });
  document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.screen === name));
  if (name === 'weekly') weekOffset = 0;
  renderAll();
}
$('nav').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { play('nav'); show(b.dataset.screen); } });
function renderAll() { renderShift(); renderWeekly(); renderCar(); renderMaint(); renderPersonal(); renderFood(); renderSettings(); }

renderAll();
save();   // keeps any one-off settings migration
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

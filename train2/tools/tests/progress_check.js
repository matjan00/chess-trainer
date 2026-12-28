// Stored progress is never lost, and the phone reminders get the right daily entry. Run: node train2/tools/tests/progress_check.js
// Runs the real code cut out of app.html (KINDS, mergeInto, the sync object, record/noteDay) against a fake server and fake storage.
const fs = require('fs'), path = require('path'), vm = require('vm');
const app = fs.readFileSync(path.join(__dirname, '../../../app.html'), 'utf8');
const cut = (a, b) => { const i = app.indexOf(a), j = app.indexOf(b, i); if (i < 0 || j < 0) throw new Error('app.html changed: ' + a); return app.slice(i, j); };
const code = cut('const store = {', '/* ---------- progress, synced') + cut('// KINDS:', '// account panel') + cut('function record(', 'const MY_RATING')
  + ';this.api = { KINDS, progress, mergeInto, sync, record, noteDay, store };';

let fail = 0, pass = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), `${m}: got ${JSON.stringify(a)} want ${JSON.stringify(b)}`);
const clone = x => JSON.parse(JSON.stringify(x));

/** one device: its own storage, the shared server; o2/pz: what the two tabs report */
function device({ ls = {}, server = null, clock = new Date(2026, 11, 28, 20).getTime(), o2 = { n: 0, reviewed: 0, has: true, tomorrow: 0 }, pz = { done: false } } = {}) {
  const el = { querySelector: () => ({}), className: '' };
  const ctx = { console, setTimeout: () => 1, clearTimeout() {}, Date, Map, Set, JSON, Object, Array, Promise, String, Number, Math, window: { supabase: server && {} , CHESS_SUPABASE: server && { url: '', key: '' } }, navigator: { onLine: true },
    localStorage: { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); } }, $: () => el, openAccount() {}, addEventListener() {}, document: { addEventListener() {} },
    O2: { KINDS: ['o2c', 'o2l', 'o2g', 'o2t', 'o2m', 'o2d'], dueSummary: () => ({ n: o2.n }), reviewedSince: () => o2.reviewed, hasProgress: () => o2.has, forecast: () => [{ n: o2.n }, { n: o2.tomorrow }] },
    PZ: { KINDS: ['t2c', 't2p', 't2d', 'pzs'], now: () => clock, dayState: () => pz } };
  vm.createContext(ctx); vm.runInContext(code, ctx);
  if (server) {
    ctx.api.sync.uid = 'u';
    ctx.api.sync.sb = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: server.row ? { data: clone(server.row) } : null }) }) }), upsert: async r => { server.row = clone(r.data); return {}; } }) };
  }
  return { ...ctx.api, ls, o2, pz };
}

(async () => {
  // everything version 138 could store, one entry per kind (its KINDS list, written out here on purpose)
  const V138 = 'solved lines ideas quiz puz pun chk tr trh cv tq eg eo og pos rep cl spd mg trp day opx vid o2c o2l o2g o2t o2m o2d t2c t2l t2x t2k t2p t2d gr p2'.split(' ');
  const old = Object.fromEntries(V138.map((k, i) => [k, { [k + '/a']: { t: 1000 + i, v: k }, [k + '/b']: { t: 5, deep: { x: [1, 2, { y: null }] } } }]));
  old.t2c['ls/endgames.k1'] = { lv: 3, due: 1, n: 4, w: 1, s: 2, t: 9 }; old.t2c['mine/thr/g-9'] = { lv: 1, due: 1, t: 9 };
  old.future = { z: { t: 7, any: 'thing' } }; old.meta = 'a plain value'; old.list = [1, 2]; old.nothing = null;      // parts this version has never heard of

  // 1. from this device's storage: loaded, saved again, unchanged
  let d = device({ ls: { 'ct.progress': JSON.stringify(old) } });
  for (const k of Object.keys(old)) eq(d.progress[k], old[k], 'loaded: ' + k);
  d.record('t2c', 'pz/x1', { lv: 1 });
  const saved = JSON.parse(d.ls['ct.progress']);
  for (const k of Object.keys(old)) if (k !== 't2c' && k !== 'day') eq(saved[k], old[k], 'saved again: ' + k);
  for (const id of Object.keys(old.t2c)) eq(saved.t2c[id], old.t2c[id], 'saved again: t2c ' + id);
  for (const id of Object.keys(old.day)) eq(saved.day[id], old.day[id], 'saved again: day ' + id);

  // 2. from the server into an empty device, and back to the server
  const server = { row: clone(old) };
  d = device({ server }); d.record('tr', 'me', { r: 1500 }); await d.sync.flush();
  for (const k of Object.keys(old)) if (k !== 'day' && k !== 'tr') { eq(server.row[k], old[k], 'server round trip: ' + k); eq(JSON.parse(d.ls['ct.progress'])[k], old[k], 'kept on the device: ' + k); }
  eq(Object.keys(old).filter(k => !(k in server.row)), [], 'no part disappeared from the server');
  ok(server.row.tr.me.r === 1500 && server.row.tr['tr/a'], 'new results are added next to the old ones');

  // 3. two devices: the newer entry wins both ways, nothing else is touched
  const s3 = { row: { future: { z: { t: 1, v: 'old' }, q: { t: 4 } }, t2c: { a: { t: 10, lv: 5 } } } };
  d = device({ server: s3, ls: { 'ct.progress': JSON.stringify({ future: { z: { t: 2, v: 'new' } }, t2c: { a: { t: 9, lv: 1 }, b: { t: 1 } } }) } });
  await d.sync.flush();
  eq([s3.row.future, s3.row.t2c], [{ z: { t: 2, v: 'new' }, q: { t: 4 } }, { a: { t: 10, lv: 5 }, b: { t: 1 } }], 'merge key by key, newest wins');
  // broken input never throws and never removes anything
  const before = JSON.stringify(d.progress); for (const x of [null, undefined, 5, 'x', [], { t2c: null }, { t2c: 7 }, { t2c: [] }]) d.mergeInto(d.progress, x);
  eq(JSON.stringify(d.progress), before, 'broken input changes nothing');

  // 4. the reminders. SQL of supabase/chess_remind.sql: send unless n >= 4, naming what is left
  const NOW = '2026-12-28', NEXT = '2026-12-29', shape = e => e && [e.n, e.left];
  const state = (o2, pz, ls) => { const x = device({ o2: { n: 0, reviewed: 0, has: true, tomorrow: 0, ...o2 }, pz, ls }); x.noteDay(); return x; };
  eq(shape(state({ n: 5 }, { done: false }).progress.day[NOW]), [0, ['Opening reviews', 'Puzzles']], 'nothing done');
  eq(shape(state({ n: 0, reviewed: 5 }, { done: false }).progress.day[NOW]), [2, ['Puzzles']], 'openings done');
  eq(shape(state({ n: 5 }, { done: true }).progress.day[NOW]), [2, ['Opening reviews']], 'puzzles done');
  eq(shape(state({ n: 0, reviewed: 5 }, { done: true }).progress.day[NOW]), [4, []], 'both done: 4, no more reminders today');
  eq(shape(state({ n: 0, has: false }, { done: true }).progress.day[NOW]), [2, ['Opening reviews']], 'no opening learned yet');
  eq(shape(state({ n: 0, reviewed: 5, tomorrow: 3 }, { done: true }).progress.day[NEXT]), [0, ['Opening reviews', 'Puzzles']], 'tomorrow 9:00: both parts, before the app is opened');
  eq(shape(state({ n: 0, reviewed: 5, tomorrow: 0 }, { done: true }).progress.day[NEXT]), [2, ['Puzzles']], 'tomorrow without opening reviews');
  // it is written once, updated when it changes, never deletes old days
  const x = state({ n: 5 }, { done: false }, { 'ct.progress': JSON.stringify({ day: { '2026-01-01': { n: 4, left: [], t: 1 }, [NOW]: { n: 1, left: ['Your games', 'Puzzles', 'Lesson reviews'], t: 2 } } }) });
  eq(shape(x.progress.day[NOW]), [0, ['Opening reviews', 'Puzzles']], 'an entry of the old app (4 tasks) is replaced'); eq(x.noteDay(), false, 'no change: nothing written');
  x.o2.n = 0; x.o2.reviewed = 5; eq(x.noteDay(), true, 'written when it changes'); eq(x.progress.day['2026-01-01'], { n: 4, left: [], t: 1 }, 'old days are kept');

  console.log(`progress_check: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();

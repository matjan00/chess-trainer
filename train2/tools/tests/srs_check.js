// SRS checks for pz.js in a fake browser (node train2/tools/tests/srs_check.js). No server, no DOM: only the scheduling logic.
const fs = require('fs'), path = require('path');
const UI = path.join(__dirname, '../../ui/');
const Chess = new Function(fs.readFileSync(path.join(__dirname, '../../../vendor/pwa/chess.min.js'), 'utf8') + ';return Chess;')();

const DAY = 86400000;
const T0 = new Date(2026, 10, 18, 12, 0, 0).getTime();          // Wed 18 Nov 2026, noon (local)
const ls = { 'ct.t2now': String(T0) };
const seen = {};   // last innerHTML written / HTML inserted
const el = new Proxy(function () {}, { get: (t, k) => k === 'dataset' ? {} : k === 'classList' ? { add() {}, remove() {} } : k === Symbol.toPrimitive ? () => '' : k === 'insertAdjacentHTML' ? (w, h) => { seen.inserted = h; } : el,
  set: (t, k, v) => { if (k === 'innerHTML') seen.html = v; return true; }, apply: () => el });
const root = { dataset: {}, addEventListener() {}, querySelector: () => el, querySelectorAll: () => [] };
Object.assign(globalThis, {
  Chess, window: { scrollTo() {}, scrollY: 0, open() {} }, document: { addEventListener() {} }, location: { search: '' },
  localStorage: { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); } }, matchMedia: () => ({ matches: false }),
});
const PZ = new Function(fs.readFileSync(UI + 'pz.js', 'utf8') + ';return PZ;')();

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const data = {
  puzzles: { groups: [{ id: 'fork', name: 'Forks' }], rows: [['p1', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1', 'e7e5 g1f3 b8c6', 1400, [0], 'why', ''], ['p2', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1', 'd7d5 d2d4 g8f6', 1400, [0], 'why', '']] },
  mine: { cards: [{ id: 'fix/g1-5', type: 'fix', fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', sol: ['e7e5'] },
                  { id: 'fix/g2-9', type: 'fix', fen: 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1', sol: ['d7d5'] }] },
};
const progress = {};
const record = (kind, id, v) => { (progress[kind] ||= {})[id] = { ...v, t: Date.now() }; };
PZ.init({ root, data, hooks: { Chessground: () => ({ set() {}, destroy() {} }), record, progress } });

let fail = 0, pass = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), `${m}: got ${JSON.stringify(a)} want ${JSON.stringify(b)}`);
const now = () => PZ.now();
const reset = () => { for (const k of Object.keys(progress)) delete progress[k]; progress.t2c = {}; progress.t2d = {}; PZ.refresh(); };
const put = (id, s) => { progress.t2c[id] = { n: 3, w: 0, s: 2, ...s }; };
const near = (a, b) => Math.abs(a - b) < 5000;
const dayOff = (t, d) => Math.round((t - now()) / DAY) === d || Math.abs((t - now()) / DAY - d) < 0.01;

// ---- intervalText
eq([1, 3, 7, 14, 30, 90, 180, 5, 29].map(PZ.intervalText), ['1 day', '3 days', '1 week', '2 weeks', '1 month', '3 months', '6 months', '5 days', '29 days'], 'intervalText');

// ---- softer lapse
reset(); put('mine/fix/g1-5', { lv: 6, due: now() - DAY });
eq(PZ.srs.answer('mine/fix/g1-5', 'wrong'), 'reset', 'wrong returns reset');
let c = progress.t2c['mine/fix/g1-5'];
eq([c.lv, c.w, c.s], [4, 1, 0], 'lv 6 wrong -> 4, w+1, s 0');
ok(near(c.due, now() + DAY), 'due tomorrow after lapse');
ok(/^✗ Back tomorrow · box 4$/.test(PZ.srs.note(PZ.srs.last())), 'wrong note: ' + PZ.srs.note(PZ.srs.last()));
put('mine/fix/g1-5', { lv: 2, due: now() - DAY }); PZ.srs.answer('mine/fix/g1-5', 'wrong'); eq(progress.t2c['mine/fix/g1-5'].lv, 1, 'lv 2 wrong -> 1 (never below 1)');
put('mine/fix/g1-5', { lv: 1, due: now() - DAY }); PZ.srs.answer('mine/fix/g1-5', 'wrong'); eq(progress.t2c['mine/fix/g1-5'].lv, 1, 'lv 1 wrong -> 1');
reset(); eq(PZ.srs.answer('pz/p1', 'wrong'), 'new-card', 'fresh wrong'); eq(progress.t2c['pz/p1'].lv, 1, 'fresh card wrong stays box 1');

// ---- clean new puzzle is never scheduled; notes
reset(); eq(PZ.srs.answer('pz/p2', 'ok'), 'seen', 'clean first solve is seen'); ok(!progress.t2c['pz/p2'], 'not scheduled'); eq(PZ.srs.note(PZ.srs.last()), '', 'no note for seen');

// ---- retire still works
reset(); put('pz/p1', { lv: 4, due: now() - 1 }); eq(PZ.srs.answer('pz/p1', 'ok'), 'retired', 'pz retires at box 4'); eq(progress.t2c['pz/p1'].lv, 9, 'retired lv');
eq(PZ.srs.note(PZ.srs.last()), "✓ Learned for good, it won't come back", 'retired note');
put('pz/p1', { lv: 3, due: now() - 1 }); eq(PZ.srs.answer('pz/p1', 'ok'), 'up', 'pz box 3 climbs'); eq(progress.t2c['pz/p1'].lv, 4, 'to 4');
put('mine/fix/g1-5', { lv: 5, due: now() - 1 }); eq(PZ.srs.answer('mine/fix/g1-5', 'ok'), 'retired', 'mine retires at box 5');
put('mine/fix/g1-5', { lv: 4, due: now() - 1 }); eq(PZ.srs.answer('mine/fix/g1-5', 'ok'), 'up', 'mine box 4 climbs'); eq(progress.t2c['mine/fix/g1-5'].lv, 5, 'to 5');

// ---- notes for up / hint
reset(); put('mine/fix/g1-5', { lv: 2, due: now() - 1 }); PZ.srs.answer('mine/fix/g1-5', 'ok');
let sc = PZ.srs.last(); eq([sc.what, sc.lv, sc.days], ['up', 3, 7], 'up to box 3, nominal 7');
ok(/^✓ Box 3 · back in 1 week \(\d+ \w{3}\)$/.test(PZ.srs.note(sc)), 'up note: ' + PZ.srs.note(sc));
put('mine/fix/g1-5', { lv: 3, due: now() - 1 }); eq(PZ.srs.answer('mine/fix/g1-5', 'hint'), 'stay', 'hint stays');
ok(/^Box 3 · stays · back in 1 week \(/.test(PZ.srs.note(PZ.srs.last())), 'hint note: ' + PZ.srs.note(PZ.srs.last()));

// ---- spreading: window 6..8 for a 7-day interval, least loaded day wins, ties -> closest, then earlier
const fill = (counts) => { reset(); let i = 0; for (const [d, n] of Object.entries(counts)) for (let k = 0; k < n; k++) put('mine/fix/f' + (i++), { lv: 3, due: now() + d * DAY }); put('mine/fix/g1-5', { lv: 2, due: now() - 1 }); PZ.refresh(); };
const chosen = () => { PZ.srs.answer('mine/fix/g1-5', 'ok'); return Math.round((progress.t2c['mine/fix/g1-5'].due - now()) / DAY); };
fill({ 6: 2, 7: 3, 8: 1 }); eq(chosen(), 8, 'least loaded day (8)');
fill({ 6: 1, 7: 3, 8: 2 }); eq(chosen(), 6, 'least loaded day (6)');
fill({ 6: 0, 7: 5, 8: 0 }); eq(chosen(), 6, 'tie 6/8 -> earlier');
fill({}); eq(chosen(), 7, 'empty -> the target day');
fill({ 7: 1 }); eq(chosen(), 6, 'only target loaded -> neighbour');
fill({ 5: 0, 6: 4, 7: 4, 8: 4, 9: 0 }); eq(chosen(), 7, 'outside the window is ignored');
// the map follows our own answers: three cards in a row do not all land on one day
reset(); for (const k of ['k1', 'k2', 'x3', 'x4', 'x5', 'x6']) put('mine/fix/' + k, { lv: 2, due: now() - 1 });
const days = []; for (const k of ['k1', 'k2', 'x3', 'x4', 'x5', 'x6']) { PZ.srs.answer('mine/fix/' + k, 'ok'); days.push(Math.round((progress.t2c['mine/fix/' + k].due - now()) / DAY)); }
ok(days.every(d => d >= 6 && d <= 8), 'window respected ' + days);
const cnt = d => days.filter(x => x === d).length; ok(Math.max(cnt(6), cnt(7), cnt(8)) === 2, 'six cards spread 2/2/2: ' + days);
// 30 days: window 27..33
reset(); put('mine/fix/g1-5', { lv: 4, due: now() - 1 }); PZ.srs.answer('mine/fix/g1-5', 'ok'); const d30 = Math.round((progress.t2c['mine/fix/g1-5'].due - now()) / DAY); ok(d30 === 30, 'empty load keeps 30: ' + d30);
// short intervals are never moved
reset(); put('mine/fix/g1-5', { lv: 1, due: now() - 1 }); PZ.srs.answer('mine/fix/g1-5', 'ok'); ok(near(progress.t2c['mine/fix/g1-5'].due, now() + 3 * DAY), '3 days stays exactly 3');

// ---- due cards + legacy
reset();
progress.t2d['2026-11-01'] = { rev: 1 };                      // anchor = 1 Nov
progress.solved = { 'g1-5': { t: 1 }, 'g2-9': { t: 1 } };       // old fixed-mistake records -> legacy cards (due 1 Nov + hash%14 days)
put('pz/p1', { lv: 2, due: now() - 3 * DAY });                 // overdue
put('pz/p2', { lv: 2, due: now() + 2 * DAY });
put('mine/tq/g3-7', { lv: 9, due: 0 });                       // retired: never counted
put('pz/nope', { lv: 2, due: now() });                         // no such puzzle: cannot be served, not counted
put('ls/endgames.k1', { lv: 2, due: now() - DAY });            // cards of the removed lessons and threat cards: stored, never asked
put('mine/thr/g4-9', { lv: 2, due: now() - DAY });
const gone = JSON.stringify([progress.t2c['ls/endgames.k1'], progress.t2c['mine/thr/g4-9']]);
PZ.refresh();
const legacy = ['mine/fix/g1-5', 'mine/fix/g2-9'].map(id => PZ.srs.get(id)).filter(x => x?.legacy);
eq(legacy.length, 2, 'two legacy cards');
eq(PZ.srs.dueCards().map(x => x.id).sort(), ['mine/fix/g1-5', 'mine/fix/g2-9', 'pz/p1'], 'due: the overdue puzzle and both legacy cards, no lesson or threat card');
eq(JSON.stringify([progress.t2c['ls/endgames.k1'], progress.t2c['mine/thr/g4-9']]), gone, 'their stored state is untouched');
eq(PZ.test.itemFor('ls/endgames.k1'), null, 'a lesson card is no item'); eq(PZ.test.itemFor('mine/thr/g4-9'), null, 'a threat card is no item');
const nr = PZ.nextReview(); eq([nr.n, nr.t], [1, new Date(2026, 10, 20).getTime()], 'nextReview (day 20 has 1 card)');
reset(); delete progress.solved; eq(PZ.nextReview(), null, 'nextReview none');

// ---- daily cap: only the most overdue reviews stay today, the rest move to later days; the lesson cards do not count and do not move
const big = { puzzles: { groups: [{ id: 'fork', name: 'Forks' }, { id: 'pin', name: 'Pins' }], rows: Array.from({ length: 400 }, (_, i) => ['q' + i, data.puzzles.rows[0][1], 'e7e5 g1f3 b8c6', 1000 + i * 2, [i % 2], 'why', '']) },
  mine: { cards: Array.from({ length: 30 }, (_, i) => ({ id: `${i % 3 ? 'fix' : 'pun'}/h${i}-5`, type: i % 3 ? 'fix' : 'pun', missed: i !== 0, end: 1000000 + i * DAY / 1000, opp: 'opp' + i, url: 'https://www.chess.com/game/live/' + i, fen: data.mine.cards[0].fen, sol: ['e7e5'] }))
    .concat([{ id: 'thr/h1-7', type: 'thr', fen: data.mine.cards[0].fen, sol: ['e7e5'] }]) } };
for (const k of Object.keys(progress)) delete progress[k];
delete root.dataset.t2; PZ.init({ root, data: big, hooks: { Chessground: () => ({ set() {}, destroy() {} }), record, progress } });
for (const [len, cap] of [[10, 6], [20, 10]]) {
  reset(); progress.pzs = {}; PZ.test.setLen(len);
  for (let i = 0; i < 41; i++) put('pz/q' + i, { lv: 2, due: now() - (i + 1) * 60000 });
  for (let i = 0; i < 20; i++) put('ls/endgames.b' + i, { lv: 2, due: now() - 1 });
  PZ.refresh();
  eq(PZ.srs.dueCards().length, cap, `length ${len}: 41 overdue -> ${cap} due today, the rest spread`);
  eq(Object.entries(progress.t2c).filter(([id, s]) => id.startsWith('pz/') && s.due > now() + 3600000).length, 41 - cap, `length ${len}: the others moved to later days`);
  ok(Object.entries(progress.t2c).filter(([id]) => id.startsWith('ls/')).every(([, s]) => s.due === progress.t2c['ls/endgames.b0'].due || s.due <= now()), 'lesson cards did not move');
  const m = PZ.test.mixCounts(len); eq([m.due.length, m.fresh.length, m.puz], [cap, Math.round(len * .3), len - cap - Math.round(len * .3)], `length ${len}: the mix`);
}

// ---- the mixed session
reset(); progress.pzs = {}; PZ.refresh();
eq(PZ.dayState(), { len: 10, answered: 0, left: 10, done: false }, 'default: 10 puzzles a day');
const waiting = PZ.test.newMineCards();
eq(waiting.length, 30, 'threat cards do not wait'); eq(waiting[0], 'mine/fix/h29-5', 'newest game first'); eq(waiting[29], 'mine/pun/h0-5', 'blunders you did punish come last');
for (let round = 0; round < 50; round++) {
  const items = PZ.test.mixItems(10), own = items.map((x, i) => x.own ? i : -1).filter(i => i >= 0);
  if (items.length !== 10 || own.length !== 3 || own.some((x, i) => i && x - own[i - 1] < 2) || new Set(items.map(x => x.key)).size !== 10) { ok(false, 'mix: ' + items.map(x => x.key)); break; }
  if (!items.every(x => x.own ? x.how === 'review' && /^Your game vs opp\d+, \d+ \w+$/.test(x.chip) && x.url : x.how === 'newpz')) { ok(false, 'labels: ' + JSON.stringify(items.map(x => x.chip))); break; }
  if (round === 49) ok(true, 'mix');
}
// answering: own-game positions count as a review, new puzzles as new; the day is done at 10
PZ.srs.answer('mine/fix/h29-5', 'wrong'); eq([progress.t2d['2026-11-18'].rev, progress.t2d['2026-11-18'].nm], [1, 1], 'own-game position counted');
eq(PZ.dayState().left, 9, '9 left'); ok(near(progress.t2c['mine/fix/h29-5'].due, now() + DAY), 'a missed position comes back tomorrow');
progress.t2d['2026-11-18'].new = 9; eq([PZ.dayState().done, PZ.dayState().left], [true, 0], 'done at 10');
PZ.test.setLen(20); eq([PZ.dayState().done, PZ.dayState().left], [false, 10], 'longer day: 10 more');
ls['ct.t2now'] = String(T0 + DAY); eq(PZ.dayState().answered, 0, 'next day starts at 0'); PZ.refresh();
eq(PZ.srs.dueCards().map(x => x.id), ['mine/fix/h29-5'], 'next day: the missed position is due'); ok(PZ.test.mixItems(10).some(x => x.key === 'mine/fix/h29-5'), 'and in the session');
// new puzzles never repeat while unseen ones are left
const sim = PZ.test.simulate(600); eq([sim.unplanned, sim.sessionDup], [0, 0], 'no unplanned repeats');
// without the pool the session is made of own-game positions; without any data nothing breaks
delete root.dataset.t2; PZ.init({ root, data: { mine: big.mine }, hooks: { Chessground: () => ({ set() {}, destroy() {} }), record, progress } });
ok(PZ.test.mixItems(10).length === 10 && PZ.test.mixItems(10).every(x => x.own), 'no pool: own-game positions only');

console.log(`srs_check: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

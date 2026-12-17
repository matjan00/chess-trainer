// R1 checks: the o4 "road" logic (openings2/ui/o4road.js) on the real courses (data/courses2.json).
// Run: node openings2/tools/tests/road_check.js
// Loads o2core.js in a vm (fake DOM, like o3_check.js) so the courses are prepared exactly like in the app (prep + importanceOrder),
// and drives learning/reviews with the real O2.srs.learn / O2.srs.answer under a fake clock (?o2now=...). record() stamps t with the
// fake clock (in real use Date.now() == now()). Writes the road order of every course to road/reports/road_order.txt.
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '../../..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const R = require(path.join(ROOT, 'openings2/ui/o4road.js'));

function fakeEl(over = {}) {
  const fn = function () {};
  const kids = new Map();
  const target = { dataset: {}, style: {}, children: [], hidden: false, offsetParent: null, innerHTML: '', textContent: '', className: '', ...over };
  const p = new Proxy(fn, {
    get(_, k) {
      if (k === Symbol.toPrimitive) return () => '';
      if (k in target) return target[k];
      if (k === 'querySelector') return sel => { if (!kids.has(sel)) kids.set(sel, fakeEl()); return kids.get(sel); };
      if (k === 'querySelectorAll') return () => [];
      if (k === 'addEventListener') return () => {};
      if (k === 'classList') return { add() {}, remove() {}, toggle() {}, contains: () => false };
      if (k === 'then') return undefined;
      return p;
    },
    set(_, k, v) { target[k] = v; return true; },
    apply() { return p; },
  });
  return p;
}
let fails = 0, passes = 0;
function ok(name, cond, extra) { if (cond) passes++; else fails++; if (!cond || process.env.VERBOSE) console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : '  ' + (extra === undefined ? '' : JSON.stringify(extra)))); }

const loc = { search: '' };
const ctx = {
  console, setTimeout, clearTimeout, Math, Date, JSON, URLSearchParams, Map, Set, Promise, Object, Array, String, Number, Intl, Symbol,
  location: loc, localStorage: { getItem: () => null, setItem() {} },
  matchMedia: () => ({ matches: false, addEventListener() {} }), requestAnimationFrame: f => setTimeout(f, 0), navigator: {},
  document: { addEventListener() {}, getElementById: () => fakeEl(), querySelector: () => fakeEl(), documentElement: fakeEl(), body: fakeEl(), createElement: () => fakeEl() },
  window: { scrollTo() {}, addEventListener() {}, scrollY: 0 },
};
ctx.window.document = ctx.document;
vm.createContext(ctx);
vm.runInContext(read('docs/vendor/chess.min.js') + ';this.Chess = Chess;', ctx);
ctx.window.O4Road = require('../../ui/o4road.js'); ctx.window.O4RoadUI = require('../../ui/o4roadui.js');
vm.runInContext(read('openings2/ui/o2core.js') + ';this.O2 = O2;', ctx);
const O2 = ctx.O2;

let NOW = new Date(2026, 11, 17, 10, 0, 0).getTime();          // Thu 17 Dec 2026, 10:00 local
const setNow = t => { NOW = t; loc.search = '?o2now=' + t; };
setNow(NOW);
const progress = {};
const record = (kind, id, value) => { (progress[kind] ||= {})[id] = { ...value, t: O2.now() }; };
const data = JSON.parse(read('data/courses2.json'));
O2.init({ root: fakeEl({ offsetParent: {} }), data, hooks: { Chessground: () => ({ set() {}, state: {} }), record, progress, store: { get: (k, d) => d, set() {} } } });
const COURSES = O2.courses();
const DAY = 86400000;
const at = (d, h, m = 0) => new Date(2026, 11, d, h, m, 0).getTime();   // December 2026, local
const reset = () => { for (const k of Object.keys(progress)) delete progress[k]; for (const k of O2.KINDS) progress[k] = {}; O2.srs.resetLoad(); };
const ck = (c, id) => `${c.id}@4/${id}`;
const ioOf = c => ({ card: id => O2.srs.get(c, id), learned: id => progress.o2l[ck(c, id)] || null });
// what the lead's startLearn will do: learn the fresh moves, write the learn record with `at`
function learn(c, l) {
  const fresh = l.mine.filter(s => !O2.srs.get(c, s.id)).map(s => s.id);
  if (fresh.length) O2.srs.learn(c, fresh);
  const old = progress.o2l[ck(c, l.id)];
  progress.o2l[ck(c, l.id)] = { done: 1, at: old?.at ?? O2.now(), t: O2.now() };
  return fresh;
}
// a review of line l's own moves; res(id, i) -> 'ok' | 'hint' | 'wrong'. Returns the answer index at which lineJustPassed said yes (or -1)
function review(c, l, res = () => 'ok', ids) {
  const io = ioOf(c), own = ids || R.ownCards(c, l, io);
  let hit = -1;
  own.forEach((id, i) => {
    O2.srs.answer(c, id, res(id, i));
    if (R.lineJustPassed(c, l, io, O2.now())) { if (hit < 0) hit = i; mark(c, l); }
  });
  return hit;
}
const mark = (c, l) => { const k = ck(c, l.id); progress.o2l[k] = { ...progress.o2l[k], ...R.passMark(O2.now()), t: O2.now() }; };
const model = c => R.roadModel(c, ioOf(c), O2.now());

/* ====================================================================== 1. order */
const report = [];
for (const c of COURSES) {
  const ids = R.roadOrder(c), m = model(c), byId = c.lineById;
  const trainable = c.lines.filter(l => !l.idea).map(l => l.id);
  ok(`${c.id}: covers all ${trainable.length} trainable lines once`, ids.length === trainable.length && new Set(ids).size === ids.length && trainable.every(id => ids.includes(id)));
  ok(`${c.id}: no idea lines`, ids.every(id => !byId.get(id).idea));
  ok(`${c.id}: model total = trainable`, m.total === trainable.length && m.stops.length === trainable.length);
  const pos = new Map(ids.map((id, i) => [id, i]));
  ok(`${c.id}: parent before child`, ids.every(id => { const p = R.effParent(c, byId.get(id)); return !p || pos.get(p.id) < pos.get(id); }));
  const rootOf = id => { let l = byId.get(id), p; while ((p = R.effParent(c, l))) l = p; return l.id; };
  ok(`${c.id}: branches tile the road`, m.branches.every((b, i) => b.from < b.to && (i === 0 ? b.from === 0 : b.from === m.branches[i - 1].to)) && m.branches.at(-1).to === ids.length);
  ok(`${c.id}: branch contiguity (each branch = one root + its descendants)`, m.branches.every(b => ids.slice(b.from, b.to).every(id => rootOf(id) === b.id) && ids[b.from] === b.id)
    && ids.every((id, i) => m.stops[i].branchId === rootOf(id)));
  const imp = id => c.imp?.get(id) ?? byId.get(id).reach ?? 0;
  ok(`${c.id}: branches most common first`, m.branches.every((b, i) => i === 0 || imp(m.branches[i - 1].id) >= imp(b.id)));
  // siblings in importance order (depth-first: the children of a line appear in the order of their importance)
  ok(`${c.id}: siblings by importance`, ids.every(id => { const kids = ids.filter(k => R.effParent(c, byId.get(k))?.id === id); return kids.every((k, i) => i === 0 || imp(kids[i - 1]) >= imp(k)); }));
  ok(`${c.id}: depth-first (a subtree is contiguous)`, ids.every((id, i) => { const d = m.stops[i].depth; let j = i + 1; while (j < ids.length && m.stops[j].depth > d) j++; const sub = ids.slice(i + 1, j); return sub.every(k => { let l = byId.get(k); while (l && l.id !== id) l = R.effParent(c, l); return !!l; }); }));
  ok(`${c.id}: depth 0 only at branch roots`, m.stops.every(s => (s.depth === 0) === (s.lineId === s.branchId)));
  report.push(`== ${c.title} (${c.id}, ${c.side}) · ${ids.length} stops · ${m.branches.length} branches`);
  m.branches.forEach((b, bi) => {
    report.push(`  Branch ${bi + 1}: ${b.title}   [chapter: ${b.chapter}]  imp ${imp(b.id).toFixed(5)}`);
    for (let i = b.from; i < b.to; i++) { const s = m.stops[i]; report.push(`    #${String(s.num).padStart(2)} ${'  '.repeat(s.depth)}${s.title}  (${s.kind}, ${s.moves} new moves, ${s.lineId})`); }
  });
  report.push('');
}
fs.mkdirSync(path.join(ROOT, 'road/reports'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'road/reports/road_order.txt'), report.join('\n'));

/* ====================================================================== 2. own moves = what startLearn teaches, in road order */
for (const c of COURSES) {
  reset(); setNow(at(17, 10));
  const io = ioOf(c), ids = R.roadOrder(c);
  let same = true, bad = null, allOwn = new Set();
  for (const id of ids) {
    const l = c.lineById.get(id), own = R.ownCards(c, l, io), fresh = learn(c, l);
    if (own.length !== fresh.length || !own.every(x => fresh.includes(x))) { same = false; bad = bad || { id, own, fresh }; }
    own.forEach(x => allOwn.add(x));
    // learned own stays the same after learning
    const own2 = R.ownCards(c, l, io);
    if (own2.length !== own.length) { same = false; bad = bad || { id, own, own2 }; }
  }
  ok(`${c.id}: own moves before learning == startLearn's fresh set == own moves after learning (every stop)`, same, bad);
  const allMine = new Set(c.lines.filter(l => !l.idea).flatMap(l => l.mine.map(s => s.id)));
  ok(`${c.id}: every card is the own move of exactly one stop`, allOwn.size === allMine.size, [allOwn.size, allMine.size]);
}

/* ====================================================================== 3. unlock flow (all three courses) */
for (const c of COURSES) {
  const ids = R.roadOrder(c), L = i => c.lineById.get(ids[i]);
  // pick the first stop with own moves as #1 test subject: by construction #1 (a root) always teaches moves
  reset(); setNow(at(17, 10));
  let m = model(c);
  ok(`${c.id}: fresh start -> only #1 open`, m.stops[0].state === 'open' && m.stops.slice(1).every(s => s.state === 'locked') && m.current === 0 && m.doneCount === 0);
  ok(`${c.id}: fresh start -> #2 says "Opens after #1"`, m.stops[1].reason === 'Opens after #1', m.stops[1].reason);
  ok(`${c.id}: fresh start -> #5 says "Opens after #4"`, m.stops[4].reason === 'Opens after #4', m.stops[4].reason);

  const own1 = learn(c, L(0));
  ok(`${c.id}: #1 has own moves`, own1.length > 0);
  m = model(c);
  ok(`${c.id}: learn #1 today -> #1 done, not passed`, m.stops[0].state === 'done' && !m.stops[0].passed && m.doneCount === 1);
  ok(`${c.id}: #2 locked with tomorrow text`, m.stops[1].state === 'locked' && m.stops[1].reason === "Opens when #1 is right in tomorrow's review (Fri 18 Dec)", m.stops[1].reason);
  ok(`${c.id}: #1 reason`, m.stops[0].reason === 'Review it tomorrow (Fri 18 Dec) to open #2', m.stops[0].reason);
  ok(`${c.id}: opensOn = tomorrow`, m.stops[1].opensOn && R._.dayKey(m.stops[1].opensOn) === '2026-12-18');
  ok(`${c.id}: current null while #2 locked`, m.current === null && m.next === 1);
  ok(`${c.id}: #3 says "Opens after #2"`, m.stops[2].reason === 'Opens after #2', m.stops[2].reason);
  ok(`${c.id}: learnedAt / nextReview / due`, Math.abs(m.stops[0].learnedAt - at(17, 10)) < 5000 && R._.dayKey(m.stops[0].nextReview) === '2026-12-18' && m.stops[0].due === 0);

  // a same-day review (e.g. "Review now") does not count
  { const io = ioOf(c); O2.srs.answer(c, own1[0], 'ok'); ok(`${c.id}: same-day right answer does not pass`, !R.lineJustPassed(c, L(0), io, O2.now()) && model(c).stops[1].state === 'locked'); }
  reset(); setNow(at(17, 10)); learn(c, L(0));

  // next day: all right
  setNow(at(18, 9));
  ok(`${c.id}: next day, before the review: #1 due = its moves`, model(c).stops[0].due === own1.length, model(c).stops[0].due);
  ok(`${c.id}: next day, before the review: "today's review"`, model(c).stops[1].reason === "Opens when #1 is right in today's review (Fri 18 Dec)", model(c).stops[1].reason);
  const hit = review(c, L(0));
  ok(`${c.id}: lineJustPassed fires on the last own move only`, hit === own1.length - 1, hit);
  m = model(c);
  ok(`${c.id}: right review next day -> #1 passed, #2 open`, m.stops[0].passed && m.stops[1].state === 'open' && m.current === 1 && m.stops[0].reason === '');
  ok(`${c.id}: pass mark written once`, progress.o2l[ck(c, ids[0])].p === '2026-12-18' && !R.lineJustPassed(c, L(0), ioOf(c), O2.now()));
  // sticky: a later miss keeps #2 open
  setNow(at(21, 9)); O2.srs.answer(c, own1[0], 'wrong');
  ok(`${c.id}: later miss -> passNow false but still passed (sticky)`, !R.passNow(c, L(0), ioOf(c)) && R.linePassed(c, L(0), ioOf(c)) && model(c).stops[1].state === 'open');
  // without the sticky mark, the same states would lock again (proves the mark is what keeps it)
  { const k = ck(c, ids[0]), keep = progress.o2l[k]; progress.o2l[k] = { ...keep, p: undefined }; ok(`${c.id}: (control) without the mark it would lock`, model(c).stops[1].state === 'locked'); progress.o2l[k] = keep; }

  // wrong review: still locked, then right next time
  reset(); setNow(at(17, 10)); learn(c, L(0));
  setNow(at(18, 9));
  const h2 = review(c, L(0), (id, i) => i === 0 ? 'wrong' : 'ok');
  m = model(c);
  ok(`${c.id}: wrong review -> still locked`, h2 === -1 && m.stops[1].state === 'locked' && !m.stops[0].passed);
  const wrongDue = O2.srs.get(c, own1[0]).due;
  ok(`${c.id}: wrong text`, m.stops[1].reason === `Opens when you get #1 right in its next review (${R._.dayText(wrongDue)})`, m.stops[1].reason);
  ok(`${c.id}: wrong -> #1 reason`, m.stops[0].reason === `Get it right in its next review (${R._.dayText(wrongDue)}) to open #2`, m.stops[0].reason);
  ok(`${c.id}: wrong -> opensOn = the missed move's due`, m.stops[1].opensOn === wrongDue);
  setNow(wrongDue + 3600000);
  const h3 = review(c, L(0), () => 'ok', [own1[0]]);
  ok(`${c.id}: missed move right next time -> passed (others still right from Fri)`, h3 === 0 && model(c).stops[1].state === 'open');

  // a hint is not "first try"
  reset(); setNow(at(17, 10)); learn(c, L(0)); setNow(at(18, 9));
  review(c, L(0), (id, i) => i === own1.length - 1 ? 'hint' : 'ok');
  ok(`${c.id}: hint on one move -> not passed`, model(c).stops[1].state === 'locked' && /right in its next review/.test(model(c).stops[1].reason));

  // day boundary: learned 23:50, reviewed 00:10 -> counts; reviewed 23:55 same day -> does not
  reset(); setNow(at(17, 23, 50)); learn(c, L(0));
  setNow(at(17, 23, 55)); review(c, L(0));
  ok(`${c.id}: 23:50 learn + 23:55 review -> not passed`, model(c).stops[1].state === 'locked');
  setNow(at(18, 0, 10)); review(c, L(0));
  ok(`${c.id}: 23:50 learn + 00:10 review -> passed`, model(c).stops[1].state === 'open');

  // three stops over three days, strict order
  reset();
  let okChain = true, why = '';
  for (let k = 0; k < 3; k++) {
    setNow(at(17 + k, 10));
    let mm = model(c);
    if (mm.current !== k) { okChain = false; why = `day ${k}: current ${mm.current}`; break; }
    learn(c, L(k));
    mm = model(c);
    if (mm.stops[k + 1].state !== 'locked' || mm.current !== null) { okChain = false; why = `day ${k}: next not locked`; break; }
    setNow(at(18 + k, 8));
    // review everything due (all learned lines), like the Today session
    for (let j = 0; j <= k; j++) review(c, L(j), () => 'ok', R.ownCards(c, L(j), ioOf(c)).filter(id => O2.srs.get(c, id).due <= R._.endOfDay(O2.now())));
  }
  ok(`${c.id}: one new stop per day for 3 days`, okChain && model(c).current === 3 && model(c).doneCount === 3, why);

  // out of order (old data / sync): #1 and #3 learned, #2 not -> #3 done, #2 is the next, #4 locked "after #2"
  reset(); setNow(at(17, 10)); learn(c, L(0)); learn(c, L(2));
  m = model(c);
  ok(`${c.id}: out of order -> learned stop is done`, m.stops[2].state === 'done' && m.stops[1].state === 'locked' && m.stops[3].state === 'locked' && m.next === 1);
  ok(`${c.id}: out of order -> #4 "Opens after #2"`, m.stops[3].reason === 'Opens after #2', m.stops[3].reason);
  ok(`${c.id}: only one open at most`, m.stops.filter(s => s.state === 'open').length <= 1);
  ok(`${c.id}: stopState agrees with roadModel`, JSON.stringify(R.stopState(c, L(1), ioOf(c), O2.now())) === JSON.stringify(R.stopStates(c, ioOf(c), O2.now())[1]));
}

/* ====================================================================== 4. a line with no own moves */
{
  const c = COURSES[0], ids = R.roadOrder(c);
  reset(); setNow(at(17, 10));
  // walk the real road looking for a stop that teaches nothing new; if none exists, fake one by sharing the previous stop's cards
  let i0 = -1;
  for (let i = 0; i < ids.length; i++) { const l = c.lineById.get(ids[i]); if (!R.ownCards(c, l, ioOf(c)).length) { i0 = i; break; } learn(c, l); }
  let cc = c, ids2 = ids;
  if (i0 < 0) {
    reset();
    cc = { ...c, id: c.id, lines: c.lines.map(l => ({ ...l })) };
    cc.lineById = new Map(cc.lines.map(l => [l.id, l]));
    cc._o4 = undefined;
    const L1 = cc.lineById.get(ids[1]), L0 = cc.lineById.get(ids[0]);
    L1.mine = L0.mine.slice();                        // #2 only repeats #1's moves
    ids2 = R.roadOrder(cc); i0 = ids2.indexOf(L1.id);
    for (let i = 0; i < i0; i++) learn(cc, cc.lineById.get(ids2[i]));
    setNow(at(18, 10)); for (let i = 0; i < i0; i++) review(cc, cc.lineById.get(ids2[i]));
  } else {
    // pass everything before it first
    for (let i = 0; i < i0; i++) { setNow(at(18 + i, 10)); review(c, c.lineById.get(ids[i])); }
  }
  const io = ioOf(cc), Lz = cc.lineById.get(ids2[i0]);
  ok('zero own moves: stop is open before', R.roadModel(cc, io, O2.now()).stops[i0].state === 'open');
  learn(cc, Lz);
  const mz = R.roadModel(cc, io, O2.now());
  ok('zero own moves: passed as soon as learned, next stop open the same day', mz.stops[i0].passed && mz.stops[i0].state === 'done' && (i0 + 1 >= mz.total || mz.stops[i0 + 1].state === 'open'), mz.stops.slice(i0, i0 + 2));
}

/* ====================================================================== 5. card rule details (synthetic states) */
{
  const d17 = '2026-12-17';
  ok('cardRight: n=0 (just learned) is not right', !R.cardRight({ n: 0, r: 0, t: at(18, 9) }, d17));
  ok('cardRight: ok on a later day', R.cardRight({ n: 1, r: 1, t: at(18, 9) }, d17));
  ok('cardRight: ok on the same day', !R.cardRight({ n: 1, r: 1, t: at(17, 22) }, d17));
  ok('cardRight: last answer a miss', !R.cardRight({ n: 2, r: 0, t: at(19, 9) }, d17));
  ok('cardRight: explicit answer time a wins over t (re-stamped by a spread/practice write)', !R.cardRight({ n: 1, r: 1, t: at(19, 9), a: at(17, 22) }, d17) && R.cardRight({ n: 1, r: 1, t: at(17, 1), a: at(18, 1) }, d17));
  ok('cardRight: missing r (old record) is not right', !R.cardRight({ n: 3, s: 3, t: at(19, 9) }, d17));
  ok('dayText', R._.dayText(at(18, 9)) === 'Fri 18 Dec' && R._.dayText(at(19, 9)) === 'Sat 19 Dec');
  ok('passMark', JSON.stringify(R.passMark(at(18, 0, 5))) === '{"p":"2026-12-18"}');
}

/* ====================================================================== 6. review a few days later + linesToMark sweep */
{
  const c = COURSES[1], ids = R.roadOrder(c), L0 = c.lineById.get(ids[0]);
  reset(); setNow(at(17, 10)); learn(c, L0);
  setNow(at(20, 10));                               // skipped two days
  const m = model(c);
  ok('overdue review -> "today\'s review"', m.stops[1].reason === "Opens when #1 is right in today's review (Sun 20 Dec)", m.stops[1].reason);
  // reviewed without the lead's hook (e.g. on another device): the sweep finds it
  for (const id of R.ownCards(c, L0, ioOf(c))) O2.srs.answer(c, id, 'ok');
  const sw = R.linesToMark(c, ioOf(c));
  ok('linesToMark finds the passed, unmarked line', sw.length === 1 && sw[0].id === ids[0]);
  ok('passed is derived even without the mark', model(c).stops[1].state === 'open');
  // a review far in the future (DAY_CAP spread): text uses the date
  reset(); setNow(at(17, 10)); learn(c, L0);
  for (const id of R.ownCards(c, L0, ioOf(c))) { const k = ck(c, id); progress.o2c[k] = { ...progress.o2c[k], due: at(22, 10) }; }
  ok('review pushed to Tue 22 Dec -> date text', model(c).stops[1].reason === 'Opens when #1 is right in its review on Tue 22 Dec', model(c).stops[1].reason);
  ok('... and #1 reason', model(c).stops[0].reason === 'Review it on Tue 22 Dec to open #2', model(c).stops[0].reason);
}

/* ====================================================================== 7. contract shape */
{
  const c = COURSES[2]; reset(); setNow(at(17, 10));
  const m = model(c), s = m.stops[0];
  const keys = ['i', 'num', 'lineId', 'title', 'branchId', 'depth', 'kind', 'state', 'passed', 'learnedAt', 'nextReview', 'due', 'reason', 'opensOn'];
  ok('contract: model keys', ['courseId', 'title', 'side', 'total', 'doneCount', 'current', 'branches', 'stops'].every(k => k in m));
  ok('contract: stop keys', keys.every(k => k in s), Object.keys(s));
  ok('contract: branch keys', ['id', 'title', 'from', 'to'].every(k => k in m.branches[0]));
  ok('contract: kinds', m.stops.every(x => ['main', 'side', 'punish'].includes(x.kind)));
  ok('contract: num = i + 1', m.stops.every((x, i) => x.i === i && x.num === i + 1));
  const t0 = Date.now(); for (let k = 0; k < 20; k++) model(c);
  ok('speed: roadModel under 25 ms', (Date.now() - t0) / 20 < 25, (Date.now() - t0) / 20);
}

console.log(`\n${passes} passed, ${fails} failed. Road order -> road/reports/road_order.txt`);
process.exit(fails ? 1 : 0);

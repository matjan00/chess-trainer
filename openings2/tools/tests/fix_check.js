// "Fix it" -> daily reviews (O2.srs.fix), and where a game leaves the course when the opponent changes the move order (O2.stats.analyse). Run: node openings2/tools/tests/fix_check.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const read = p => fs.readFileSync(path.join(__dirname, '../../..', p), 'utf8');
function fakeEl() {
  const target = { dataset: {}, style: {}, children: [], hidden: false, offsetParent: null };
  const p = new Proxy(function () {}, {
    get(_, k) {
      if (k === Symbol.toPrimitive) return () => '';
      if (k in target) return target[k];
      if (k === 'querySelectorAll') return () => [];
      if (k === 'classList') return { add() {}, remove() {}, toggle() {}, contains: () => false };
      return k === 'then' ? undefined : p;
    },
    set(_, k, v) { target[k] = v; return true; }, apply() { return p; },
  });
  return p;
}
let failed = 0, n = 0;
const ok = (name, cond, extra) => { n++; if (!cond) failed++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : '  ' + JSON.stringify(extra))); };
const ctx = {
  console, setTimeout, clearTimeout, URLSearchParams, location: { search: '?o2now=' + new Date(2026, 11, 28, 10).getTime() }, localStorage: { getItem: () => null, setItem() {} },
  matchMedia: () => ({ matches: false, addEventListener() {} }), requestAnimationFrame: f => setTimeout(f, 0),
  document: { addEventListener() {}, getElementById: fakeEl, querySelector: fakeEl, documentElement: fakeEl(), body: fakeEl() },
  window: { scrollTo() {}, addEventListener() {}, scrollY: 0, O4Road: require('../../ui/o4road.js'), O4RoadUI: require('../../ui/o4roadui.js') },
};
vm.createContext(ctx);
vm.runInContext(read('docs/vendor/chess.min.js') + ';this.Chess = Chess;', ctx);
vm.runInContext(read('openings2/ui/o2core.js') + ';this.O2 = O2;', ctx);
const O2 = ctx.O2, S = O2.srs, DAY = 86400000, progress = {};
O2.init({ root: fakeEl(), data: JSON.parse(read('data/courses2.json')), hooks: { Chessground: fakeEl, record: (k, id, v) => { (progress[k] ||= {})[id] = { ...v, t: O2.now() }; }, progress } });
const c = O2.courses().find(x => x.id === 'caro'), id = c.cards[8].id, key = `caro@4/${id}`, day = t => new Date(t).toDateString(), t = O2.now();
const reset = v => { for (const k of ['o2c', 'o2l', 'o2d', 'o2g']) progress[k] = {}; if (v) progress.o2c[key] = v; S.resetLoad(); };

reset();
let due = S.fix(c, [id], t - DAY);
ok('new move: due tomorrow', day(due) === day(t + DAY) && S.whenText(due) === 'tomorrow', due);
ok('new move: not due today, marked fx', !S.dueCards().length && progress.o2c[key].fx === 1);
ok('new move: in tomorrow\'s forecast', O2.forecast(7)[1].n === 1, O2.forecast(7).map(x => x.n));
progress.o2c[key].due = t - 1000;
ok('comes up in the daily review', S.dueCards().some(x => x.id === id));
S.answer(c, id, 'ok');
ok('answer moves it on and keeps fx', progress.o2c[key].lv === 2 && progress.o2c[key].fx === 1 && !S.dueCards().length, progress.o2c[key]);
S.learn(c, [id]);
ok('learning its line clears fx', !progress.o2c[key].fx);

reset({ lv: 5, due: t + 30 * DAY, n: 6, w: 0, s: 6, r: 6, b: 6, a: t - 10 * DAY });
due = S.fix(c, [id], t - DAY);
ok('forgotten after the last answer: tomorrow, two boxes down', day(due) === day(t + DAY) && progress.o2c[key].lv === 3 && S.isLapse(progress.o2c[key]), progress.o2c[key]);
ok('last answer time and best run kept', progress.o2c[key].a === t - 10 * DAY && progress.o2c[key].b === 6);
S.fix(c, [id], t - 20 * DAY);
ok('"Drill again" for an older game does not lower the box', progress.o2c[key].lv === 3);

reset({ lv: 5, due: t + 30 * DAY, n: 6, w: 0, s: 6, r: 6, b: 6, a: t - DAY });
due = S.fix(c, [id], t - 5 * DAY);
ok('already answered since the game: tomorrow, box kept', day(due) === day(t + DAY) && progress.o2c[key].lv === 5);
reset({ lv: 1, due: t - DAY, n: 0, w: 0, s: 0 });
S.fix(c, [id], t - DAY);
ok('already due: never pushed back', progress.o2c[key].due === t - DAY);
reset();
ok('no card (idea line): nothing scheduled', S.fix(c, ['nope'], t) === null && !Object.keys(progress.o2c).length);
// where a game leaves the course: the opponent's other move order does not count when a course position comes back within 3 moves
const game = (url, moves) => ({ url, color: 'black', result: 'loss', end: t / 1000 - 3600, opp: 'x', plies: moves.split(' ').map(san => ({ san })) });
O2.hooks.games = [
  game('g/order', 'd4 c6 e4 d5 exd5 cxd5 c4 dxc4'),           // Panov by 1.d4: 2.e4 is back in the course, then my move left it
  game('g/direct', 'e4 c6 d4 d5 exd5 cxd5 c4 dxc4'),          // the usual order, my move left it
  game('g/late', 'e4 c6 Na3 Nf6 Nc4 Ng8 Na3 Nf6 Nb1 Ng8 d4 d5'),  // comes back only after more than 3 moves: the opponent left
  game('g/away', 'e4 c6 a4 d5 h4 dxe4 h5 Nf6 a5 g6'),         // never comes back: the opponent left
];
O2.hooks.statsAt ||= () => null;
vm.runInContext(read('openings2/ui/o2stats.js'), ctx);
const dev = u => O2.stats.analyse('caro').games.find(x => x.pg.id === u)?.dev;
ok('direct order: my move left the course', dev('direct')?.by === 'me' && dev('direct').ply === 8 && dev('direct').courseSans.join() === 'Nf6', dev('direct'));
ok('other move order: same position, my move, not the opponent\'s first move', dev('order')?.by === 'me' && dev('order').ply === 8 && dev('order').key === dev('direct').key, dev('order'));
ok('both games are one row in "Where you leave the course"', O2.stats.analyse('caro').mine.length === 1 && O2.stats.analyse('caro').mine[0].count === 2);
ok('never back in the course: the opponent left', dev('away')?.by === 'opp' && dev('away').ply === 3, dev('away'));
ok('back only after more than 3 moves: the opponent left', dev('late')?.by === 'opp' && dev('late').ply === 3, dev('late'));
console.log(`\n${n - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

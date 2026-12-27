// Path tab: dates, weeks, ticks and monthly numbers (P2.pure). Run: node path2/tools/tests/path_check.js
process.env.TZ = 'Europe/Warsaw';
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '../../ui/p2.js'), 'utf8');
const P = vm.runInThisContext(src + ';P2').pure;
let failed = 0, n = 0;
const ok = (name, cond, extra) => { n++; if (!cond) failed++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : '  ' + JSON.stringify(extra))); };
const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime(), eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// weeks and blocks
let w = P.weekDays(at(2026, 12, 27, 23));
ok('Sunday belongs to the week that began on Monday 21 Dec', w[0].k === '2026-12-21' && w[6].k === '2026-12-27', w);
w = P.weekDays(at(2026, 12, 28, 0));
ok('Monday midnight starts a new week, across the new year', w[0].k === '2026-12-28' && w[6].k === '2027-01-03', w);
w = P.weekDays(at(2027, 3, 28));
ok('spring clock change: 7 whole days, Sunday has 23 hours', w[6].k === '2027-03-28' && w[6].t1 - w[6].t0 === 23 * 36e5, w);
w = P.weekDays(at(2027, 10, 27));
ok('autumn week: starts 25 Oct', w[0].k === '2027-10-25', w);
ok('blocks: before 2027 = 1, quarters, after = 4', eq([at(2026, 12, 27), at(2027, 1, 1), at(2027, 3, 31, 23), at(2027, 4, 1, 0), at(2027, 7, 1), at(2027, 12, 31), at(2028, 1, 1)].map(t => P.blockOf(t).id), [1, 1, 1, 2, 3, 4, 4]));
ok('targets', eq(P.BLOCKS.map(b => b.rating), [1575, 1650, 1725, 1800]));
ok('every block has a 7-day week', P.BLOCKS.every(b => b.week.length === 7 && b.week[6] === 'sun'));
ok('first Sunday', P.firstSunday(at(2027, 1, 3)) && !P.firstSunday(at(2027, 1, 10)) && !P.firstSunday(at(2027, 1, 4)));

// ticks
const W = P.BLOCKS[0].week;
ok('own day ticks its own slot', eq(P.assign(W, [{ kind: 'line', i: 3 }]), [null, null, null, 3, null, null, null]));
ok('a missed day is filled by a later one', eq(P.assign(W, [{ kind: 'line', i: 1 }]), [1, null, null, null, null, null, null]));
ok('two on one day fill both slots', eq(P.assign(W, [{ kind: 'lesson', i: 2 }, { kind: 'lesson', i: 2 }]), [null, null, 2, null, null, 2, null]));
ok('a won game does not tick "lost game"', eq(P.assign(W, [{ kind: 'game', i: 1 }]), Array(7).fill(null)));
ok('block 4: a lost game can fill a game slot, lost slots first', eq(P.assign(P.BLOCKS[3].week, [{ kind: 'lost', i: 2 }, { kind: 'lost', i: 2 }, { kind: 'lost', i: 2 }]), [2, 2, null, null, 2, null, null]), P.assign(P.BLOCKS[3].week, [{ kind: 'lost', i: 2 }, { kind: 'lost', i: 2 }, { kind: 'lost', i: 2 }]));

// from real record shapes; week of 28 Dec 2026, today Wednesday
const now = at(2026, 12, 30), G = (id, result, end, tc = '600', color = 'white') => ({ url: 'https://www.chess.com/game/live/' + id, result, end: end / 1000, tc, color, plies: [] });
const games = [G('1', 'loss', at(2026, 12, 27)), G('2', 'win', at(2026, 12, 29)), G('3', 'loss', at(2026, 12, 29, 20)), G('4', 'win', at(2026, 12, 30, 9), '900+10')];
const progress = { o2l: { 'caro@4/a': { done: 1, at: at(2026, 12, 28) }, 'caro@4/_road': { imp: {}, t: now }, 'caro@4/b': { done: 1, at: at(2026, 12, 20) } }, t2d: { '2026-12-30': { less: 1, new: 10 }, '2026-12-28': { new: 4 } },
  gr: { 1: { d: 1, t: at(2026, 12, 29) }, 2: { d: 1, t: at(2026, 12, 29) }, 3: { d: 0, t: at(2026, 12, 29) } }, o2d: { '3:2026-12-28': { rev: 5 } }, day: { '2026-12-29': { n: 3, left: ['Puzzles'] } }, p2: { '2026-12-28/g1': { d: 1 }, '2026-12-21/g2': { d: 1 } } };
const pk = t => '3:' + P.dayKey(t);
let m = P.weekModel({ now, progress, games, live: { rev: true, puz: false }, pointKey: pk });
ok('main tasks from line, reviewed loss and lesson', eq(m.rows.map(r => r.main), [true, true, true, false, false, false, true]), m.rows.map(r => r.main));
ok('reviews: day points on Monday, day record on Tuesday, live today', eq(m.rows.map(r => r.rev), [true, true, true, false, false, false, false]), m.rows.map(r => r.rev));
ok('puzzles: work on Monday, left over on Tuesday, live today', eq(m.rows.map(r => r.puz), [true, false, false, false, false, false, false]), m.rows.map(r => r.puz));
ok('count', m.done === 8 && m.total === 21, m.done);
ok('games: analysed ones plus this week\'s hand tick only', m.games === 4, m.games);
progress.p2['2026-12-28/g2'] = { d: 1 };
ok('a hand tick never doubles an analysed game', P.weekModel({ now, progress, games, live: { rev: true, puz: true }, pointKey: pk }).games === 4);
const none = { o2l: {}, p2: { '2026-12-28/sun': { d: 1 } } };
ok('Sunday by hand', P.weekModel({ now, progress: none, games: [], live: { rev: false, puz: false } }).rows[6].manual);
none.p2['2026-12-28/sun'] = { d: 0 };
ok('Sunday un-ticked again', !P.weekModel({ now, progress: none, games: [], live: { rev: false, puz: false } }).rows[6].main);
ok('an empty week has no ticks', P.weekModel({ now: at(2027, 1, 3), progress: {}, games: [], live: { rev: false, puz: false } }).done === 0);
const full = { o2l: { a: { done: 1, at: at(2027, 1, 1) }, b: { done: 1, at: at(2027, 1, 1) } }, t2d: { '2027-01-02': { less: 2 } }, gr: { 1: { d: 1, t: at(2027, 1, 1) }, 3: { d: 1, t: at(2027, 1, 1) } } };
ok('Sunday ticks itself when nothing is left open', P.weekModel({ now: at(2027, 1, 3), progress: full, games, live: { rev: true, puz: true } }).rows[6].main);

// monthly numbers on the real games
const real = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../data/analysis.json'), 'utf8')).sort((a, b) => a.end - b.end);
const R = P.monthly(real, real[real.length - 1].end * 1000 + 1), by = id => R.find(r => r.id === id);
ok('no numbers without games', P.monthly([], now).length === 0);
ok('course row left out when it cannot be computed', !by('left') && R.length === 3, R);
ok('shares are between 0 and 1 and periods are named', R.every(r => r.v >= 0 && r.v <= 1 && r.of > 0 && /last/.test(r.period)), R);
ok('future games are ignored', P.monthly(real, (real[0].end - 1) * 1000).length === 0);
console.log(R.map(r => `${r.id} ${r.n}/${r.of} = ${Math.round(r.v * 100)}% (${r.period})`).join('\n'));
console.log(`${n - failed}/${n} passed`);
process.exit(failed ? 1 : 0);

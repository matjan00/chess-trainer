// The course layout (openings2/courses/<id>.toc -> data/courses2.json) and what the app makes of it: every line in one chapter, the
// Quickstart, numbers, the suggested next line, saved progress from before the chapters, reviews put into few lines, the pages.
// Run: node openings2/tools/tests/course_check.js [old courses2.json to compare ids with]
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '../../..'), read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
let pass = 0, fail = 0;
const ok = (n, c, x) => { c ? pass++ : fail++; if (!c) console.log('FAIL ' + n + '  ' + (x ?? '')); };
const el = () => { const kids = new Map(), t = { dataset: {}, style: {}, innerHTML: '', hidden: false }; return new Proxy(function () {}, {
  get: (_, k) => k === Symbol.toPrimitive ? () => '' : k in t ? t[k] : k === 'querySelector' ? s => { if (!kids.has(s)) kids.set(s, el()); return kids.get(s); } : k === 'querySelectorAll' ? () => [] : k === 'then' ? undefined : el(),
  set: (_, k, v) => { t[k] = v; return true; }, apply: () => el() }); };
const NOW = new Date(2026, 11, 28, 10).getTime();
const ctx = { console, setTimeout, clearTimeout, URLSearchParams, location: { search: '?o2now=' + NOW }, localStorage: { getItem: () => null, setItem() {} },
  requestAnimationFrame: f => setTimeout(f, 0), navigator: {}, document: { addEventListener() {}, getElementById: el, querySelector: el, body: el() },
  window: { scrollTo() {}, scrollY: 0, O5Course: require('../../ui/o5course.js') } };
vm.createContext(ctx);
vm.runInContext(read('docs/vendor/chess.min.js') + ';this.Chess = Chess;' + read('openings2/ui/o2core.js') + ';this.O2 = O2;', ctx);
const O2 = ctx.O2, data = JSON.parse(read('data/courses2.json')), games = JSON.parse(read('data/analysis.json'));
const progress = {}, root = el(), $ = s => root.querySelector(s);
const record = (k, id, v) => { (progress[k] ||= {})[id] = { ...v, t: NOW }; };
O2.init({ root, data, hooks: { Chessground: () => ({ set() {}, destroy() {}, state: {} }), record, progress, games } });
const reset = () => { for (const k of ['o2c', 'o2l', 'o2d']) progress[k] = {}; O2.refresh(); };
const key = (c, id) => `${c.id}@4/${id}`, DAY = 864e5;
const know = (c, l, due = NOW + 5 * DAY, extra = {}) => l.mine.forEach(s => { progress.o2c[key(c, s.id)] = { lv: 2, due, n: 1, w: 0, s: 1, ...extra }; });

for (const c of O2.courses()) {
  const T = c.id + ': ', L = id => c.lineById.get(id), at = c.chapters.flatMap(ch => ch.lines);
  ok(T + 'every line stands in exactly one chapter', at.length === c.lines.length && new Set(at).size === at.length);
  ok(T + 'the first chapter is the Quickstart', c.chapters[0].id === 'quick' && c.chapters[0].lines.length >= 8 && c.chapters[0].lines.every(id => L(id).quick));
  for (const l of c.lines) {
    const seq = c.seq[l.id];
    ok(T + l.id + ' plays through', seq.length === l.nodes.length);
    if (l.quick) { const full = L(l.id.slice(2)); ok(T + l.id + ' is the start of its full line, 5 to 8 moves', full && l.nodes.every((n, i) => full.nodes[i] === n) && l.mine.length >= 5 && l.mine.length <= 8, l.mine.length); ok(T + l.id + ' ends on your move', seq[seq.length - 1].n.mine); }
    if (l.parent) { const p = L(l.parent); let n = 0; while (p.nodes[n] && p.nodes[n] === l.nodes[n]) n++;
      ok(T + l.id + ' split is where it leaves its parent', n === l.split, `${n}/${l.split}`);
      ok(T + l.id + ' parent comes earlier and is trainable', !p.idea && (l.idea || c.learnOrder.indexOf(p.id) < c.learnOrder.indexOf(l.id))); }
  }
  ok(T + 'learning order = reading order', JSON.stringify(c.learnOrder.filter(id => !L(id).idea)) === JSON.stringify(at.filter(id => !L(id).idea)));

  reset();
  const m0 = O2.srs.modelOf(c);
  ok(T + 'starts at 1.1', m0.next.num === '1.1' && m0.learned === 0);
  // progress from before the chapters: a learned full line keeps counting, and its Quickstart version counts as learned too
  const q = L(c.chapters[0].lines[0]), full = L(q.id.slice(2));
  know(c, full); progress.o2l[key(c, full.id)] = { done: 1, at: NOW - 9 * DAY, p: '2026-12-20' }; progress.o2l[key(c, '_road')] = { imp: { [full.id]: 1 } };
  O2.refresh();
  const m1 = O2.srs.modelOf(c), lineOf = id => m1.chapters.flatMap(x => x.lines).find(x => x.id === id);
  ok(T + 'old progress: the full line stays learned', lineOf(full.id).state === 'learning', lineOf(full.id).state);
  ok(T + 'old progress: its Quickstart version is learned too', lineOf(q.id).state === 'learning' && m1.next.num === '1.2', m1.next.num);
  // all its moves due: one run through the full line, not two
  know(c, full, NOW - DAY); O2.refresh();
  const g = O2.srs.buildGroups(full.mine.map(s => ({ c, id: s.id })));
  ok(T + 'reviews of one line are asked in one run', g.length === 1 && g[0].line.id === full.id && g[0].ids.size === full.mine.length, g.map(x => x.line.id));
  // only the Quickstart learned: its moves are asked in the short line
  reset(); know(c, q, NOW - DAY); progress.o2l[key(c, q.id)] = { done: 1, at: NOW - 2 * DAY }; O2.refresh();
  const g2 = O2.srs.buildGroups(q.mine.map(s => ({ c, id: s.id })));
  ok(T + 'Quickstart moves are asked in the Quickstart line', g2.length === 1 && g2[0].line.id === q.id, g2.map(x => x.line.id));
  // a move that came only from "Fix it" does not make a line learned, and is still asked
  reset(); know(c, q, NOW - DAY, { fx: 1 }); O2.refresh();
  ok(T + '"Fix it" moves alone do not count as learned', !O2.srs.lineLearned(c, q));
  ok(T + '"Fix it" moves are still asked', O2.srs.buildGroups(q.mine.map(s => ({ c, id: s.id }))).reduce((a, x) => a + x.ids.size, 0) === q.mine.length);

  // pages
  reset(); O2.show('course', c.id);
  const html = $('#o2-tab').innerHTML;
  ok(T + 'course page lists every chapter', (html.match(/data-act="chapter"/g) || []).length === c.chapters.length);
  const UI = ctx.window.O5Course, m = O2.srs.modelOf(c);
  for (const ch of m.chapters) {
    const h = UI.chapterPage(m, ch, { moves: () => 'x', splitMove: () => 'y', rich: x => x, dayWord: () => 'z' });
    ok(T + ch.id + ' page lists its lines', (h.match(/data-act="study"/g) || []).length === ch.lines.length && !/undefined|null|NaN/.test(h), h.match(/.{30}(undefined|null|NaN).{30}/)?.[0]);
  }
  ok(T + 'no line id left in the texts', !c.lines.some(l => c.lines.some(x => x.id.includes('-') && new RegExp(`\\bline ${x.id}\\b`).test(l.intro))));
}
if (process.argv[2]) { const data = JSON.parse(read('data/courses2.json'));   // read again: the app changed its copy
    // saved progress is stored per line id and move id: none of the old ones may disappear
  for (const o of JSON.parse(fs.readFileSync(process.argv[2], 'utf8')).courses) {
    const c = data.courses.find(x => x.id === o.id), L = new Map(c.lines.map(l => [l.id, l])), K = new Set(c.cards.map(k => k.id));
    ok(o.id + ': every old line is still there with the same moves', o.lines.every(l => JSON.stringify(L.get(l.id)?.nodes) === JSON.stringify(l.nodes)));
    ok(o.id + ': every old move card is still there', o.cards.every(k => K.has(k.id)));
  }
}
console.log(`course_check: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

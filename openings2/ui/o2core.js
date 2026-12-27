/* ============================================================================================
   O2 core: the Chessable-style Openings tab (home, course page, trainer, spaced repetition, move tree)
   Spec: openings2/BLUEPRINT.md sections 3-5. Plain script, no imports; everything lives inside the
   O2 object, so it can be pasted into the app's module script (placeholder O2_JS) without name clashes.

   INTEGRATION (for T7)
   1. Markup: inline ui/o2.html inside #view-openings (placeholder O2_HTML); CSS: ui/o2.css (placeholder O2_CSS).
   2. Data: fetch('courses2.json') -> pass as `data`. Add O2.KINDS (o2c o2l o2g o2t o2m o2d) to the app's KINDS.
   3. Call once, after progress/sync are set up:
        O2.init({
          root: document.getElementById('o2'),     // the element from o2.html
          data: COURSES2,                           // compiled data/courses2.json ({v:2, courses:[...]})
          hooks: {
            Chessground,                            // board factory: Chessground(el, config) -> api (required)
            record,                                 // record(kind, id, value): stamps t + syncs (required)
            progress,                               // the app's live progress object; O2 reads progress.o2c etc. (required)
            store,                                  // {get(k, d), set(k, v)} with the 'ct.' prefix (UI prefs; optional)
            sfx,                                    // sfx.play('move'|'capture'|'right'|'wrong'|'done'), sfx.on (optional)
            confetti,                               // () => void (optional)
            statsAt,                                // fen -> {n, m:[[san, count, score]]} | null (Lichess 1200-1600; optional)
            games: GAMES,                           // analysis.json games, used for "your games" counts in the tree (optional)
            engine,                                 // engine.go(fen,{movetime}) -> {score:{cp|mate}} for the eval bar (optional)
            statsHere: ctx => {},                   // T6: opens the "Stats here" drawer; ctx = {c, fen, node} (optional)
            onChange: () => {},                     // called after O2 records progress (e.g. refresh the Today tab; optional)
          }
        });
   4. Entry points: O2.show('home') / O2.show('course', id) when the tab opens; O2.startDaily() for the Today task;
      O2.dueSummary() -> {n, mins, byCourse:{id:n}} for Today/home badges; O2.refresh() after sync merged new progress
      (call it from onProgressChanged); O2.GLOSSARY: [id, title, text] rows to append to the app's GLOSSARY
      (comments link these words with <button class="gl" data-term=id>, handled by the app's glossary listener).
   5. Extension points for o2stats.js (T6): O2.addSection({id, label, render(course, el)}) adds a course-page tab;
      O2.addHomeBlock(el => {}) fills #o2-home-extra; O2.playScript({...}) runs a trap / fix-it / model drill in the
      trainer; O2.srs (get, answer, isDue, ...) and O2.posKey, O2.courses() for read access.
   Forecast (for the Today tab): O2.forecast(days = 7) -> array of `days` entries, index 0 = today (includes everything overdue):
      {day: 'YYYY-MM-DD', t: <start-of-day ms>, n: <cards due that day>, mins: <max(1, round((min(n,CAP)*11 + missed*15)/60)) if n>0, else 0>,
       items: [{course: courseTitle, courseId, line: lineTitle, lineId, n}]} (grouped by primary line, sorted by n desc).
      O2.intervalText(days) -> "1 day" | "3 days" | "1 week" | "2 weeks" | "1 month" | "3 months" | "6 months" | "N days".
      O2.srs.BACKLOG (40): above this many due moves, the Learn buttons first ask the user to clear the reviews.
      O2.srs.answer(c, id, result) returns {lv, prevLv, due, result, practice?}.
   Clock: O2.now() honours ?o2now=<ms> or localStorage ct.o2now (time travel for tests; the clock keeps ticking from it).
   ============================================================================================ */
const O2 = (() => {
  'use strict';
  const DAY = 86400000;
  const KINDS = ['o2c', 'o2l', 'o2g', 'o2t', 'o2m', 'o2d'];
  const IV = [0, 1, 3, 7, 14, 30, 90, 180];          // days until the next review, by level (L1 = next day; user decision 2026-11-12)
  const MAXLV = 7, MATURE = 4, CAP = 60, BACKLOG = 40;
  const DAY_CAP = 15;                                  // at most this many opening moves due on one day (user 2026-11-22); the rest move to the next days
  const LAPSE_CAP = 5;                                 // at most this many "missed last time" moves per day (user 2026-11-22); extras spread over the next days
  const LEVEL_NAME = ['New', 'Learning', 'Bronze', 'Silver', 'Gold'];
  const H = {                                         // hooks; replaced in init()
    Chessground: null, record: null, progress: null,
    store: { get(k, d) { try { const v = localStorage.getItem('ct.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
             set(k, v) { try { localStorage.setItem('ct.' + k, JSON.stringify(v)); } catch {} } },
    sfx: { on: false, play() {} }, confetti() {}, statsAt: null, games: null, engine: null, statsHere: null, onChange: null,
  };
  let COURSES = [], ROOT = null, DRAFT = false;
  const sections = [], homeBlocks = [];

  /* ---------------------------------------------------------------- small helpers */
  const $ = (s, r = ROOT) => r.querySelector(s);
  const $$ = (s, r = ROOT) => [...r.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const norm = s => String(s || '').replace(/[+#!?]/g, '');
  const posKey = fen => fen.split(' ').slice(0, 3).join(' ') + ' -';
  const plyLabel = ply => `${Math.ceil(ply / 2)}${ply % 2 ? '.' : '...'}`;
  const moveLabel = (ply, san) => plyLabel(ply) + san;
  const plural = (n, w, pl = w + 's') => `${n} ${n === 1 ? w : pl}`;
  const pct = x => `${Math.round(x * 100)}%`;
  const BRUSH = { g: 'green', r: 'red', b: 'blue', y: 'yellow' };
  const parseShape = s => { const m = /^(?:([rgby]):)?([a-h][1-8])(?:-([a-h][1-8]))?$/.exec(s || ''); return m ? (m[3] ? { orig: m[2], dest: m[3], brush: BRUSH[m[1] || 'g'] } : { orig: m[2], brush: BRUSH[m[1] || 'g'] }) : null; };
  const shapes = arr => (arr || []).map(x => typeof x === 'string' ? parseShape(x) : x).filter(Boolean);
  const toDests = chess => { const d = new Map(); for (const m of chess.moves({ verbose: true })) { if (!d.has(m.from)) d.set(m.from, []); d.get(m.from).push(m.to); } return d; };
  const dedupe = list => { const seen = new Set(); return list.filter(s => { const k = s.orig + (s.dest || ''); if (seen.has(k)) return false; seen.add(k); return true; }); };

  /* ---------------------------------------------------------------- clock (time travel: ?o2now=<ms> or ct.o2now) */
  let ovRaw = null, ovT0 = 0;
  function now() {
    let v = null;
    try { v = new URLSearchParams(location.search).get('o2now'); } catch {}
    if (v == null) { try { v = localStorage.getItem('ct.o2now'); } catch {} }
    if (v == null || v === '' || v === 'null' || isNaN(+v)) { ovRaw = null; return Date.now(); }
    if (v !== ovRaw) { ovRaw = v; ovT0 = Date.now(); }
    return +v + (Date.now() - ovT0);
  }
  const endOfDay = (t = now()) => { const d = new Date(t); d.setHours(24, 0, 0, 0); return d.getTime(); };
  const dayKey = (t = now()) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  function whenText(t) {
    const e = endOfDay();
    if (t <= e) return 'today';
    if (t <= e + DAY) return 'tomorrow';
    const d = Math.ceil((t - e) / DAY);
    if (d < 7) return `in ${d + 0} days`;
    return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  }
  function agoText(t) {
    const d = Math.floor((endOfDay() - t) / DAY);
    return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
  }

  const startOfDay = (t = now()) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
  /** "1 day", "3 days", "1 week", "2 weeks", "1 month", "3 months", "6 months", else "N days" */
  function intervalText(days) {
    const d = Math.max(0, Math.round(days));
    if (d === 1) return '1 day';
    if (d === 7) return '1 week';
    if (d === 14) return '2 weeks';
    if (d === 30) return '1 month';
    if (d === 90) return '3 months';
    if (d === 180) return '6 months';
    return `${d} days`;
  }
  const dateText = t => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const dayText = t => new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');

  /* ---------------------------------------------------------------- glossary (allowed jargon, BLUEPRINT Q18) */
  const GLOSSARY = [
    ['fork', 'Fork', 'One piece attacks two enemy pieces at the same time, so your opponent can save only one of them.', /\bforks?\b/i],
    ['pin', 'Pin', 'A piece cannot move without exposing a more valuable piece (or the king) behind it.', /\bpin(?:s|ned)?\b/i],
    ['skewer', 'Skewer', 'Like a pin the other way round: a valuable piece is attacked, moves away, and the piece behind it is lost.', /\bskewers?\b/i],
    ['outpost', 'Outpost', 'A square in or near the enemy camp where your piece (usually a knight) cannot be chased away by a pawn.', /\boutposts?\b/i],
    ['bishoppair', 'Bishop pair', 'Having both bishops while your opponent has traded one. In open positions the two bishops together are very strong.', /\bbishop pair\b/i],
    ['openfile', 'Open file', 'A column with no pawns on it. Rooks love open files: they can go all the way into the enemy camp.', /\bopen files?\b/i],
    ['pawnbreak', 'Pawn break', 'A pawn move that attacks the opponent\'s pawn chain to open lines for your pieces, for example ...c5 against a pawn on d4.', /\bpawn breaks?\b/i],
    ['tempo', 'Tempo', 'One move of time. "Winning a tempo" means developing while your opponent wastes a move, for example by attacking a piece that must move away.', /\btempo(?:s|i)?\b/i],
    ['fianchetto', 'Fianchetto', 'Developing a bishop on the long diagonal from g2/b2 (or g7/b7) after moving the knight\'s pawn one square.', /\bfianchetto(?:ed)?\b/i],
    ['minority', 'Minority attack', 'Pushing two pawns (often b- and a-pawn) against three to create a weak pawn in the opponent\'s camp.', /\bminority attack\b/i],
    ['isolated', 'Isolated pawn', 'A pawn with no friendly pawns on the files next to it. Only pieces can defend it, so it is often a target.', /\bisolated pawns?\b/i],
    ['transposition', 'Transposition', 'Reaching the same position by a different move order. The course knows the position, whatever order the moves came in.', /\btranspos(?:ition|es|e)\b/i],
    ['development', 'Development', 'Bringing your knights and bishops off the back rank and castling, so your pieces take part in the game.', /\b(?:development|develops?)\b/i],
    ['pawnchain', 'Pawn chain', 'Pawns standing diagonally next to each other, each one protecting the next (for example d4-e5 or c6-d5-e6). You attack a chain at its base, the pawn at the back.', /\bpawn chains?\b/i],
    ['pawnstorm', 'Pawn storm', 'Pushing several pawns towards the enemy king to open lines for an attack. Usually done when the kings have castled on opposite sides.', /\bpawn storms?\b/i],
    ['clamp', 'Clamp', 'Pawns or pieces that stop the opponent\'s key pawn moves, so their pieces stay cramped and they cannot free their position.', /\bclamp(?:s|ed)?\b/i],
    ['gambit', 'Gambit', 'Giving up a pawn (sometimes more) early in the game to get faster development or an attack in return.', /\bgambits?\b/i],
    ['hole', 'Hole', 'A square that no pawn can protect any more. An enemy piece placed there can never be chased away by a pawn.', /\bholes?\b/i],
    ['blockade', 'Blockade', 'Putting a piece (ideally a knight) right in front of an enemy pawn so it cannot move forward.', /\bblockad(?:e|es|ed|ing)\b/i],
    ['theory', 'Theory', 'The moves that strong players and books have already worked out for an opening. "A lot of theory" means many moves to memorise.', /\btheory\b/i],
    ['french', 'French Defence', 'The opening 1.e4 e6 2.d4 d5. Black\'s pawn on e6 locks in the light-squared bishop; the usual fights are about White\'s pawn on e5 and Black\'s ...c5.', /\bFrench Defen[cs]e\b/],
    ['initiative', 'Initiative', 'Being the one who makes threats, so your opponent has to react instead of following their own plan.', /\binitiative\b/i],
  ];
  function rich(text) {
    let s = esc(text || '');
    const used = new Set();
    for (const [id, , , re] of GLOSSARY) {
      if (used.has(id)) continue;
      s = s.replace(re, m => { used.add(id); return `<button class="gl" data-term="${id}">${m}</button>`; });
    }
    return s.replace(/\(\((.+?)\)\)/g, (_, v) => `<span class="o2-var">${v}</span>`);
  }

  /* ---------------------------------------------------------------- data preparation */
  function prep(c) {
    c.lineById = new Map(c.lines.map(l => [l.id, l]));
    c.cardById = new Map(c.cards.map(k => [k.id, k]));
    c.order = c.chapters.flatMap(ch => ch.lines).filter(id => c.lineById.has(id));
    c.orderIdx = new Map(c.order.map((id, i) => [id, i]));
    c.chOf = new Map(); c.chapters.forEach(ch => ch.lines.forEach(id => c.chOf.set(id, ch)));
    c.rulesById = new Map((c.rules || []).map(r => [r.id, r]));
    // learning order of a v3 course (trunks first, branches after their parent); old courses: the order of the chapters
    c.learnOrder = [...(c.learn || []), ...c.order].filter((id, i, a) => c.lineById.has(id) && a.indexOf(id) === i);
    c.seq = {}; c.children = new Map(); c.linesOf = new Map();
    for (const l of c.lines) {
      const chess = new Chess(), seq = [];
      for (const id of l.nodes) {
        const n = c.nodes[id];
        if (!n) { console.warn('O2: missing node', c.id, l.id, id); break; }
        const fen = chess.fen(), mv = chess.move(n.san, { sloppy: true });
        if (!mv) { console.warn('O2: illegal move in data', c.id, l.id, n.san); break; }
        seq.push({ id, n, fen, from: mv.from, to: mv.to, san: mv.san, ply: n.ply || seq.length + 1, after: chess.fen() });
        const k = posKey(fen);
        if (!c.children.has(k)) c.children.set(k, []);
        if (!c.children.get(k).includes(id)) c.children.get(k).push(id);
        if (!c.linesOf.has(id)) c.linesOf.set(id, []);
        if (!c.linesOf.get(id).includes(l.id)) c.linesOf.get(id).push(l.id);
      }
      c.seq[l.id] = seq;
      l.endFen = chess.fen();
      l.mine = seq.filter(s => s.n.mine && c.cardById.has(s.id));
    }
    // cards keep the primary line given by the compiler, but fall back to any line that contains them
    for (const k of c.cards) if (!c.seq[k.line]?.some(s => s.id === k.id)) k.line = (c.linesOf.get(k.id) || [])[0] || k.line;
    // "know the idea" lines are studied, never reviewed: their own moves are not cards; shared moves live in a normal line
    if (c.lines.some(l => l.idea)) {
      const real = id => (c.linesOf.get(id) || []).filter(x => !c.lineById.get(x)?.idea);
      c.cards = c.cards.filter(k => real(k.id).length);
      for (const k of c.cards) if (c.lineById.get(k.line)?.idea) k.line = real(k.id)[0];
      c.cardById = new Map(c.cards.map(k => [k.id, k]));
      for (const l of c.lines) l.mine = l.idea ? [] : l.mine.filter(s => c.cardById.has(s.id));
    }
    if (c.ver === 3) importanceOrder(c);
  }
  /* Learning order by importance (user 2026-12-04): how often you get into each line. For a branch that is the position where it leaves its
     parent; for a trunk (or a line without a parent) the first position no other family shares. Frequency = Lichess 1200-1600 move shares
     multiplied along the way, averaged with your own games when you have 10+ games with this colour. A parent always comes before its branches.
     c.imp: line id -> frequency (0..1); c.learnOrder: the order; c.num: line id -> its number (1 = learn first). Progress is not touched. */
  let myPos = null;
  function myPositions() {
    if (myPos) return myPos;
    myPos = { white: new Map(), black: new Map(), n: { white: 0, black: 0 } };
    for (const g of H.games || []) {
      const side = g.color === 'black' ? 'black' : g.color === 'white' ? 'white' : null; if (!side) continue;
      myPos.n[side]++;
      const b = new Chess(), seen = new Set();
      for (const p of (g.plies || []).slice(0, 30)) { if (!b.move(p.san, { sloppy: true })) break; seen.add(posKey(b.fen())); }
      for (const k of seen) myPos[side].set(k, (myPos[side].get(k) || 0) + 1);
    }
    return myPos;
  }
  const effParent = (c, l) => { let p = l.parent && c.lineById.get(l.parent); while (p?.idea) p = p.parent && c.lineById.get(p.parent); return p || null; };
  function importanceOrder(c) {
    const real = c.lines.filter(l => !l.idea), root = l => { let r = l, p; while ((p = effParent(c, r))) r = p; return r.id; };
    const fam = new Map(real.map(l => [l.id, root(l)])); c.fam = fam;
    const mp = myPositions(), mine = mp[c.side], nMine = mp.n[c.side] || 0;
    c.imp = new Map();
    for (const l of real) {
      let i;
      if (l.parent && l.split != null) i = l.split;
      else {
        const outside = new Set(); for (const o of real) if (fam.get(o.id) !== fam.get(l.id)) o.nodes.forEach(x => outside.add(x));
        i = l.nodes.findIndex(x => !outside.has(x)); if (i < 0) i = l.nodes.length - 1;
      }
      const seq = c.seq[l.id]; i = Math.min(i, seq.length - 1);
      let r = 1;
      for (const s of seq.slice(0, i + 1)) if (!s.n.mine) { const sh = s.n.st?.share; r *= sh != null ? sh : 0.02; }
      if (nMine >= 10 && seq[i]) r = (r + (mine?.get(posKey(seq[i].after)) || 0) / nMine) / 2;
      c.imp.set(l.id, r);
    }
    const order = [], add = l => { if (order.includes(l.id)) return; const p = effParent(c, l); if (p) add(p); order.push(l.id); };
    real.slice().sort((a, b) => c.imp.get(b.id) - c.imp.get(a.id)).forEach(add);
    c.learnOrder = [...order, ...c.order.filter(id => !order.includes(id))];
    c.num = new Map(order.map((id, i) => [id, i + 1]));
  }

  /* ---------------------------------------------------------------- SRS (BLUEPRINT section 4) */
  /* v3 courses keep opening progress under their own keys (`caro@3/<id>`), so the old entries on every device are simply ignored (fresh start,
     no rows deleted); old ver-2 courses keep the old keys. Day points / streak (o2d) restart the same way with a '3:' key prefix. */
  const NS = '@4';   // road rebuild (2026-12-17): fresh opening progress under `caro@4/<id>`; @3 rows are ignored, not deleted
  const ckey = (c, id) => c.ver === 3 ? `${c.id}${NS}/${id}` : `${c.id}/${id}`;
  const o2dKey = (t = now()) => (COURSES.some(c => c.ver === 3) ? '3:' : '') + dayKey(t);
  const liveKey = k => COURSES.some(c => k.startsWith(c.ver === 3 ? `${c.id}${NS}/` : `${c.id}/`));
  /** opening answers recorded since `t` (ms), current progress namespace only (the Today tab reads this, not progress.o2c) */
  const reviewedSince = t => Object.entries(H.progress.o2c || {}).filter(([k, v]) => (v.t || 0) >= t && liveKey(k)).length;
  const hasProgress = () => Object.keys(H.progress.o2c || {}).some(liveKey);
  const srsGet = (c, id) => H.progress.o2c[ckey(c, id)] || null;
  const isDue = s => !!s && s.due <= endOfDay();
  const isDifficult = s => !!s && ((s.w || 0) >= 2 || ((s.n || 0) >= 3 && (s.w || 0) / s.n >= 0.34));
  const isLapse = s => !!s && (s.n || 0) > 0 && (s.s || 0) === 0;   // the last scored answer was a miss
  function put(kind, id, v) { const { t, ...rest } = v; H.record(kind, id, rest); roadCache = new Map(); }
  /* missed moves per calendar day (overdue ones count for today) */
  function lapsesByDay() {
    const m = new Map(), e = endOfDay(), today = dayKey();
    for (const c of COURSES) for (const k of c.cards) { const s = srsGet(c, k.id); if (isLapse(s)) { const d = s.due <= e ? today : dayKey(s.due); m.set(d, (m.get(d) || 0) + 1); } }
    return m;
  }
  /** days until a missed move comes back: the first day from tomorrow on with fewer than LAPSE_CAP missed moves (else the lightest of the next 14) */
  function lapseDay(t, m = lapsesByDay()) {
    let best = 1, bestN = Infinity;
    for (let d = 1; d <= 14; d++) { const n = m.get(dayKey(t + d * DAY)) || 0; if (n < LAPSE_CAP) return d; if (n < bestN) { best = d; bestN = n; } }
    return best;
  }
  /* Once a day (and after a sync): if more than LAPSE_CAP missed moves are due today, keep the oldest LAPSE_CAP and move the rest to the next days. */
  let spreadMemo = '', spreading = false;
  function spreadLapses() {
    const dk = dayKey();
    if (spreading || spreadMemo === dk || !COURSES.length || !H.progress?.o2c) return;
    spreading = true; spreadMemo = dk;
    try {
      const e = endOfDay(), list = [];
      for (const c of COURSES) for (const k of c.cards) { const s = srsGet(c, k.id); if (isLapse(s) && s.due <= e) list.push({ c, id: k.id, s }); }
      const t = now();
      if (list.length > LAPSE_CAP) {
        list.sort((a, b) => a.s.due - b.s.due);
        const m = lapsesByDay();
        for (const x of list.slice(LAPSE_CAP)) {
          const d = lapseDay(t, m), k = dayKey(t + d * DAY);
          m.set(k, (m.get(k) || 0) + 1); m.set(dk, (m.get(dk) || 1) - 1);
          put('o2c', ckey(x.c, x.id), { ...x.s, due: t + d * DAY });
        }
      }
      // then the whole day: keep the DAY_CAP most overdue (missed ones first), move the rest to the next days with room
      const all = [];
      for (const c of COURSES) for (const k of c.cards) { const s = srsGet(c, k.id); if (s && s.due <= e) all.push({ c, id: k.id, s }); }
      if (all.length > DAY_CAP) {
        all.sort((a, b) => (isLapse(b.s) - isLapse(a.s)) || a.s.due - b.s.due);
        const load = new Map();
        for (const c of COURSES) for (const k of c.cards) { const s = srsGet(c, k.id); if (s && s.due > e) { const dk2 = dayKey(s.due); load.set(dk2, (load.get(dk2) || 0) + 1); } }
        for (const x of all.slice(DAY_CAP)) {
          let d = 1;
          while (d < 60 && (load.get(dayKey(t + d * DAY)) || 0) >= DAY_CAP) d++;
          const k = dayKey(t + d * DAY);
          load.set(k, (load.get(k) || 0) + 1);
          put('o2c', ckey(x.c, x.id), { ...x.s, due: t + d * DAY });
        }
      }
      loadReset();
    } finally { spreading = false; }
  }
  function dayAdd(d) {
    const k = o2dKey(), cur = H.progress.o2d[k] || {};
    const v = { rev: cur.rev || 0, new: cur.new || 0, wrong: cur.wrong || 0, ms: cur.ms || 0 };
    for (const [x, n] of Object.entries(d)) v[x] = (v[x] || 0) + n;
    put('o2d', k, v);
  }
  let lastAct = Date.now();
  const spent = () => { const t = Date.now(), d = Math.min(120000, t - lastAct); lastAct = t; return d; };
  /* Load map (spreading): calendar day -> number of cards due that day, across all courses. Built lazily, kept up to date by
     srsAnswer/srsLearn, thrown away by loadReset() (init, refresh, or when the calendar day changes). */
  let LOAD = null, loadDay = '';
  function loadMap() {
    const dk = dayKey();
    if (LOAD && loadDay === dk) return LOAD;
    LOAD = new Map(); loadDay = dk;
    for (const c of COURSES) for (const k of c.cards) { const s = srsGet(c, k.id); if (s) loadAdd(s.due, 1); }
    return LOAD;
  }
  const loadReset = () => { LOAD = null; };
  function loadAdd(due, d) { if (!LOAD) return; const k = dayKey(due); LOAD.set(k, (LOAD.get(k) || 0) + d); }
  /** days until the next review: IV[lv], but for 7+ days pick the least busy day within about +-10% (at least +-1 day) */
  function pickDays(t, lv) {
    const iv = IV[lv];
    if (iv < 7) return iv;
    const lo = Math.max(1, Math.min(Math.round(iv * 0.9), iv - 1)), hi = Math.max(Math.round(iv * 1.1), iv + 1);
    const load = loadMap();
    let best = iv, bestN = Infinity;
    for (let d = lo; d <= hi; d++) {
      const n = load.get(dayKey(t + d * DAY)) || 0;
      if (n < bestN || (n === bestN && Math.abs(d - iv) < Math.abs(best - iv))) { best = d; bestN = n; }
    }
    return best;
  }
  /** result: 'ok' (first try), 'hint' (correct with the hint), 'wrong' (wrong move or "Show"); practice: 'pwrong'.
      Returns {lv, prevLv, due, result, practice?} so the UI can say what happened. */
  function srsAnswer(c, id, result) {
    const t = now(), s = srsGet(c, id) || { lv: 0, n: 0, w: 0, s: 0 };
    let { lv = 0, n = 0, w = 0, s: st = 0, due } = s;
    // r = clean answers in a row (first try, no hint), b = the best run ever (for unlocking the next line of a tree; never goes down)
    const r = result === 'ok' ? (s.r ?? 0) + 1 : 0, b = Math.max(s.b || 0, r);
    const prevLv = lv;
    if (result === 'pwrong') { put('o2c', ckey(c, id), { ...s, due: t }); dayAdd({ wrong: 1, ms: spent() }); return { lv, prevLv, due: t, result, practice: true }; }
    if (s.due != null) { loadMap(); loadAdd(s.due, -1); }
    n++;
    if (result === 'ok') { lv = Math.min(MAXLV, Math.max(1, lv + 1)); st++; due = t + pickDays(t, lv) * DAY; }
    else if (result === 'hint') { lv = Math.max(1, lv); st++; due = t + pickDays(t, lv) * DAY; }
    else { lv = Math.max(1, lv - 2); w++; st = 0; due = t + lapseDay(t) * DAY; }   // softer mistakes: two boxes down, back tomorrow (or the next day with room)
    loadAdd(due, 1);
    put('o2c', ckey(c, id), { lv, due, n, w, s: st, r, b, a: t, ...(s.fx ? { fx: 1 } : {}) });   // a = answer time (record() re-stamps t)
    dayAdd({ rev: 1, wrong: result === 'wrong' ? 1 : 0, ms: spent() });
    return { lv, prevLv, due, result };
  }
  /** one plain-English line about what an answer did to the schedule */
  function srsNote(r, practice) {
    if (practice || r?.practice) return 'Practice: schedule unchanged';
    if (!r) return '';
    const days = Math.round((r.due - now()) / DAY), when = `back in ${intervalText(days)} (${dateText(r.due)})`;
    if (r.result === 'wrong') { const w = whenText(r.due); return `✗ Back ${w === 'today' ? 'tomorrow' : w} · box ${r.lv}`; }
    if (r.result === 'ok') return `✓ Box ${r.lv} · ${r.lv > r.prevLv ? '' : 'stays · '}${when}`;
    return `Box ${r.lv} · ${r.lv > r.prevLv ? '' : 'stays · '}${when}`;
  }
  function srsLearn(c, ids) {
    const t = now();
    const d0 = new Date(t), due1 = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + IV[1], d0.getHours(), d0.getMinutes(), d0.getSeconds()).getTime();   // IV[1] calendar days on, same clock time (DST-safe)
    if (LOAD) for (const id of ids) { const o = srsGet(c, id); if (o) loadAdd(o.due, -1); loadAdd(due1, 1); }
    for (const id of ids) put('o2c', ckey(c, id), { lv: 1, due: due1, n: 0, w: 0, s: 0 });
    dayAdd({ new: ids.length, ms: spent() });
  }
  /** "Fix it" finished (Your games): the course move of that position joins the daily reviews. ids = the course moves there, playedAt = when the game was
      played (ms). A move no line has taught yet starts as a new card, marked fx (its line still teaches it later, see startLearn). A move you already
      review comes back tomorrow at the latest; if the game came after your last answer it counts as forgotten: two boxes down, like a missed review.
      Returns the due time, or null when the position has no review card ("know the idea" lines). */
  function srsFix(c, ids, playedAt = 0) {
    const id = ids.find(x => srsGet(c, x) && c.cardById.has(x)) || ids.find(x => c.cardById.has(x));
    if (!id) return null;
    const t = now(), d0 = new Date(t), tmrw = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + 1, d0.getHours(), d0.getMinutes(), d0.getSeconds()).getTime();
    const s = srsGet(c, id);
    let v;
    if (!s) v = { lv: 1, due: tmrw, n: 0, w: 0, s: 0, fx: 1 };
    else {
      const last = s.a ?? s.t ?? 0, forgot = playedAt > last;
      v = { ...s, a: last, due: Math.min(s.due, forgot ? t + lapseDay(t) * DAY : tmrw), ...(forgot ? { lv: Math.max(1, (s.lv || 1) - 2), s: 0 } : {}) };
    }
    put('o2c', ckey(c, id), v); loadReset();
    return v.due;
  }
  const lineLearned = (c, l) => !!H.progress.o2l[ckey(c, l.id)];
  function lineInfo(c, l) {
    const sts = l.mine.map(s => srsGet(c, s.id));
    const learned = lineLearned(c, l);
    const due = sts.filter(isDue).length, fresh = sts.filter(s => !s).length;
    const minLv = sts.length ? Math.min(...sts.map(s => s?.lv || 0)) : 0;
    const dues = sts.filter(Boolean).map(s => s.due), next = dues.length ? Math.min(...dues) : null;
    const state = !learned ? 'new' : due ? 'due' : minLv >= MATURE ? 'known' : 'learning';
    const badge = !learned ? 0 : minLv >= 5 ? 4 : minLv >= 4 ? 3 : minLv >= 3 ? 2 : 1;
    return { learned, due, fresh, minLv, state, badge, cards: sts.length, next };
  }
  function courseInfo(c) {
    let fresh = 0, learning = 0, mature = 0, due = 0, last = 0;
    for (const k of c.cards) {
      const s = srsGet(c, k.id);
      if (!s) fresh++; else if ((s.lv || 0) >= MATURE) mature++; else learning++;
      if (isDue(s)) due++;
      if (s?.t > last) last = s.t;
    }
    const real = c.order.filter(id => !c.lineById.get(id).idea);
    const learnedLines = real.filter(id => lineLearned(c, c.lineById.get(id))).length;
    for (const id of c.order) { const t = H.progress.o2l[ckey(c, id)]?.t || 0; if (t > last) last = t; }
    return { total: c.cards.length, fresh, learning, mature, due, last, learnedLines, lines: real.length };
  }
  /* THE ROAD (user 2026-12-17, road/PLAN.md): one straight road per course, branch by branch (O4Road.roadOrder). ONE unlock rule:
     the next stop opens when the stop before it was learned and later reviewed right on a later day (sticky). The order is frozen the
     first time you learn a line in the course (o2l key '_road' keeps the importance numbers), so new games never reshuffle the road. */
  const RD = new Proxy({}, { get: (_, k) => ((typeof window !== 'undefined' && window.O4Road) || globalThis.O4Road)[k] });   // looked up when used (tests load o2core first)
  const ioOf = c => c._io || (c._io = { card: id => srsGet(c, id), learned: id => H.progress.o2l[ckey(c, id)] || null });
  function freezeRoad(c) {
    const r = H.progress.o2l?.[ckey(c, '_road')];
    const key = r?.imp ? JSON.stringify(r.imp) : '';
    if (c._roadKey === key) return;
    c._roadKey = key; c.roadImp = key ? new Map(Object.entries(r.imp)) : null;
  }
  function saveRoad(c) {
    if (H.progress.o2l[ckey(c, '_road')]?.imp || !c.imp) return;
    put('o2l', ckey(c, '_road'), { imp: Object.fromEntries(c.imp) });
    freezeRoad(c);
  }
  let roadCache = new Map(), roadCacheDay = '';
  const roadOf = c => {
    const dk = dayKey(); if (dk !== roadCacheDay) { roadCache = new Map(); roadCacheDay = dk; }
    freezeRoad(c);
    let m = roadCache.get(c); if (!m) { m = RD.roadModel(c, ioOf(c), now()); roadCache.set(c, m); }
    return m;
  };
  /** road index of a line (Infinity when it is not on the road) */
  const roadIdx = (c, id) => { const i = roadOf(c).stops.findIndex(x => x.lineId === id); return i < 0 ? Infinity : i; };
  /** the open stop of the road (or null) */
  const nextLine = c => { const s = roadOf(c).stops.find(x => x.state === 'open'); return s ? c.lineById.get(s.lineId) : null; };
  /** a stop's lock: null when open/done, else {kind:'road', text} */
  function lockInfo(c, l) {
    if (l.idea) return null; freezeRoad(c);
    const st = roadOf(c).stops.find(x => x.lineId === l.id);
    return st && st.state === 'locked' ? { kind: 'road', text: st.reason || 'Locked' } : null;
  }
  /** kept for old callers: null when a stop is open to learn, else the reason the next stop waits */
  function gate(c) {
    if (nextLine(c)) return null;
    const m = roadOf(c), s = m.next != null ? m.stops[m.next] : null;
    return s && s.state === 'locked' ? { kind: 'road', text: s.reason } : null;
  }
  const minBox = (c, l) => l.mine.length ? Math.min(...l.mine.map(s => srsGet(c, s.id)?.lv || 0)) : 0;
  /** after a scored review answer: mark every learned line holding this card that now passes (sticky 'p' on its o2l row) */
  function markPassed(c, cardId) {
    const io = ioOf(c), t = now();
    for (const id of c.linesOf.get(cardId) || []) {
      const l = c.lineById.get(id); if (!l || l.idea || !lineLearned(c, l)) continue;
      if (RD.lineJustPassed(c, l, io, t)) put('o2l', ckey(c, l.id), { ...H.progress.o2l[ckey(c, l.id)], ...RD.passMark(t) });
    }
  }
  /** after load / sync: lines that pass from reviews done on another device get their mark */
  function sweepPassed() {
    for (const c of COURSES) { if (c.ver !== 3) continue; freezeRoad(c); const t = now();
      for (const id of RD.linesToMark(c, ioOf(c)) || []) put('o2l', ckey(c, id), { ...H.progress.o2l[ckey(c, id)], ...RD.passMark(t) }); }
  }
  function dueCards(cs = COURSES) {
    spreadLapses();
    const out = [];
    for (const c of cs) for (const k of c.cards) { const s = srsGet(c, k.id); if (isDue(s)) out.push({ c, id: k.id, due: s.due }); }
    return out.sort((a, b) => a.due - b.due);
  }
  function dueSummary() {
    const d = dueCards(), byCourse = {};
    d.forEach(x => byCourse[x.c.id] = (byCourse[x.c.id] || 0) + 1);
    return { n: d.length, mins: minsFor(d.length, d.filter(x => isLapse(srsGet(x.c, x.id))).length), byCourse };
  }
  /** cards due per day for the next `days` days; index 0 = today incl. everything overdue (contract used by the Today tab) */
  function forecast(days = 7) {
    spreadLapses();
    const e = endOfDay(), t0 = startOfDay(), d0 = new Date(t0);
    const out = Array.from({ length: days }, (_, i) => { const t = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + i).getTime(); return { day: dayKey(t), t, n: 0, mins: 0, items: [], _m: new Map() }; });
    for (const c of COURSES) for (const k of c.cards) {
      const s = srsGet(c, k.id); if (!s) continue;
      const i = s.due <= e ? 0 : Math.ceil((s.due - e) / DAY);
      if (i >= days) continue;
      const o = out[i]; o.n++; if (isLapse(s)) o._l = (o._l || 0) + 1;
      const ln = askLine(c, k.id) || k.line, key = c.id + '/' + ln;
      let it = o._m.get(key);
      if (!it) { it = { course: c.title, courseId: c.id, line: c.lineById.get(ln)?.title || '', lineId: ln, n: 0 }; o._m.set(key, it); o.items.push(it); }
      it.n++;
    }
    for (const o of out) { o.mins = o.n ? minsFor(o.n, o._l) : 0; o.items.sort((a, b) => b.n - a.n); delete o._m; delete o._l; }
    return out;
  }
  // about 11 s a move (each line is watched from move 1, then the answer), +15 s for a missed move (slow guided replay)
  const SEC_MOVE = 11, SEC_LAPSE = 15;
  const minsFor = (n, lapsed = 0) => Math.max(1, Math.round((Math.min(n, CAP) * SEC_MOVE + Math.min(lapsed || 0, n, CAP) * SEC_LAPSE) / 60));
  const dueOnDay = (cs, t) => { const k = dayKey(t); let n = 0; for (const c of cs) for (const x of c.cards) { const s = srsGet(c, x.id); if (s && dayKey(s.due) === k) n++; } return n; };
  function nextDueAfterToday(cs) {
    let best = Infinity; const e = endOfDay();
    for (const c of cs) for (const k of c.cards) { const s = srsGet(c, k.id); if (s && s.due > e && s.due < best) best = s.due; }
    return best === Infinity ? null : best;
  }
  function streak() {
    const days = H.progress.o2d; let n = 0; const d = new Date(now());
    if (!days[o2dKey(d.getTime())]) d.setDate(d.getDate() - 1);
    while (days[o2dKey(d.getTime())]) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }

  /* ---------------------------------------------------------------- how a line differs from its sister lines
     splits: indices of opponent moves played in a position where the course has more than one reply (where lines part ways).
     signpost: the last such split before move i, i.e. "this is the line where Black played 5...Bg4".
     sisters: other lines that share the first moves and then go their own way, with the move YOU play at the same moment there. */
  function splits(c, l) {
    if (l._splits) return l._splits;
    return l._splits = c.seq[l.id].map((s, j) => !s.n.mine && (c.children.get(posKey(s.fen)) || []).length > 1 ? j : -1).filter(j => j >= 0);
  }
  function signpost(c, l, i) {
    const sp = splits(c, l).filter(j => j < i);
    if (!sp.length) return null;
    const s = c.seq[l.id][sp[sp.length - 1]];
    const others = (c.children.get(posKey(s.fen)) || []).filter(id => id !== s.id).map(id => c.nodes[id]).filter(Boolean);
    return { s, others };
  }
  /* board as 64 squares from a FEN, cached on the step */
  const boardOf = st => st._b || (st._b = st.fen.split(' ')[0].split('/').flatMap(r => [...r].flatMap(ch => /\d/.test(ch) ? Array(+ch).fill('') : [ch])));
  const SQ = i => 'abcdefgh'[i % 8] + (8 - Math.floor(i / 8));
  const PNAME = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
  /** other lines where you stand in an almost identical position (at most 4 squares differ, same side to move) and play a
      different move that would also be legal here: the classic "I played the move from the other line" mix-up */
  function sisters(c, l, i) {
    const key = l.id + '/' + i;
    c._sis ||= new Map();
    if (c._sis.has(key)) return c._sis.get(key);
    const seq = c.seq[l.id], me = seq[i], all = [];
    if (me) {
      const b1 = boardOf(me), turn = me.fen.split(' ')[1], here = new Chess(me.fen);
      const legal = new Set(here.moves().map(norm));
      for (const l2 of c.lines) {
        if (l2 === l) continue;
        let best = null;
        for (const q of c.seq[l2.id]) {
          if (!q.n.mine || q.ply !== me.ply || q.fen.split(' ')[1] !== turn || norm(q.san) === norm(me.san) || !legal.has(norm(q.san))) continue;
          const b2 = boardOf(q); let d = 0;
          for (let k = 0; k < 64 && d <= 4; k++) if (b1[k] !== b2[k]) d++;
          if (d === 0 || d > 4) continue;
          if (!best || d < best.d) best = { d, q };
        }
        if (best) {
          const b2 = boardOf(best.q), hereP = [], thereP = [];
          const who = ch => (ch === ch.toUpperCase()) === (turn === 'w') ? 'your' : turn === 'w' ? 'Black’s' : 'White’s';
          const say = (ch, k) => `${who(ch)} ${PNAME[ch.toLowerCase()]} ${SQ(k)}`;
          for (let k = 0; k < 64; k++) if (b1[k] !== b2[k]) { if (b1[k]) hereP.push(say(b1[k], k)); if (b2[k]) thereP.push(say(b2[k], k)); }
          all.push({ l2, d: best.d, s2: best.q, hereP, thereP });
        }
      }
    }
    all.sort((a, b) => a.d - b.d || (c.orderIdx.get(a.l2.id) ?? 0) - (c.orderIdx.get(b.l2.id) ?? 0));
    const seen = new Set(), out = [];
    for (const x of all) { const k = norm(x.s2.san); if (seen.has(k)) continue; seen.add(k); out.push(x); }
    c._sis.set(key, out);
    return out;
  }
  const signHtml = sp => sp ? `<p class="small o2-sign">This line: <b>${esc(moveLabel(sp.s.ply, sp.s.san))}</b>${sp.others.length ? ` <span class="muted">(not ${sp.others.slice(0, 3).map(n => esc(moveLabel(n.ply, n.san))).join(' / ')})</span>` : ''}</p>` : '';
  const pcs = a => a.length ? esc(a.join(', ')) : 'nothing';
  const sisterHtml = (x, wrongSan) => `<div class="o2-vs"><span class="eyebrow">${wrongSan ? `<span class="o2-san">${esc(wrongSan)}</span> is the move from another line` : 'Don’t mix it up'}</span>
    <p>In <b>${esc(x.l2.title)}</b> the position looks almost the same and you play <b>${esc(moveLabel(x.s2.ply, x.s2.san))}</b>.</p>
    <p class="small">The difference: here <b>${pcs(x.hereP)}</b>; there <b>${pcs(x.thereP)}</b>.</p></div>`;
  /** the moves of a line up to (not incl.) index `upto`, as text; split moves bold, then a "?" for the asked move */
  function lineText(c, l, upto) {
    const seq = c.seq[l.id], sp = new Set(splits(c, l));
    const parts = seq.slice(0, upto).map((s, j) => { const t = (s.ply % 2 || j === 0 ? plyLabel(s.ply) : '') + s.san; return sp.has(j) ? `<b class="split">${esc(t)}</b>` : esc(t); });
    const nx = seq[upto];
    if (nx) parts.push(`<b class="q">${nx.ply % 2 || !upto ? plyLabel(nx.ply) : ''}?</b>`);
    return parts.join(' ');
  }

  /* ---------------------------------------------------------------- your games index (tree) */
  let gIdx = null;
  function gamesIndex() {
    if (gIdx || !H.games) return gIdx;
    gIdx = new Map();
    for (const g of H.games) {
      const b = new Chess();
      for (const p of (g.plies || []).slice(0, 30)) {
        const k = posKey(b.fen()), mv = b.move(p.san, { sloppy: true });
        if (!mv) break;
        if (!gIdx.has(k)) gIdx.set(k, {});
        gIdx.get(k)[mv.san] = (gIdx.get(k)[mv.san] || 0) + 1;
      }
    }
    return gIdx;
  }

  /* ---------------------------------------------------------------- toasts, menus */
  let toastTimer = 0;
  function toast(html, ms = 2600) {
    const t = $('#o2-toast'); t.innerHTML = html; t.classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), ms);
  }
  const play = k => { try { H.sfx?.play?.(k); } catch {} };
  const changed = () => { try { H.onChange?.(); } catch (e) { console.warn(e); } };

  /* ================================================================ screens */
  let screen = 'home', curCourse = null;
  function show(which, id) {
    if (which === 'course' && id) curCourse = COURSES.find(c => c.id === id) || curCourse;
    if (which !== 'player') { stopPlayer(); P.shapes = []; try { cg?.set({ drawable: { autoShapes: [] } }); } catch {} }   // a hidden board must not redraw arrows (NaN sizes)
    screen = which;
    for (const w of ['home', 'course', 'player']) $('#o2-' + w).hidden = w !== which;
    if (which === 'home') renderHome();
    if (which === 'course') renderCourse(curCourse);
    window.scrollTo({ top: 0 });
  }
  function refresh() { loadReset(); spreadMemo = ''; roadCache = new Map(); try { sweepPassed(); } catch (e) { console.warn(e); } if (screen === 'home') renderHome(); else if (screen === 'course') renderCourse(curCourse, true); }

  /* ---- mini boards (thrown away on every re-render) */
  let minis = [];
  function clearMinis() { minis.forEach(m => { try { m.destroy(); } catch {} }); minis = []; }
  function drawMinis(scope) {
    for (const node of $$('[data-mini]', scope)) {
      const [fen, orient, sh] = [node.dataset.mini, node.dataset.orient || 'white', node.dataset.shapes];
      try { minis.push(H.Chessground(node, { fen, orientation: orient, viewOnly: true, coordinates: false, drawable: { enabled: false, autoShapes: sh ? shapes(sh.split(' ')) : [] } })); } catch (e) { console.warn(e); }
    }
  }
  function ring(frac, label) {
    const r = 22, C = 2 * Math.PI * r;
    return `<svg class="o2-ring" viewBox="0 0 56 56" role="img" aria-label="${esc(label)}"><circle cx="28" cy="28" r="${r}" class="bg"/>${frac > 0 ? '' : '<!--'}<circle cx="28" cy="28" r="${r}" class="fg" stroke-dasharray="${(C * frac).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 28 28)"/>${frac > 0 ? '' : '-->'}<text x="28" y="32" text-anchor="middle">${Math.round(frac * 100)}%</text></svg>`;
  }
  const stateBar = i => `<div class="o2-statebar" title="${i.mature} mature, ${i.learning} learning, ${i.fresh} new"><i class="m" style="flex:${i.mature}"></i><i class="l" style="flex:${i.learning}"></i><i class="n" style="flex:${i.fresh}"></i></div>`;

  /* ---- A. home */
  function renderHome() {
    clearMinis();
    const sum = dueSummary(), box = $('#o2-home');
    if (!COURSES.length) { box.innerHTML = '<div class="card empty"><h3>No opening courses yet</h3><p class="muted">They arrive with the next update.</p></div>'; return; }
    const anyLearned = COURSES.some(c => c.order.some(id => lineLearned(c, c.lineById.get(id))));
    let banner;
    if (sum.n) {
      banner = `<div class="card o2-banner"><div><span class="eyebrow">Daily review · all courses</span><h3>${plural(sum.n, 'move')} to review · about ${sum.mins} min</h3>
        <p>${Object.entries(sum.byCourse).map(([id, n]) => `${esc(COURSES.find(c => c.id === id)?.title)}: ${n}`).join(' · ')}${sum.n > CAP ? ` · first ${CAP} now, then "keep going"` : ''}</p></div>
        <button class="btn primary" data-act="daily">Start review</button></div>`;
    } else {
      const c = COURSES.find(x => nextLine(x)), l = c && nextLine(c), nd = nextDueAfterToday(COURSES);
      const anyLeft = COURSES.some(x => roadOf(x).doneCount < roadOf(x).total);
      banner = `<div class="card o2-banner"><div><span class="eyebrow">${anyLearned ? 'Nothing to review today' : 'Start here'}</span>
        <h3>${l ? `${anyLearned ? `Next stop in ${esc(c.title)}` : `Start with ${esc(c.title)}`}: #${roadOf(c).stops.find(x => x.lineId === l.id)?.num || ''} ${esc(l.title)}` : anyLeft ? 'New lines open after your next review' : 'All lines learned'}</h3>
        <p>${l ? 'Each opening is one road: learn a line, get it right in the next day\'s review, and the next stop opens. ' : anyLeft ? 'Every road waits for a review: get the last line right and the next stop opens. ' : ''}${nd ? `Next review: ${whenText(nd)}.` : anyLearned ? '' : 'Learn a line by playing it on the board, then it comes back for short reviews.'}</p></div>
        ${l ? `<button class="btn primary" data-act="learn" data-c="${esc(c.id)}" data-l="${esc(l.id)}">${anyLearned ? 'Learn it' : 'Start'}</button>` : ''}</div>`;
    }
    const st = streak();
    box.innerHTML = `${DRAFT ? '<div class="o2-ribbon">Draft course data: lines are still being checked</div>' : ''}
      <div class="o2-hhead"><div><h2>Openings</h2><p class="muted">Learn each line once on the board, then keep it fresh with a few moves a day.</p></div>
      ${st ? `<div class="o2-streak"><b>${st}</b>-day streak</div>` : ''}</div>
      ${banner}
      ${window.O4RoadUI.renderRoadHome(COURSES.map(c => ({ ...roadOf(c), sub: c.sub || '' })), { now: now() })}
      <div id="o2-home-extra"></div>`;
    const extra = $('#o2-home-extra');
    homeBlocks.forEach(fn => { try { fn(extra); } catch (e) { console.warn(e); } });
  }

  /* ---- B. course page */
  const TABS = [['learn', 'Road'], ['review', 'Review'], ['ideas', 'Ideas']];
  function renderCourse(c, keepScroll) {
    if (!c) return show('home');
    clearMinis();
    const tabs = [...TABS, ...sections.map(s => [s.id, s.label])];
    let tab = H.store.get('o2tab.' + c.id, 'learn');
    if (!tabs.some(t => t[0] === tab)) tab = 'learn';
    const i = courseInfo(c), nl = nextLine(c);
    const y = window.scrollY;
    $('#o2-course').innerHTML = `
      <div class="backrow"><button class="btn" data-act="home">← All openings</button></div>
      ${c.draft ? '<div class="o2-ribbon">Draft: this course has not passed all checks yet</div>' : ''}
      <div class="o2-chead">
        <div class="o2-ctitle"><span class="side-chip ${c.side}">${c.side === 'white' ? 'You play White' : 'You play Black'}</span><h2>${esc(c.title)}</h2>
          <p class="muted">${esc(c.why || c.sub || '')}</p></div>
        <div class="o2-cstats">${ring(i.total ? i.mature / i.total : 0, 'mature moves')}
          <div><div><b>${i.learnedLines}</b>/${i.lines} lines learned</div><div><b>${i.mature}</b> mature · <b>${i.learning}</b> learning · <b>${i.fresh}</b> new</div>${stateBar(i)}</div></div>
      </div>
      <div class="o2-cact">
        ${i.due ? `<button class="btn primary" data-act="review" data-c="${esc(c.id)}">Review ${plural(i.due, 'move')}</button>` : ''}
        ${nl ? `<button class="btn ${i.due ? '' : 'primary'}" data-act="learn" data-c="${esc(c.id)}" data-l="${esc(nl.id)}">Learn next: #${roadOf(c).stops.find(x => x.lineId === nl.id)?.num || ''} ${esc(nl.title)}</button>` : ''}
        <button class="btn" data-act="tree" data-c="${esc(c.id)}">Move tree</button>
      </div>
      <div class="oc-tabs" role="tablist" aria-label="Parts of this course">${tabs.map(([id, lab]) => `<button role="tab" aria-selected="${id === tab}" data-tab="${id}">${esc(lab)}</button>`).join('')}</div>
      <div id="o2-tab" role="tabpanel"></div>`;
    const panel = $('#o2-tab');
    if (tab === 'learn') panel.innerHTML = tabLearn(c);
    else if (tab === 'review') panel.innerHTML = tabReview(c);
    else if (tab === 'ideas') panel.innerHTML = tabIdeas(c);
    else { const s = sections.find(s => s.id === tab); try { s.render(c, panel); } catch (e) { console.warn(e); panel.textContent = 'This part could not be shown.'; } }
    drawMinis(panel);
    if (keepScroll) window.scrollTo({ top: y });
    else if (tab === 'learn') requestAnimationFrame(() => document.getElementById(window.O4RoadUI.HERE_ID)?.scrollIntoView({ block: 'center' }));
  }
  function nextText(t) {
    const e = endOfDay();
    if (t <= e) return 'Due today';
    if (t <= e + DAY) return 'Back tomorrow';
    return `Back ${dayText(t)}`;
  }
  const KIND = { main: 'Main', side: 'Side', punish: 'Punish' };
  const STATE = { new: 'New', learning: 'Learning', due: 'Due', known: 'Known' };
  function reachText(r) {
    if (r == null) return '';
    if (r >= 0.5) return 'You will meet this in most games';
    const n = Math.max(2, Math.round(1 / r));
    return n > 500 ? 'Rare at your level' : `You'll meet this in about 1 game in ${n}`;
  }
  /** the line's tree for a chapter: trunk first, then branches under their parent (a branch whose parent is in another chapter stands at the top) */
  function chapterTree(c, ch) {
    const ls = ch.lines.map(id => c.lineById.get(id)).filter(Boolean), inCh = new Set(ls.map(l => l.id));
    const rank = l => c.learnOrder.indexOf(l.id);
    const kids = new Map(), roots = [];
    for (const l of ls) { if (l.parent && inCh.has(l.parent) && l.parent !== l.id) { if (!kids.has(l.parent)) kids.set(l.parent, []); kids.get(l.parent).push(l); } else roots.push(l); }
    roots.sort((a, b) => (b.trunk ? 1 : 0) - (a.trunk ? 1 : 0) || rank(a) - rank(b));
    const out = [], seen = new Set();
    const walk = (l, depth) => { if (seen.has(l.id)) return; seen.add(l.id); out.push({ l, depth }); (kids.get(l.id) || []).sort((a, b) => rank(a) - rank(b)).forEach(k => walk(k, depth + 1)); };
    roots.forEach(l => walk(l, 0));
    ls.forEach(l => walk(l, 0));
    return out;
  }
  /** "leaves <parent> at <move>" for a branch */
  function leavesText(c, l) {
    const par = l.parent && c.lineById.get(l.parent), s = l.split != null ? c.seq[l.id][l.split] : null;
    return par && s ? `leaves ${par.title} at ${moveLabel(s.ply, s.san)}` : '';
  }
  function tabLearn(c) {
    if (c.ver !== 3) return '<p class="muted">This course has no road.</p>';
    const exp = H.store.get('o4exp.' + c.id, []);
    return window.O4RoadUI.renderRoad(roadOf(c), { now: now(), expand: Array.isArray(exp) ? exp : [] });
  }
  function tabReview(c) {
    const i = courseInfo(c);
    const diff = c.cards.map(k => ({ k, s: srsGet(c, k.id) })).filter(x => isDifficult(x.s)).sort((a, b) => (b.s.w / b.s.n) - (a.s.w / a.s.n));
    const fc = forecast(7).map(o => o.items.filter(x => x.courseId === c.id).reduce((a, x) => a + x.n, 0));
    const mx = Math.max(1, ...fc);
    const lv = Array.from({ length: MAXLV + 1 }, () => 0); c.cards.forEach(k => lv[srsGet(c, k.id)?.lv || 0]++);
    const mxl = Math.max(1, ...lv);
    const dname = d => d === 0 ? 'Today' : d === 1 ? 'Tmrw' : new Date(now() + d * DAY).toLocaleDateString('en-GB', { weekday: 'short' });
    return `<div class="o2-grid2">
      <div class="card"><span class="eyebrow">Due now</span><h3 class="o2-big">${plural(i.due, 'move')}</h3>
        <p class="small muted">${i.due ? `About ${(() => { const d = dueCards([c]); return minsFor(i.due, d.filter(x => isLapse(srsGet(c, x.id))).length); })()} min. Each move is asked inside its line, played from move 1, so you see how the position arose.` : (() => { const nd = nextDueAfterToday([c]); return nd ? `Next review ${whenText(nd)}.` : 'Learn a line first; its moves come back the next day.'; })()}</p>
        <div class="controls">${i.due ? `<button class="btn primary" data-act="review" data-c="${esc(c.id)}">Start review</button>` : ''}
        <label class="o2-check"><input type="checkbox" data-act="fromstart"${fromStartOn() ? ' checked' : ''}> Play every line from move 1</label></div></div>
      <div class="card"><span class="eyebrow">Next 7 days</span><div class="o2-fc">${fc.map((n, d) => `<div><span class="n">${n || ''}</span><i style="height:${n / mx * 100}%"></i><span class="d">${dname(d)}</span></div>`).join('')}</div></div>
      <div class="card"><span class="eyebrow">Difficult moves</span>
        ${diff.length ? `<p class="small muted">Moves you got wrong more than once. Drilling them does not change their schedule, but a miss makes them due now.</p>
          <div class="o2-diff">${diff.slice(0, 40).map(({ k, s }) => `<button class="o2-drow" data-act="study" data-c="${esc(c.id)}" data-l="${esc(k.line)}" data-id="${esc(k.id)}"><b>${esc(moveLabel(k.ply, k.san))}</b><span class="small muted">${esc(c.lineById.get(k.line)?.title || '')}</span><span class="small">${s.w} wrong of ${s.n}</span></button>`).join('')}</div>
          <div class="controls" style="margin-top:10px"><button class="btn primary" data-act="drill" data-c="${esc(c.id)}">Drill these ${diff.length}</button></div>`
          : '<p class="small muted">No difficult moves yet. A move lands here when you miss it twice.</p>'}</div>
      <div class="card"><span class="eyebrow">Moves by level</span><div class="o2-lv">${lv.map((n, j) => `<div><span>${j ? 'L' + j : 'New'}</span><i style="width:${n / mxl * 100}%"></i><b>${n}</b></div>`).join('')}</div>
        <p class="small muted">A move climbs one level for every right answer: back after 1, 3, 7, 14, 30, 90 and 180 days. Level 4 and up is "mature". A miss sends it two levels down; it comes back with its whole line from move 1, at most ${LAPSE_CAP} missed moves a day.</p></div>
    </div>`;
  }
  /** Rule book (v3 courses): every rule with the positions it decides, each as a mini board with the move played */
  function ruleBook(c) {
    const rules = (c.rules || []).filter(r => r && r.id);
    if (!rules.length) return '';
    return `<h3 class="o2-rbh">Rule book</h3><p class="small muted">The few rules that decide your move when the position changes. Each case shows the position, the move you play and where to look.</p>
      <div class="o2-rules">${rules.map(r => {
        const cases = (r.cases || []).map(k => { const l = c.lineById.get(k.line), s = l && c.seq[l.id].find(x => x.id === k.node); return s ? { l, s } : null; }).filter(Boolean);
        return `<div class="card o2-rule" data-rule="${esc(r.id)}"><span class="eyebrow">Rule</span><h3>${esc(r.name)}</h3><p>${rich(r.text)}</p>
          ${cases.length ? `<div class="o2-cases">${cases.map(({ l, s }) => `<div class="o2-case"><div class="o2-mini2" data-mini="${esc(s.fen)}" data-orient="${c.side}" data-shapes="${esc([`b:${s.from}-${s.to}`, ...(s.n.trig?.clue || []).filter(q => SQRE.test(q)).map(q => `g:${q}`)].join(' '))}"></div>
            <div class="small"><b>${esc(moveLabel(s.ply, s.san))}</b><br><span class="muted">${esc(l.title)}</span>${s.n.trig?.text ? `<br>${rich(s.n.trig.text)}` : ''}</div></div>`).join('')}</div>` : '<p class="small muted">No position uses this rule yet.</p>'}</div>`;
      }).join('')}</div>`;
  }
  function tabIdeas(c) {
    const ideas = c.ideas || [], st = c.structures || [], rb = ruleBook(c);
    const il = window.O4RoadUI.renderIdeaList({ courseId: c.id, lines: c.lines.filter(l => l.idea).map(l => ({ id: l.id, title: l.title, leaves: leavesText(c, l), reach: reachText(l.reach) })) });
    if (!ideas.length && !st.length && !rb) return il || '<p class="muted">No ideas for this course yet.</p>';
    const card = (t, text, fen, sh, eyebrow) => `<div class="card o2-idea">${fen ? `<div class="o2-ideab" data-mini="${esc(fen)}" data-orient="${c.side}" data-shapes="${esc((sh || []).join(' '))}"></div>` : ''}
      <div><span class="eyebrow">${eyebrow}</span><h3>${esc(t)}</h3><p>${rich(text)}</p></div></div>`;
    return `${il}<div class="o2-ideas">${ideas.map(x => card(x.t, x.text, x.fen, x.shapes, 'Idea')).join('')}${st.map(x => card(x.t, x.text, x.fen, x.shapes, 'Pawn structure')).join('')}</div>${rb}`;
  }

  /* ================================================================ C. trainer */
  let cg = null;
  const CANCEL = Symbol('cancel');
  const P = { gen: 0, c: null, mode: '', chess: null, hist: [], startFen: null, startPly: 0, view: null, expect: null, shapes: [], cont: null, flipped: false, back: null, ctxNode: null, ctxLine: null };
  // 'o2fromstart' (play every review line from move 1): on by default. A 'false' saved before it became the default is reset once.
  function fromStartOn() {
    if (!H.store.get('o2fromstart.v2', false)) { H.store.set('o2fromstart.v2', true); if (H.store.get('o2fromstart', null) === false) H.store.set('o2fromstart', true); }
    return H.store.get('o2fromstart', true);
  }
  function stopPlayer() { P.gen++; P.expect = null; P.cont = null; P.q1 = null; P.q2 = null; closeMenu(); }
  function begin(c, mode, back) {
    stopPlayer();
    const g = P.gen;
    Object.assign(P, { c, mode, back, hist: [], view: null, shapes: [], startPly: 0, ctxNode: null, ctxLine: null });
    for (const w of ['home', 'course']) $('#o2-' + w).hidden = true;
    $('#o2-player').hidden = false; screen = 'player';
    $('#o2-panel').innerHTML = ''; $('#o2-notes').innerHTML = ''; $('#o2-notes-wrap').hidden = true; cap();
    $('#o2-draft').hidden = !c?.draft;
    window.scrollTo({ top: 0 });
    lastAct = Date.now();
    return () => { if (g !== P.gen) throw CANCEL; };
  }
  async function run(fn) { try { await fn(); } catch (e) { if (e !== CANCEL) { console.error(e); fb(`<b>Something went wrong.</b> <span class="muted">${esc(e.message || e)}</span>`, 'wrong'); } } }
  function head(label, title, done, total) {
    $('#o2-mode').textContent = label; $('#o2-title').textContent = title;
    $('#o2-bar').style.width = total ? Math.min(100, done / total * 100) + '%' : '0';
  }
  /* phone caption under the board (CSS shows it below 900px only): the recap move list and split notes, which the
     feedback card below the board would show off-screen. Same text is in #o2-fb, so it is aria-hidden. */
  const phone = () => !!window.matchMedia?.('(max-width: 899px)').matches;
  function capEl() {
    let el = $('#o2-cap');
    if (!el) { const ch = $('#o2-chips'); if (!ch) return null; el = document.createElement('div'); el.id = 'o2-cap'; el.className = 'o2-cap'; el.setAttribute('aria-hidden', 'true'); ch.after(el); }
    return el;
  }
  // cap(html) shows a caption; cap() hides it and gives the board its full size back
  function cap(html = '') {
    const el = capEl(); if (!el) return;
    el.innerHTML = html; el.hidden = !html;
    if (!html && phone()) { el.style.minHeight = ''; const pl = $('#o2-player'); pl.style.setProperty('--o2-shrink', '0px'); pl.classList.remove('o2-tight'); }
  }
  /* phone: reserve room for the tallest caption of this replay (all of them are known up front), and shrink the board
     once, if needed, so the caption ends above the fixed action bar. The board keeps that size until the question. */
  function capFit(list) {
    if (!list.length || !phone()) return;
    const el = capEl(), pl = $('#o2-player'); if (!el || !pl) return;
    window.scrollTo({ top: 0 });
    pl.style.setProperty('--o2-shrink', '0px'); pl.classList.remove('o2-tight'); el.style.minHeight = ''; el.hidden = false;
    let h = 0;
    for (const x of list) { el.innerHTML = x; h = Math.max(h, el.offsetHeight); }
    el.style.minHeight = h + 'px'; el.innerHTML = list[0];
    const bar = $('#o2-actions').getBoundingClientRect(), shell = $('#o2-player .board-shell');
    const barTop = bar.height ? bar.top : innerHeight - 130;
    const w = shell ? shell.getBoundingClientRect().width : 0;
    let over = Math.ceil(el.getBoundingClientRect().bottom + 8 - barTop);
    if (w && w - over < 250) { pl.classList.add('o2-tight'); over = Math.ceil(el.getBoundingClientRect().bottom + 8 - barTop); }   // short phone: the caption replaces the move chips
    let sh = 0;   // a few rounds: the board's own max-width rules can make one step fall a little short
    for (let k = 0; k < 3 && over > 0 && w; k++) {
      sh = Math.min(sh + over, Math.max(0, w - 180)); pl.style.setProperty('--o2-shrink', sh + 'px');
      over = Math.ceil(el.getBoundingClientRect().bottom + 8 - barTop);
    }
  }
  // phones: a card that needs reading (wrong answer) is scrolled just above the action bar (CSS scroll-margin)
  const fbIntoView = () => { if (phone()) $('#o2-fb').scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }); };
  const plainLen = t => String(t || '').replace(/<[^>]*>|\[[^\]]*\]|[{}]/g, '').length;
  function fb(html, cls = '') { const f = $('#o2-fb'); f.className = 'card o2-fb ' + cls; f.innerHTML = html; }
  function resetBoard(fen = null, ply = 0) {
    P.chess = fen ? new Chess(fen) : new Chess(); P.startFen = P.chess.fen(); P.startPly = ply; P.hist = []; P.view = null; P.shapes = [];
    renderChips(); draw();
  }
  function orientation() { const o = P.c?.side || 'white'; return P.flipped ? (o === 'white' ? 'black' : 'white') : o; }
  function draw() {
    if (!P.chess) return;
    const el = $('#o2board');
    if (P.view != null) {
      const h = P.hist[P.view - 1], fen = h ? h.fen : P.startFen, tmp = new Chess(fen);
      const opts = { fen, orientation: orientation(), turnColor: tmp.turn() === 'w' ? 'white' : 'black', check: tmp.in_check(), lastMove: h ? [h.from, h.to] : undefined,
        movable: { color: undefined, dests: new Map() }, drawable: { autoShapes: h?.shapes || [] } };
      if (!cg) cg = H.Chessground(el, opts); else cg.set(opts);
    } else {
      const turn = P.chess.turn() === 'w' ? 'white' : 'black', h = P.hist[P.hist.length - 1];
      const can = !!P.expect || P.mode === 'tree';
      const opts = { fen: P.chess.fen(), orientation: orientation(), turnColor: turn, check: P.chess.in_check(), lastMove: h ? [h.from, h.to] : undefined,
        coordinates: true, animation: { duration: 220 },
        movable: { free: false, color: can ? turn : undefined, dests: can ? toDests(P.chess) : new Map(), showDests: true, events: { after: onUserMove } },
        premovable: { enabled: false }, drawable: { autoShapes: P.shapes } };
      if (!cg) cg = H.Chessground(el, opts); else cg.set(opts);
    }
    evalShow();
    $$('#o2-chips button').forEach(b => b.classList.toggle('cur', +b.dataset.i === (P.view ?? P.hist.length)));
    const back = $('#o2-viewback'); if (back) back.hidden = P.view == null;
  }
  function renderChips() {
    const box = $('#o2-chips');
    box.innerHTML = `<button class="o2-chip start" data-i="0" aria-label="Start position">⌂</button>` + P.hist.map((h, i) => {
      const ply = P.startPly + i + 1;
      return `<button class="o2-chip${h.mine ? ' mine' : ''}" data-i="${i + 1}">${ply % 2 || i === 0 ? `<span class="no">${plyLabel(ply)}</span>` : ''}${esc(h.san)}</button>`;
    }).join('') + `<button class="o2-chip back" id="o2-viewback" hidden>Back to the game ▶</button>`;
    box.scrollLeft = box.scrollWidth;
    draw();
  }
  function pushMove(mv, extra = {}) {
    P.hist.push({ san: mv.san, from: mv.from, to: mv.to, fen: P.chess.fen(), ...extra });
    play(mv.captured ? 'capture' : 'move');
  }
  function playStep(s, extra = {}) {
    const mv = P.chess.move(s.san, { sloppy: true });
    if (!mv) throw new Error('illegal move in course data: ' + s.san);
    pushMove(mv, { mine: !!s.n?.mine, shapes: extra.shapes || [], node: s.id });
    P.view = null; renderChips();
  }
  function silentTo(seq, upto) {        // set up seq[0..upto-1] without animation or sound
    P.chess = new Chess(); P.startFen = P.chess.fen(); P.startPly = 0; P.hist = []; P.view = null; P.shapes = [];
    for (let i = 0; i < upto; i++) { const mv = P.chess.move(seq[i].san, { sloppy: true }); P.hist.push({ san: mv.san, from: mv.from, to: mv.to, fen: P.chess.fen(), mine: !!seq[i].n.mine, node: seq[i].id, shapes: [] }); }
    if (cg) cg.set({ animation: { enabled: false } });
    renderChips();
    if (cg) cg.set({ animation: { enabled: true, duration: 220 } });
  }
  function flash() { const b = $('#o2-shell'); b.classList.remove('o2-flash'); void b.offsetWidth; b.classList.add('o2-flash'); }
  function ask(s, opts = {}) {
    return new Promise(resolve => {
      P.expect = { s, alts: s.n?.alts || [], wrongs: 0, hinted: false, shown: false, resolve, ...opts };
      P.view = null; actions('ask'); draw();
    });
  }
  function onUserMove(orig, dest) {
    if (P.view != null) return draw();
    const t = new Chess(P.chess.fen()), mv = t.move({ from: orig, to: dest, promotion: 'q' });
    if (!mv) return draw();
    if (P.mode === 'tree') return treeMove(mv.san);
    const e = P.expect;
    if (!e) return draw();
    if (norm(mv.san) === norm(e.s.san)) {
      P.expect = null;
      P.chess.move(mv.san);
      pushMove(mv, { mine: true, shapes: [], node: e.s.id });
      P.shapes = []; renderChips();
      e.resolve({ wrongs: e.wrongs, hinted: e.hinted, shown: e.shown });
      return;
    }
    const alt = e.alts.find(a => norm(a.san) === norm(mv.san));
    if (alt) {
      toast(`<b>${esc(mv.san)} is a good move too</b> — the course plays something else here. Try again.${alt.note ? `<br><span class="small">${esc(alt.note)}</span>` : ''}`, 3800);
      setTimeout(draw, 260);
      return;
    }
    e.wrongs++; play('wrong'); flash();
    setTimeout(draw, 260);
    e.onWrong?.(mv.san, e);
  }
  /* ---- trigger questions (v3): Q1 "What changed? Tap where to look" and Q2 "Which rule?". Neither is scored, a wrong answer only shows the answer. */
  const SQRE = /^[a-h][1-8]$/;
  const circles = sqs => (sqs || []).filter(q => SQRE.test(q)).map(q => ({ orig: q, brush: 'green' }));
  const shuffled = a => { const r = a.slice(); for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };
  /** the board square under a pointer position (the board element's box + the current orientation) */
  function squareAt(rect, x, y) {
    if (!rect || !rect.width || !rect.height) return null;
    const fx = Math.floor((x - rect.left) / rect.width * 8), fy = Math.floor((y - rect.top) / rect.height * 8);
    if (fx < 0 || fx > 7 || fy < 0 || fy > 7) return null;
    const black = orientation() === 'black', f = black ? 7 - fx : fx, rk = black ? fy : 7 - fy;
    return 'abcdefgh'[f] + (rk + 1);
  }
  /** a square was tapped while Q1 is open: any clue square is right; anything else shows the clue (no penalty) */
  function tapSquare(sq) {
    const q = P.q1; if (!q || !sq) return;
    P.q1 = null;
    q.res({ ok: q.clue.includes(sq), tapped: sq });
  }
  /** Q1. Returns {ok, shown}. withRule: go on with Q2 (learn); review asks only Q1. */
  async function clueQuestion(c, s, { withRule = true } = {}) {
    const tg = s.n.trig; if (!tg) return null;
    const clue = (tg.clue || []).filter(q => SQRE.test(q)), rule = c.rulesById.get(tg.rule);
    P.shapes = []; P.view = null; draw();
    fb(`<span class="eyebrow">Question 1 · What changed?</span><p><b>Tap the square where you should look.</b></p><p class="small muted">Tap it on the board. A wrong tap costs nothing: the right squares are shown.</p>`, 'plan');
    const q1cap = `<span class="eyebrow">What changed?</span><p class="o2-capn"><b>Tap the square where you should look.</b></p>`;
    cap(q1cap); actions('q1'); capFit([q1cap]);   // phone: shrink the board a little so the question is not hidden behind the action bar

    const r = await new Promise(res => { P.q1 = { clue, res }; });
    P.q1 = null;
    P.shapes = circles(clue); draw();
    if (r.ok) {
      play('right');
      fb(`<span class="eyebrow">✓ Yes, look at ${esc(clue.join(' / '))}</span><p>${rich(tg.text)}</p>`, 'right');
      cap(); actions('none'); await wait(withRule ? 700 : 1400);
    } else {
      play('wrong');
      fb(`<span class="eyebrow" style="color:var(--blunder)">${r.shown ? 'Look here' : `Not ${esc(r.tapped || 'that square')}: look here`}</span><p>The circled ${clue.length > 1 ? 'squares are' : 'square is'} the clue. ${rich(tg.text)}</p>`, 'wrong');
      cap(); fbIntoView();
      await cont();
    }
    if (withRule && rule) await ruleQuestion(c, tg, rule);
    cap(); P.shapes = []; draw();
    return r;
  }
  /** Q2: the rule name and the names of trig.not, shuffled */
  async function ruleQuestion(c, tg, rule) {
    const ids = shuffled([rule.id, ...(tg.not || []).filter(id => id !== rule.id && c.rulesById.has(id))].filter((id, i, a) => a.indexOf(id) === i));
    if (ids.length < 2) { fb(`<span class="eyebrow">The rule</span><div class="o2-mv"><b>${esc(rule.name)}</b></div><p>${rich(rule.text)}</p><p>${rich(tg.text)}</p>`, 'plan'); await cont(); return; }
    const box = $('#o2-panel');
    fb(`<span class="eyebrow">Question 2 · Which rule?</span><p><b>Which rule decides your move here?</b></p>`, 'plan');
    box.innerHTML = `<div class="card o2-quiz"><div class="quiz-opts">${ids.map((id, i) => `<button data-q2="${i}">${esc(c.rulesById.get(id).name)}</button>`).join('')}</div></div>`;
    actions('none');
    const pick = await new Promise(res => { P.q2 = { ids, res }; });
    P.q2 = null;
    const ok = ids[pick] === rule.id;
    box.querySelectorAll('[data-q2]').forEach(x => { x.disabled = true; if (ids[+x.dataset.q2] === rule.id) x.classList.add('right'); });
    if (!ok) box.querySelectorAll('[data-q2]')[pick]?.classList.add('wrong');
    play(ok ? 'right' : 'wrong');
    fb(`<span class="eyebrow"${ok ? '' : ' style="color:var(--blunder)"'}>${ok ? '✓ Right, the rule is' : 'Not quite. The rule is'}</span><div class="o2-mv"><b>${esc(rule.name)}</b></div><p>${rich(rule.text)}</p><p>${rich(tg.text)}</p>`, ok ? 'right' : 'wrong');
    fbIntoView();
    await cont();
    box.innerHTML = '';
  }
  /** review: ask "what changed?" before this move? (it has a trigger and it is the card's first review or it was missed last time) */
  const reviewAsksClue = (s, sr) => !!(s.n.trig && sr && ((sr.n || 0) === 0 || isLapse(sr)));
  /** the rule card for a wrong move that is the move of a look-alike (twin) line: rule + text + both positions as mini boards "here -> X / there -> Y" */
  function ruleCardHtml(c, s, mix, wrongSan) {
    const tg = s.n.trig, rule = tg && c.rulesById.get(tg.rule); if (!rule) return '';
    const clue = (tg.clue || []).filter(q => SQRE.test(q)).map(q => `g:${q}`);
    const here = [`b:${s.from}-${s.to}`, ...clue].join(' '), there = [`r:${mix.s2.from}-${mix.s2.to}`, ...(mix.s2.n.trig?.clue || []).filter(q => SQRE.test(q)).map(q => `g:${q}`)].join(' ');
    return `<div class="o2-vs o2-rulecard"><span class="eyebrow"><span class="o2-san">${esc(wrongSan)}</span> is the move from another line</span>
      <p><b>${esc(rule.name)}</b>: ${rich(rule.text)}</p><p>${rich(tg.text)}</p>
      <div class="o2-vsb"><div><div class="o2-mini2" data-mini="${esc(s.fen)}" data-orient="${c.side}" data-shapes="${esc(here)}"></div><div class="small">here → <b>${esc(moveLabel(s.ply, s.san))}</b></div></div>
      <div><div class="o2-mini2" data-mini="${esc(mix.s2.fen)}" data-orient="${c.side}" data-shapes="${esc(there)}"></div><div class="small">there → <b>${esc(moveLabel(mix.s2.ply, mix.s2.san))}</b><br><span class="muted">${esc(mix.l2.title)}</span></div></div></div></div>`;
  }
  function cont(label = 'Continue') {
    return new Promise(resolve => { P.cont = resolve; actions('cont', label); });
  }
  function doCont() { const r = P.cont; if (r) { P.cont = null; r(); } }
  function moveShapes(s) { return s?.from ? [{ orig: s.from, dest: s.to, brush: 'blue' }] : []; }
  function xShapes(s) {
    return (s.n.x || []).map(x => { const m = new Chess(s.fen).move(x.san, { sloppy: true }); return m ? { orig: m.from, dest: m.to, brush: 'red' } : null; }).filter(Boolean);
  }
  function xNotes(s) {
    return (s.n.x || []).map(x => `<div class="o2-x"><span class="eyebrow">Don't play <span class="o2-san">${esc(plyLabel(s.ply))}${esc(x.san)}</span></span><p>${rich(x.why)}</p></div>`).join('');
  }
  function commentHtml(s, { eyebrow = '', prefix = '' } = {}) {
    const n = s.n;
    return `${eyebrow ? `<span class="eyebrow">${eyebrow}</span>` : ''}<div class="o2-mv">${prefix}<b>${esc(moveLabel(s.ply, s.san))}</b>${n.key ? ' <span class="o2-key">Key move</span>' : ''}${n.nag && n.nag !== 'sys' && !n.mine ? ` <span class="o2-nag">${esc(n.nag)}</span>` : ''}</div>
      ${n.c ? `<p>${rich(n.c)}</p>` : ''}${n.nag === 'sys' ? '<p class="small muted">A system move: you play it for consistency with the rest of the course.</p>' : ''}`;
  }
  function planHtml(s) { return `<span class="eyebrow">Plan</span><div class="o2-mv"><b>After ${esc(moveLabel(s.ply, s.san))}</b></div><p>${rich(s.n.plan.text)}</p>`; }
  function addNote(s, collapsed = false) {
    const n = s.n;
    if (!n.c && !n.plan) return;
    $('#o2-notes-wrap').hidden = false;
    const d = document.createElement('div');
    d.className = 'o2-note' + (collapsed ? ' collapsed' : '') + (n.mine ? ' mine' : '');
    d.dataset.ply = P.hist.length;
    d.innerHTML = `<b>${esc(moveLabel(s.ply, s.san))}</b> <span>${rich(n.c || '')}</span>${n.plan ? `<div class="o2-pl"><span class="eyebrow">Plan</span> ${rich(n.plan.text)}</div>` : ''}`;
    $('#o2-notes').prepend(d);
  }
  /* action bar: mode-specific buttons + Flip + More */
  function actions(kind, label) {
    const b = [];
    if (kind === 'ask') b.push(['hint', 'Hint', 'H'], ['showmv', 'Show', 'S']);
    if (kind === 'q1') b.push(['q1show', 'Show me', '']);
    if (kind === 'cont') b.push(['cont', label || 'Continue', 'Space', true]);
    if (kind === 'study') b.push(['prev', '◀ Back', '←'], ['next', 'Next ▶', '→', true]);
    if (kind === 'tree') b.push(['tback', '◀ Back', '←']);
    if (kind !== 'none') b.push(['flip', 'Flip', 'F', false, 'narrow'], ['more', 'More', '', false, 'narrow']);
    $('#o2-actions').innerHTML = b.map(([id, lab, key, pri, cls]) => `<button class="btn${pri ? ' primary' : ''}${cls ? ' ' + cls : ''}" data-pa="${id}">${esc(lab)}${key ? `<kbd>${key}</kbd>` : ''}</button>`).join('');
  }
  function hint(full) {
    const e = P.expect; if (!e) return;
    if (full) {
      e.shown = true;
      P.shapes = [...moveShapes(e.s), ...shapes(e.s.n.shapes)];
      fb(commentHtml(e.s, { eyebrow: 'The course move', prefix: '' }) + '<p class="small muted">Play it on the board to go on. It counts as a miss.</p>', 'wrong');
    } else {
      e.hinted = true;
      P.shapes = [{ orig: e.s.from, brush: 'yellow' }];
      toast('The circled piece moves.');
    }
    P.view = null; draw();
  }

  /* ---- eval bar (course data first, engine if the app provides one) */
  let evalOn = false, evalGen = 0;
  function evalShow() {
    const bar = $('#o2-evalbar');
    bar.hidden = !evalOn; if (!evalOn || !P.chess) return;
    const h = P.view != null ? P.hist[P.view - 1] : P.hist[P.hist.length - 1];
    const node = h?.node && P.c?.nodes[h.node];
    const fen = h ? h.fen : P.startFen;
    const set = cp => { const w = 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1); bar.querySelector('span').style.height = w + '%'; bar.title = `About ${(cp / 100).toFixed(1)} pawns for ${cp >= 0 ? 'White' : 'Black'}`; };
    bar.classList.toggle('flip', orientation() === 'black');
    if (node && node.ev != null) return set(node.ev);
    if (!h) return set(20);
    if (!H.engine) return;
    const g = ++evalGen;
    H.engine.go(fen, { movetime: 600, polite: true }).then(r => {
      if (g !== evalGen) return;
      const side = fen.split(' ')[1] === 'w' ? 1 : -1, sc = r.score || {};
      set(sc.mate != null ? side * Math.sign(sc.mate) * 1500 : side * (sc.cp || 0));
    }).catch(() => {});
  }

  /* ---- More menu */
  function openMenu() {
    const m = $('#o2-menu');
    if (!m.hidden) return closeMenu();
    const items = [];
    if (H.statsHere && P.c) items.push(['stats', 'Stats for this position']);
    items.push(['eval', `Eval bar: ${evalOn ? 'on' : 'off'}`]);
    if (P.c && P.mode !== 'tree') items.push(['totree', 'Open in move tree']);
    if (P.mode === 'review' || P.mode === 'drill') items.push(['fromstart', `Play every line from move 1: ${fromStartOn() ? 'on' : 'off'}`]);
    if (H.sfx && 'on' in H.sfx) items.push(['sound', `Sound: ${H.sfx.on ? 'on' : 'off'}`]);
    items.push(['report', 'Report a problem (copies line + position)']);
    m.innerHTML = items.map(([id, t]) => `<button role="menuitem" data-menu="${id}">${esc(t)}</button>`).join('');
    m.hidden = false;
    m.querySelector('button')?.focus();
  }
  function closeMenu() { const m = ROOT && $('#o2-menu'); if (m) m.hidden = true; }
  function curFen() { const h = P.view != null ? P.hist[P.view - 1] : P.hist[P.hist.length - 1]; return h ? h.fen : (P.startFen || new Chess().fen()); }
  function menuAction(id) {
    closeMenu();
    if (id === 'stats') H.statsHere?.({ c: P.c, fen: curFen(), node: P.hist[P.hist.length - 1]?.node ? P.c.nodes[P.hist[P.hist.length - 1].node] : null });
    if (id === 'eval') { evalOn = !evalOn; H.store.set('o2eval', evalOn); evalShow(); }
    if (id === 'fromstart') { const on = !fromStartOn(); H.store.set('o2fromstart', on); toast(on ? 'On: every line plays from move 1 (from the next line).' : 'Off: lines start just before your move. Missed lines still play from move 1.', 3800); }
    if (id === 'sound') { H.sfx.on = !H.sfx.on; H.store.set('sound', H.sfx.on); }
    if (id === 'totree') {
      const c = P.c, upto = P.view ?? P.hist.length, path = [];
      const b = new Chess();
      for (const h of P.hist.slice(0, upto)) { const kids = c.children.get(posKey(b.fen())) || []; const nid = kids.find(k => norm(c.nodes[k].san) === norm(h.san)); if (!nid) break; path.push(nid); b.move(h.san, { sloppy: true }); }
      openTree(c, path);
    }
    if (id === 'report') {
      const txt = `Openings problem · course ${P.c?.id || '-'} · line ${P.ctxLine || '-'} · mode ${P.mode} · FEN ${curFen()}`;
      (navigator.clipboard?.writeText(txt) || Promise.reject()).then(() => toast('Copied. Paste it to Claude with what looks wrong.'), () => toast(esc(txt), 8000));
    }
  }

  /* ---- learn mode (per line): walk through, then from memory */
  /** Branch learn: the pause after the shared start. Plays the opponent's split move (if it is theirs) with its squares circled, shows
      "Same as <parent> until here..." and the parent's position as a mini board. Returns true when the split move was played here. */
  async function branchPause(c, l, par, si, seq) {
    const s = seq[si], ps = c.seq[par.id][si], opp = c.side === 'white' ? 'Black' : 'White';
    let played = false;
    if (!s.n.mine) { await wait(300); playStep(s); played = true; if (s.n.c) addNote(s); P.shapes = circles([s.from, s.to]); draw(); }
    const pm = ps ? moveLabel(ps.ply, ps.san) : '', what = `${s.n.mine ? 'you play' : opp + ' plays'} <b>${esc(moveLabel(s.ply, s.san))}</b>${pm ? ` instead of <b>${esc(pm)}</b>` : ''}`;
    const mini = ps ? `<p class="small muted">${esc(par.title)}, after ${esc(pm)}:</p><div class="o2-mini2" data-mini="${esc(ps.after)}" data-orient="${c.side}" data-shapes="${esc(circles([ps.from, ps.to]).map(x => 'g:' + x.orig).join(' '))}"></div>` : '';
    fb(`<span class="eyebrow">Same as ${esc(par.title)} until here</span><p>Now ${what}.</p>${mini}`, 'plan');
    cap(`<span class="eyebrow">Same as ${esc(par.title)} until here</span><p class="o2-capn">Now ${what}.</p>`);
    clearMinis(); drawMinis($('#o2-fb'));
    await cont();
    cap(); P.shapes = []; draw();
    return played;
  }
  /* ---- learn flow (road): plan card -> walk-through -> repeat the whole line 3 times with fading help -> finish */
  const LEARN_REPS = 3, REP_NAMES = ['with hints', 'hint only if wrong', 'on your own'], REP_HINT_MS = 2000, REP3_RETRIES = 2;
  /** three dots: reps before `rep` filled, `rep` itself highlighted (all filled when done) */
  function repDots(rep, done = false) {
    return `<span class="o2-rep-dots" role="img" aria-label="Repeat ${Math.min(rep, LEARN_REPS)} of ${LEARN_REPS}">${Array.from({ length: LEARN_REPS }, (_, i) => `<i class="${done || i + 1 < rep ? 'on' : i + 1 === rep ? 'cur' : ''}"></i>`).join('')}</span>`;
  }
  /** "It starts like <parent> and leaves it at <move>" for a branch, '' for a main line */
  function planBranchText(c, l) {
    const par = l.parent && c.lineById.get(l.parent), s = l.split != null ? c.seq[l.id]?.[l.split] : null;
    return par && s ? `It starts like <b>${esc(par.title)}</b> and leaves it at <b>${esc(moveLabel(s.ply, s.san))}</b>.` : '';
  }
  /** the plan card shown before any move: idea, final position (on the main board and, on desktop, as a mini board), move count */
  function learnPlanHtml(c, l, n, relearn) {
    const br = planBranchText(c, l);
    return `<div class="o2-plancard"><span class="eyebrow">The plan</span><h3>${esc(l.title)}</h3>
      ${l.intro ? `<p>${rich(l.intro)}</p>` : ''}
      ${br ? `<p class="o2-planbr">${br}</p>` : ''}
      <p class="small muted">The board shows where the line ends.</p>
      <p class="o2-plann"><b>${relearn ? `A refresher of ${plural(n, 'move')} you know` : `You will learn ${plural(n, 'new move')}`}</b></p>
      <ol class="o2-plansteps small"><li>Walk through it with arrows and notes.</li><li>Play the whole line 3 times: with hints, hint only if wrong, on your own.</li>${relearn ? '' : '<li>First review: tomorrow.</li>'}</ol>
      ${relearn ? '<p class="small muted">This is a refresher and does not change your reviews.</p>' : ''}</div>`;
  }
  /** ask() plus an optional timed hint: after `ms` without a move the blue arrow appears (ask() itself is unchanged) */
  function askTimedHint(s, ms, opts) {
    const p = ask(s, opts), e = P.expect;
    const t = ms != null ? setTimeout(() => { if (P.expect === e && e && !e.shown) { e.autoHint = true; P.shapes = dedupe([...moveShapes(s), ...shapes(s.n.shapes)]); P.view = null; draw(); } }, ms) : 0;
    return p.finally(() => clearTimeout(t));
  }
  /** one repeat of the whole line from move 1. Only the `fresh` moves are asked; the rest plays by itself, quickly.
      Returns the number of missed moves (wrong move or Show; in repeat 3 the Hint button counts too). */
  async function learnRep(c, seq, fresh, rep, chk, prog) {
    resetBoard(); P.shapes = []; draw();
    const last = Math.max(...seq.map((s, i) => fresh.has(s.id) ? i : -1));
    const top = `<span class="eyebrow">Repeat ${rep} of ${LEARN_REPS} · ${REP_NAMES[rep - 1]}</span>${repDots(rep)}`;
    actions('none'); fb(`${top}<p class="small muted">From move 1. Moves that are not yours to find play by themselves.</p>`);
    let miss = 0;
    for (let i = 0; i < seq.length; i++) {
      const s = seq[i];
      if (!s.n.mine || !fresh.has(s.id)) { await wait(i > last ? 150 : 260); chk(); playStep(s); continue; }
      fb(`${top}<p><b>Your move.</b> What does the course play here?</p>${rep === 1 ? '<p class="small muted">Wait a moment and the arrow shows the move.</p>' : rep === 2 ? '<p class="small muted">No arrow now. A wrong move shows the right one.</p>' : '<p class="small muted">On your own. Play it clean.</p>'}`);
      P.shapes = []; P.view = null; draw();
      const r = await askTimedHint(s, rep === 1 ? REP_HINT_MS : null, {
        onWrong: san => {
          P.shapes = dedupe([...moveShapes(s), ...shapes(s.n.shapes)]); draw();
          fb(`${top}<span class="eyebrow" style="color:var(--blunder)">Not <span class="o2-san">${esc(san)}</span>: play the arrow</span>` + commentHtml(s) + xNotes(s), 'wrong');
        },
      }); chk();
      const bad = !!(r.wrongs || r.shown || (rep === LEARN_REPS && r.hinted));
      if (bad) miss++;
      play('right');
      fb(`${top}<span class="eyebrow">✓ ${bad ? 'Got it' : 'Right'}</span><div class="o2-mv"><b>${esc(moveLabel(s.ply, s.san))}</b></div>`, 'right');
      prog();
    }
    await wait(350); chk();
    return miss;
  }
  /** what the finish card offers next. The lead swaps this for the road's own "next stop" logic. */
  /** after learning: the open stop (nl) or the next stop and why it still waits (nl0 + gt) */
  function afterLearnNext(c) {
    const nl = nextLine(c), m = roadOf(c), st = m.next != null ? m.stops[m.next] : null;
    const nl0 = nl || (st ? c.lineById.get(st.lineId) : null), gt = !nl && st?.state === 'locked' ? { text: st.reason } : null;
    return { nl, nl0, gt, num: st?.num };
  }
  const roadNum = (c, l) => roadOf(c).stops.find(x => x.lineId === l.id)?.num;
  function startLearn(c, l) {
    run(async () => {
      const chk = begin(c, 'learn', () => show('course', c.id));
      P.ctxLine = l.id;
      const seq = c.seq[l.id], idx = c.orderIdx.get(l.id) ?? 0;
      // moves that only came in through "Fix it" (fx) are still taught here, with the rest of the line
      let fresh = new Set(l.mine.filter(s => { const k = srsGet(c, s.id); return !k || (k.fx && !lineLearned(c, l)); }).map(s => s.id));
      const relearn = !fresh.size;
      if (relearn) fresh = new Set(l.mine.map(s => s.id));
      const label = `Learn · Stop #${roadNum(c, l) || idx + 1} of ${roadOf(c).total}`;
      const tot = Math.max(1, fresh.size * (1 + LEARN_REPS));
      head(label, l.title, 0, tot);
      // 1. the plan: idea + final position, before any move
      resetBoard(l.endFen || null);
      fb(learnPlanHtml(c, l, fresh.size, relearn), 'plan');
      await cont('Start'); chk();
      actions('none'); resetBoard();
      fb(`<span class="eyebrow">Step 1 of 2 · walk through</span><p>Follow the blue arrow and read why each move is played.</p>`);
      let k = 0;
      // a branch: the start it shares with its parent plays by itself (fast, no pauses), then a pause card at the split
      const par = l.parent && c.lineById.get(l.parent), split = l.split || 0;
      const branch = !!par && split > 0 && seq.slice(0, split).every(s => !s.n.mine || !fresh.has(s.id));
      for (let si = 0; si < seq.length; si++) {
        const s = seq[si];
        if (branch && si < split) { await wait(140); chk(); playStep(s); continue; }
        if (par && split > 0 && si === split) { const played = await branchPause(c, l, par, si, seq); chk(); if (played) continue; }
        if (!s.n.mine) {
          await wait(550); chk();
          playStep(s, { shapes: shapes(s.n.shapes) });
          if (s.n.c) { fb(commentHtml(s, { eyebrow: 'Opponent' })); P.shapes = shapes(s.n.shapes); draw(); addNote(s); }
          continue;
        }
        if (!fresh.has(s.id)) {            // known from another line: auto-played, note collapsed
          await wait(400); chk();
          playStep(s); addNote(s, true);
          fb(`<span class="eyebrow">You know this one</span><div class="o2-mv"><b>${esc(moveLabel(s.ply, s.san))}</b></div><p class="small muted">Played for you: it is in a line you already learned. Tap it in the notes to read why.</p>`);
          continue;
        }
        if (s.n.trig) { await clueQuestion(c, s, { withRule: true }); chk(); }
        k++; head(`${label} · move ${k} of ${fresh.size}`, l.title, k - 1, tot);
        fb(commentHtml(s, { eyebrow: 'Your move · play the blue arrow' }) + xNotes(s));
        P.shapes = dedupe([...moveShapes(s), ...shapes(s.n.shapes), ...xShapes(s)]);
        const xs = (s.n.x || []).map(x => norm(x.san));
        await ask(s, {
          onWrong: san => {
            const isX = xs.includes(norm(san));
            fb(`<span class="eyebrow" style="color:var(--blunder)">${isX ? `Don't play <span class="o2-san">${esc(san)}</span>` : 'Not this one'}</span>${isX ? `<p>${rich(s.n.x.find(x => norm(x.san) === norm(san)).why)}</p>` : '<p>Follow the blue arrow: that is the course move.</p>'}` + commentHtml(s), 'wrong');
          },
        }); chk();
        play('right');
        P.shapes = shapes(s.n.shapes); P.hist[P.hist.length - 1].shapes = P.shapes; draw();
        addNote(s);
        { const i0 = si, sis = sisters(c, l, i0).filter(x => lineLearned(c, x.l2)); fb(commentHtml(s, { eyebrow: '✓ Right', prefix: '' }) + (sis[0] ? sisterHtml(sis[0]) : ''), 'right'); if (sis[0]) { await wait(1200); chk(); } }
        if (s.n.plan) {
          await wait(500); chk();
          fb(planHtml(s), 'plan'); P.shapes = shapes(s.n.plan.shapes); draw();
          await cont(); chk();
        }
        if (s.n.quiz) { await quiz(s.n.quiz); chk(); }
      }
      // 2. repeat right away: the whole line from move 1, 3 times, help fading. Repeat 3 must be clean (a few extra tries).
      let slipped = false;
      for (let rep = 1; rep <= (fresh.size ? LEARN_REPS : 0); rep++) {   // a line with no moves of yours (idea line): nothing to repeat
        for (let tries = 0; ; tries++) {
          const again = rep === LEARN_REPS && tries > 0;
          const intro = rep === 1 ? 'Now play the whole line from move 1. Wait a moment on your move and the arrow shows up.'
            : rep === 2 ? 'Again from move 1. No arrow this time: it shows only after a wrong move.'
            : again ? 'Almost! Once more on your own: play every move right to finish.'
            : 'Last time, on your own. Play every move right to finish the line.';
          fb(`<span class="eyebrow">Step 2 of 2 · Repeat ${rep} of ${LEARN_REPS}${again ? ` · try ${tries + 1}` : ''}</span>${repDots(rep)}<h3>${esc(REP_NAMES[rep - 1][0].toUpperCase() + REP_NAMES[rep - 1].slice(1))}</h3><p>${intro}</p><p class="small muted">The opponent's moves${fresh.size < l.mine.length ? ' and the moves you already know' : ''} are played for you.</p>`, 'plan');
          head(`${label} · Repeat ${rep} of ${LEARN_REPS}`, l.title, fresh.size * rep, tot);
          await cont(again ? 'Try again' : 'Start'); chk();
          let pos = 0;
          const miss = await learnRep(c, seq, fresh, rep, chk, () => { pos++; head(`${label} · Repeat ${rep} of ${LEARN_REPS}`, l.title, Math.min(tot, fresh.size * rep + pos), tot); });
          if (rep < LEARN_REPS || !miss) break;
          if (tries >= REP3_RETRIES) { slipped = true; break; }
        }
      }
      // 3. finish
      if (!relearn) srsLearn(c, [...fresh]);
      { const old = H.progress.o2l[ckey(c, l.id)]; put('o2l', ckey(c, l.id), { ...(old || {}), done: 1, at: old?.at ?? now() }); }
      if (!relearn) saveRoad(c);
      changed();
      head(label, l.title, 1, 1);
      play('done'); try { H.confetti?.(); } catch {}
      const { nl, nl0, gt, num } = afterLearnNext(c), dueN = dueCards([c]).length;
      actions('none');
      fb(`<span class="eyebrow">Line learned</span>${repDots(LEARN_REPS, true)}<h3>${esc(l.title)}</h3><p>${relearn ? 'Refresher done. Your reviews are not changed.' : `${plural(fresh.size, 'new move')} added. <b>First review: tomorrow.</b>`}</p>
        ${slipped ? '<p class="small muted">A slip or two in the last repeat is fine: the review tomorrow is where it sticks.</p>' : ''}
        <div class="controls">${nl ? `<button class="btn primary" data-act="learn" data-c="${esc(c.id)}" data-l="${esc(nl.id)}">Learn the next line</button>` : ''}
        ${dueN ? `<button class="btn${nl ? '' : ' primary'}" data-act="review" data-c="${esc(c.id)}">Review now (${dueN})</button>` : ''}
        <button class="btn" data-act="course" data-c="${esc(c.id)}">Back to the course</button></div>${nl0 ? `<p class="small muted">Next stop: #${num || ''} ${esc(nl0.title)}${gt ? ` · ${esc(gt.text)}` : ''}</p>` : ''}`, 'right');
    });
  }
  async function quiz(qz) {
    const box = $('#o2-panel');
    box.innerHTML = `<div class="card o2-quiz"><span class="eyebrow">Quick question</span><p><b>${rich(qz.q)}</b></p><div class="quiz-opts">${qz.options.map((o, i) => `<button data-q="${i}">${rich(o)}</button>`).join('')}</div><div class="o2-qa" aria-live="polite"></div></div>`;
    await new Promise(res => {
      box.querySelector('.quiz-opts').onclick = e => {
        const b = e.target.closest('[data-q]'); if (!b) return;
        const ok = +b.dataset.q === qz.answer;
        box.querySelectorAll('[data-q]').forEach(x => { x.disabled = true; if (+x.dataset.q === qz.answer) x.classList.add('right'); });
        if (!ok) b.classList.add('wrong');
        play(ok ? 'right' : 'wrong');
        box.querySelector('.o2-qa').innerHTML = `<p><b>${ok ? 'Right.' : 'Not quite.'}</b> ${rich(qz.explain || '')}</p>`;
        res();
      };
    });
    await cont();
    box.innerHTML = '';
  }

  /* ---- study mode: read a line freely, no scheduling */
  function startStudy(c, l, atId) {
    run(async () => {
      begin(c, 'study', () => show('course', c.id));
      P.ctxLine = l.id;
      const seq = c.seq[l.id];
      let at = atId ? seq.findIndex(s => s.id === atId) : 0; if (at < 0) at = 0;
      P.seq = seq;
      silentTo(seq, at);
      P.si = at;
      head(`Study · ${c.title}`, l.title, at, seq.length);
      actions('study');
      if (at) studyShow(); else fb(`<span class="eyebrow">Study</span><p>${rich(l.intro || '')}</p><p class="small muted">Step through with Next (or play the moves). Nothing here changes your reviews.</p>`);
      P.shapes = at < seq.length && seq[at].n.mine ? moveShapes(seq[at]).map(x => ({ ...x, brush: 'paleBlue' })) : P.shapes; draw();
    });
  }
  function studyShow() {
    const s = P.seq[P.si - 1];
    if (!s) return fb('<span class="eyebrow">Start position</span><p class="small muted">Press Next to begin.</p>');
    const sis = s.n.mine && P.ctxLine ? sisters(P.c, P.c.lineById.get(P.ctxLine), P.si - 1) : [];
    fb(commentHtml(s, { eyebrow: s.n.mine ? 'Your move' : 'Opponent' }) + (s.n.mine ? xNotes(s) : '') + (sis[0] ? sisterHtml(sis[0]) : '') + (s.n.plan ? `<div class="o2-plan-in">${planHtml(s)}</div>` : '') + (P.si >= P.seq.length ? '<p class="small muted"><b>End of the line.</b></p>' : ''), s.n.plan ? 'plan' : '');
    P.shapes = dedupe([...shapes(s.n.shapes), ...(s.n.plan ? shapes(s.n.plan.shapes) : []), ...(s.n.mine ? xShapes(s) : [])]);
    const nx = P.seq[P.si];
    if (nx && nx.n.mine) P.shapes.push({ orig: nx.from, dest: nx.to, brush: 'paleBlue' });
    head(`Study · ${P.c.title}`, $('#o2-title').textContent, P.si, P.seq.length);
    draw();
  }
  function studyStep(d) {
    if (P.mode !== 'study') return;
    P.view = null;
    if (d > 0 && P.si < P.seq.length) { playStep(P.seq[P.si]); P.si++; studyShow(); }
    if (d < 0 && P.si > 0) { P.chess.undo(); P.hist.pop(); P.si--; renderChips(); studyShow(); }
  }

  /* ---- review mode (also daily review, line practice and difficult-move drills) */
  /** the line a move is asked in: the first LEARNED line on the road that holds it (else the compiler's line) */
  function askLine(c, id) {
    const card = c.cardById.get(id); if (!card) return null;
    if (c.ver !== 3) return card.line;
    const own = (c.linesOf.get(id) || []).filter(x => { const l = c.lineById.get(x); return l && !l.idea && lineLearned(c, l); });
    return own.length ? own.sort((a, b) => roadIdx(c, a) - roadIdx(c, b))[0] : card.line;
  }
  function buildGroups(items) {
    const m = new Map();
    for (const x of items) {
      const card = x.c.cardById.get(x.id); if (!card) continue;
      // a move is asked inside the first LEARNED line of the road that holds it (x.line forces a line, e.g. "Review" on one stop)
      const lid = x.line || askLine(x.c, x.id);
      const k = x.c.id + '/' + lid;
      if (!m.has(k)) m.set(k, { c: x.c, line: x.c.lineById.get(lid), ids: new Set() });
      m.get(k).ids.add(x.id);
    }
    return [...m.values()].filter(g => g.line).sort((a, b) => COURSES.indexOf(a.c) - COURSES.indexOf(b.c) || (a.c.ver === 3 ? roadIdx(a.c, a.line.id) - roadIdx(b.c, b.line.id) : (a.c.orderIdx.get(a.line.id) ?? 0) - (b.c.orderIdx.get(b.line.id) ?? 0)));
  }
  // onDone/nextLabel: part of Today's session; the summary then offers "Next" (onDone) and "Stop for today" (back)
  function startReview(items, { label = 'Review', practice = false, back, scope, onDone, nextLabel } = {}) {
    run(async () => {
      const all = items.slice(), batch = all.slice(0, CAP), rest = all.slice(CAP);
      const first = batch[0]?.c || curCourse || COURSES[0];
      const chk = begin(first, practice ? 'drill' : 'review', back || (() => show(curCourse ? 'course' : 'home', curCourse?.id)));
      P.onDone = onDone || null;
      const groups = buildGroups(batch);
      const total = groups.reduce((s, g) => s + g.ids.size, 0);
      const S = { asked: 0, ok: 0, wrong: [], answered: new Set(), up: 0, stay: 0, back: 0 };
      const notes = new Map(), q1Lines = new Set();   // q1Lines: lines that already had their "what changed?" question in this run (at most one each)
      let qn = 0;
      if (!total) { if (onDone) return onDone(); fb('<p>Nothing to review right now.</p>'); actions('none'); return; }
      for (let gi = 0; gi < groups.length; gi++) {
        const g = groups[gi], c = g.c; P.c = c; P.ctxLine = g.line.id;
        const seq = c.seq[g.line.id];
        const idx = seq.map((s, i) => g.ids.has(s.id) ? i : -1).filter(i => i >= 0);
        if (!idx.length) continue;
        const firstI = idx[0], lastI = idx[idx.length - 1];
        // every line is played from move 1 (option 'o2fromstart', on by default). A move you missed last time (or earlier in
        // this session) gets the slow guided replay: recap, pauses where the line splits off, notes on your own moves.
        const replay = g.again || (!practice && [...g.ids].some(id => isLapse(srsGet(c, id))));
        const short = Math.max(0, seq[firstI - 1] && !seq[firstI - 1].n.mine ? firstI - 1 : firstI);   // old start: one move before the question
        const fromStart = replay || fromStartOn();
        const s0 = fromStart ? 0 : short;
        silentTo(seq, s0);
        head(`${label} · move ${Math.min(qn + 1, total)} of ${total}`, `${COURSES.length > 1 && !scope ? c.title + ' · ' : ''}${g.line.title}${g.again ? ' (again)' : ''}`, qn, total);
        // Skip: jumps straight to the old short start. nap() is a pause that Skip cuts short; only used before `short`.
        let skip = false, wake = null;
        const nap = ms => skip ? Promise.resolve() : new Promise(r => { const t = setTimeout(() => { wake = null; r(); }, ms); wake = () => { clearTimeout(t); wake = null; r(); }; });
        const offerSkip = () => { if (short - s0 > 3) cont('Skip to the question').then(() => { skip = true; actions('play'); wake?.(); }); };
        $('#o2-notes').innerHTML = ''; $('#o2-notes-wrap').hidden = true;   // notes belong to this line only
        let capRecap = '';
        const spl = new Set(splits(c, g.line));
        // captions of the guided replay: where the line splits off (move, a few other lines, the note) and your own moves' notes
        const capSplit = i => {
          const s = seq[i], sp = signpost(c, g.line, i + 1), o = sp?.others || [];
          const others = o.slice(0, 4).map(n => esc(moveLabel(n.ply, n.san))).join(', ') + (o.length > 4 ? ` and ${o.length - 4} more` : '');
          return { others, html: `<span class="eyebrow">Splits off here</span><div class="o2-capm"><b>${esc(moveLabel(s.ply, s.san))}</b>${others ? ` <span class="muted">(other lines: ${others})</span>` : ''}</div>${s.n.c ? `<p class="o2-capn">${rich(s.n.c)}</p>` : ''}` };
        };
        const capMine = s => `<span class="eyebrow">Your move in this line</span><div class="o2-capm"><b>${esc(moveLabel(s.ply, s.san))}</b></div><p class="o2-capn">${rich(s.n.c)}</p>`;
        if (replay) {
          const eb = g.again ? 'One more time, from the start' : 'You missed a move in this line last time';
          fb(`<div class="o2-dup"><span class="eyebrow">↺ ${eb}</span><p class="o2-recap">${lineText(c, g.line, firstI)}</p></div>
            <p class="small"><b>${esc(g.line.title)}</b></p>
            ${g.line.intro && !g.again ? `<details class="o2-intro"><summary class="small">About this line</summary><p class="small">${rich(g.line.intro)}</p></details>` : ''}
            <p class="small muted">Watch the line from move 1. <b>Bold</b> moves are where it splits from the other lines, so you know which line you are in.</p>`);
          capRecap = `<span class="eyebrow">↺ ${eb}</span><p class="o2-recap">${lineText(c, g.line, firstI)}</p><p class="small muted">Bold: where it splits from the other lines.</p>`;
          cap(capRecap);
          const caps = [capRecap];
          for (let i = s0; i < short; i++) { const s = seq[i]; if (s.n.mine && g.ids.has(s.id)) continue; if (spl.has(i)) caps.push(capSplit(i).html); else if (s.n.mine && s.n.c) caps.push(capMine(s)); }
          capFit(caps);
          await cont(firstI > 1 ? 'Play from move 1' : 'Start'); chk();
          actions('play'); offerSkip();
        } else {
          fb(`<span class="eyebrow">${g.again ? 'One more time' : 'In this line'}</span><p class="small muted">${esc(g.line.title)}. ${s0 < short ? 'Watch the line from move 1.' : s0 ? 'The moves above show how the position arose.' : ''}</p>`);
          cap();
          actions('play'); offerSkip();
        }
        await wait(350); chk();
        const lastSplit = Math.max(-1, ...[...spl].filter(j => j < firstI));
        for (let i = s0; i <= lastI; i++) {
          const s = seq[i];
          if (skip && i < short) { silentTo(seq, short); i = short - 1; continue; }
          if (!s.n.mine || !g.ids.has(s.id)) {
            if (replay && i < firstI) {          // readable pace, pause where the line splits off
              const pace = i <= lastSplit ? 450 : 650;   // shared opening moves a bit quicker, this line's own moves readable
              await (i < short ? nap(pace) : wait(pace)); chk(); playStep(s);
              if (!skip && spl.has(i)) {
                // full pause only at the split that decides this line (the last one before the question); earlier, shared splits get a short look
                const key = i === lastSplit, cs = capSplit(i), ms = key ? Math.min(5000, 1800 + 35 * plainLen(s.n.c)) : 1300;
                fb(`<span class="eyebrow o2-dupall">Where this line splits off</span><div class="o2-mv"><b>${esc(moveLabel(s.ply, s.san))}</b></div>${s.n.c ? `<p>${rich(s.n.c)}</p>` : ''}${cs.others ? `<p class="small muted">Other course lines here: ${cs.others}.</p>` : ''}`, 'plan');
                cap(cs.html);
                await (i < short ? nap(ms) : wait(ms)); chk();
                cap(capRecap);
              } else if (!skip && s.n.mine && s.n.c) {
                fb(commentHtml(s, { eyebrow: 'Your move in this line' }) + '<i class="o2-dupall"></i>'); addNote(s, true);
                cap(capMine(s));
                await nap(400); chk(); cap(capRecap);   // your own earlier moves: no long stop (the note stays in the notes list)
              }
              continue;
            }
            await (i < short ? nap(350) : wait(520)); chk(); playStep(s); continue;   // fast but visible from move 1; normal pace near the question
          }
          P.cont = null; wake = null; cap();     // no Skip/Continue left over once the question is on the board
          head(`${label} · move ${Math.min(qn + 1, total)} of ${total}`, $('#o2-title').textContent, qn, total);
          // a trigger: on the card's first review, or after a miss, "what changed?" comes before the move (at most once per line and run)
          { const sr0 = srsGet(c, s.id), qk = c.id + '/' + g.line.id;
            if (reviewAsksClue(s, sr0) && !practice && !g.again && !q1Lines.has(qk)) { q1Lines.add(qk); await clueQuestion(c, s, { withRule: false }); chk(); } }
          const sis = sisters(c, g.line, i);
          fb(`<span class="eyebrow">Your move</span><p>Play the course move${g.again ? ' (you missed it before)' : ''}.</p>${signHtml(signpost(c, g.line, i))}`);
          P.shapes = []; draw();
          const xs = (s.n.x || []);
          const r = await ask(s, {
            onWrong: (san, e) => {
              const x = xs.find(x => norm(x.san) === norm(san));
              const mix = sis.find(y => norm(y.s2.san) === norm(san));
              P.shapes = dedupe([...moveShapes(s), ...shapes(s.n.shapes)]); draw();
              fb(`<span class="eyebrow" style="color:var(--blunder)">${x ? `Don't play <span class="o2-san">${esc(san)}</span>` : `<span class="o2-san">${esc(san)}</span> is not the course move`}</span>${x ? `<p>${rich(x.why)}</p>` : ''}` + (mix ? (ruleCardHtml(c, s, mix, san) || sisterHtml(mix, san)) : '') + commentHtml(s, { eyebrow: 'The course move' }) + '<p class="small muted">Play the arrow move to go on.</p>', 'wrong');
              if (mix) { clearMinis(); drawMinis($('#o2-fb')); }
              fbIntoView();
            },
          }); chk();
          const res = r.wrongs || r.shown ? 'wrong' : r.hinted ? 'hint' : 'ok';
          const key = c.id + '/' + s.id;
          if (!S.answered.has(key)) {
            S.answered.add(key); S.asked++; qn++;
            if (practice) { if (res === 'wrong') srsAnswer(c, s.id, 'pwrong'); else spent(); }
            else {
              const r = srsAnswer(c, s.id, res); notes.set(key, srsNote(r)); markPassed(c, s.id);
              if (res === 'wrong') S.back++; else if (r.lv > r.prevLv) S.up++; else S.stay++;
            }
            if (practice) notes.set(key, 'Practice: schedule unchanged');
            if (res !== 'wrong') S.ok++; else S.wrong.push({ c, s, line: g.line });
            changed();
          }
          if (res === 'wrong') {
            if (!g.again) groups.push({ c, line: g.line, ids: new Set([s.id]), again: true });
            P.shapes = shapes(s.n.shapes); draw();
            fb(commentHtml(s, { eyebrow: 'Now you know' }) + (sis[0] ? sisterHtml(sis[0]) : '') + `<p class="small o2-srs">${esc(notes.get(key) || '')}</p><p class="small muted">${practice ? 'This move is due again now.' : 'It comes back at the end of this session, and next time with its whole line from move 1.'}</p>`, 'wrong');
            fbIntoView();
            await cont(); chk(); actions('play');
          } else {
            play('right'); actions('play');   // no Hint/Show while the line plays on
            P.shapes = shapes(s.n.shapes); P.hist[P.hist.length - 1].shapes = P.shapes; draw();
            const sisR = sis[0] && sis[0].d <= 3 ? sis[0] : null;
            fb(`<span class="eyebrow">✓ ${res === 'hint' ? 'Right, with a hint' : 'Right'}</span>` + commentHtml(s) + (sisR ? sisterHtml(sisR) : '') + (notes.get(key) ? `<p class="small o2-srs">${esc(notes.get(key))}</p>` : ''), 'right');
            addNote(s, true);
            await wait(sisR ? 2000 : i === lastI ? 900 : 650); chk();
          }
        }
      }
      // summary
      play('done');
      const cs = scope || [...new Set(batch.map(x => x.c))];
      const nd = nextDueAfterToday(cs), more = dueCards(cs).length;
      head(label, 'Session complete', 1, 1);
      actions('none');
      const acc = S.asked ? S.ok / S.asked : 0;
      if (acc >= 0.9 && S.asked >= 5) { try { H.confetti?.(); } catch {} }
      fb(`<span class="eyebrow">${practice ? 'Drill finished' : 'Review finished'}</span><h3>${S.ok} of ${S.asked} right · ${pct(acc)}</h3>
        ${practice ? '<p class="small muted">Practice: schedule unchanged.</p>' : `<p class="o2-moved">${[S.up ? `${plural(S.up, 'move')} up a box` : '', S.back ? `${S.back} missed: back soon with the whole line` : '', S.stay ? `${S.stay} stayed` : ''].filter(Boolean).join(' · ')}</p>`}
        <p>${more && !practice ? `${plural(more, 'move')} still due.` : nd ? `Next review: ${dayText(nd)} · about ${minsFor(dueOnDay(cs, nd))} min` : ''}</p>
        ${S.wrong.length ? `<p class="small muted">Missed (tap to study the position):</p><div class="o2-missed">${S.wrong.map(w => `<button class="o2-drow" data-act="study" data-c="${esc(w.c.id)}" data-l="${esc(w.line.id)}" data-id="${esc(w.s.id)}"><b>${esc(moveLabel(w.s.ply, w.s.san))}</b><span class="small muted">${esc(w.line.title)}</span></button>`).join('')}</div>` : ''}
        ${onDone ? `<div class="controls"><button class="btn primary" data-act="next">${esc(nextLabel || 'Next')}</button><button class="btn" data-act="back">Stop for today</button></div>`
        : `<div class="controls">${rest.length || (more && !practice) ? `<button class="btn primary" data-act="${scope && scope.length === 1 ? 'review' : 'daily'}" data-c="${esc(cs[0]?.id || '')}">Keep going (${rest.length || more})</button>` : ''}
        <button class="btn${rest.length || more ? '' : ' primary'}" data-act="${curCourse ? 'course' : 'home'}" data-c="${esc(curCourse?.id || '')}">Done</button></div>`}`, 'right');
    });
  }
  function reviewCourse(c) { curCourse = c; startReview(dueCards([c]), { label: `Review · ${c.title}`, scope: [c] }); }
  /** opts (Today's session): {label, back, onDone, nextLabel} */
  function startDaily(opts = {}) { curCourse = null; startReview(dueCards(), { label: opts.label || 'Daily review', back: opts.back || (() => show('home')), onDone: opts.onDone, nextLabel: opts.nextLabel }); }
  function practiseLine(c, l) {
    const items = l.mine.map(s => ({ c, id: s.id })).filter(x => srsGet(c, x.id));
    // practice inside its own line: show them all in this line, even when their primary line is another one
    run(async () => { startReview(items.map(x => ({ ...x })), { label: `Practise · ${l.title}`, practice: true, scope: [c] }); });
  }
  function reviewLine(c, l) {
    const items = l.mine.filter(s => isDue(srsGet(c, s.id))).map(s => ({ c, id: s.id, line: l.id }));
    startReview(items, { label: `Review · ${l.title}`, scope: [c] });
  }
  function drillDifficult(c) {
    const items = c.cards.filter(k => isDifficult(srsGet(c, k.id))).map(k => ({ c, id: k.id }));
    startReview(items, { label: 'Difficult moves', practice: true, scope: [c] });
  }

  /* ---- generic script player for T6 (traps, fix-it drills, model games) */
  /** opts: {c, label, title, intro, fen?, startPly?, moves:[{san, ask?:bool, c?:text, shapes?:[]}], onDone?(result)}
      Plays the moves; asks the ones with ask:true (wrong -> note + arrow, must play it). Resolves {asked, wrong}. */
  function playScript(o) {
    return new Promise(resolve => run(async () => {
      const c = o.c || curCourse || COURSES[0];
      const chk = begin(c, 'script', o.back || (() => show(curCourse ? 'course' : 'home', curCourse?.id)));
      if (o.side) P.c = { ...c, side: o.side };
      resetBoard(o.fen || null, o.startPly || 0);
      head(o.label || 'Drill', o.title || '', 0, 1);
      if (o.intro) { fb(`<p>${rich(o.intro)}</p>`); await cont('Start'); chk(); }
      let asked = 0, wrong = 0;
      for (const m of o.moves) {
        const t = new Chess(P.chess.fen()), mv = t.move(m.san, { sloppy: true });
        if (!mv) throw new Error('illegal move ' + m.san);
        const ply = P.startPly + P.hist.length + 1;
        const s = { id: null, n: { san: mv.san, mine: !!m.ask, c: m.c || '', shapes: m.shapes || [], alts: m.alts || [], x: [] }, fen: P.chess.fen(), from: mv.from, to: mv.to, san: mv.san, ply };
        if (!m.ask) { await wait(480); chk(); playStep(s, { shapes: shapes(m.shapes) }); if (m.c) { fb(commentHtml(s)); P.shapes = shapes(m.shapes); draw(); } continue; }
        asked++;
        fb(`<span class="eyebrow">Your move</span><p>${esc(m.prompt || 'Find the right move.')}</p>`); P.shapes = []; draw();
        const r = await ask(s, { onWrong: san => { P.shapes = moveShapes(s); draw(); fb(`<span class="eyebrow" style="color:var(--blunder)">Not <span class="o2-san">${esc(san)}</span></span>${m.c ? `<p>${rich(m.c)}</p>` : ''}<p class="small muted">Play the arrow move.</p>`, 'wrong'); } }); chk();
        if (r.wrongs || r.shown) wrong++; else play('right');
        P.shapes = shapes(m.shapes); draw();
        fb((r.wrongs || r.shown ? '' : '<span class="eyebrow">✓ Right</span>') + commentHtml(s), r.wrongs ? 'wrong' : 'right');
        await wait(700); chk();
      }
      const res = { asked, wrong };
      let note = '';   // onDone may return a line of text for the last card
      try { note = o.onDone?.(res); } catch (e) { console.warn(e); }
      actions('none');
      fb(`<span class="eyebrow">Done</span><h3>${wrong ? `${asked - wrong} of ${asked} first try` : 'Solved'}</h3>${typeof note === 'string' && note ? `<p>${esc(note)}</p>` : ''}<div class="controls"><button class="btn primary" data-act="back">Back</button></div>`, wrong ? '' : 'right');
      resolve(res);
    }));
  }

  /* ================================================================ D. move tree */
  function openTree(c, path = []) {
    run(async () => {
      begin(c, 'tree', () => show('course', c.id));
      P.tpath = path.slice();
      treeRender();
    });
  }
  function treeRender() {
    const c = P.c, path = P.tpath;
    P.chess = new Chess(); P.startFen = P.chess.fen(); P.startPly = 0; P.hist = []; P.view = null;
    for (const id of path) { const n = c.nodes[id]; const mv = P.chess.move(n.san, { sloppy: true }); if (!mv) break; P.hist.push({ san: mv.san, from: mv.from, to: mv.to, fen: P.chess.fen(), mine: n.mine, node: id, shapes: [] }); }
    const fen = P.chess.fen(), k = posKey(fen), kids = (c.children.get(k) || []).map(id => ({ id, n: c.nodes[id] }));
    const last = path.length ? c.nodes[path[path.length - 1]] : null;
    const st = H.statsAt ? H.statsAt(fen) : null, gi = gamesIndex()?.get(k) || {};
    const courseSans = new Set(kids.map(x => norm(x.n.san)));
    const myTurn = (P.chess.turn() === 'w') === (c.side === 'white');
    const shareOf = n => n.st?.share ?? (st ? (st.m.find(m => norm(m[0]) === norm(n.san))?.[1] || 0) / st.n : null);
    P.shapes = kids.map((x, i) => { const m = new Chess(fen).move(x.n.san, { sloppy: true }); return m && { orig: m.from, dest: m.to, brush: i === 0 ? 'blue' : 'paleBlue' }; }).filter(Boolean);
    head(`Move tree · ${c.title}`, last ? `After ${moveLabel(last.ply, last.san)}` : 'Start position', path.length, Math.max(path.length, 20));
    fb(last && (last.c || last.plan) ? commentHtml({ n: last, ply: last.ply, san: last.san }) + (last.plan ? `<div class="o2-plan-in">${planHtml({ n: last, ply: last.ply, san: last.san })}</div>` : '') : `<span class="eyebrow">Move tree</span><p class="small muted">Tap a move below or play it on the board. Blue arrows show where the course goes.</p>`);
    const others = st && !myTurn ? st.m.filter(m => !courseSans.has(norm(m[0])) && m[1] / st.n >= 0.02).slice(0, 6) : [];
    const thr = c.linesOf.get(path[path.length - 1]) || [];
    const leaf = !kids.length;
    $('#o2-panel').innerHTML = `<div class="card o2-tree">
      <span class="eyebrow">${kids.length ? (myTurn ? 'Your course move' : `Opponent replies in the course (${kids.length})`) : 'End of the course here'}</span>
      <div class="o2-trows">${kids.map(x => {
        const sh = shareOf(x.n), yg = gi[x.n.san] || gi[norm(x.n.san)] || 0, ls = c.linesOf.get(x.id) || [];
        return `<button class="o2-trow" data-tree="${esc(x.id)}"><b>${esc(moveLabel(x.n.ply, x.n.san))}</b>${x.n.nag && x.n.nag !== 'sys' ? `<span class="o2-nag">${esc(x.n.nag)}</span>` : ''}
          <span class="o2-tbar">${sh != null ? `<i style="width:${Math.max(2, sh * 100)}%"></i>` : ''}</span><span class="small">${sh != null ? pct(sh) : ''}</span>
          <span class="small muted o2-tl">${yg ? `your games: ${yg}× · ` : ''}${plural(ls.length, 'line')}${ls.length === 1 ? `: ${esc(c.lineById.get(ls[0])?.title || '')}` : ''}</span></button>`;
      }).join('')}
      ${others.map(m => `<div class="o2-trow off"><b>${esc(m[0])}</b><span class="o2-tbar"><i style="width:${m[1] / st.n * 100}%"></i></span><span class="small">${pct(m[1] / st.n)}</span><span class="small muted o2-tl">not in the course${gi[m[0]] ? ` · your games: ${gi[m[0]]}×` : ''}</span></div>`).join('')}</div>
      ${st ? `<p class="small muted">Shares: Lichess players rated 1200-1600 (${st.n.toLocaleString()} games).</p>` : '<p class="small muted">Statistics for this position arrive with the weekly update.</p>'}
      ${thr.length ? `<span class="eyebrow">${leaf ? 'Lines ending here' : 'Lines through this position'}</span><div class="o2-tlines">${thr.slice(0, 8).map(id => { const l = c.lineById.get(id); const i = lineInfo(c, l); return `<div class="o2-tline"><span>${esc(l.title)} <span class="status ${i.state}">${STATE[i.state]}</span></span><span class="controls">${i.learned || l.idea || lockInfo(c, l) ? '' : `<button class="btn primary" data-act="learn" data-c="${esc(c.id)}" data-l="${esc(id)}">Learn this line</button>`}<button class="btn" data-act="study" data-c="${esc(c.id)}" data-l="${esc(id)}">Study</button></span></div>`; }).join('')}${thr.length > 8 ? `<p class="small muted">and ${thr.length - 8} more</p>` : ''}</div>` : ''}
    </div>`;
    actions('tree');
    renderChips();
  }
  function treeMove(san) {
    const c = P.c, kids = c.children.get(posKey(P.chess.fen())) || [];
    const id = kids.find(k => norm(c.nodes[k].san) === norm(san));
    if (!id) { toast(`${esc(san)} is not in the course here.`); return setTimeout(draw, 250); }
    P.tpath.push(id); play('move'); treeRender();
  }

  /* ================================================================ events */
  function onClick(e) {
    const t = e.target;
    const pa = t.closest('[data-pa]');
    if (pa) {
      const a = pa.dataset.pa;
      if (a === 'hint') hint(false);
      if (a === 'showmv') hint(true);
      if (a === 'cont') doCont();
      if (a === 'q1show' && P.q1) { const q = P.q1; P.q1 = null; q.res({ ok: false, shown: true }); }
      if (a === 'prev') studyStep(-1);
      if (a === 'next') studyStep(1);
      if (a === 'tback') { if (P.tpath.length) { P.tpath.pop(); treeRender(); } }
      if (a === 'flip') { P.flipped = !P.flipped; draw(); }
      if (a === 'more') openMenu();
      return;
    }
    const q2 = t.closest('[data-q2]'); if (q2) { if (P.q2) { const r = P.q2.res; P.q2 = null; r(+q2.dataset.q2); } return; }
    if (P.q1 && boardTap(e)) return;
    const mi = t.closest('[data-menu]'); if (mi) return menuAction(mi.dataset.menu);
    if (!t.closest('#o2-menu')) closeMenu();
    const chip = t.closest('.o2-chip');
    if (chip) {
      if (chip.id === 'o2-viewback') { P.view = null; return draw(); }
      const i = +chip.dataset.i;
      if (P.mode === 'tree') { P.tpath = P.tpath.slice(0, i); return treeRender(); }
      if (P.mode === 'study') { while (P.si > i) studyStep(-1); while (P.si < i) studyStep(1); return; }
      P.view = i >= P.hist.length ? null : i; return draw();
    }
    const tr = t.closest('[data-tree]'); if (tr) { P.tpath.push(tr.dataset.tree); play('move'); return treeRender(); }
    const note = t.closest('.o2-note'); if (note && !t.closest('.gl')) { note.classList.toggle('collapsed'); const p = +note.dataset.ply; if (p && P.mode !== 'study' && P.mode !== 'tree') { P.view = p >= P.hist.length ? null : p; draw(); } return; }
    const tab = t.closest('[data-tab]'); if (tab && curCourse) { H.store.set('o2tab.' + curCourse.id, tab.dataset.tab); return renderCourse(curCourse, true); }
    const b = t.closest('[data-act]'); if (!b || b.tagName === 'INPUT') return;
    const c = COURSES.find(x => x.id === b.dataset.c), l = c?.lineById.get(b.dataset.l);
    switch (b.dataset.act) {
      case 'home': return show('home');
      case 'course': curCourse = c || curCourse; return show(curCourse ? 'course' : 'home', curCourse?.id);
      case 'back': return P.back ? P.back() : show('home');
      case 'daily': curCourse = null; return startDaily();
      case 'next': { const f = P.onDone; P.onDone = null; return f?.(); }
      case 'learn': {
        if (!c || !l) return;
        if (l.idea) { curCourse = c; return startStudy(c, l); }
        { const lk = !lineLearned(c, l) && lockInfo(c, l); if (lk) return toast(`🔒 ${esc(lk.text)}`, 4000); }
        $$('.o2-backlog').forEach(x => x.remove());
        const waiting = dueCards().length;
        if (waiting > BACKLOG && b.dataset.force !== '1') {
          const host = b.closest('.o2-line') || b.closest('.controls, .o2-cact') || b.parentElement;
          const html = `<div class="o2-backlog" role="status"><p>You have ${waiting} reviews waiting. Clear them first so they don't pile up.</p>
            <div class="controls"><button class="btn primary" data-act="daily">Review now</button><button class="btn" data-act="learn" data-force="1" data-c="${esc(c.id)}" data-l="${esc(l.id)}">Learn anyway</button></div></div>`;
          if (host.classList.contains('o2-line')) host.insertAdjacentHTML('beforeend', html); else host.insertAdjacentHTML('afterend', html);
          return;
        }
        curCourse = c; startLearn(c, l); return;
      }
      case 'study': if (c && l) { curCourse = c; startStudy(c, l, b.dataset.id); } return;
      case 'review': if (c) reviewCourse(c); return;
      case 'review-line': if (c && l) { curCourse = c; reviewLine(c, l); } return;
      case 'practise-line': if (c && l) { curCourse = c; practiseLine(c, l); } return;
      case 'drill': if (c) { curCourse = c; drillDifficult(c); } return;
      case 'tree': if (c) { curCourse = c; openTree(c, []); } return;
      case 'road-here': { const h = document.getElementById(window.O4RoadUI?.HERE_ID || 'o4-here'); h?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    }
  }
  /** Q1: a tap on the board. Handled on pointerdown (phones: chessground cancels touchstart on a board that cannot move, so no click follows) and on click. */
  function boardTap(e) {
    const bd = e.target?.closest?.('cg-board'); if (!bd) return false;
    tapSquare(squareAt(bd.getBoundingClientRect?.(), e.clientX, e.clientY));
    return true;
  }
  function onPointer(e) { if (P.q1) boardTap(e); }
  function onKey(e) {
    if (!ROOT || ROOT.offsetParent === null || $('#o2-player').hidden) return;
    if (e.target.closest?.('input, textarea, select') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') return closeMenu();
    if (e.key === ' ' || e.key === 'Enter') {
      if (e.target.closest?.('button') && e.key === 'Enter') return;
      if (P.cont) { e.preventDefault(); return doCont(); }
      if (P.mode === 'study') { e.preventDefault(); return studyStep(1); }
      return;
    }
    const k = e.key.toLowerCase();
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const d = e.key === 'ArrowLeft' ? -1 : 1;
      if (P.mode === 'study') return studyStep(d);
      if (P.mode === 'tree') { if (d < 0 && P.tpath.length) { P.tpath.pop(); treeRender(); } else if (d > 0) { const kids = P.c.children.get(posKey(P.chess.fen())) || []; if (kids[0]) { P.tpath.push(kids[0]); treeRender(); } } return; }
      const cur = P.view ?? P.hist.length, nv = Math.max(0, Math.min(P.hist.length, cur + d));
      P.view = nv >= P.hist.length ? null : nv; return draw();
    }
    if (k === 'h' && P.expect) return hint(false);
    if (k === 's' && P.expect) return hint(true);
    if (k === 'f') { P.flipped = !P.flipped; return draw(); }
  }
  function onToggle(e) {
    const bd = e.target.closest?.('details.o4-bdone');
    if (bd && curCourse && bd.dataset.branch) { const k = 'o4exp.' + curCourse.id, v = new Set(H.store.get(k, [])); bd.open ? v.add(bd.dataset.branch) : v.delete(bd.dataset.branch); H.store.set(k, [...v]); }
    const d = e.target.closest?.('details.o2-chap');
    if (d && curCourse) H.store.set(`o2ch.${curCourse.id}.${d.dataset.ch}`, d.open);
  }
  function onChange(e) {
    if (e.target.dataset?.act === 'fromstart') H.store.set('o2fromstart', e.target.checked);
  }

  /* ================================================================ init */
  function init({ root, data, hooks = {} }) {
    ROOT = root;
    Object.assign(H, Object.fromEntries(Object.entries(hooks).filter(([, v]) => v != null)));
    if (!H.Chessground || !H.record || !H.progress) throw new Error('O2.init needs hooks.Chessground, hooks.record and hooks.progress');
    for (const k of KINDS) H.progress[k] ||= {};
    COURSES = (data?.courses || []).filter(c => c && c.lines && c.nodes);
    DRAFT = COURSES.some(c => c.draft);
    COURSES.forEach(prep);
    try { sweepPassed(); } catch (e) { console.warn(e); }
    evalOn = H.store.get('o2eval', false);
    if (!ROOT.dataset.o2) {
      ROOT.dataset.o2 = '1';
      ROOT.addEventListener('click', onClick);
      ROOT.addEventListener('pointerdown', onPointer);
      ROOT.addEventListener('toggle', onToggle, true);
      ROOT.addEventListener('change', onChange);
      document.addEventListener('keydown', onKey);
    }
    show('home');
    return api;
  }
  const api = {
    init, show, refresh, startDaily, dueSummary, now, endOfDay, posKey, KINDS, GLOSSARY: GLOSSARY.map(([id, t, d]) => [id, t, d]),
    courses: () => COURSES,
    addSection(s) { sections.push(s); if (screen === 'course') renderCourse(curCourse, true); },
    addHomeBlock(fn) { homeBlocks.push(fn); if (screen === 'home' && ROOT) renderHome(); },
    squareAt, tapSquare, playScript, openTree, startLearn, startStudy, reviewCourse,
    forecast, intervalText, dayPointKey: o2dKey, reviewedSince, hasProgress,
    srs: { reviewAsksClue, lockInfo, gate, roadOf, markPassed, minBox, ruleCardHtml, isLapse, LAPSE_CAP, DAY_CAP, spread: spreadLapses, lapsesByDay, sisters, signpost, get: srsGet, answer: srsAnswer, learn: srsLearn, fix: srsFix, whenText, isDue, isDifficult, dueCards, lineInfo, courseInfo, nextLine, IV, MATURE, BACKLOG, note: srsNote, pickDays, resetLoad: loadReset },
    rich, toast,
    get hooks() { return H; },
  };
  return api;
})();

/* Path tab (P2): the 2027 route to 1800 as to-do lists. Plain script inlined by build.py at the P2_JS placeholder.
   Sections: Today · This week · The route (four blocks) · Monthly check.
   Ticks come from progress the other tabs already record; only what the app cannot see is ticked by hand:
     progress.p2['<Monday yyyy-mm-dd>/<item>'] = { d: 1|0 }   item: 'sun' (caught up or played a 15+10 game), 'g1'..'g7' (played a rapid game that day, 1 = Monday)
   Clock: P2 uses O2.now(), so ?o2now= / ct.o2now time travel works here too.
   Hooks: { O2, T2, G2, games, record, progress, show(view) }. Tests: path2/tools/tests/path_check.js (P2.pure). */
const P2 = (() => {
  'use strict';
  const KINDS = ['p2'];
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const pct = x => Math.round(x * 100) + '%';
  const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const GAME_GOAL = 7;                                  // one rapid game a day; a second one is a bonus

  /* ---------------------------------------------------------------- the route (doc "Road to 1800 rapid", 27 Dec 2026)
     lessons: Train course ids (first: only the first n lessons); lines: opening course ids with road stops 1..upto (no upto = as far as you get);
     week: what the second 15 minutes are, Monday to Sunday. */
  const WEEK = ['line', 'lost', 'lesson', 'line', 'lost', 'lesson', 'sun'];
  const BLOCKS = [
    { id: 1, when: 'January to March', rating: 1575, why: 'Fast mistakes and lost wins cost you the most.', week: WEEK,
      lessons: [{ c: 'think', title: 'Think first' }, { c: 'convert', title: 'Win the won game' }, { c: 'tactics', title: 'Tactics ABC', first: 13 }], lines: [{ c: 'caro', title: 'Caro-Kann', upto: 25 }] },
    { id: 2, when: 'April to June', rating: 1650, why: 'Endgames help you finish the games you are winning.', week: WEEK,
      lessons: [{ c: 'endgames', title: 'Essential endgames' }], lines: [{ c: 'slav', title: 'Slav', upto: 16 }, { c: 'jobava', title: 'Jobava London' }] },
    { id: 3, when: 'July to September', rating: 1725, why: 'You need plans once the opening ends.', week: ['line', 'lost', 'lesson', 'lesson', 'lost', 'lesson', 'sun'],
      lessons: [{ c: 'plans', title: 'Make a plan', topics: 'The Amateur’s Mind' }], lines: [{ c: 'jobava', title: 'Jobava London' }] },
    { id: 4, when: 'October to December', rating: 1800, why: 'More of your time goes to games and review.', week: ['game', 'lost', 'lesson', 'game', 'lost', 'lesson', 'sun'],
      lessons: [{ c: 'endgames2', title: 'Endgames: next level', topics: 'Silman’s Complete Endgame Course' }], lines: [] },
  ];
  const KIND_NAME = { line: 'Learn one new opening line', lost: 'Review a lost game', game: 'Review one of your games', lesson: 'Do the next lesson', sun: 'Catch up, or play one 15+10 game' };

  /* ---------------------------------------------------------------- dates (local calendar days; day arithmetic through Date, so DST is safe) */
  const dayKey = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const keyTime = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
  const wday = t => (new Date(t).getDay() + 6) % 7;     // 0 = Monday
  /** the seven days of t's week, Monday first: [{ k, t0, t1 }] (t1 = the next midnight) */
  function weekDays(t) {
    const d = new Date(t), y = d.getFullYear(), m = d.getMonth(), mo = d.getDate() - wday(t);
    return Array.from({ length: 7 }, (_, i) => { const t0 = new Date(y, m, mo + i).getTime(); return { k: dayKey(t0), t0, t1: new Date(y, m, mo + i + 1).getTime() }; });
  }
  /** the route block of a date: the quarter in 2027; before 2027 block 1, after it block 4 */
  function blockOf(t) {
    const d = new Date(t), y = d.getFullYear();
    return BLOCKS[y < 2027 ? 0 : y > 2027 ? 3 : Math.floor(d.getMonth() / 3)];
  }
  const firstSunday = t => { const d = new Date(t); return d.getDay() === 0 && d.getDate() <= 7; };

  /* ---------------------------------------------------------------- ticks
     slots: ['line', 'lost', ...] Monday to Sunday; events: [{ kind, i }] = something done on weekday i.
     A thing done on its own day ticks that day; anything left over ticks the first open slot of the same kind, so doing Monday's line
     on Tuesday still counts. A lost game also fills a 'game' slot. Returns the weekday it was done on per slot (null = open). */
  function assign(slots, events) {
    const out = slots.map(() => null), used = new Set();
    const fits = (s, e) => s === e.kind || (s === 'game' && e.kind === 'lost');
    const pass = test => slots.forEach((s, i) => { if (out[i] != null) return; const j = events.findIndex((e, j) => !used.has(j) && test(s, e, i)); if (j >= 0) { used.add(j); out[i] = events[j].i; } });
    pass((s, e, i) => s === e.kind && e.i === i);
    pass((s, e, i) => fits(s, e) && e.i === i);
    pass((s, e) => s === e.kind);
    pass(fits);
    return out;
  }
  const isLong = g => /^900\+10$/.test(g.tc || '');
  const gid = g => (g.url || '').split('/').pop();
  /** what the week's records say. progress = the app's progress; games = analysed games (end in seconds); pointKey = O2.dayPointKey */
  function weekEvents(days, progress, games, pointKey = dayKey) {
    const at = t => days.findIndex(d => t >= d.t0 && t < d.t1), ev = [];
    for (const [k, v] of Object.entries(progress.o2l || {})) if (v?.done && v.at && !/\/_road$/.test(k)) { const i = at(v.at); if (i >= 0) ev.push({ kind: 'line', i, at: v.at }); }
    days.forEach((d, i) => { for (let n = progress.t2d?.[d.k]?.less || 0; n > 0; n--) ev.push({ kind: 'lesson', i, at: d.t0 }); });
    const byId = new Map(games.map(g => [gid(g), g]));
    for (const [id, v] of Object.entries(progress.gr || {})) if (v?.d) { const i = at(v.t || 0); if (i >= 0) ev.push({ kind: byId.get(id)?.result === 'loss' ? 'lost' : 'game', i, at: v.t }); }
    for (const g of games) if (isLong(g)) { const i = at(g.end * 1000); if (i >= 0) ev.push({ kind: 'sun', i, at: g.end * 1000 }); }
    return ev.sort((a, b) => a.at - b.at);
  }
  /** past days: were the opening reviews / puzzles done? The app's own day record (what was left of Today's list) when there is one, else any work that day */
  function pastDaily(k, progress, pk = k) {
    const left = progress.day?.[k]?.left;
    return { rev: left ? !left.includes('Opening reviews') : (progress.o2d?.[pk]?.rev || 0) > 0, puz: left ? !left.includes('Puzzles') : (progress.t2d?.[k]?.new || 0) > 0 };
  }
  /** the whole week. live = { rev, puz } for today (what is really left right now) */
  function weekModel({ now, progress, games, live, pointKey = dayKey }) {
    const days = weekDays(now), ti = wday(now), wk = days[0].k, block = blockOf(now), slots = days.map((d, i) => blockOf(d.t0).week[i]);
    const ev = weekEvents(days, progress, games, pointKey), on = assign(slots, ev);
    const man = id => !!progress.p2?.[`${wk}/${id}`]?.d;
    const rows = days.map((d, i) => {
      const seen = games.filter(g => g.end * 1000 >= d.t0 && g.end * 1000 < d.t1).length;
      const daily = i > ti ? { rev: false, puz: false } : i === ti ? live : pastDaily(d.k, progress, pointKey(d.t0));
      return { ...d, i, kind: slots[i], on: on[i], main: on[i] != null, manual: false, rev: daily.rev, puz: daily.puz, seen, gameTick: man('g' + (i + 1)), past: i < ti, today: i === ti };
    });
    const sun = rows[6], open = rows.slice(0, 6).filter(r => !r.main);
    if (!sun.main && man('sun')) { sun.main = true; sun.manual = true; }
    if (!sun.main && ti === 6 && !open.length) { sun.main = true; sun.caught = true; }
    const done = rows.reduce((n, r) => n + (r.main ? 1 : 0) + (r.rev ? 1 : 0) + (r.puz ? 1 : 0), 0);
    return { wk, ti, block, rows, open, done, total: 21, games: rows.reduce((n, r) => n + Math.max(r.seen, r.gameTick ? 1 : 0), 0) };
  }

  /* ---------------------------------------------------------------- monthly check: numbers from the analysed games only */
  const winW = (e, len) => { if (!e) return 50; if (e.m !== undefined) return e.m === 0 ? (len % 2 === 1 ? 100 : 0) : e.m > 0 ? 100 : 0; return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * Math.max(-1000, Math.min(1000, e.cp)))) - 1); };
  const isMine = (g, i) => (i % 2 === 0) === (g.color === 'white');
  /** same rule as Stats: a position before one of the moves gave you at least an 85% chance to win */
  const wasWinning = g => g.plies.some(p => { const w = winW(p.e, g.plies.length); return (g.color === 'white' ? w : 100 - w) >= 85; });
  /** left(g): true/false when g got into the Jobava or Caro-Kann course (true = your move left it and was not a fine alternative), null otherwise */
  function monthly(all, now, left = () => null) {
    const gs = all.filter(g => g.end * 1000 <= now), d60 = gs.filter(g => g.end * 1000 > now - 60 * 864e5);
    const win = d60.filter(wasWinning), kept = win.filter(g => g.result === 'win').length;
    const l60 = gs.slice(-60); let slips = 0, fast = 0;
    for (const g of l60) g.plies.forEach((p, i) => { if (isMine(g, i) && (p.lab === 'blunder' || p.lab === 'mistake') && p.t != null) { slips++; if (p.t < 5) fast++; } });
    const l80 = gs.slice(-80), bl = l80.filter(g => g.color === 'black'), pts = bl.reduce((s, g) => s + (g.result === 'win' ? 1 : g.result === 'draw' ? .5 : 0), 0);
    const cs = d60.map(left).filter(x => x != null), lv = cs.filter(Boolean).length;
    const row = (id, name, n, of, start, aim, aimText, low, period, unit) => of ? { id, name, n, of, v: n / of, start, aimText, ok: low ? n / of <= aim : n / of >= aim, period, unit, few: of < 10 } : null;
    return [
      row('kept', 'Winning positions you go on to win', kept, win.length, '78%', .85, '85%', false, 'last 60 days', 'games'),
      row('fast', 'Mistakes and blunders played in under 5 seconds', fast, slips, '33%', .20, '20% or less', true, `last ${plural(l60.length, 'game')}`, 'mistakes'),
      row('black', 'Score with Black', pts, bl.length, '48%', .52, '52%', false, `last ${plural(l80.length, 'game')}`, 'points'),
      row('left', 'Games where you leave your Jobava or Caro-Kann course', lv, cs.length, '16 of 63', .10, '1 in 10', true, 'last 60 days', 'games'),
    ].filter(Boolean);
  }

  /* ================================================================ screen */
  let ROOT = null, H = null, leftMap = null;
  const now = () => H.O2.now();
  const tcourse = id => H.T2.courses().find(c => c.id === id) || null, ocourse = id => H.O2.courses().find(c => c.id === id) || null;
  const lessonDone = (c, l) => H.T2.srs.lessonInfo(c, l).finished;
  /** one lesson entry of a block with its real course; null course = not in this version of the app yet */
  function lessonPart(x) {
    const c = tcourse(x.c); if (!c) return { ...x, course: null, ls: [], done: 0 };
    const ls = c.order.slice(0, x.first || c.order.length).map(id => c.lessons[id]);
    return { ...x, course: c, ls, done: ls.filter(l => lessonDone(c, l)).length };
  }
  function linePart(x) {
    const c = ocourse(x.c); if (!c) return { ...x, course: null, stops: [], done: 0 };
    const stops = H.O2.srs.roadOf(c).stops.filter(s => !x.upto || s.num <= x.upto);
    return { ...x, course: c, stops, done: stops.filter(s => s.state === 'done').length };
  }
  /** this block first, then what earlier blocks left behind, then the next blocks */
  const blockOrder = b => [b, ...BLOCKS.filter(x => x.id < b.id), ...BLOCKS.filter(x => x.id > b.id)];
  function nextLesson(b) {
    for (const x of blockOrder(b)) for (const p of x.lessons.map(lessonPart)) { const l = p.course && p.ls.find(l => !lessonDone(p.course, l)); if (l) return { c: p.course, l, p, b: x }; }
    return null;
  }
  /** the next stop to learn: { c, stop, l } when it is open, { c, stop, wait } when it opens after a review */
  function nextLine(b) {
    for (const x of blockOrder(b)) for (const p of x.lines.map(linePart)) {
      if (!p.course) continue;
      const open = p.stops.find(s => s.state === 'open'); if (open) return { c: p.course, stop: open, l: p.course.lineById.get(open.lineId) };
      const lock = p.stops.find(s => s.state === 'locked'); if (lock) return { c: p.course, stop: lock, wait: lock.reason || 'Opens after your next review' };
    }
    return null;
  }
  /** the newest game to review: lost ones for 'lost', with key moments when possible */
  function nextGame(lost) {
    const gs = H.games.filter(g => g.end * 1000 <= now() && !H.G2.isReviewed(g) && (!lost || g.result === 'loss')).reverse();
    return gs.slice(0, 30).find(g => H.G2.facts(g).moments.length) || gs[0] || null;
  }
  const goPath = () => H.show('path');
  const back = { next: 'Back to Path', onDone: goPath, onBack: goPath };
  const go = {
    rev() { H.show('openings'); if (H.O2.dueSummary().n) H.O2.startDaily({ label: 'Path · Opening reviews', back: goPath, onDone: goPath, nextLabel: 'Back to Path' }); else H.O2.show('home'); },
    puz() { H.show('train'); H.T2.runDaily(['puz'], { onDone: goPath }); },
    line() { const x = nextLine(blockOf(now())); H.show('openings'); if (!x) return H.O2.show('home'); H.O2.show('course', x.c.id); if (x.l) H.O2.startLearn(x.c, x.l); },
    review(lost) { const g = nextGame(lost); H.show('games'); if (g) H.G2.open(g, { mode: 'review', session: { ...back } }); else H.G2.show('list'); },
    lost() { go.review(true); }, game() { go.review(false); },
    lesson(cid, lid) { const x = cid ? { c: tcourse(cid), l: tcourse(cid)?.lessons[lid] } : nextLesson(blockOf(now())); H.show('train'); if (x?.l) H.T2.startLesson(x.c, x.l); else H.T2.show('home'); },
    road(cid) { H.show('openings'); H.O2.show('course', cid); },
    sun() { const w = model(), r = w.open[0]; if (r) go[r.kind](); },
  };
  function model() {
    const o = H.O2.dueSummary(), t = H.T2.dailyPlan();
    return weekModel({ now: now(), progress: H.progress, games: H.games, pointKey: H.O2.dayPointKey, live: { rev: !o.n, puz: !!H.T2.puzzles() && t.puzDone } });
  }

  const tick = on => `<span class="p2-tick${on ? ' on' : ''}" aria-hidden="true">${on ? '✓' : ''}</span>`;
  const said = on => `<span class="p2-sr">${on ? 'Done: ' : 'To do: '}</span>`;
  const bar = (n, of) => `<span class="progress p2-bar"><span style="width:${of ? n / of * 100 : 0}%"></span></span>`;
  function task(on, name, sub, act, label, cls = '') {
    return `<li class="p2-task${on ? ' done' : ''}">${tick(on)}<div class="p2-tx">${said(on)}<b>${esc(name)}</b><span class="small muted">${esc(sub)}</span></div>${act ? `<button class="btn ${on ? '' : cls}" data-p="${act}" aria-label="${esc(`${label}: ${name}`)}">${esc(label)}</button>` : ''}</li>`;
  }
  const check = (id, on, text) => `<label class="p2-check"><input type="checkbox" data-man="${id}"${on ? ' checked' : ''}><span>${esc(text)}</span></label>`;
  /** name, detail and button of a day's main task */
  function mainTask(kind) {
    const b = blockOf(now());
    if (kind === 'line') {
      const x = nextLine(b), slow = H.O2.dueSummary().mins > 10;
      if (!x) return { sub: 'Every line of your route is learned.', label: 'Open' };
      return { sub: `${x.c.title}, stop ${x.stop.num}: ${x.stop.title}${x.wait ? ` · ${x.wait}` : ''}${slow ? ' · Your reviews take more than 10 minutes, so clear them before you add a line' : ''}`, label: x.wait ? 'Open the Road' : 'Start' };
    }
    if (kind === 'lost' || kind === 'game') { const g = nextGame(kind === 'lost'); return g ? { sub: `${{ win: 'Win', loss: 'Loss', draw: 'Draw' }[g.result] || 'Game'} vs ${g.opp}, ${dateText(g.end * 1000)}`, label: 'Review' } : { sub: 'Nothing left to review. New games arrive with the nightly update.', label: 'Open' }; }
    if (kind === 'lesson') { const x = nextLesson(b); return x ? { sub: `${x.c.title}: ${x.l.title}`, label: 'Start' } : { sub: 'Every lesson of your route is done.', label: 'Open' }; }
    return { sub: '', label: '' };
  }
  const dateText = t => { const d = new Date(t); return `${d.getDate()} ${MON[d.getMonth()]}`; };
  const shortDay = i => DAYS[i].slice(0, 3);

  function todayHtml(w) {
    const r = w.rows[w.ti], o = H.O2.dueSummary(), t = H.T2.dailyPlan(), d = new Date(now());
    const puzReady = !!H.T2.puzzles();
    let main;
    if (r.kind === 'sun') {
      const m = w.open[0];
      main = task(r.main, KIND_NAME.sun, r.manual ? 'You ticked this yourself' : r.caught ? 'Nothing left open this week' : r.main ? 'Your 15+10 game is in' : m ? `${plural(w.open.length, 'to-do')} still open this week. Next: ${KIND_NAME[m.kind].toLowerCase()}` : '', m && !r.main ? 'sun' : '', 'Catch up', 'primary')
        + (r.main && !r.manual ? '' : `<li class="p2-man">${check('sun', r.manual, 'I played a 15+10 game today, or finished catching up')}</li>`);
    } else {
      const m = mainTask(r.kind);
      main = task(r.main, KIND_NAME[r.kind], r.main ? (r.on === r.i ? 'Done today' : `Done on ${DAYS[r.on]}`) : m.sub, r.kind, r.main ? 'Do another' : m.label, r.rev && r.puz ? 'primary' : '');
    }
    const n = [r.rev, r.puz, r.main].filter(Boolean).length;
    return `<section class="card"><div class="p2-head"><h3>Today · ${DAYS[w.ti]} ${d.getDate()} ${MON[d.getMonth()]}</h3><span class="small muted num">${n} of 3 done</span></div>
      <ul class="p2-list">
        ${task(r.rev, 'Opening reviews', o.n ? `${o.n} due · about ${o.mins} min` : 'Nothing due', 'rev', o.n ? 'Start' : 'Open', 'primary')}
        ${task(r.puz, 'Puzzles', !puzReady ? 'Puzzles arrive with the next update' : t.puzDone ? 'Done for today' : `${t.puzNew + t.pzRev} left · about ${Math.max(1, Math.round((t.pzRev * 40 + t.puzNew * 50) / 60))} min`, puzReady ? 'puz' : '', t.puzDone ? 'Do more' : 'Start', r.rev ? 'primary' : '')}
        ${main}
        <li class="p2-man">${r.seen ? `<span class="p2-ok">✓ ${plural(r.seen, 'rapid game')} today</span>` : check('g' + (w.ti + 1), r.gameTick, 'I played a rapid game today')}</li>
      </ul>
      ${firstSunday(now()) ? '<p class="p2-note">First Sunday of the month: compare your numbers in the monthly check below.</p>' : ''}
    </section>`;
  }
  function weekHtml(w) {
    const a = w.rows[0], z = w.rows[6];
    const mark = (on, r, name) => `<span class="p2-mk${on ? ' on' : ''}">${on ? '✓' : r.past ? '–' : '·'} ${name}<span class="p2-sr">${on ? ' done' : r.past ? ' missed' : ' to do'}</span></span>`;
    return `<section class="card"><div class="p2-head"><h3>This week</h3><span class="small muted">${dateText(a.t0)} to ${dateText(z.t0)}</span></div>
      <div class="p2-count"><b class="num">${w.done} of ${w.total}</b><span class="small muted">to-dos done</span>${bar(w.done, w.total)}</div>
      <ol class="p2-week">${w.rows.map(r => `<li class="${r.today ? 'today' : r.past ? 'past' : ''}${r.main ? ' done' : ''}"${r.today ? ' aria-current="date"' : ''}>
        <span class="p2-day">${shortDay(r.i)}</span>${tick(r.main)}
        <div class="p2-tx">${said(r.main)}${r.main || r.kind === 'sun' ? `<b>${esc(KIND_NAME[r.kind])}</b>` : `<button class="linkbtn p2-go" data-p="${r.kind}">${esc(KIND_NAME[r.kind])}</button>`}
          <span class="p2-mks">${mark(r.rev, r, 'Reviews')}${mark(r.puz, r, 'Puzzles')}${r.main && r.on != null && r.on !== r.i ? `<span class="p2-mk">done on ${shortDay(r.on)}</span>` : ''}</span></div></li>`).join('')}</ol>
      <div class="p2-count games"><b class="num">${w.games} of ${GAME_GOAL}</b><span class="small muted">rapid games this week</span>${bar(Math.min(w.games, GAME_GOAL), GAME_GOAL)}</div>
      <p class="small muted p2-foot">Things done on another day still count. Games appear after the nightly update, so you can tick today's game yourself until then.</p></section>`;
  }
  let openBlocks = null;
  function routeHtml(w) {
    const cur = w.block, nl = nextLesson(cur), nxt = nextLine(cur), last = H.games.filter(g => g.end * 1000 <= now()).pop();
    openBlocks ||= new Set([cur.id]);
    const early = new Date(now()).getFullYear() < 2027;
    const block = b => {
      const L = b.lessons.map(lessonPart), O = b.lines.map(linePart);
      const need = O.filter(x => x.upto), n = L.reduce((s, x) => s + x.done, 0) + need.reduce((s, x) => s + x.done, 0), of = L.reduce((s, x) => s + x.ls.length, 0) + need.reduce((s, x) => s + x.stops.length, 0);
      const all = of > 0 && n === of && L.every(x => x.course);
      const les = L.map(x => {
        const note = x.topics ? `<p class="small muted">Original lessons on topics from ${esc(x.topics)}. None of the text comes from the book.</p>` : '';
        if (!x.course) return `<div class="p2-part"><div class="p2-prow"><b>${esc(x.title)}</b><span class="small muted">Arrives with an update</span></div>${note}</div>`;
        return `<div class="p2-part"><div class="p2-prow"><b>${x.done === x.ls.length ? '✓ ' : ''}${esc(x.course.title)}</b><span class="small muted num">${x.done} of ${plural(x.ls.length, 'lesson')}</span></div>${bar(x.done, x.ls.length)}${note}
          <details${nl && nl.b === b && nl.c === x.course ? ' open' : ''}><summary>Lessons</summary><ol class="p2-less">${x.ls.map(l => { const on = lessonDone(x.course, l), nx = nl && nl.l === l; return `<li${nx ? ' class="next"' : ''}><button data-p="lesson" data-c="${esc(x.course.id)}" data-l="${esc(l.id)}">${tick(on)}<span>${said(on)}${esc(l.title)}</span>${nx ? '<em>Next</em>' : ''}</button></li>`; }).join('')}</ol></details></div>`;
      }).join('');
      const ops = O.map(x => x.course ? `<div class="p2-part"><div class="p2-prow"><b>${x.stops.length && x.done === x.stops.length ? '✓ ' : ''}${esc(x.course.title)}</b><span class="small muted num">${x.done} of ${plural(x.stops.length, 'stop')}${x.upto ? '' : ' on the whole Road'}</span></div>${bar(x.done, x.stops.length)}<button class="linkbtn small" data-p="road" data-c="${esc(x.course.id)}">Open the Road</button></div>` : '').join('') || '<p class="small muted">No new lines. Keep up your reviews.</p>';
      return `<details class="p2-block${b === cur ? ' cur' : ''}" data-b="${b.id}"${openBlocks.has(b.id) ? ' open' : ''}><summary><span class="p2-no">${all ? '✓' : b.id}</span><span class="p2-bt"><b>${b.when}</b><span class="small muted">${b === cur ? (early ? 'You can start now · ' : 'Now · ') : ''}target ${b.rating}</span></span><span class="small muted num">${of ? pct(n / of) : ''}</span></summary>
        <div class="p2-bbody"><p class="small muted">${esc(b.why)}</p><h4>Lessons</h4>${les}<h4>New opening lines</h4>${ops}</div></details>`;
    };
    return `<section class="card"><div class="p2-head"><h3>The route to 1800</h3>${last ? `<span class="small muted num">Now ${esc(last.myRating)} · next target ${cur.rating}</span>` : ''}</div>
      ${nl ? `<div class="p2-next"><div><span class="eyebrow">Next lesson · ${esc(nl.c.title)}</span><b>${esc(nl.l.title)}</b></div><button class="btn primary" data-p="lesson" data-c="${esc(nl.c.id)}" data-l="${esc(nl.l.id)}">Start</button></div>` : '<p>Every lesson of the route is done.</p>'}
      ${nxt && cur.lines.length ? `<div class="p2-next"><div><span class="eyebrow">Next line · ${esc(nxt.c.title)}, stop ${nxt.stop.num}</span><b>${esc(nxt.stop.title)}</b>${nxt.wait ? `<span class="small muted">${esc(nxt.wait)}</span>` : ''}</div><button class="btn" data-p="line">${nxt.wait ? 'Open the Road' : 'Learn'}</button></div>` : ''}
      <div class="p2-blocks">${BLOCKS.map(block).join('')}</div></section>`;
  }
  /** one pass over the opening courses (the same "left the course" rule as Your games); it does not depend on progress, so it runs once.
      A game counts once it got 3 half-moves into the course, like the starting number */
  function leftOf(g) {
    if (!leftMap) {
      leftMap = new Map();
      for (const id of ['jobava', 'caro']) {   // the two courses the starting number was counted on
        const c = ocourse(id); if (!c || !H.O2.stats) continue;
        try { for (const x of H.O2.stats.analyse(c).games) { const u = x.pg.g?.url; if (u && x.depth >= 3) leftMap.set(u, !!leftMap.get(u) || !!(x.dev && x.dev.by === 'me' && !x.dev.fine)); } } catch (e) { console.warn(e); }
      }
    }
    return leftMap.has(g.url) ? leftMap.get(g.url) : null;
  }
  function checkHtml() {
    const rows = monthly(H.games, now(), leftOf);
    if (!rows.length) return '';
    const val = r => r.id === 'left' ? `${r.n} of ${r.of}` : pct(r.v);
    return `<section class="card"><div class="p2-head"><h3>Monthly check</h3><span class="small muted">First Sunday of each month</span></div>
      <div class="p2-checks">${rows.map(r => `<div class="p2-m${r.ok && !r.few ? ' ok' : ''}"><span class="p2-mn">${esc(r.name)}</span><b class="num">${val(r)}${r.ok && !r.few ? ' ✓' : ''}</b>
        <span class="small muted">${esc(r.period)}${r.id === 'left' ? '' : ` · ${r.n} of ${r.of} ${r.unit}`}${r.few ? ' · too few to judge yet' : ''}</span><span class="small">Aim by end of June: <b>${esc(r.aimText)}</b> <span class="muted">· started at ${esc(r.start)}</span></span></div>`).join('')}</div>
      <p class="small muted p2-foot">Starting numbers are from 27 December 2026.</p></section>`;
  }

  function render() {
    if (!ROOT) return;
    const w = model();
    ROOT.innerHTML = `<h2>Path</h2><p class="muted p2-lead">Your way from 1500 to 1800 by the end of 2027: about 30 minutes a day, plus 1 or 2 rapid games.</p>
      <div class="p2-grid"><div>${todayHtml(w)}${checkHtml()}</div><div>${weekHtml(w)}</div><div class="p2-wide">${routeHtml(w)}</div></div>`;
  }
  function onClick(e) {
    const b = e.target.closest('[data-p]'); if (!b) return;
    const a = b.dataset.p;
    if (a === 'lesson') return go.lesson(b.dataset.c, b.dataset.l);
    if (a === 'road') return go.road(b.dataset.c);
    go[a]?.();
  }
  function onChange(e) {
    const id = e.target.dataset?.man; if (!id) return;
    H.record('p2', `${weekDays(now())[0].k}/${id}`, { d: e.target.checked ? 1 : 0 });
    render();
    ROOT.querySelector(`[data-man="${id}"]`)?.focus();
  }
  function onToggle(e) {
    const id = +e.target.dataset?.b; if (!id || !openBlocks) return;
    if (e.target.open) openBlocks.add(id); else openBlocks.delete(id);
  }
  function init({ root, hooks }) {
    ROOT = root; H = hooks; H.progress.p2 ||= {};
    if (!ROOT.dataset.p2) { ROOT.dataset.p2 = '1'; ROOT.addEventListener('click', onClick); ROOT.addEventListener('change', onChange); ROOT.addEventListener('toggle', onToggle, true); }
    return api;
  }
  const api = { init, refresh: render, KINDS, pure: { BLOCKS, dayKey, keyTime, weekDays, blockOf, firstSunday, assign, weekEvents, pastDaily, weekModel, monthly } };
  return api;
})();

/* ============================================================================================
   PZ: the Puzzles tab. One mixed daily session: puzzles you missed before, new rated puzzles, and
   positions from your own games (the better move you missed, or the blunder you could punish).
   Plain script, no imports; build.py puts it into the page at PZ_JS, next to O2 (same look, same review ladder).

   PZ.init({ root, data: {puzzles: puzzles2.json, mine: mine2.json}, hooks: {Chessground, record, progress (required),
     store, sfx, confetti, engine ("Show why"), myRating, onChange} })
   PZ.refresh() after sync merged new progress; PZ.dayState() -> {len, answered, left, done} for the phone reminders.
   Progress kinds written: t2c (cards: pz/<lichess id>, mine/<type>/<game>-<ply>), t2p (solved puzzles per day), t2d (daily totals),
   tr + trh (puzzle rating), pzs (settings: session length). Read only: puz, solved, pun (old records). Lesson cards (ls/...) and
   threat cards (mine/thr/...) from the old Train tab stay stored but are never asked.
   Clock: PZ.now() follows O2.now() (?o2now= / ct.o2now), or ?t2now= / ct.t2now for this tab alone (time travel for tests).
   ============================================================================================ */
const PZ = (() => {
  'use strict';
  const DAY = 86400000;
  const KINDS = ['t2c', 't2p', 't2d', 'pzs'];
  const IV = (typeof O2 !== 'undefined' && O2?.srs?.IV) || [0, 1, 3, 7, 14, 30, 90, 180];   // the Openings ladder (shared)
  const MAXLV = 7, RETIRED = 9;
  const LENGTHS = [10, 20];                             // puzzles in a day's session
  const REVIEWS = { 10: 6, 20: 10 };                    // at most this many due reviews a day, so every session also has new puzzles; extras move to the next days
  const OWN = 0.3;                                      // share of a session that comes from your own games
  // lesson cards and "what is the threat?" cards belonged to the removed lessons: kept in the progress, never asked
  const live = id => id.startsWith('pz/') || (id.startsWith('mine/') && !id.startsWith('mine/thr/'));
  const H = {
    Chessground: null, record: null, progress: null,
    store: { get(k, d) { try { const v = localStorage.getItem('ct.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
             set(k, v) { try { localStorage.setItem('ct.' + k, JSON.stringify(v)); } catch {} } },
    sfx: { on: false, play() {} }, confetti() {}, engine: null, myRating: 1400, onChange: null,
  };
  let ROOT = null;
  let PUZ = null;                      // {groups, rows:[{id,fen,moves,rating,g:[idx],why,alt}], byId}
  let MINE = null;                     // {cards, stats, cardById}

  /* ---------------------------------------------------------------- small helpers */
  const $ = (s, r = ROOT) => r.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const plural = (n, w, pl = w + 's') => `${n} ${n === 1 ? w : pl}`;
  const pct = x => `${Math.round(x * 100)}%`;
  const toDests = chess => { const d = new Map(); for (const m of chess.moves({ verbose: true })) { if (!d.has(m.from)) d.set(m.from, []); d.get(m.from).push(m.to); } return d; };
  const uciMove = (chess, u) => u ? chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || 'q' }) : null;
  const mvUci = mv => mv.from + mv.to + (mv.promotion || '');
  const sameMove = (a, b) => !!a && !!b && a.slice(0, 4) === b.slice(0, 4) && (a[4] || 'q') === (b[4] || 'q');
  const sanOf = (fen, u) => { try { const m = uciMove(new Chess(fen), u); return m ? m.san : u; } catch { return u; } };
  const sideOf = fen => fen.split(' ')[1] === 'w' ? 'white' : 'black';
  const other = s => s === 'white' ? 'black' : 'white';
  const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
  /** "13...Kd7 14. O-O-O Bxf1" or ["1...Nd2", "2.Qxd2"] -> ['Kd7', 'O-O-O', 'Bxf1'] */
  const sanList = x => (Array.isArray(x) ? x.join(' ') : String(x || '')).split(/\s+/).map(t => t.replace(/^\d+\.(\.\.)?/, '').replace(/[!?]+$/, '')).filter(t => t && !/^\d+\.*$/.test(t) && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t));
  function shuffle(a, rnd = Math.random) { for (let i = a.length - 1; i > 0; i--) { const j = rnd() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; }
  const dateText = unix => unix ? new Date(unix * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';

  /* ---------------------------------------------------------------- clock (time travel, see the top) */
  let ovRaw = null, ovT0 = 0;
  function now() {
    let v = null;
    try { v = new URLSearchParams(location.search).get('t2now'); } catch {}
    if (v == null) { try { v = localStorage.getItem('ct.t2now'); } catch {} }
    if (v == null || v === '' || v === 'null' || isNaN(+v)) { ovRaw = null; return typeof O2 !== 'undefined' && O2?.now ? O2.now() : Date.now(); }
    if (v !== ovRaw) { ovRaw = v; ovT0 = Date.now(); }
    return +v + (Date.now() - ovT0);
  }
  const startOfDay = (t = now()) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const endOfDay = (t = now()) => { const d = new Date(t); d.setHours(24, 0, 0, 0); return d.getTime(); };
  const dayKey = (t = now()) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const keyTime = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
  function whenText(t) {
    const e = endOfDay();
    if (t <= e) return 'today';
    if (t <= e + DAY) return 'tomorrow';
    const d = Math.ceil((t - e) / DAY);
    if (d < 7) return `in ${d} days`;
    return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  }

  /* ---------------------------------------------------------------- glossary */
  const GLOSSARY = [
    ['zugzwang', 'Zugzwang', 'Having to move when every move makes your position worse. Passing would be best, but in chess you must move.', /\bzugzwang\b/i],
    ['opposition', 'Opposition', 'The kings stand on the same line with one square between them. The side that does NOT have to move "has the opposition" and the other king must give way.', /\bopposition\b/i],
    ['tempo', 'Tempo', 'One move of time. Gaining a tempo means making a useful move while your opponent has to react.', /\btempo(?:s|i)?\b/i],
    ['zwischenzug', 'In-between move', 'Instead of the expected move (often a recapture), you first play a stronger move, usually a check or a threat. Also called zwischenzug or intermezzo.', /\b(?:zwischenzug|intermezzo|in-between move)\b/i],
    ['deflection', 'Deflection', 'Forcing an enemy piece away from a square or a piece it has to guard.', /\bdeflect(?:ion|s|ed)?\b/i],
    ['decoy', 'Decoy', 'Luring an enemy piece (often the king) onto a bad square, usually with a sacrifice.', /\bdecoy(?:s|ed)?\b/i],
    ['battery', 'Battery', 'Two pieces lined up on the same line, like a queen behind a bishop, so they attack together.', /\bbatter(?:y|ies)\b/i],
    ['outflank', 'Outflanking', 'Walking your king round the side of the enemy king to reach the squares in front of your pawn.', /\boutflank(?:s|ing|ed)?\b/i],
    ['keysquares', 'Key squares', 'Squares in front of a pawn: if your king reaches one, the pawn promotes whatever the defender does.', /\bkey squares?\b/i],
    ['cutoff', 'Cut-off', 'Using a rook along a rank or file to stop the enemy king from crossing it.', /\bcut(?:-| )off\b/i],
    ['prophylaxis', 'Prophylaxis', 'A move that stops your opponent\'s plan before it starts.', /\bprophyla(?:xis|ctic)\b/i],
    ['desperado', 'Desperado', 'A piece that is lost anyway takes as much as it can before it goes.', /\bdesperado\b/i],
    ['overloaded', 'Overloaded piece', 'A piece with two jobs at once: when it does one, it drops the other.', /\boverload(?:ed|ing)?\b/i],
    ['xray', 'X-ray', 'A piece attacks or defends through another piece standing in its way.', /\bx-ray\b/i],
    ['luft', 'Luft', 'A pawn move in front of the castled king that gives it an escape square, so there is no back-rank mate.', /\bluft\b/i],
    ['fianchetto', 'Fianchetto', 'Developing a bishop on the long diagonal from g2/b2 (or g7/b7) after moving the knight\'s pawn one square.', /\bfianchetto(?:ed)?\b/i],
    ['exchange', 'The exchange', 'Winning the exchange means winning a rook for a bishop or knight.', /\bthe exchange\b/i],
    ['fork', 'Fork', 'One piece attacks two enemy pieces at the same time, so your opponent can save only one of them.', /\bforks?\b/i],
    ['pin', 'Pin', 'A piece cannot move without exposing a more valuable piece (or the king) behind it.', /\bpin(?:s|ned)?\b/i],
    ['skewer', 'Skewer', 'Like a pin the other way round: a valuable piece is attacked, moves away, and the piece behind it is lost.', /\bskewers?\b/i],
  ];
  const GL_IDS = new Map(GLOSSARY.map(g => [g[0], g[0]]));
  const glId = term => { const t = String(term).toLowerCase().replace(/[^a-z]/g, ''); return GL_IDS.get(t) || GLOSSARY.find(g => g[3].test(term))?.[0] || t; };
  /** explanation text -> HTML: {gl:term} glossary buttons, ((moves)) variations, [g:e2-e4] shapes removed, first use of a glossary word linked */
  function rich(text) {
    let s = esc(String(text || '').replace(/\s*\[[rgby]:[a-h][1-8](?:-[a-h][1-8])?\]/g, ''));
    const used = new Set();
    s = s.replace(/\{gl:([^}]+)\}/g, (_, t) => { const id = glId(t); used.add(id); return `<button class="gl" data-term="${esc(id)}">${esc(t)}</button>`; });
    for (const [id, , , re] of GLOSSARY) {
      if (used.has(id)) continue;
      s = s.replace(new RegExp(`(<button[^>]*>[^<]*</button>)|${re.source}`, re.flags), (m, btn) => { if (btn || used.has(id)) return m; used.add(id); return `<button class="gl" data-term="${id}">${m}</button>`; });
    }
    return s.replace(/\(\((.+?)\)\)/g, (_, v) => `<span class="t2-var">${v}</span>`);
  }

  /* ---------------------------------------------------------------- data preparation */
  function prepPuzzles(d) {
    if (!d || !Array.isArray(d.rows)) return null;
    const rows = d.rows.map(r => ({ id: String(r[0]), fen: r[1], moves: String(r[2]).split(' '), rating: +r[3] || 1500, g: r[4] || [], why: r[5] || '', alt: r[6] ? String(r[6]).split(' ') : [] }));
    const byId = new Map(rows.map(p => [p.id, p]));
    const byGroup = (d.groups || []).map(() => []);
    rows.forEach(p => p.g.forEach(gi => byGroup[gi]?.push(p)));
    return { groups: d.groups || [], rows, byId, byGroup };
  }
  function prepMine(d) {
    if (!d) return null;
    const cards = (d.cards || []).filter(c => live('mine/' + c.id)).sort((a, b) => (b.end || 0) - (a.end || 0));
    return { cards, stats: d.stats || null, cardById: new Map(cards.map(c => [c.id, c])) };
  }

  /* ---------------------------------------------------------------- progress helpers */
  const PG = k => H.progress[k] || (H.progress[k] = {});
  function put(kind, id, v) { const { t, ...rest } = v; H.record(kind, id, rest); }
  function dayAdd(d) {
    const k = dayKey(), cur = PG('t2d')[k] || {};
    const { t, ...old } = cur;
    const v = { rev: 0, new: 0, wrong: 0, think: 0, thinkOk: 0, less: 0, play: 0, ms: 0, fw: 0, ...old };
    for (const [x, n] of Object.entries(d)) v[x] = (v[x] || 0) + n;
    put('t2d', k, v);
  }
  const today = () => PG('t2d')[dayKey()] || {};
  let lastAct = Date.now();
  const spent = () => { const t = Date.now(), d = Math.min(120000, t - lastAct); lastAct = t; return d; };
  const changed = () => { try { H.onChange?.(); } catch (e) { console.warn(e); } };
  const play = k => { try { H.sfx?.play?.(k); } catch {} };

  /* ---------------------------------------------------------------- SRS */
  // card ids: pz/<lichessId> · mine/<type>/<gid>-<ply>
  const srcOf = id => id.startsWith('pz/') ? 'pz' : id.startsWith('mine/') ? 'mine' : '?';
  /** first training day: the earliest t2d key (else today). Old solved/pun items are first due on anchor + hash(id) mod 14 days. */
  function anchor() { const ks = Object.keys(PG('t2d')).sort(); return ks.length ? keyTime(ks[0]) : startOfDay(); }
  function legacyState(id) {
    if (!id.startsWith('mine/')) return null;
    const [, type, gp] = id.split('/');
    const old = type === 'fix' ? H.progress.solved?.[gp] : type === 'pun' && H.progress.pun?.[gp]?.ok ? H.progress.pun[gp] : null;
    if (!old) return null;
    return { lv: 2, due: anchor() + (hash(id) % 14) * DAY, n: 1, w: 0, s: 1, legacy: true };
  }
  const cardGet = id => PG('t2c')[id] || legacyState(id) || null;
  const isDue = s => !!s && (s.lv || 0) < RETIRED && s.due <= endOfDay();
  const DATE_FMT = { day: 'numeric', month: 'short' };
  const dateShort = (t, wd = false) => { const d = new Date(t); return (wd ? d.toLocaleDateString('en-GB', { weekday: 'short' }) + ' ' : '') + d.toLocaleDateString('en-GB', DATE_FMT); };
  /** 1 -> "1 day", 7 -> "1 week", 30 -> "1 month", 180 -> "6 months", else "N days" */
  function intervalText(days) {
    const n = Math.round(days);
    if (n === 7) return '1 week'; if (n === 14) return '2 weeks';
    if (n === 30) return '1 month'; if (n === 90) return '3 months'; if (n === 180) return '6 months';
    return plural(n, 'day');
  }
  /* spreading the load: an interval of 7+ days is moved a little (about +-10%, at least +-1 day) to the lightest day.
     loadMap: day key -> number of cards due that day; built lazily, kept up to date by srsAnswer, dropped on refresh/init */
  let loadMap = null;
  function loads() {
    if (loadMap) return loadMap;
    loadMap = new Map();
    for (const [id, s] of Object.entries(PG('t2c'))) if (live(id) && (s.lv || 0) < RETIRED && s.due) { const k = dayKey(s.due); loadMap.set(k, (loadMap.get(k) || 0) + 1); }
    return loadMap;
  }
  const loadAdd = (due, d) => { if (!due) return; const m = loads(), k = dayKey(due); m.set(k, Math.max(0, (m.get(k) || 0) + d)); };
  /** how many days from now: the nominal interval, or for 7+ days the least loaded day of the window (ties: closest to the target, then earlier) */
  function pickDays(iv, t) {
    if (iv < 7) return iv;
    const lo = Math.min(Math.round(iv * 0.9), iv - 1), hi = Math.max(Math.round(iv * 1.1), iv + 1), m = loads();
    let best = iv, bn = Infinity;
    for (let d = lo; d <= hi; d++) {
      const n = m.get(dayKey(t + d * DAY)) || 0;
      if (n < bn || (n === bn && Math.abs(d - iv) < Math.abs(best - iv))) { best = d; bn = n; }
    }
    return best;
  }
  let lastSched = null;
  /** the full answer: {what, lv, from (box before), due, days (nominal interval, 0 when retired/seen), result}; srsAnswer returns just `what` (the last one is also in PZ.srs.last()) */
  function srsAnswerFull(id, result, { fast = false, noRev = false } = {}) {
    const t = now(), src = srcOf(id), prev = cardGet(id), fresh = !prev;
    let { lv = 0, n = 0, w = 0, s = 0, due } = prev || {};
    const from = lv;
    n++;
    let what, iv = 1;
    if (result === 'wrong') { lv = fresh || lv >= RETIRED ? 1 : Math.max(1, lv - 2); w++; s = 0; iv = 1; what = fresh ? 'new-card' : 'reset'; }   // softer: two boxes down, still back tomorrow
    else if (fresh) {
      if (src === 'pz' && result === 'ok') { addSeen(id.slice(3)); dayAdd({ ms: spent() }); return (lastSched = { what: 'seen', lv: 0, from: 0, due: 0, days: 0, result }); }   // clean solve: never scheduled
      lv = src === 'mine' && result === 'ok' ? 2 : 1; s = result === 'ok' ? 1 : 0; iv = IV[lv]; what = 'new-card';
    } else if (result === 'ok') {
      const retireAt = src === 'pz' ? 4 : src === 'mine' ? 5 : 99;
      s++;
      if (lv >= retireAt) { lv = RETIRED; iv = 0; what = 'retired'; }
      else { lv = Math.min(MAXLV, Math.max(1, lv + 1)); iv = IV[lv]; what = 'up'; }
    } else { lv = Math.max(1, lv); s++; iv = IV[lv]; what = 'stay'; }
    const days = iv ? pickDays(iv, t) : 0;
    due = iv ? t + days * DAY : 0;
    if (prev && (prev.lv || 0) < RETIRED && prev.due) loadAdd(prev.due, -1);
    if (iv) loadAdd(due, 1);
    put('t2c', id, { lv, due, n, w, s });
    if (src === 'pz') addSeen(id.slice(3));
    dayAdd({ rev: noRev || (fresh && src === 'pz') ? 0 : 1, nm: fresh && src === 'mine' && !noRev ? 1 : 0, wrong: result === 'wrong' ? 1 : 0, fw: fast ? 1 : 0, ms: spent() });
    return (lastSched = { what, lv, from, due, days: iv, result });
  }
  /** result: 'ok' (first try) | 'hint' (right with the hint) | 'wrong' (wrong move or "Show me"). Returns what happened. */
  const srsAnswer = (id, result, o) => srsAnswerFull(id, result, o).what;
  /** the small timing line under an answer ("✓ Box 4 · back in 2 weeks (2 Dec)"); '' for a clean new puzzle */
  function schedNote(sc) {
    if (!sc || sc.what === 'seen') return '';
    if (sc.what === 'retired') return "✓ Learned for good, it won't come back";
    if (sc.result === 'wrong') return `✗ Back tomorrow · box ${sc.lv}`;
    const back = `back in ${intervalText(sc.days)} (${dateShort(sc.due)})`;
    return sc.result === 'hint' ? `Box ${sc.lv} · stays · ${back}` : `✓ Box ${sc.lv} · ${back}`;
  }
  /* ---------------------------------------------------------------- seen set: t2p days ∪ old puz ∪ ct.puzseen */
  let seenCache = null, seenOrder = null;
  function seenSet() {
    if (seenCache) return seenCache;
    const s = new Set(), order = [];
    for (const k of Object.keys(PG('t2p')).sort()) for (const id of String(PG('t2p')[k].ids || '').split(' ').filter(Boolean)) { if (!s.has(id)) { s.add(id); order.push(id); } }
    const old = Object.entries(H.progress.puz || {}).map(([id, v]) => [id, v.t || 0]);
    const ps = H.store.get('puzseen', {}) || {};
    for (const [id, t] of Object.entries(ps)) old.push([id, t || 0]);
    old.sort((a, b) => a[1] - b[1]).forEach(([id]) => { if (!s.has(id)) { s.add(id); order.unshift(id); } });
    seenCache = s; seenOrder = order;
    return s;
  }
  function addSeen(pid) {
    const k = dayKey(), cur = String(PG('t2p')[k]?.ids || '').split(' ').filter(Boolean);
    if (!cur.includes(pid)) put('t2p', k, { ids: [...cur, pid].join(' ') });
    if (seenCache && !seenCache.has(pid)) { seenCache.add(pid); seenOrder.push(pid); }
  }

  /* ---------------------------------------------------------------- puzzle rating (ported from the app's ratePuzzle) */
  const rating = () => Math.round(H.progress.tr?.me?.r ?? H.myRating ?? 1400);
  function ratePuzzle(prating, ok) {
    const cur = H.progress.tr?.me || { r: H.myRating || 1400, n: 0 };
    const exp = 1 / (1 + Math.pow(10, (prating - cur.r) / 400));
    const k = cur.n < 30 ? 32 : 20;
    const r = cur.r + k * ((ok ? 1 : 0) - exp);
    H.record('tr', 'me', { r, n: cur.n + 1 });
    H.record('trh', dayKey(), { r: Math.round(r) });
    return r - cur.r;
  }

  /* ---------------------------------------------------------------- new puzzles: picked near your rating, more from your weak themes */
  function groupIndex(id) { return PUZ ? PUZ.groups.findIndex(g => g.id === id) : -1; }
  /** accuracy per theme group: clean solves (seen set) vs missed puzzles (pz/ cards) */
  function groupAccuracy() {
    if (!PUZ) return [];
    const acc = PUZ.groups.map(() => ({ ok: 0, n: 0 }));
    for (const id of seenSet()) { const p = PUZ.byId.get(id); if (p && !PG('t2c')['pz/' + id]) p.g.forEach(g => { acc[g].ok++; acc[g].n++; }); }
    for (const id of Object.keys(PG('t2c'))) if (id.startsWith('pz/')) { const p = PUZ.byId.get(id.slice(3)); if (p) p.g.forEach(g => acc[g].n++); }
    return acc;
  }
  function groupWeights() {
    if (!PUZ) return [];
    const st = MINE?.stats?.tags || {}, share = PUZ.groups.map(() => 0);
    let tot = 0;
    for (const v of Object.values(st)) { const n = (v.last30 || 0) + (v.prev30 || 0); tot += n; const gi = groupIndex(v.group); if (gi >= 0) share[gi] += n; }
    const acc = groupAccuracy();
    return PUZ.groups.map((g, i) => {
      let w = 1 + 2 * (tot ? share[i] / tot : 0) + (acc[i].n >= 10 ? 1.5 * (1 - acc[i].ok / acc[i].n) : 0);
      return w;
    });
  }
  /** pick one puzzle. env: {served:Set (this session), seen(id), card(id), rating, weights, group (index|null), last (group idx), rnd}
      -> {p, gi, repeat} | null. Never repeats while an unseen puzzle exists in the wanted group(s); the window widens ±150 → ±300 → any. */
  function pickPuzzle(env) {
    const rnd = env.rnd || Math.random, target = env.rating - 50;
    const fresh = p => !env.served.has(p.id) && !env.seen(p.id) && !env.card(p.id);
    const groups = env.group != null ? [env.group] : PUZ.groups.map((_, i) => i);
    const open = groups.filter(gi => PUZ.byGroup[gi].some(fresh));
    if (open.length) {
      let gi = open[0];
      if (open.length > 1) {
        const list = open.filter(g => g !== env.last).length ? open.filter(g => g !== env.last) : open;
        const tot = list.reduce((s, g) => s + (env.weights[g] || 1), 0); let x = rnd() * tot;
        gi = list.find(g => (x -= (env.weights[g] || 1)) < 0) ?? list[list.length - 1];
      }
      const pool = PUZ.byGroup[gi].filter(fresh);
      for (const w of [150, 300, Infinity]) {
        const near = pool.filter(p => Math.abs(p.rating - target) <= w);
        if (near.length) return { p: near[rnd() * near.length | 0], gi, repeat: false };
      }
    }
    // truly exhausted: the oldest clean solve comes back (not one served in this session, not a scheduled card)
    const inGroups = p => p.g.some(g => groups.includes(g));
    const order = env.order ? env.order() : [];
    for (const id of order) { const p = PUZ.byId.get(id); if (p && inGroups(p) && !env.served.has(id) && !env.card(id)) return { p, gi: p.g.find(g => groups.includes(g)), repeat: true }; }
    return null;
  }
  function liveEnv(group = null) {
    const seen = seenSet();
    return { served: new Set(), seen: id => seen.has(id), card: id => !!PG('t2c')['pz/' + id], rating: rating(),
             weights: groupWeights(), group, last: null,
             order: () => { seenSet(); const r = H.store.get('t2reuse', {}) || {}; return seenOrder.map((id, i) => [id, r[id] ? 1e13 + r[id] : i]).sort((a, b) => a[1] - b[1]).map(x => x[0]); },
             reused: id => { const r = H.store.get('t2reuse', {}) || {}; r[id] = now(); H.store.set('t2reuse', r); } };
  }
  /** simulate n served puzzles with random results on a scratch copy; counts unplanned repeats (must be 0) */
  function simulate(n = 3000, { group = null, seed = 1 } = {}) {
    if (!PUZ) return { error: 'no puzzle data' };
    let x = seed; const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647;
    const seen = new Set(), order = [], cards = new Set(), everServed = new Set();
    const env = { served: new Set(), seen: id => seen.has(id), card: id => cards.has(id), rating: 1300, weights: PUZ.groups.map(() => 1), group, last: null, rnd, order: () => order };
    let unplanned = 0, planned = 0, served = 0, sessionDup = 0, none = 0;
    for (let i = 0; i < n; i++) {
      if (i % 10 === 0) env.served = new Set();                     // a session = 10 puzzles
      const freshLeft = PUZ.rows.some(p => (group == null || p.g.includes(group)) && !seen.has(p.id) && !cards.has(p.id) && !env.served.has(p.id));
      const r = pickPuzzle(env);
      if (!r) { none++; continue; }
      served++;
      if (env.served.has(r.p.id)) sessionDup++;
      if (everServed.has(r.p.id)) { if (r.repeat && !freshLeft) planned++; else unplanned++; }
      if (r.repeat) { const j = order.indexOf(r.p.id); if (j >= 0) order.splice(j, 1); order.push(r.p.id); }   // a reused puzzle goes to the back
      else if (r.repeat) unplanned++;
      everServed.add(r.p.id); env.served.add(r.p.id); env.last = r.gi;
      if (rnd() < 0.75) { if (!seen.has(r.p.id)) { seen.add(r.p.id); order.push(r.p.id); } }
      else cards.add(r.p.id);                                        // missed: becomes a card, comes back as a review, never via the stream
      env.rating += (rnd() - 0.5) * 20;
    }
    return { served, unplanned, planned, sessionDup, none, pool: PUZ.rows.length };
  }

  /* ---------------------------------------------------------------- items: everything the trainer can ask */
  const groupNames = gs => (gs || []).map(g => PUZ?.groups[g]?.name).filter(Boolean);
  const uniq = a => [...new Set(a.filter(Boolean))];
  const gameChip = m => m.opp ? `Your game vs ${m.opp}${m.end ? ', ' + dateText(m.end) : ''}` : 'Your game';
  function itemFor(id) {
    if (!live(id)) return null;
    const src = srcOf(id);
    if (src === 'pz') {
      const p = PUZ?.byId.get(id.slice(3)); if (!p) return null;
      return { key: id, src, fen: p.fen, setup: p.moves[0], sol: p.moves.slice(1), side: other(sideOf(p.fen)), ok: [p.moves[1]], alt: p.alt,
               why: p.why, rating: p.rating, groups: p.g, title: 'Find the best move', chip: `Puzzle · ${groupNames(p.g)[0] || 'tactics'} · rated ${p.rating}` };
    }
    const m = MINE?.cardById.get(id.slice(5)); if (!m) return null;
    return { key: id, src, type: m.type, prompt: m.type === 'pun' ? 'Your opponent just made a mistake. Punish it.' : m.type === 'fix' ? 'You played something worse here. Find the best move.' : null, fen: m.fen, side: m.side || sideOf(m.fen), last: m.last, sol: m.sol || [], ok: uniq([m.sol?.[0], ...(m.ok || [])]),
             why: m.why, played: m.played, refute: sanList(m.refute), url: m.url, title: m.type === 'pun' ? 'Punish the mistake' : m.type === 'fix' ? 'Find the better move' : 'Find the best move', chip: gameChip(m), own: true };
  }

  /* ---------------------------------------------------------------- what is due, what is next */
  /** puzzles a day (10 or 20), synced between devices */
  const sessionLen = () => { const v = PG('pzs').len?.v; return LENGTHS.includes(v) ? v : LENGTHS[0]; };
  let spreadMemo = '', spreading = false;
  /** once a day (and after a sync): keep the most overdue review cards (REVIEWS for this session length) for today, move the rest to the next days with room */
  function spreadDay() {
    const cap = REVIEWS[sessionLen()], dk = dayKey() + '/' + cap;
    if (spreading || spreadMemo === dk || !H.progress) return;
    spreading = true; spreadMemo = dk;
    try {
      const e = endOfDay(), t = now(), due = [], load = new Map();
      const all = Object.entries(PG('t2c')).filter(([id]) => itemFor(id)).map(([id, s]) => ({ id, s }));
      if (MINE) for (const m of MINE.cards) { const id = 'mine/' + m.id; if (PG('t2c')[id]) continue; const s = legacyState(id); if (s) all.push({ id, s }); }
      for (const x of all) { if (!x.s || x.s.due == null) continue; if (isDue(x.s)) due.push(x); else if (x.s.due > e) { const k = dayKey(x.s.due); load.set(k, (load.get(k) || 0) + 1); } }
      if (due.length <= cap) return;
      due.sort((a, b) => a.s.due - b.s.due);
      for (const x of due.slice(cap)) {
        let d = 1;
        while (d < 60 && (load.get(dayKey(t + d * DAY)) || 0) >= cap) d++;
        const k = dayKey(t + d * DAY);
        load.set(k, (load.get(k) || 0) + 1);
        const { legacy, ...rest } = x.s;
        put('t2c', x.id, { ...rest, due: t + d * DAY });
      }
    } finally { spreading = false; }
  }
  function dueCards() {
    spreadDay();
    const out = [], e = endOfDay();
    for (const [id, s] of Object.entries(PG('t2c'))) if (isDue(s) && itemFor(id)) out.push({ id, due: s.due });
    if (MINE) for (const m of MINE.cards) { const id = 'mine/' + m.id; if (PG('t2c')[id]) continue; const s = legacyState(id); if (s && s.due <= e) out.push({ id, due: s.due }); }
    const sod = startOfDay();                               // most overdue first, then shuffled across sources
    const over = out.filter(x => x.due < sod).sort((a, b) => a.due - b.due);
    const rest = shuffle(out.filter(x => x.due >= sod));
    return [...over, ...rest];
  }
  /** positions from your games you have not tried yet: your mistakes and the blunders you could punish, newest games first;
      blunders you did punish in the game come last */
  function newMineCards() {
    if (!MINE) return [];
    const fresh = MINE.cards.filter(m => (m.type === 'fix' || m.type === 'pun') && !cardGet('mine/' + m.id));
    const found = m => m.type === 'pun' && m.missed === false ? 1 : 0;
    return fresh.map((m, i) => ({ m, i })).sort((a, b) => found(a.m) - found(b.m) || a.i - b.i).map(x => 'mine/' + x.m.id);
  }
  /** every card the trainer can serve with its due time: [id, due] (t2c not retired + old own-game cards still on their legacy date) */
  function liveCards() {
    const out = [];
    for (const [id, s] of Object.entries(PG('t2c'))) if ((s.lv || 0) < RETIRED && itemFor(id)) out.push([id, s.due]);
    if (MINE) for (const m of MINE.cards) { const id = 'mine/' + m.id; if (PG('t2c')[id]) continue; const s = legacyState(id); if (s) out.push([id, s.due]); }
    return out;
  }
  const minsFor = n => n > 0 ? Math.max(1, Math.round(n * 45 / 60)) : 0;
  /** the first day after today with cards due: {t: start of that day, n, mins} | null */
  function nextReview() {
    const e = endOfDay(), by = new Map();
    for (const [, due] of liveCards()) if (due > e) { const k = dayKey(due); by.set(k, (by.get(k) || 0) + 1); }
    if (!by.size) return null;
    const k = [...by.keys()].sort()[0], n = by.get(k);
    return { t: keyTime(k), n, mins: minsFor(n) };
  }
  /** today's session: answered so far (reviews and own-game positions count as rev, new puzzles as new) */
  function dayState() {
    const len = sessionLen(), d = today(), answered = (d.rev || 0) + (d.new || 0), left = Math.max(0, len - answered);
    return { len, answered, left, done: !left || (!PUZ && !dueCards().length && !newMineCards().length) };
  }
  /** what a session of n is made of: reviews first (most overdue), then own-game positions up to their share, then new puzzles */
  function mixCounts(n) {
    const due = dueCards().map(x => x.id).slice(0, PUZ ? Math.min(n, REVIEWS[sessionLen()]) : n);
    const own = Math.max(0, Math.round(n * OWN) - due.filter(id => srcOf(id) === 'mine').length);
    const fresh = newMineCards().slice(0, PUZ ? Math.min(own, n - due.length) : n - due.length);
    return { due, fresh, puz: PUZ ? n - due.length - fresh.length : 0 };
  }
  /** one stream: the own-game positions are spread evenly between the puzzles */
  function mixItems(n) {
    const m = mixCounts(n), next = streamNext();
    const own = shuffle([...m.due.filter(id => srcOf(id) === 'mine').map(id => ({ ...itemFor(id), how: 'review' })), ...m.fresh.map(id => ({ ...itemFor(id), how: 'review' }))]);
    const rest = m.due.filter(id => srcOf(id) === 'pz').map(id => ({ ...itemFor(id), how: 'review' }));
    for (let i = 0; i < m.puz; i++) { const it = next(); if (!it) break; rest.push({ ...it, how: 'newpz' }); }
    shuffle(rest);
    const out = [], total = own.length + rest.length;
    for (let i = 0, k = 0; i < total; i++) {
      const at = Math.floor((k + 0.5) * total / Math.max(1, own.length));
      if (k < own.length && (i >= at || !rest.length)) { out.push(own[k++]); } else out.push(rest.length ? rest.shift() : own[k++]);
    }
    return out;
  }

  /* ---------------------------------------------------------------- toast, sparkline */
  let toastTimer = 0;
  function toast(html, ms = 2600) {
    const t = $('#t2-toast'); t.innerHTML = html; t.classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), ms);
  }
  function spark(vals, w = 120, h = 32) {
    if (vals.length < 2) return '';
    const mn = Math.min(...vals), mx = Math.max(...vals), sp = Math.max(1, mx - mn);
    const pts = vals.map((v, i) => `${(i / (vals.length - 1) * w).toFixed(1)},${(h - 3 - (v - mn) / sp * (h - 6)).toFixed(1)}`).join(' ');
    return `<svg class="t2-spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><polyline points="${pts}"/></svg>`;
  }

  /* ================================================================ home */
  let screen = 'home';
  function show(which = 'home') {
    stopPlayer(); try { cg?.set({ drawable: { autoShapes: [] } }); } catch {}
    screen = 'home';
    $('#t2-home').hidden = false; $('#t2-player').hidden = true;
    renderHome();
    window.scrollTo({ top: 0 });
  }
  function refresh() { seenCache = null; loadMap = null; spreadMemo = ''; if (screen === 'home') renderHome(); }
  function renderHome() {
    const box = $('#t2-home');
    if (!PUZ && !MINE) { box.innerHTML = '<h2>Puzzles</h2><div class="card"><p class="muted">Puzzles arrive with the next update.</p></div>'; return; }
    const st = dayState(), m = mixCounts(st.done ? st.len : st.left);
    const own = m.fresh.length + m.due.filter(id => srcOf(id) === 'mine').length, back = m.due.length - m.due.filter(id => srcOf(id) === 'mine').length;
    const n = own + back + m.puz;
    const mix = [own && `${own} from your games`, back && `${back} you missed before`, m.puz && `${m.puz} new`].filter(Boolean).join(' · ');
    const trh = Object.entries(H.progress.trh || {}).sort(([a], [b]) => a.localeCompare(b)).slice(-30).map(([, v]) => v.r);
    const diff = trh.length > 1 ? trh[trh.length - 1] - trh[0] : 0, nr = nextReview();
    const wait = newMineCards().length;
    const again = nr ? `${plural(nr.n, 'puzzle')} ${nr.n === 1 ? 'comes' : 'come'} back ${whenText(nr.t + 1)}.` : 'Solved puzzles do not come back; missed ones do.';
    box.innerHTML = `<div class="t2-hhead"><div><h2>Puzzles</h2><p class="muted">Rated puzzles mixed with positions from your own games. The ones you miss come back.</p></div>
        <div class="t2-rating"><span class="small muted">Puzzle rating</span><b>${rating()}</b>${spark(trh)}${trh.length > 1 ? `<span class="small ${diff >= 0 ? 't2-good' : 't2-bad'}">${diff >= 0 ? '+' : ''}${diff}</span>` : ''}</div></div>
      ${st.done ? `<div class="card t2-banner done"><div><span class="eyebrow">Today · done ✓</span><h3>${plural(st.answered, 'puzzle')} today</h3><p class="small muted">${esc(again)}</p></div>
        <button class="btn" data-act="more">Do ${st.len} more</button></div>`
      : `<div class="card t2-banner"><div><span class="eyebrow">Today${st.answered ? ` · ${st.answered} of ${st.len} done` : ''}</span><h3>${plural(n, 'puzzle')}${st.answered ? ' left' : ''} · about ${minsFor(n)} min</h3><p class="small muted">${esc(mix)}</p></div>
        <button class="btn primary" data-act="daily">${st.answered ? 'Continue' : 'Start'}</button></div>`}
      <div class="pz-foot"><span class="small muted" id="pz-len">Puzzles a day</span><div class="seg" role="group" aria-labelledby="pz-len">${LENGTHS.map(x => `<button data-act="len" data-n="${x}" aria-pressed="${x === st.len}">${x}</button>`).join('')}</div>
        ${MINE ? `<span class="small muted">${wait ? `${plural(wait, 'position')} from your games waiting` : 'No new positions from your games waiting'}</span>` : ''}</div>`;
  }

  /* ================================================================ the player */
  let cg = null;
  const CANCEL = Symbol('cancel');
  const P = { gen: 0, chess: null, side: 'white', flipped: false, last: null, shapes: [], expect: null, cont: null, nav: null, back: null, mode: '', ctx: null, busy: false };
  function stopPlayer() { P.gen++; P.expect = null; P.cont = null; P.nav = null; P.busy = false; closeMenu(); }
  function begin(mode, back) {
    stopPlayer();
    const g = P.gen;
    Object.assign(P, { mode, back, shapes: [], last: null, ctx: null, flipped: false });
    $('#t2-home').hidden = true; $('#t2-player').hidden = false;
    screen = 'player';
    $('#t2-src').textContent = '';
    window.scrollTo({ top: 0 });
    lastAct = Date.now();
    return () => { if (g !== P.gen) throw CANCEL; };
  }
  async function run(fn) { try { await fn(); } catch (e) { if (e !== CANCEL) { console.error(e); fb(`<b>Something went wrong.</b> <span class="muted">${esc(e.message || e)}</span><div class="controls"><button class="btn" data-act="back">Back</button></div>`, 'wrong'); } } }
  function head(label, title, done = 0, total = 0, chip = '') {
    $('#t2-mode').textContent = label; $('#t2-title').textContent = title; $('#t2-src').textContent = chip || ''; $('#t2-src').hidden = !chip;
    $('#t2-bar').style.width = total ? Math.min(100, done / total * 100) + '%' : '0';
  }
  function fb(html, cls = '') { const f = $('#t2-fb'); f.className = 'card t2-fb ' + cls; f.innerHTML = html; }
  const orientation = () => P.flipped ? other(P.side) : P.side;
  function board(fen, side, { last = null } = {}) {
    P.chess = new Chess(fen); P.side = side || sideOf(fen);
    P.last = last ? (typeof last === 'string' ? [last.slice(0, 2), last.slice(2, 4)] : last) : null;
    P.shapes = []; draw();
  }
  const boardSized = () => { const el = $('#t2board'); return !!el && el.clientWidth > 0 && el.clientHeight > 0; };
  let boardRO = null;
  function watchBoard() {
    if (boardRO || typeof ResizeObserver === 'undefined') return;
    const el = $('#t2board'); if (!el) return;
    let was = boardSized();
    boardRO = new ResizeObserver(() => { const now = boardSized(); if (now && !was && P.chess && P.shapes.length) draw(); was = now; });
    boardRO.observe(el);
  }
  function draw() {
    if (!P.chess) return;
    watchBoard();
    const turn = P.chess.turn() === 'w' ? 'white' : 'black', can = !!P.expect && !P.busy;
    const opts = { fen: P.chess.fen(), orientation: orientation(), turnColor: turn, check: P.chess.in_check(), lastMove: P.last || undefined, coordinates: true, animation: { enabled: true, duration: 220 },
      movable: { free: false, color: can ? turn : undefined, dests: can ? toDests(P.chess) : new Map(), showDests: true, events: { after: onUserMove } },
      premovable: { enabled: false }, drawable: { enabled: true, autoShapes: boardSized() ? P.shapes : [] } };
    if (!cg) cg = H.Chessground($('#t2board'), opts); else cg.set(opts);
  }
  function playUci(u) {
    const mv = uciMove(P.chess, u); if (!mv) throw new Error('illegal move in data: ' + u + ' in ' + P.chess.fen());
    P.last = [mv.from, mv.to]; play(mv.captured ? 'capture' : 'move'); draw(); return mv;
  }
  function playSan(san) { const mv = P.chess.move(san, { sloppy: true }); if (!mv) return null; P.last = [mv.from, mv.to]; play(mv.captured ? 'capture' : 'move'); draw(); return mv; }
  function flash() { const b = $('#t2-shell'); b.classList.remove('t2-flash'); void b.offsetWidth; b.classList.add('t2-flash'); }
  const arrow = (u, brush = 'green') => ({ orig: u.slice(0, 2), dest: u.slice(2, 4), brush });

  /* action bar: mode buttons + Flip + More (keyboard: Space = next, H = hint, S = show, F = flip) */
  function actions(list = []) {
    const b = [...list, ['flip', 'Flip', 'F', false, 'narrow'], ['more', 'More', '', false, 'narrow']];
    $('#t2-actions').innerHTML = b.map(([id, lab, key, pri, cls]) => `<button class="btn${pri ? ' primary' : ''}${cls ? ' ' + cls : ''}" data-pa="${id}">${esc(lab)}${key ? `<kbd>${key}</kbd>` : ''}</button>`).join('');
  }
  function cont(label = 'Continue', extra = []) { return new Promise(resolve => { P.cont = resolve; actions([...extra, ['cont', label, 'Space', true]]); }); }
  function doCont(v) { const r = P.cont; if (r) { P.cont = null; r(v ?? 'cont'); } }
  function nav(label, canBack) { return new Promise(resolve => { P.nav = resolve; actions([...(canBack ? [['prev', '◀ Back', '←']] : []), ['next', label + ' ▶', 'Space', true]]); }); }
  function doNav(d) { const r = P.nav; if (r) { P.nav = null; r(d); } }
  /** ask one move. o: {judge(u, after, mv) -> 'sol'|'also'|'wrong', want (uci), onWrong(u, mv, st), arrowAfter (wrongs before the arrow)}
      resolves {v, u, mv, wrongs, hinted, shown, fast} after the accepted move has been played on the board */
  function askMove(o) {
    return new Promise(resolve => {
      const st = { wrongs: 0, hinted: false, shown: false, fast: false, t0: Date.now() };
      P.expect = { ...o, st, resolve };
      const btns = [];
      if (o.want) btns.push(['hint', 'Hint', 'H'], ['showmv', 'Show me', 'S']);
      actions(btns);
      draw();
    });
  }
  function onUserMove(orig, dest) {
    const e = P.expect;
    if (!e || P.busy) return draw();
    const t = new Chess(P.chess.fen());
    const promo = e.want && e.want.slice(0, 4) === orig + dest ? (e.want[4] || 'q') : 'q';
    const mv = t.move({ from: orig, to: dest, promotion: promo });
    if (!mv) return draw();
    const u = mvUci(mv);
    const v = e.judge ? e.judge(u, t, mv) : (sameMove(u, e.want) || t.in_checkmate() ? 'sol' : 'wrong');
    if (v === 'wrong') {
      e.st.wrongs++;
      if (e.st.wrongs === 1) { e.st.firstMs = Date.now() - e.st.t0; if (e.st.firstMs < 4000) e.st.fast = true; }
      play('wrong'); flash();
      if (e.want && e.st.wrongs >= (e.arrowAfter ?? 2)) { e.st.shown = true; P.shapes = [arrow(e.want)]; }
      e.onWrong?.(u, mv, e.st);
      return setTimeout(draw, 260);
    }
    P.expect = null;
    P.chess.move(mv); P.last = [mv.from, mv.to]; play(mv.captured ? 'capture' : 'move');
    P.shapes = []; draw();
    e.resolve({ v, u, mv, ...e.st });
  }
  function hint(full) {
    const e = P.expect; if (!e?.want) return;
    if (full) { e.st.shown = true; P.shapes = [arrow(e.want)]; fb(`<span class="eyebrow">The answer</span><p>Play the arrow move: <b class="t2-san">${esc(sanOf(P.chess.fen(), e.want))}</b>. It counts as a miss, so the card comes back.</p>`, 'wrong'); }
    else { e.st.hinted = true; P.shapes = [{ orig: e.want.slice(0, 2), brush: 'yellow' }]; toast('The circled piece moves.'); }
    draw();
  }

  /* ---- Show why: play the refutation of a wrong move, then return to the position */
  async function showWhy(it, u, fenBefore) {
    if (P.busy) return;
    let line = [];
    const t = new Chess(fenBefore), mv = uciMove(t, u); if (!mv) return;
    if (it.played && it.refute?.length && (it.played.replace(/[+#]/g, '') === mv.san.replace(/[+#]/g, ''))) line = [mv.san, ...it.refute];
    else if (H.engine) {
      fb('<span class="eyebrow">Show why</span><p class="small muted">Asking the computer for the best reply…</p>');
      try { const r = await H.engine.go(t.fen(), { movetime: 1000 }); if (r?.best && r.best !== '(none)') line = [mv.san, sanOf(t.fen(), r.best)]; } catch {}
    }
    if (!line.length) { toast('No refutation stored for this move. Try another move.'); return; }
    const e = P.expect; P.busy = true; draw();
    const saved = { fen: P.chess.fen(), last: P.last, shapes: P.shapes };
    const played = [];
    for (const san of line.slice(0, 6)) { await wait(650); if (!P.busy) return; const m = playSan(san); if (!m) break; played.push(m.san); }
    fb(`<span class="eyebrow" style="color:var(--blunder)">Why not ${esc(mv.san)}</span><p class="t2-san">${esc(played.join(' '))}</p><div class="controls"><button class="btn primary" data-pa="whyback">Back to the position</button></div>`, 'wrong');
    P.whyRestore = () => { P.busy = false; P.chess = new Chess(saved.fen); P.last = saved.last; P.shapes = saved.shapes; P.whyRestore = null; draw(); fb('<span class="eyebrow">Your move</span><p>Try again.</p>'); if (e) P.expect = e; };
  }

  /** find the move (puzzle or own-game position). Resolves {result, fast, also}. */
  async function solveCard(it, chk) {
    board(it.fen, it.side, { last: it.last });
    if (it.setup) {
      fb('<span class="eyebrow">Watch your opponent\'s move</span><p class="small muted">Then find the best reply.</p>'); actions([]);
      await wait(700); chk(); playUci(it.setup);
    }
    const R = { wrongs: 0, hinted: false, shown: false, fast: false, also: false };
    const side = it.side === 'white' ? 'White' : 'Black';
    let i = 0;
    while (i < it.sol.length) {
      const want = it.sol[i], lastStep = i >= it.sol.length - 1, first = i === 0, fenBefore = P.chess.fen();
      fb(first ? `<span class="eyebrow">${side} to move</span><p>${esc(it.prompt || 'Find the best move.')}</p>${it.sol.length > 1 ? `<p class="small muted">${Math.ceil(it.sol.length / 2)} moves to find; the replies are played for you.</p>` : ''}`
               : `<span class="eyebrow">✓ Keep going</span><p>Find the next move.</p>`, first ? '' : 'right');
      const r = await askMove({
        want, arrowAfter: 2,
        judge: (u, after) => {
          if (sameMove(u, want) || after.in_checkmate()) return 'sol';
          if (lastStep && (it.alt || []).some(a => sameMove(a, u))) return 'sol';
          if (first && it.ok.some(a => sameMove(a, u))) return 'also';
          return 'wrong';
        },
        onWrong: (u, mv, st) => {
          const canWhy = first && ((it.played && it.refute?.length) || H.engine);
          fb(`<span class="eyebrow" style="color:var(--blunder)">Not this one: <span class="t2-san">${esc(mv.san)}</span></span>
            <p class="small muted">${st.shown ? 'Play the arrow move to go on.' : 'One more try.'}</p>
            ${canWhy && !st.shown ? `<div class="controls"><button class="btn" data-why="${esc(u)}" data-fen="${esc(fenBefore)}">Show why</button></div>` : ''}`, 'wrong');
        },
      });
      chk();
      R.wrongs += r.wrongs; R.hinted ||= r.hinted; R.shown ||= r.shown; R.fast ||= r.fast; if (r.firstMs != null && R.firstMs == null) R.firstMs = r.firstMs;
      if (r.v === 'also') { R.also = true; break; }
      i++;
      if (i < it.sol.length && !P.chess.in_checkmate()) { await wait(450); chk(); playUci(it.sol[i]); i++; }
      if (P.chess.in_checkmate()) break;
    }
    const result = R.wrongs || R.shown ? 'wrong' : R.hinted ? 'hint' : 'ok';
    return { result, fast: R.fast, firstMs: R.firstMs, also: R.also };
  }
  /** the answer: the full solution as a list of moves (for "Play through the solution" and study) */
  function solutionLine(it) {
    const t = new Chess(it.fen), out = [];
    const push = u => { const m = uciMove(t, u); if (m) out.push({ fen: out.length ? out[out.length - 1].after : it.fen, san: m.san, u, after: t.fen() }); return m; };
    if (it.setup) push(it.setup);
    for (const u of it.sol) if (!push(u)) break;
    return out;
  }
  /** step through an item's solution (Next/Back); used after an answer and from "missed" lists */
  async function stepThrough(it, chk, { intro = '' } = {}) {
    const line = solutionLine(it);
    board(it.fen, it.side, { last: it.setup ? null : it.last });
    const fens = [P.chess.fen()], lasts = [P.last];
    let i = 0;
    const showAt = () => {
      if (i === 0) fb(`<span class="eyebrow">The solution</span>${intro}<p class="small muted">Step through with Next.</p>`);
      else fb(`<span class="eyebrow">Solution · move ${i} of ${line.length}</span><div class="t2-mv"><b class="t2-san">${esc(line.slice(0, i).map(x => x.san).join(' '))}</b></div>${i === line.length && it.why ? `<p>${rich(it.why)}</p>` : ''}`, i === line.length ? 'right' : '');
    };
    showAt();
    while (true) {
      const a = await nav(i < line.length ? 'Next' : 'Done', i > 0); chk();
      if (a === 'prev') { if (i > 0) { i--; P.chess = new Chess(fens[i]); P.last = lasts[i]; fens.length = lasts.length = i + 1; draw(); showAt(); } continue; }
      if (i >= line.length) break;
      playUci(line[i].u); i++; fens.push(P.chess.fen()); lasts.push(P.last); showAt();
    }
  }
  function studyItem(id) {
    const it = itemFor(id); if (!it) return;
    run(async () => { const chk = begin('study', show); head('Study', it.title, 0, 0, it.chip); await stepThrough(it, chk); show(); });
  }

  /* ---- More menu */
  function openMenu() {
    const m = $('#t2-menu');
    if (!m.hidden) return closeMenu();
    const items = [];
    items.push(['analyse', 'Analyse on Lichess']);
    if (H.sfx && 'on' in H.sfx) items.push(['sound', `Sound: ${H.sfx.on ? 'on' : 'off'}`]);
    items.push(['report', 'Report a problem (copies id + position)']);
    m.innerHTML = items.map(([id, t]) => `<button role="menuitem" data-menu="${id}">${esc(t)}</button>`).join('');
    m.hidden = false; m.querySelector('button')?.focus();
  }
  function closeMenu() { const m = ROOT && $('#t2-menu'); if (m) m.hidden = true; }
  function menuAction(id) {
    closeMenu();
    const fen = P.chess?.fen() || '';
    if (id === 'analyse') window.open('https://lichess.org/analysis/' + fen.replace(/ /g, '_'), '_blank', 'noopener');
    if (id === 'sound') { H.sfx.on = !H.sfx.on; H.store.set('sound', H.sfx.on); }
    if (id === 'report') {
      const txt = `Puzzle problem · item ${P.ctx?.key || '-'} · mode ${P.mode} · FEN ${fen}`;
      (navigator.clipboard?.writeText(txt) || Promise.reject()).then(() => toast('Copied. Paste it to Claude with what looks wrong.'), () => toast(esc(txt), 8000));
    }
  }

  /* ================================================================ sessions */
  /** keeps the schedule on the result (for the timing note) and counts what moved for the end summary */
  function tally(res, sc, S) {
    res.sched = sc;
    const m = S.mv || (S.mv = { up: 0, back: 0, gone: 0 });
    if (sc.what === 'up') m.up++; else if (sc.what === 'retired') m.gone++; else if (sc.result === 'wrong') m.back++;
  }
  /** end of a session: what moved + when the next review is */
  function endNotes(mv) {
    const m = mv || {}, parts = [m.up ? `${plural(m.up, 'puzzle')} up a box` : '', m.back ? `${m.back} back to tomorrow` : '', m.gone ? `${m.gone} learned for good` : ''].filter(Boolean);
    const nx = nextReview();
    let line = '';
    if (nx) { const e = endOfDay(); line = `Next to come back: ${nx.t < e + DAY ? 'tomorrow (' + dateShort(nx.t, true) + ')' : dateShort(nx.t, true)} · ${plural(nx.n, 'puzzle')}`; }
    else line = 'Nothing comes back yet.';
    return `${parts.length ? `<p>${parts.join(' · ')}</p>` : ''}<p class="small muted">${line}</p>`;
  }
  /** it.how: 'review' (scheduled card or a new own-game position) | 'newpz' (stream puzzle: rating + solved/card) */
  function recordResult(it, res, S) {
    const nw = it.how === 'newpz';
    if (nw) S.rd += ratePuzzle(it.rating, res.result === 'ok');
    tally(res, srsAnswerFull(it.key, res.result, { fast: res.fast, noRev: nw }), S);
    if (nw) dayAdd({ new: 1 });
  }
  function resultHtml(it, res, S) {
    const right = res.result !== 'wrong';
    const top = res.also ? '<span class="eyebrow">✓ That works too</span>'
      : right ? `<span class="eyebrow">✓ ${res.result === 'hint' ? 'Right, with a hint' : 'Right'}</span>`
      : '<span class="eyebrow" style="color:var(--blunder)">Missed</span>';
    let note = '';
    const sn = schedNote(res.sched);
    if (it.again) note = '';
    else if (sn) note = `<p class="small t2-sched${right ? '' : ' bad'}">${esc(sn)}${!right ? ' · and once more at the end of this session' : ''}</p>`;
    if (right && it.repeat) note = '<p class="small muted">You have seen all of these: this one was repeated.</p>';
    let nudge = '';
    if (!right && res.fast && !S.nudged && MINE?.stats?.clock) { S.nudged = true; nudge = `<div class="t2-nudge"><b>Slow down.</b> That took ${plural(Math.max(1, Math.round((res.firstMs || 2000) / 1000)), 'second')}. In your games ${pct(MINE.stats.clock.fastShare)} of your mistakes are played in under 5 seconds.</div>`; }
    return `${top}${it.why ? `<p>${rich(it.why)}</p>` : ''}${note}${nudge}${it.url ? `<div class="controls"><a class="btn" href="${esc(it.url)}" target="_blank" rel="noopener">Open the game on ${it.url.includes('lichess.org') ? 'Lichess' : 'chess.com'}</a></div>` : ''}`;
  }
  /** the mixed session: every answer is saved at once, so you can stop at any point; missed ones are asked once more at the end */
  function startSession(n) {
    run(async () => {
      const chk = begin('puzzles', show);
      while (true) {
        const items = mixItems(n), total = items.length, S = { asked: 0, ok: 0, wrong: [], mv: { up: 0, back: 0, gone: 0 }, rd: 0, nudged: false }, again = [];
        if (!total) { fb('<p>Nothing to practise right now. New positions arrive after your next games.</p>'); await cont('Back'); return show(); }
        while (true) {
          chk();
          const it = items.shift() || again.shift(); if (!it) break;
          P.ctx = it;
          head(it.again ? 'Once more' : `Puzzle ${S.asked + 1} of ${total}`, it.title, S.asked, total, it.chip);
          $('#t2-src').classList.toggle('own', !!it.own);
          const res = await solveCard(it, chk); chk();
          if (!it.again) {
            recordResult(it, res, S);
            S.asked++; if (res.result !== 'wrong') S.ok++; else { S.wrong.push(it); again.push({ ...it, again: true }); }
            changed();
          }
          if (res.result !== 'wrong') play('right');
          let v;
          do {
            fb(resultHtml(it, res, S), res.result === 'wrong' ? 'wrong' : 'right');
            v = await cont('Next', [['cont:sol', 'Solution']]); chk();
            if (v === 'sol') await stepThrough(it, chk, { intro: it.why ? `<p>${rich(it.why)}</p>` : '' });
          } while (v === 'sol');
        }
        head('Puzzles', 'Session complete', 1, 1); $('#t2-src').classList.remove('own');
        play('done');
        const acc = S.ok / S.asked;
        if (acc >= 0.8 && S.asked >= 5) { try { H.confetti?.(); } catch {} }
        const st = dayState();
        fb(`<span class="eyebrow">${st.done ? 'Done for today ✓' : 'Session finished'}</span><h3>${S.ok} of ${S.asked} right</h3>
          ${S.rd ? `<p>Puzzle rating ${Math.round(S.rd) > 0 ? '+' : ''}${Math.round(S.rd)} → <b>${rating()}</b></p>` : ''}
          ${endNotes(S.mv)}
          ${S.wrong.length ? `<p class="small muted">Missed (tap to study):</p><div class="t2-list">${S.wrong.map(w => `<button class="t2-drow" data-act="study" data-id="${esc(w.key)}"><b>${esc(w.chip)}</b></button>`).join('')}</div>` : ''}`, 'right');
        const more = st.done ? sessionLen() : st.left;
        if (await cont('Done', [['cont:more', `Do ${more} more`]]) !== 'more') return show();
        chk(); n = more;
      }
    });
  }
  function streamNext() {
    const env = liveEnv();
    return () => {
      if (!PUZ) return null;
      const r = pickPuzzle(env); if (!r) return null;
      env.served.add(r.p.id); env.last = r.gi;
      if (r.repeat) env.reused?.(r.p.id);
      const it = itemFor('pz/' + r.p.id); if (it) it.repeat = r.repeat;
      return it;
    };
  }

  /* ================================================================ events */
  function onClick(e) {
    const t = e.target;
    const pa = t.closest('[data-pa]');
    if (pa) {
      const [a, v] = pa.dataset.pa.split(':');
      if (a === 'hint') hint(false);
      if (a === 'showmv') hint(true);
      if (a === 'cont') doCont(v);
      if (a === 'prev') doNav('prev');
      if (a === 'next') doNav('next');
      if (a === 'whyback') P.whyRestore?.();
      if (a === 'flip') { P.flipped = !P.flipped; draw(); }
      if (a === 'more') openMenu();
      return;
    }
    const wy = t.closest('[data-why]'); if (wy && P.ctx) return showWhy(P.ctx, wy.dataset.why, wy.dataset.fen);
    const mi = t.closest('[data-menu]'); if (mi) return menuAction(mi.dataset.menu);
    if (!t.closest('#t2-menu')) closeMenu();
    const b = t.closest('[data-act]'); if (!b) return;
    switch (b.dataset.act) {
      case 'back': return P.back ? P.back() : show();
      case 'daily': return startSession(dayState().left || sessionLen());
      case 'more': return startSession(sessionLen());
      case 'study': return studyItem(b.dataset.id);
      case 'len': put('pzs', 'len', { v: +b.dataset.n }); spreadMemo = ''; changed(); return renderHome();
    }
  }
  function onKey(e) {
    if (!ROOT || ROOT.offsetParent === null || $('#t2-player').hidden) return;
    if (e.target.closest?.('input, textarea, select') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') return closeMenu();
    if (e.key === ' ' || e.key === 'Enter') {
      if (e.target.closest?.('button') && e.key === 'Enter') return;
      if (P.cont) { e.preventDefault(); return doCont(); }
      if (P.nav) { e.preventDefault(); return doNav('next'); }
      return;
    }
    if (e.key === 'ArrowRight' && P.nav) { e.preventDefault(); return doNav('next'); }
    if (e.key === 'ArrowLeft' && P.nav) { e.preventDefault(); return doNav('prev'); }
    const k = e.key.toLowerCase();
    if (k === 'h' && P.expect) return hint(false);
    if (k === 's' && P.expect) return hint(true);
    if (k === 'f') { P.flipped = !P.flipped; return draw(); }
  }

  /* ================================================================ init + API */
  function init({ root, data = {}, hooks = {} }) {
    ROOT = root;
    Object.assign(H, Object.fromEntries(Object.entries(hooks).filter(([, v]) => v != null)));
    if (!H.Chessground || !H.record || !H.progress) throw new Error('PZ.init needs hooks.Chessground, hooks.record and hooks.progress');
    for (const k of KINDS) H.progress[k] ||= {};
    PUZ = prepPuzzles(data.puzzles);
    MINE = prepMine(data.mine);
    seenCache = null; loadMap = null;
    if (!ROOT.dataset.t2) {
      ROOT.dataset.t2 = '1';
      ROOT.addEventListener('click', onClick);
      document.addEventListener('keydown', onKey);
    }
    show();
    return api;
  }
  const api = {
    init, show, refresh, now, KINDS, dayState, nextReview, intervalText, rating, GLOSSARY: GLOSSARY.map(([id, t, d]) => [id, t, d]),
    puzzles: () => PUZ, mine: () => MINE, groupAccuracy, groupWeights,
    srs: { get: cardGet, answer: srsAnswer, last: () => lastSched, note: schedNote, isDue, dueCards, seen: () => seenSet(), IV, RETIRED },
    test: { simulate, mixCounts, mixItems, itemFor, newMineCards, ratePuzzle, setLen: v => put('pzs', 'len', { v }), move: u => onUserMove(u.slice(0, 2), u.slice(2, 4)),
            state: () => ({ mode: P.mode, item: P.ctx, expect: P.expect && { want: P.expect.want }, cont: !!P.cont, nav: !!P.nav, fen: P.chess?.fen() }) },
  };
  return api;
})();

/* o4road.js — the "road" of an opening course (o4 rebuild, road/PLAN.md). PURE functions, no DOM, no globals read.
   Works in the browser (global O4Road) and in node (module.exports). The lead wires it into o2core.js.

   ROAD ORDER (roadOrder)
     Trainable lines only (l.idea lines are never on the road). A BRANCH = a root line (no parent, parent missing; idea parents are
     skipped upwards like effParent in o2core) + all its descendants. Branches: most common first = importance of the root
     (c.imp if present, else l.reach), tie -> chapter order (c.orderIdx, else position in c.lines). Inside a branch: depth-first
     tree order (root, child 1 and its subtree, child 2 ...), siblings by the same importance rule. Every trainable line exactly once.

   OWN MOVES of a line N (ownCards) = the cards of N (l.mine) that N itself taught when it was learned, i.e. l.mine minus the cards of
     - every ancestor of N (the moves it shares with its parent chain), and
     - every other trainable line that was learned BEFORE N (learn time strictly earlier; if N is not learned yet: every learned line), and
     - every line before N on the road that is not learned yet (so an unlearned stop shows the moves it will really teach).
     This matches startLearn's "fresh" set (moves with no card state yet) in the strict road order, and stays sensible if a line was
     learned out of order: a move learned earlier elsewhere never blocks N.

   PASSED (the one unlock rule). Line N is passed when it is learned AND
     (a) it has a sticky pass mark (learn record field p, or io.passRec(id)), or
     (b) it has no own cards with a card state, or
     (c) every own card with a card state satisfies  cardRight(st, learnDay):
             st.n > 0                    (it has been answered in a scored review; srsLearn writes n:0)
         AND st.r >= 1                   (its LAST scored answer was 'ok' = first try, no hint; srsAnswer sets r=0 on 'hint'/'wrong',
                                           r is untouched by practice and by srsLearn writes it as missing = 0)
         AND dayKey(answerTime(st)) > learnDay   (that answer happened on a later LOCAL calendar day than the day N was learned)
       answerTime(st) = st.a if present, else st.t.  learnDay = dayKey(rec.at if present, else rec.t) of N's learn record.
     Own cards with no state at all (should not happen; sync glitch) are ignored so they can never lock the road for ever.
     (c) is checked over the CURRENT card states: cards answered right on different later days all count (A right on Fri, B wrong on
     Fri and right on Sat -> passed on Sat). Passing is STICKY: the lead writes the mark the moment lineJustPassed() says so; a later
     miss then does not lock the next stop again.

   WHY a / at: app.html record() stamps t = Date.now() on EVERY write, and spreadLapses()/practice 'pwrong' rewrite cards ({...s, due})
     which re-stamps t without a new answer, and putting the pass mark into o2l re-stamps the learn record's t. So the lead should:
       srsAnswer (scored, non-practice):  put('o2c', key, { lv, due, n, w, s, r, b, a: t })      // a = time of the answer (O2 now())
       learn finished:                    put('o2l', key, { done: 1, at: old?.at ?? now() })     // at = first learn time, kept on relearn
       pass:                              put('o2l', key, { ...old, p: dayKey(now) })            // sticky mark
     Without a/at the module falls back to t (fine in real use except the rare re-stamp cases above).

   UNLOCK: stop 0 is open. Stop i>0 opens when stop i-1 is passed. Only the FIRST not-learned stop can be 'open' (strict order, no
     skipping); every later not-learned stop is 'locked'; learned stops are 'done' even if out of order.

   io (what the lead passes in, all per course c):
     io.card(cardId)    -> card state {lv,due,n,w,s,r,b,t,a?} or null        e.g. id => srsGet(c, id)
     io.learned(lineId) -> learn record {done,at?,t,p?} or null              e.g. id => H.progress.o2l[ckey(c, id)] || null
     io.passRec(lineId) -> optional separate pass record (e.g. kind 'o4p')   e.g. id => H.progress.o4p?.[ckey(c, id)] || null
   now: ms (use O2's now() so time travel works).
*/
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.O4Road = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const DAY = 86400000;
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  /* ---------------------------------------------------------------- dates (local time, same as o2core dayKey/endOfDay) */
  const pad = n => String(n).padStart(2, '0');
  const dayKey = t => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const startOfDay = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const endOfDay = t => { const d = new Date(t); d.setHours(24, 0, 0, 0); return d.getTime(); };
  /** calendar days from now's day to t's day (DST-safe) */
  const dayDiff = (t, now) => Math.round((startOfDay(t) - startOfDay(now)) / DAY);
  /** "Fri 18 Dec" (same as o2core dayText) */
  const dayText = t => { const d = new Date(t); return `${WD[d.getDay()]} ${d.getDate()} ${MO[d.getMonth()]}`; };

  /* ---------------------------------------------------------------- order */
  const isTrainable = l => !!l && !l.idea;
  const lineMap = c => c.lineById || new Map(c.lines.map(l => [l.id, l]));
  /** nearest trainable ancestor (skips idea lines, stops on missing parents and cycles) */
  function effParent(c, l) {
    const by = lineMap(c), seen = new Set([l.id]);
    let p = l.parent ? by.get(l.parent) : null;
    while (p && p.idea) { if (seen.has(p.id)) return null; seen.add(p.id); p = p.parent ? by.get(p.parent) : null; }
    return p && !seen.has(p.id) ? p : null;
  }
  const impOf = (c, l) => { const v = c.imp && c.imp.get ? c.imp.get(l.id) : undefined; return v != null ? v : (l.reach || 0); };
  function ordOf(c) {
    if (c.orderIdx) return id => c.orderIdx.has(id) ? c.orderIdx.get(id) : 1e6 + c.lines.findIndex(l => l.id === id);
    const order = (c.chapters || []).flatMap(ch => ch.lines || []), m = new Map(order.map((id, i) => [id, i]));
    return id => m.has(id) ? m.get(id) : 1e6 + c.lines.findIndex(l => l.id === id);
  }

  /** builds (and caches on c._o4, keyed by c.imp) the road: {ids, idx, branchOf, depth, branches, own0} */
  function road(c) {
    const memo = c._o4;
    if (memo && memo.imp === c.imp && memo.n === c.lines.length) return memo;
    const ord = ordOf(c), real = c.lines.filter(isTrainable);
    const cmp = (a, b) => (impOf(c, b) - impOf(c, a)) || (ord(a.id) - ord(b.id));
    const kids = new Map(), roots = [];
    for (const l of real) {
      const p = effParent(c, l);
      if (p) { if (!kids.has(p.id)) kids.set(p.id, []); kids.get(p.id).push(l); } else roots.push(l);
    }
    const ids = [], branchOf = new Map(), depth = new Map(), branches = [], seen = new Set();
    const walk = (l, b, d) => {
      if (seen.has(l.id)) return;
      seen.add(l.id); ids.push(l.id); branchOf.set(l.id, b); depth.set(l.id, d);
      (kids.get(l.id) || []).slice().sort(cmp).forEach(k => walk(k, b, d + 1));
    };
    for (const r of roots.slice().sort(cmp)) {
      const from = ids.length;
      walk(r, r.id, 0);
      branches.push({ id: r.id, title: r.title, chapter: chapterTitle(c, r), from, to: ids.length });
    }
    // safety net (a parent cycle among trainable lines): append what was not reached, each as its own branch
    for (const l of real.slice().sort(cmp)) if (!seen.has(l.id)) {
      const from = ids.length; walk(l, l.id, 0);
      branches.push({ id: l.id, title: l.title, chapter: chapterTitle(c, l), from, to: ids.length });
    }
    const out = { imp: c.imp, n: c.lines.length, ids, idx: new Map(ids.map((id, i) => [id, i])), branchOf, depth, branches };
    Object.defineProperty(c, '_o4', { value: out, writable: true, configurable: true, enumerable: false });
    return out;
  }
  function chapterTitle(c, l) {
    const ch = c.chOf ? c.chOf.get(l.id) : (c.chapters || []).find(x => (x.lines || []).includes(l.id));
    return ch ? ch.title : '';
  }
  /** trainable line ids in road order */
  const roadOrder = c => road(c).ids.slice();
  /** [{id, title, chapter, from, to}] stop index ranges [from, to) */
  const roadBranches = c => road(c).branches.map(b => ({ ...b }));

  /* ---------------------------------------------------------------- learn / pass */
  const cardsOf = (c, l) => (l.mine || []).map(s => s.id);
  const learnRec = (io, id) => (io && io.learned ? io.learned(id) : null) || null;
  const learnTime = rec => rec ? (rec.at != null ? rec.at : rec.t != null ? rec.t : 0) : null;
  const isLearned = (io, id) => !!learnRec(io, id);
  const answerTime = st => st ? (st.a != null ? st.a : st.t != null ? st.t : 0) : 0;
  /** a card is right for the pass rule: last scored answer first-try right, on a later local day than learnDay */
  const cardRight = (st, learnDay) => !!st && (st.n || 0) > 0 && (st.r || 0) >= 1 && dayKey(answerTime(st)) > learnDay;
  const isAncestor = (c, a, l) => { for (let p = effParent(c, l), k = 0; p && k < 999; p = effParent(c, p), k++) if (p.id === a.id) return true; return false; };

  /** the cards line l teaches itself (see the header) */
  function ownCards(c, l, io) {
    const R = road(c), by = lineMap(c), me = learnRec(io, l.id), myT = learnTime(me), myI = R.idx.has(l.id) ? R.idx.get(l.id) : Infinity;
    const taken = new Set();
    for (const o of c.lines) {
      if (!isTrainable(o) || o.id === l.id) continue;
      let before = isAncestor(c, o, l);
      if (!before) {
        const r = learnRec(io, o.id);
        const oi = R.idx.has(o.id) ? R.idx.get(o.id) : Infinity;
        if (r) before = !me || learnTime(r) < myT || (learnTime(r) === myT && oi < myI);   // same time: road order decides
        else before = !me && oi < myI;
      }
      if (before) cardsOf(c, o).forEach(id => taken.add(id));
    }
    return [...new Set(cardsOf(c, l))].filter(id => !taken.has(id) && (!c.cardById || c.cardById.has(id)));
  }
  /** pass check without the sticky mark (over current card states) */
  function passNow(c, l, io) {
    const rec = learnRec(io, l.id);
    if (!rec) return false;
    const ld = dayKey(learnTime(rec));
    return ownCards(c, l, io).every(id => { const st = io.card(id); return !st || cardRight(st, ld); });
  }
  const stickyPassed = (io, id) => { const r = learnRec(io, id); return !!(r && r.p) || !!(io && io.passRec && io.passRec(id)); };
  /** passed = learned and (sticky mark or passNow) */
  const linePassed = (c, l, io) => isLearned(io, l.id) && (stickyPassed(io, l.id) || passNow(c, l, io));
  /** call after each scored review answer (and on load/sync for every learned line): true -> write the sticky mark now */
  const lineJustPassed = (c, l, io, now) => !!l && isTrainable(l) && isLearned(io, l.id) && !stickyPassed(io, l.id) && passNow(c, l, io);
  /** the record value to store: put('o2l', ckey, { ...old, ...passMark(now) })  (or put('o4p', ckey, passMark(now))) */
  const passMark = now => ({ p: dayKey(now) });
  /** every learned, not yet marked line that passes now (for a sweep after load/sync) */
  const linesToMark = (c, io) => road(c).ids.map(id => lineMap(c).get(id)).filter(l => isLearned(io, l.id) && !stickyPassed(io, l.id) && passNow(c, l, io));

  /** when line l's pending own moves come up next: {at (ms) | null, wrong (bool), pending (number)} */
  function pendingInfo(c, l, io, now) {
    const rec = learnRec(io, l.id), ld = rec ? dayKey(learnTime(rec)) : '';
    let at = null, wrong = false, pending = 0;
    for (const id of ownCards(c, l, io)) {
      const st = io.card(id);
      if (!st || cardRight(st, ld)) continue;
      pending++;
      if ((st.n || 0) > 0 && (st.r || 0) === 0) wrong = true;
      if (st.due != null && (at == null || st.due < at)) at = st.due;
    }
    if (at != null) {
      if (rec) at = Math.max(at, endOfDay(learnTime(rec)));   // a review on the learn day never counts
      at = Math.max(at, now);
    }
    return { at, wrong, pending };
  }
  /** "today's review", "tomorrow's review (Fri 18 Dec)", "its review on Sat 19 Dec" pieces */
  function whenPhrase(at, now) {
    if (at == null) return { rel: 'its next review', date: '' };
    const d = dayDiff(at, now);
    if (d <= 0) return { rel: "today's review", date: dayText(at), d };
    if (d === 1) return { rel: "tomorrow's review", date: dayText(at), d };
    return { rel: 'its review', date: dayText(at), d };
  }

  /* ---------------------------------------------------------------- model */
  function countDue(c, l, io, now) {
    const e = endOfDay(now);
    return cardsOf(c, l).filter(id => { const st = io.card(id); return st && st.due != null && st.due <= e; }).length;
  }
  function nextReviewOf(c, l, io) {
    let m = null;
    for (const id of cardsOf(c, l)) { const st = io.card(id); if (st && st.due != null && (m == null || st.due < m)) m = st.due; }
    return m;
  }
  /** reason text for a locked stop whose previous stop (num pn) is learned but not passed */
  function lockedText(pn, p) {
    const w = p.w;
    if (p.wrong) return `Opens when you get #${pn} right in its next review${w.date ? ` (${w.date})` : ''}`;
    if (w.d != null && w.d >= 2) return `Opens when #${pn} is right in its review on ${w.date}`;
    return `Opens when #${pn} is right in ${w.rel}${w.date ? ` (${w.date})` : ''}`;
  }
  function doneText(nextNum, p) {
    const w = p.w, tail = nextNum ? ` to open #${nextNum}` : '';
    if (p.wrong) return `Get it right in its next review${w.date ? ` (${w.date})` : ''}${tail}`;
    if (w.d == null) return `Get it right in its next review${tail}`;
    const when = w.d <= 0 ? 'today' : w.d === 1 ? 'tomorrow' : `on ${w.date}`;
    return `Review it ${when}${w.d <= 1 ? ` (${w.date})` : ''}${tail}`;
  }

  /** state of every stop: [{i, lineId, state, passed, ...}] (the core of roadModel) */
  function stopStates(c, io, now) {
    const R = road(c), by = lineMap(c), n = R.ids.length;
    const learned = R.ids.map(id => isLearned(io, id));
    const passed = R.ids.map((id, i) => learned[i] && linePassed(c, by.get(id), io));
    const first = learned.indexOf(false);
    const pend = new Map(), pendOf = i => { if (!pend.has(i)) { const p = pendingInfo(c, by.get(R.ids[i]), io, now); p.w = whenPhrase(p.at, now); pend.set(i, p); } return pend.get(i); };
    const out = [];
    for (let i = 0; i < n; i++) {
      const id = R.ids[i], l = by.get(id);
      let state, reason = '', opensOn = null;
      if (learned[i]) {
        state = 'done';
        if (!passed[i]) { const p = pendOf(i); reason = doneText(i + 1 < n ? i + 2 : null, p); }
      } else if (i === first && (i === 0 || passed[i - 1])) {
        state = 'open'; opensOn = now;
      } else {
        state = 'locked';
        if (i === first) {             // the previous stop is learned but not passed yet
          const p = pendOf(i - 1);
          reason = lockedText(i, p); opensOn = p.at;
        } else {                       // waits for the nearest earlier stop that is not learned yet (normally the one right before)
          let j = i - 1; while (j > first && learned[j]) j--;
          reason = `Opens after #${j + 1}`;
        }
      }
      out.push({ i, num: i + 1, lineId: id, state, passed: passed[i], reason, opensOn });
    }
    return out;
  }
  /** one stop's state ({state, passed, reason, opensOn, ...}) or null when the line is not on the road */
  function stopState(c, l, io, now) {
    const i = road(c).idx.get(l.id);
    return i == null ? null : stopStates(c, io, now)[i];
  }

  /** the full model the road UI renders (road/PLAN.md contract) */
  function roadModel(c, io, now) {
    const R = road(c), by = lineMap(c), ss = stopStates(c, io, now);
    const stops = ss.map(s => {
      const l = by.get(s.lineId), rec = learnRec(io, l.id);
      return {
        i: s.i, num: s.num, lineId: l.id, title: l.title, branchId: R.branchOf.get(l.id), depth: R.depth.get(l.id),
        kind: l.kind || 'main', state: s.state, passed: s.passed,
        learnedAt: rec ? learnTime(rec) : null, nextReview: s.state === 'done' ? nextReviewOf(c, l, io) : null,
        due: s.state === 'done' ? countDue(c, l, io, now) : 0,
        reason: s.reason, opensOn: s.opensOn,
        moves: ownCards(c, l, io).length,          // extra: own moves this stop teaches ("you will learn N moves")
      };
    });
    const open = stops.find(s => s.state === 'open'), next = stops.find(s => s.state !== 'done');
    return {
      courseId: c.id, title: c.title, side: c.side,
      total: stops.length, doneCount: stops.filter(s => s.state === 'done').length,
      current: open ? open.i : null,
      next: next ? next.i : null,                  // extra: first not-learned stop (open or locked), null when all are learned
      branches: R.branches.map(b => ({ ...b })),
      stops,
    };
  }
  /** the line to learn next (open stop) or null */
  const roadNext = (c, io, now) => { const s = stopStates(c, io, now).find(x => x.state === 'open'); return s ? lineMap(c).get(s.lineId) : null; };

  return {
    roadOrder, roadBranches, ownCards, cardRight, passNow, linePassed, lineJustPassed, passMark, linesToMark,
    stopState, stopStates, roadModel, roadNext, effParent,
    _: { dayKey, dayText, startOfDay, endOfDay, dayDiff, answerTime, learnTime, road },
  };
});

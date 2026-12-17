/* ============================================================================================
   O4 road UI: pure render functions for the Duolingo-style "road" (one per opening).
   Spec: road/PLAN.md ("Contract between R1 and R2"). No data logic here: every function takes the
   roadModel(c) object(s) and returns an HTML string. Plain script, no imports; exposes window.O4RoadUI
   (and module.exports under Node, for tests).

   Clicks use the same data-act conventions as o2core.js (a delegated listener on the root reads them):
     data-act="course"       data-c            open the course page (home card header)
     data-act="learn"        data-c data-l     learn the open stop (the only primary button on the road)
     data-act="review-line"  data-c data-l     review the due moves of a learned stop
     data-act="study"        data-c data-l     read a line (learned stops, "Know the idea" lines)
     data-act="road-here"    data-c            scroll to the "you are here" stop (element id O4RoadUI.HERE_ID)
   Finished branches are <details class="o4-bdone" data-branch="<id>"> (native expand, no JS needed).

   Optional model fields used when present (beyond PLAN.md): stop.moves (number of your moves in the line),
   model.sub (short subtitle on the home card). Everything else comes from the contract.
   ============================================================================================ */
(function (root) {
  'use strict';
  const HERE_ID = 'o4-here';
  const DAY = 864e5;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const KIND = { main: 'Main line', side: 'Side line', punish: 'Punish a mistake' };

  /* ---- dates (local time) */
  const dayStart = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const dateText = t => new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  /** "today", "tomorrow", "Fri 18 Dec" */
  function dayWord(t, now) {
    const d = Math.round((dayStart(t) - dayStart(now)) / DAY);
    if (d <= 0) return 'today';
    if (d === 1) return 'tomorrow';
    return dateText(t);
  }

  /* ---- icons (inline SVG, inherit currentColor) */
  const ICON = {
    check: '<svg class="o4-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    lock: '<svg class="o4-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2" fill="currentColor"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" fill="none" stroke="currentColor" stroke-width="2.4"/></svg>',
    clock: '<svg class="o4-ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M12 7.5V12l3 2" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
    flag: '<svg class="o4-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 21V4M6 4h11l-2.5 4L17 12H6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/></svg>',
    chev: '<svg class="o4-ic o4-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  };

  /* ---- model helpers (read-only views of the contract) */
  const stopsOf = m => Array.isArray(m?.stops) ? m.stops : [];
  /** the stop the learner is at: the open one, else the first stop not done (locked, waiting), else null (road finished) */
  function hereStop(m) {
    const st = stopsOf(m);
    if (m && m.current != null && st[m.current]) return st[m.current];
    return st.find(s => s.state === 'open') || st.find(s => s.state !== 'done') || null;
  }
  /** the stop whose review opens `s` (the done, not-yet-passed stop just before it), if any */
  const waitingOn = (m, s) => { const p = s && stopsOf(m)[s.i - 1]; return p && p.state === 'done' && !p.passed ? p : null; };
  const dueTotal = m => stopsOf(m).reduce((a, s) => a + (s.state === 'done' ? (s.due || 0) : 0), 0);
  const doneOf = m => m.doneCount ?? stopsOf(m).filter(s => s.state === 'done').length;
  const totalOf = m => m.total ?? stopsOf(m).length;
  /** "↳" in front of a line that branches off the stop above (depth inside the branch tree) */
  const sub = s => (s.depth || 0) > 0 ? '<span class="o4-sub" aria-hidden="true">↳</span>' : '';
  const ids = (m, s) => `data-c="${esc(m.courseId)}" data-l="${esc(s.lineId)}"`;
  const sideChip = side => `<span class="side-chip ${side === 'white' ? 'white' : 'black'}">${side === 'white' ? 'White' : 'Black'}</span>`;
  const bar = (done, total, label) => `<div class="o4-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${done}" aria-label="${esc(label)}"><i style="width:${total ? (done / total * 100).toFixed(1) : 0}%"></i></div>`;

  /** one sentence: what happens next for the learner (plain text) */
  function nowText(m, now) {
    const h = hereStop(m);
    if (!h) return `All ${plural(totalOf(m), 'line')} learned. Keep them fresh with your daily reviews.`;
    if (h.state === 'open') return `#${h.num} ${h.title} is open. Learn it now.`;
    return h.reason || (h.opensOn ? `#${h.num} opens ${dayWord(h.opensOn, now)}.` : `#${h.num} is locked.`);
  }

  /* ================================================================ A. home: one card per opening */
  function miniNode(s, here) {
    const cls = s.state === 'done' ? 'done' : s === here ? (s.state === 'open' ? 'open' : 'soon') : 'locked';
    const icon = s.state === 'done' ? ICON.check : '';
    const lab = `#${s.num} ${s.title}: ${s.state === 'done' ? 'learned' : s.state === 'open' ? 'open now' : 'locked'}`;
    return `<li class="o4-mn ${cls}" title="${esc(lab)}"><span class="o4-mdot">${icon || s.num}</span><span class="o4-mnum">${s === here ? 'Now' : '#' + s.num}</span></li>`;
  }
  function renderRoadHome(models, opts = {}) {
    const now = opts.now ?? Date.now();
    const list = (models || []).filter(Boolean);
    if (!list.length) return '<div class="card o4-empty"><h3>No openings yet</h3><p class="muted">They arrive with the next update.</p></div>';
    return `<div class="o4-hgrid">${list.map(m => {
      const st = stopsOf(m), h = hereStop(m), total = totalOf(m), done = doneOf(m), due = dueTotal(m);
      const at = h ? h.num : total;
      // mini road: last done, here, next 2
      const hi = h ? h.i : st.length;
      const win = st.slice(Math.max(0, hi - 1), hi + 3);
      let action;
      if (!h) action = `<p class="o4-now done">${ICON.flag}<span>Road finished: all ${plural(total, 'line')} learned.</span></p>`;
      else if (h.state === 'open') action = `<p class="o4-now"><span>Next stop: <b>#${h.num} ${esc(h.title)}</b></span></p>
          <button class="btn primary o4-learn" data-act="learn" ${ids(m, h)}>Learn #${h.num} now</button>`;
      else action = `<p class="o4-now wait">${ICON.lock}<span><b>#${h.num} ${esc(h.title)}</b><br>${esc(h.reason || (h.opensOn ? `Opens ${dayWord(h.opensOn, now)}` : 'Locked'))}</span></p>`;
      return `<article class="card o4-hcard${h && h.state === 'open' ? ' is-open' : ''}">
        <button class="o4-hhead" data-act="course" data-c="${esc(m.courseId)}" aria-label="Open the ${esc(m.title)} road">
          <span class="o4-hmeta">${sideChip(m.side)}<span class="o4-stopof">Stop <b>${at}</b> of ${total}</span></span>
          <span class="o4-htitle"><span class="o4-h3">${esc(m.title)}</span>${ICON.chev}</span>
          ${m.sub ? `<span class="small muted">${esc(m.sub)}</span>` : ''}
        </button>
        ${bar(done, total, `${done} of ${total} lines learned`)}
        <div class="o4-hsub small muted"><span>${done} of ${total} learned</span>${due ? `<span class="o4-due">${plural(due, 'move')} to review</span>` : ''}</div>
        ${win.length ? `<ol class="o4-mini" aria-label="Your place on the road">${win.map(s => miniNode(s, h)).join('')}</ol>` : ''}
        <div class="o4-hact">${action}</div>
      </article>`;
    }).join('')}</div>`;
  }

  /* ================================================================ B. the road for one opening */
  function stopMeta(s, m, now) {
    const kind = `<span class="o4-kind ${esc(s.kind)}">${esc(KIND[s.kind] || s.kind || '')}</span>`;
    const moves = s.moves ? `<span>${plural(s.moves, 'move')}</span>` : '';
    return kind + moves;
  }
  /** a learned stop */
  function doneStop(m, s, now) {
    const due = s.due || 0;
    const when = due ? `<span class="o4-due">${plural(due, 'move')} to review now</span>`
      : s.nextReview ? `<span>Next review ${esc(dayWord(s.nextReview, now))}</span>` : '';
    const gate = !s.passed && s.reason ? `<p class="o4-gate">${ICON.clock}<span>${esc(s.reason)}</span></p>` : '';
    return `<li class="o4-stop done${s.passed ? ' passed' : ' unpassed'}" data-stop="${s.i}" style="--d:${Math.min(s.depth || 0, 3)}">
      <span class="o4-node" aria-hidden="true">${ICON.check}</span>
      <div class="o4-body">
        <div class="o4-row1"><span class="o4-num">#${s.num}</span>${sub(s)}<span class="o4-t">${esc(s.title)}</span></div>
        <div class="o4-meta small"><span class="o4-ok">Learned</span>${when}${stopMeta(s, m, now)}</div>
        ${gate}
        <div class="o4-btns">${due ? `<button class="btn" data-act="review-line" ${ids(m, s)}>Review ${due}</button>` : ''}<button class="btn" data-act="study" ${ids(m, s)}>Study</button></div>
      </div></li>`;
  }
  /** the open stop: the one big Learn button */
  function openStop(m, s, now) {
    return `<li class="o4-stop open" id="${HERE_ID}" data-stop="${s.i}" style="--d:0">
      <span class="o4-node" aria-hidden="true">${s.num}</span>
      <div class="o4-body o4-card">
        <span class="o4-here">You are here</span>
        <div class="o4-row1"><span class="o4-num">#${s.num}</span><span class="o4-t">${esc(s.title)}</span></div>
        <div class="o4-meta small">${stopMeta(s, m, now)}</div>
        <p class="small muted o4-how">Play it through once with help, then three times on your own. Its first review is tomorrow.</p>
        <button class="btn primary o4-learn" data-act="learn" ${ids(m, s)}>Learn #${s.num}</button>
      </div></li>`;
  }
  /** a locked stop; `here` = the next one to open (shown full, with its reason) */
  function lockedStop(m, s, now, here) {
    const reason = s.reason || (s.opensOn ? `Opens ${dayWord(s.opensOn, now)}` : 'Locked');
    if (here) return `<li class="o4-stop soon" id="${HERE_ID}" data-stop="${s.i}" style="--d:0">
      <span class="o4-node" aria-hidden="true">${ICON.lock}</span>
      <div class="o4-body o4-card">
        <span class="o4-here">You are here · next to open</span>
        <div class="o4-row1"><span class="o4-num">#${s.num}</span><span class="o4-t">${esc(s.title)}</span></div>
        <div class="o4-meta small">${stopMeta(s, m, now)}</div>
        <p class="o4-gate big">${ICON.clock}<span>${esc(reason)}</span></p>
      </div></li>`;
    return `<li class="o4-stop locked" data-stop="${s.i}" style="--d:${Math.min(s.depth || 0, 3)}">
      <span class="o4-node" aria-hidden="true">${s.num}</span>
      <div class="o4-body"><div class="o4-row1">${sub(s)}<span class="o4-t">${esc(s.title)}</span>${s.kind === 'punish' ? `<span class="o4-kind punish">Punish</span>` : ''}</div>
        <div class="o4-why small">${ICON.lock}<span>${esc(reason)}</span></div></div></li>`;
  }
  function stopHtml(m, s, here, now) {
    if (s.state === 'done') return doneStop(m, s, now);
    if (s.state === 'open') return openStop(m, s, now);
    return lockedStop(m, s, now, s === here);
  }
  function branchHead(b, k, nb, done, n, state) {
    const range = n > 1 ? `#${b.from + 1}–#${b.to}` : `#${b.from + 1}`;
    return `<span class="o4-bk">Branch ${k + 1} of ${nb}</span><span class="o4-bt">${esc(b.title)}</span>
      <span class="o4-bn small">${range} · ${state === 'done' ? `${ICON.check} all ${n} learned` : state === 'future' ? `${plural(n, 'line')} · starts after #${b.from}` : `${done} of ${n} learned`}</span>`;
  }
  /**
   * renderRoad(model, opts) -> HTML of the whole road for one opening.
   * opts: { now?: ms, expand?: string[] (branch ids of finished branches to show open), how?: bool (show the "how lines open" box open) }
   */
  function renderRoad(m, opts = {}) {
    if (!m) return '';
    const now = opts.now ?? Date.now();
    const st = stopsOf(m), total = totalOf(m), done = doneOf(m), h = hereStop(m);
    if (!st.length) return '<div class="card o4-empty"><h3>No lines on this road yet</h3></div>';
    const branches = (m.branches && m.branches.length) ? m.branches : [{ id: 'all', title: m.title, from: 0, to: st.length }];
    const expand = new Set(opts.expand || []);
    const hi = h ? h.i : st.length;
    const wait = h && h.state !== 'open' ? waitingOn(m, h) : null;

    // top: where you are + how lines open
    const status = !h ? `<p class="o4-sline done">${ICON.flag}<span>Road finished: all ${plural(total, 'line')} learned.</span></p>`
      : h.state === 'open' ? `<p class="o4-sline"><span><b>#${h.num} ${esc(h.title)}</b> is open. Learn it below.</span></p>`
      : `<p class="o4-sline wait">${ICON.clock}<span>${wait ? `Next: <b>#${h.num} ${esc(h.title)}</b>. ` : ''}${esc(nowText(m, now))}</span></p>`;
    const howOpen = opts.how ?? done === 0;
    const top = `<div class="card o4-top">
        <div class="o4-topline"><span class="o4-stopof big">Stop <b>${h ? h.num : total}</b> of ${total}</span><span class="small muted">${done} learned</span></div>
        ${bar(done, total, `${done} of ${total} lines learned`)}
        ${status}
        ${h ? `<button class="btn o4-jump" data-act="road-here" data-c="${esc(m.courseId)}">Show my stop</button>` : ''}
        <details class="o4-rule"${howOpen ? ' open' : ''}><summary>How do new lines open?</summary>
          <ol class="o4-steps">
            <li><b>Learn</b> the open line (about 5 minutes).</li>
            <li><b>Next day</b>, play it right in your review: every move, first try.</li>
            <li>The <b>next line opens</b> and stays open. One step at a time, in order.</li>
          </ol>
          <p class="small muted">Lines go branch by branch: all of branch 1, then branch 2, and so on. The most common branch comes first.</p>
        </details>
      </div>`;

    const secs = branches.map((b, k) => {
      const bs = st.slice(b.from, b.to), n = bs.length;
      if (!n) return '';
      const bd = bs.filter(s => s.state === 'done').length;
      const hasHere = h && hi >= b.from && hi < b.to;
      const state = bd === n && !hasHere ? 'done' : b.from > hi ? 'future' : 'current';
      // a finished branch whose last stop still gates the next one stays open (its reason matters now)
      const gating = state === 'done' && bs.some(s => !s.passed);
      if (state === 'done' && !gating) {
        return `<li class="o4-branch done"><details class="o4-bdone" data-branch="${esc(b.id)}"${expand.has(b.id) ? ' open' : ''}>
          <summary class="o4-bhead">${branchHead(b, k, branches.length, bd, n, 'done')}<span class="o4-more small">${ICON.chev}<span class="o4-show">Show</span><span class="o4-hide">Hide</span></span></summary>
          <ol class="o4-stops">${bs.map(s => stopHtml(m, s, h, now)).join('')}</ol></details></li>`;
      }
      return `<li class="o4-branch ${state}" data-branch="${esc(b.id)}">
        <div class="o4-bhead">${branchHead(b, k, branches.length, bd, n, state)}</div>
        <ol class="o4-stops">${bs.map(s => stopHtml(m, s, h, now)).join('')}</ol></li>`;
    }).join('');
    const finish = `<li class="o4-finish${h ? '' : ' reached'}"><span class="o4-node" aria-hidden="true">${ICON.flag}</span><span class="small">${h ? `Finish: all ${total} lines` : 'Finished!'}</span></li>`;
    return `<div class="o4">${top}<ol class="o4-road" aria-label="${esc(m.title)}: ${total} lines in learning order">${secs}${finish}</ol></div>`;
  }

  /* ================================================================ C. Ideas tab: "Know the idea" lines */
  /**
   * renderIdeaList(input) -> HTML ('' when there are none). input: { courseId, lines: [{ id|lineId, title, leaves?, reach? }] },
   * a plain array of such lines (each with courseId), or a course-like object { id, lines } (only idea:true lines are kept). leaves = "leaves X at 5.Nf3" text, reach = "1 game in 40" text.
   */
  function renderIdeaList(input) {
    if (!input) return '';
    const cid = input.courseId ?? input.id;
    const raw = Array.isArray(input) ? input : (input.ideaLines || input.lines || []);
    // a course object mixes trainable and idea lines: keep idea:true ones; a ready-made list is taken as it is
    const mixed = raw.some(l => l && l.idea === true);
    const lines = raw.filter(l => l && (mixed ? l.idea === true : l.idea !== false));
    if (!lines.length) return '';
    return `<section class="o4-ideas" aria-labelledby="o4-ideas-h">
      <span class="eyebrow">Know the idea</span><h3 id="o4-ideas-h">Lines to read once</h3>
      <p class="small muted">Rare or simple lines. They are not on your road and have no daily reviews: read each once with Study so you know the idea when it comes up.</p>
      <ul class="o4-ilist">${lines.map(l => {
        const lid = l.lineId ?? l.id;
        return `<li class="o4-irow"><div class="o4-ibody"><span class="o4-t">${esc(l.title)}</span>
          ${l.leaves || l.reach ? `<span class="small muted">${[l.leaves, l.reach].filter(Boolean).map(esc).join(' · ')}</span>` : ''}</div>
          <button class="btn" data-act="study" data-c="${esc(l.courseId ?? cid)}" data-l="${esc(lid)}">Study</button></li>`;
      }).join('')}</ul></section>`;
  }

  const api = { renderRoadHome, renderRoad, renderIdeaList, hereStop, nowText, dayWord, esc, HERE_ID };
  root.O4RoadUI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

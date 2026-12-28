/* o5course.js: a course as numbered chapters of numbered lines, like a Chessable course (order and names: openings2/courses/<id>.toc).
   PURE functions, no DOM: the model of a course (numbers, progress, what to learn next) and the HTML of the home cards, the chapter
   list and one chapter. Works in the browser (global O5Course) and in node (module.exports). o2core.js passes the state in and handles
   the clicks (data-act: open-course, chapter, chapters, learn, study, review, review-line, review-chapter, test).

   model(c, io): io.info(line) -> {learned, due, minLv, next, cards}, io.dayWord(ms) -> "tomorrow", io.games -> Map(chapter id -> own games)
   Nothing is locked: any line can be learned at any time. `next` = the first line in reading order that is not learned yet. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.O5Course = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const SOLID = 4;                                    // box 4+ on every move = "solid" (same as MATURE in o2core)
  const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  /** line id -> its number "3.2" (chapter 3, line 2) */
  function numbers(c) {
    const m = new Map();
    c.chapters.forEach((ch, i) => ch.lines.forEach((id, j) => m.set(id, `${i + 1}.${j + 1}`)));
    return m;
  }

  function model(c, io) {
    const num = numbers(c), by = c.lineById || new Map(c.lines.map(l => [l.id, l]));
    const chapters = c.chapters.map((ch, i) => {
      const lines = ch.lines.map(id => by.get(id)).filter(Boolean).map(l => {
        const s = l.idea ? null : io.info(l), par = l.parent ? by.get(l.parent) : null;
        return {
          id: l.id, num: num.get(l.id), title: l.title, idea: !!l.idea, quick: !!l.quick,
          state: l.idea ? 'idea' : !s.learned ? 'new' : s.due ? 'due' : s.minLv >= SOLID ? 'solid' : 'learning',
          due: s?.learned ? s.due : 0, next: s?.learned ? s.next : null,
          // how it hangs together with a line you met before: "goes on from 1.1" or "like 2.1 until 5.Nc3"
          parent: par ? { num: num.get(par.id), goesOn: l.split >= par.nodes.length } : null, split: l.split,
        };
      });
      const real = lines.filter(l => !l.idea);
      return {
        i, id: ch.id, num: i + 1, title: ch.title, intro: ch.intro, part: ch.part || '', share: ch.share ?? null, games: io.games?.get(ch.id) || 0,
        lines, total: real.length, learned: real.filter(l => l.state !== 'new').length, solid: real.filter(l => l.state === 'solid').length,
        due: io.dueIn ? io.dueIn(ch) : real.reduce((a, l) => a + l.due, 0), next: real.find(l => l.state === 'new') || null,
      };
    });
    const sum = k => chapters.reduce((a, ch) => a + ch[k], 0);
    const cur = chapters.find(ch => ch.next) || null;
    return { id: c.id, title: c.title, side: c.side, sub: c.sub || '', chapters, total: sum('total'), learned: sum('learned'), solid: sum('solid'), next: cur?.next || null, nextCh: cur };
  }

  /** "about 1 game in 9" */
  function shareText(s) {
    if (s == null || s <= 0) return '';
    if (s >= 0.4) return 'about half your games';
    const n = Math.round(1 / s);
    return n > 99 ? 'rare' : `about 1 game in ${n}`;
  }
  const chip = side => `<span class="side-chip ${side === 'white' ? 'white' : 'black'}">${side === 'white' ? 'White' : 'Black'}</span>`;
  const bar = (x, label) => `<div class="o5-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${x.total}" aria-valuenow="${x.learned}" aria-label="${esc(label)}"><i class="s" style="width:${x.total ? x.solid / x.total * 100 : 0}%"></i><i class="l" style="width:${x.total ? (x.learned - x.solid) / x.total * 100 : 0}%"></i></div>`;
  const ids = (cid, l) => `data-c="${esc(cid)}" data-l="${esc(l.id)}"`;

  /* ---- home: one card per course */
  function homeCards(models) {
    return `<div class="o5-home">${models.map(m => {
      const n = m.next, ch = m.nextCh, due = m.due || 0;
      return `<article class="card o5-hcard">
        <button class="o5-hhead" data-act="open-course" data-c="${esc(m.id)}">${chip(m.side)}<span class="o5-h3">${esc(m.title)}</span>
          <span class="small muted">${esc(m.sub)}</span></button>
        ${bar(m, `${m.learned} of ${m.total} lines learned`)}
        <div class="o5-hsub small"><span><b>${m.learned}</b> of ${m.total} lines learned</span>${due ? `<span class="o5-due">${plural(due, 'move')} to review</span>` : ''}</div>
        ${n ? `<p class="o5-now small">Chapter ${ch.num}: ${esc(ch.title)} · ${ch.learned} of ${ch.total}</p>
          <div class="controls"><button class="btn primary" data-act="learn" ${ids(m.id, n)}>Learn ${n.num}</button><button class="btn" data-act="open-course" data-c="${esc(m.id)}">All chapters</button></div>`
          : `<p class="o5-now small">All lines learned. Your reviews keep them fresh.</p><div class="controls"><button class="btn" data-act="open-course" data-c="${esc(m.id)}">All chapters</button></div>`}
      </article>`;
    }).join('')}</div>`;
  }

  /* ---- course page: the chapters */
  function chapterList(m) {
    let part = null;
    const row = ch => {
      const head = ch.part && ch.part !== part ? `<h3 class="o5-part">${esc(ch.part)}</h3>` : '';
      part = ch.part;
      const facts = [shareText(ch.share), ch.games ? `${ch.games} of yours` : ''].filter(Boolean).join(' · ');
      const here = m.nextCh === ch;
      return `${head}<button class="o5-ch${here ? ' here' : ''}${ch.learned === ch.total ? ' done' : ''}" data-act="chapter" data-c="${esc(m.id)}" data-ch="${esc(ch.id)}">
        <span class="o5-cb" data-mini="${esc(ch.fen)}" data-orient="${esc(m.side)}"></span>
        <span class="o5-cbody"><span class="eyebrow">Chapter ${ch.num}${here ? ' · you are here' : ''}</span><span class="o5-ct">${esc(ch.title)}</span>
          ${facts ? `<span class="small muted">${facts}</span>` : ''}
          ${bar(ch, `${ch.learned} of ${ch.total} lines learned`)}
          <span class="o5-cn small"><span>${ch.learned} of ${ch.total} lines</span>${ch.due ? `<span class="o5-due">${ch.due} due</span>` : ''}</span></span></button>`;
    };
    return `<div class="o5-list">
      <button class="o5-intro" data-tab="ideas"><span class="eyebrow">Read first</span><span class="o5-ct">Plans, pawn structures and rules</span><span class="small muted">What you are aiming for in this opening, with boards.</span></button>
      ${m.chapters.map(row).join('')}</div>
      <p class="small muted o5-key"><i class="s"></i> solid <i class="l"></i> learned <i></i> new. "1 game in N" counts Lichess games of players rated 1200-1600.</p>`;
  }

  /* ---- one chapter: its lines */
  const STATE = { new: 'New', learning: 'Learned', due: 'Due', solid: 'Solid', idea: 'Read only' };
  function lineRow(m, l, io) {
    const txt = io.moves(l);
    const how = l.parent ? (l.parent.goesOn ? `Goes on from ${l.parent.num}` : `Like ${l.parent.num} until ${esc(io.splitMove(l))}`) : '';
    const when = l.state === 'learning' || l.state === 'solid' ? (l.next ? `Back ${esc(io.dayWord(l.next))}` : '') : '';
    const main = l.state === 'new' ? `<button class="btn${m.next?.id === l.id || io.nextIn === l.id ? ' primary' : ''}" data-act="learn" ${ids(m.id, l)}>Learn</button>`
      : l.state === 'due' ? `<button class="btn primary" data-act="review-line" ${ids(m.id, l)}>Review ${l.due}</button>`
      : l.state === 'idea' ? '' : `<button class="btn" data-act="practise-line" ${ids(m.id, l)}>Practise</button>`;
    return `<li class="o5-line ${l.state}"><div class="o5-lbody"><div class="o5-lt"><span class="o5-num">${l.num}</span><b>${esc(l.title)}</b></div>
        <p class="o5-mv">${txt}</p>
        <div class="o5-meta small"><span class="o5-st ${l.state}">${STATE[l.state]}</span>${how ? `<span class="muted">${how}</span>` : ''}${when ? `<span class="muted">${when}</span>` : ''}</div></div>
      <div class="o5-btns">${main}<button class="btn" data-act="study" ${ids(m.id, l)}>Read</button></div></li>`;
  }
  function chapterPage(m, ch, io) {
    const prev = m.chapters[ch.i - 1], next = m.chapters[ch.i + 1], facts = [shareText(ch.share), ch.games ? `${ch.games} of your own games` : ''].filter(Boolean).join(' · ');
    const nav = (x, t) => x ? `<button class="btn" data-act="chapter" data-c="${esc(m.id)}" data-ch="${esc(x.id)}">${t}</button>` : '<span></span>';
    return `<div class="backrow"><button class="btn" data-act="chapters" data-c="${esc(m.id)}">← ${esc(m.title)}</button></div>
      <div class="o5-chead"><div class="o5-chb" data-mini="${esc(ch.fen)}" data-orient="${esc(m.side)}"></div>
        <div><span class="eyebrow">Chapter ${ch.num} of ${m.chapters.length}${facts ? ` · ${facts}` : ''}</span><h2>${esc(ch.title)}</h2><p>${io.rich(ch.intro)}</p>
          ${bar(ch, `${ch.learned} of ${ch.total} lines learned`)}<p class="small muted o5-cnt">${ch.learned} of ${ch.total} lines learned${ch.solid ? `, ${ch.solid} solid` : ''}</p>
          <div class="controls">${ch.due ? `<button class="btn primary" data-act="review-chapter" data-c="${esc(m.id)}" data-ch="${esc(ch.id)}">Review ${plural(ch.due, 'move')}</button>` : ''}
            ${ch.next ? `<button class="btn${ch.due ? '' : ' primary'}" data-act="learn" ${ids(m.id, ch.next)}>Learn ${ch.next.num}</button>` : ''}
            ${ch.learned ? `<button class="btn" data-act="test" data-c="${esc(m.id)}" data-ch="${esc(ch.id)}">Test yourself</button>` : ''}</div></div></div>
      <ol class="o5-lines">${ch.lines.map(l => lineRow(m, l, { ...io, nextIn: ch.next?.id })).join('')}</ol>
      ${ch.lines.some(l => l.idea) ? '<p class="small muted">"Read only" lines are rare or simple: read them once. They never come up in your reviews.</p>' : ''}
      <div class="o5-nav">${nav(prev, `← Chapter ${ch.num - 1}`)}${nav(next, `Chapter ${ch.num + 1} →`)}</div>`;
  }

  return { model, numbers, shareText, homeCards, chapterList, chapterPage };
});

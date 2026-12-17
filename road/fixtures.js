/* Fake roadModel(c) objects for road/dev.html (shape: road/PLAN.md "Contract between R1 and R2").
   Three states: Slav = fresh start, Caro-Kann = mid-way (10 done, #11 waits for tomorrow's review),
   Jobava = the open stop is ready (6 done, #7 open, some moves due). Plus idea lines for the Ideas tab. */
(function (root) {
  const DAY = 864e5;
  const now = Date.now();
  const at = (d, h = 9) => { const x = new Date(now + d * DAY); x.setHours(h, 0, 0, 0); return x.getTime(); };
  const dateText = t => new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

  /** branches: [{ title, lines: [[title, kind, depth, moves]] }]; done: learned count; mode: 'open' | 'wait' */
  function build({ courseId, title, side, sub, branches, done, mode, due = {} }) {
    const stops = [], bs = [];
    branches.forEach((b, k) => {
      const id = `${courseId}-b${k + 1}`, from = stops.length;
      b.lines.forEach(([t, kind, depth, moves]) => stops.push({ i: stops.length, num: stops.length + 1, lineId: `${courseId}.${slug(t)}`, title: t, branchId: id, depth: depth || 0, kind: kind || 'side', moves: moves || null }));
      bs.push({ id, title: b.title, from, to: stops.length });
    });
    let current = null;
    for (const s of stops) {
      if (s.i < done) {
        const last = s.i === done - 1;
        s.state = 'done';
        s.passed = !(last && mode === 'wait');
        s.learnedAt = at(-(done - s.i) * 1.6);
        s.due = due[s.num] || 0;
        s.nextReview = s.due ? at(0, 8) : !s.passed ? at(1) : at(1 + (s.i * 3) % 11);
        s.reason = s.passed ? '' : `Review it tomorrow to open #${s.num + 1}`;
        s.opensOn = null;
      } else if (s.i === done && mode === 'open') {
        s.state = 'open'; s.passed = false; s.learnedAt = null; s.nextReview = null; s.due = 0; s.reason = ''; s.opensOn = null; current = s.i;
      } else {
        s.state = 'locked'; s.passed = false; s.learnedAt = null; s.nextReview = null; s.due = 0;
        if (s.i === done && mode === 'wait') { s.opensOn = at(1); s.reason = `Opens when #${s.num - 1} is right in tomorrow's review (${dateText(s.opensOn)})`; }
        else { s.opensOn = null; s.reason = `Opens after #${s.num - 1}`; }
      }
    }
    return { courseId, title, side, sub, total: stops.length, doneCount: done, current, branches: bs, stops };
  }

  const slav = build({
    courseId: 'slav', title: 'Slav Defence', side: 'black', sub: '1.d4 d5 2.c4 c6', done: 0, mode: 'open',
    branches: [
      { title: 'Main line: 3.Nf3 Nf6 4.Nc3', lines: [['Main line: 4...dxc4 5.a4 Bf5', 'main', 0, 9], ['6.e3 e6 7.Bxc4', 'main', 1, 8], ['6.Ne5 Nbd7', 'side', 1, 8], ['5.e4 b5: the gambit', 'side', 1, 7], ['5.e3 b5: keeping the pawn', 'side', 1, 7], ['6.Nh4 Bc8', 'side', 2, 6]] },
      { title: 'Quiet 4.e3', lines: [['4.e3 Bf5', 'main', 0, 7], ['5.Nc3 e6 6.Nh4', 'side', 1, 8], ['5.cxd5 cxd5 6.Qb3', 'side', 1, 7], ['5.Bd3 Bxd3', 'side', 1, 6]] },
      { title: 'Exchange 3.cxd5', lines: [['Exchange: 3.cxd5 cxd5', 'main', 0, 6], ['4.Bf4 Nc6 5.e3', 'side', 1, 7], ['4.Nc3 Nf6 5.Bf4', 'side', 1, 7]] },
      { title: '4.Qc2 and 4.Qb3', lines: [['4.Qc2 dxc4 5.Qxc4 Bf5', 'side', 0, 7], ['4.Qb3 dxc4 5.Qxc4 Bf5', 'side', 0, 7]] },
      { title: 'Early mistakes', lines: [['3.Nc3 dxc4 4.e4 b5', 'punish', 0, 6], ['3.e3 Bf5 4.Qb3 Qb6', 'punish', 0, 6]] },
    ],
  });

  const caro = build({
    courseId: 'caro', title: 'Caro-Kann Defence', side: 'black', sub: '1.e4 c6', done: 10, mode: 'wait', due: { 3: 4, 9: 2 },
    branches: [
      { title: 'Advance 3.e5 Bf5', lines: [['Advance: Short System 4.Nf3 e6 5.Be2', 'main', 0, 9], ['5...c5 6.Be3', 'main', 1, 8], ['4.Nc3 e6 5.g4 Bg6', 'side', 0, 8], ['4.c3 e6 5.Be2', 'side', 0, 7], ['4.h4 h5', 'side', 0, 7], ['5.c4 Ne7', 'side', 1, 7], ['4.Be3 Qb6', 'side', 0, 6], ['Bayonet 4.g4 Bd7', 'punish', 0, 6]] },
      { title: 'Classical 3.Nc3 dxe4 4.Nxe4 Bf5', lines: [['Classical: 5.Ng3 Bg6 6.h4 h6', 'main', 0, 10], ['7.Nf3 Nd7 8.h5', 'main', 1, 9], ['6.N1e2 e6', 'side', 1, 8], ['6.Nh3 e6', 'side', 1, 7], ['5.Nc5 e5', 'side', 0, 7], ['5.Bd3 Qxd4', 'punish', 0, 6], ['5.Qf3 e6', 'side', 0, 6], ['5.Ng5 e6: Nxf7 tricks', 'side', 0, 7]] },
      { title: 'Exchange 3.exd5 cxd5', lines: [['Carlsbad: 4.Bd3 Nc6 5.c3', 'main', 0, 9], ['6.Bf4 Bg4', 'main', 1, 8], ['5.Nf3 Bg4', 'side', 1, 7], ['Panov 4.c4 Nf6 5.Nc3', 'side', 0, 9], ['5...e6 6.Nf3 Be7', 'side', 1, 8], ['4.Nf3 Nf6 5.Bb5+', 'side', 0, 6]] },
      { title: 'Two Knights 2.Nc3 d5 3.Nf3', lines: [['Two Knights: 3...Bg4 4.h3 Bxf3', 'main', 0, 8], ['5.Qxf3 e6 6.d4', 'side', 1, 8], ['5.gxf3 e6', 'side', 1, 6], ['4.Be2 e6', 'side', 0, 6]] },
      { title: 'Fantasy 3.f3', lines: [['Fantasy: 3.f3 e6 4.Nc3 Bb4', 'main', 0, 8], ['4.Be3 Nf6', 'side', 1, 7], ['3...dxe4 4.fxe4 e5', 'side', 0, 8], ['4.Nc3 Nf6 traps', 'punish', 1, 6]] },
      { title: 'Rare second moves', lines: [['2.d3 d5 3.Nd2 e5', 'side', 0, 7], ['2.c4 d5 3.exd5 cxd5', 'side', 0, 7], ['2.Nf3 d5 3.Nc3 Bg4', 'side', 0, 6], ['2.Bc4 d5 3.exd5 cxd5', 'side', 0, 6], ['2.b3 d5 3.Bb2 dxe4', 'side', 0, 6], ['1...c6 2.d4 d5 3.Bd3 dxe4', 'side', 0, 6], ['2.Qe2 e5', 'side', 0, 5], ['Early Qh5 or Qf3', 'punish', 0, 5], ['3.Bd3 dxe4 4.Bxe4 Nf6', 'side', 0, 6], ['2.g3 d5 3.Bg2 dxe4', 'side', 0, 6], ['2.Nc3 d5 3.Qf3', 'punish', 0, 5], ['2.f4 d5 3.e5 Bf5', 'side', 0, 6]] },
    ],
  });

  const jobava = build({
    courseId: 'jobava', title: 'Jobava London', side: 'white', sub: '1.d4 2.Nc3 3.Bf4', done: 6, mode: 'open', due: { 2: 6, 5: 3 },
    branches: [
      { title: '1...d5 2.Nc3 Nf6 3.Bf4', lines: [['Main: 3...e6 4.e3 Bd6 5.Bb5+', 'main', 0, 9], ['4...c5 5.Nb5', 'main', 1, 8], ['3...c5 4.e3 e6 5.Nb5', 'side', 0, 8], ['3...Bf5 4.f3 e6 5.g4', 'side', 0, 8]] },
      { title: '1...Nf6 2.Nc3 d5 3.Bf4 g6', lines: [['3...g6 4.Qd2 Bg7 5.Bh6', 'main', 0, 9], ['5...O-O 6.Bxg7 Kxg7 7.h4', 'main', 1, 9], ['3...a6 4.e3 e6', 'side', 0, 7], ['3...Nc6 4.Nb5', 'side', 0, 8], ['4...e5 5.dxe5 Ne4', 'side', 1, 8], ['3...c6 4.e3 Bf5 5.f3', 'side', 0, 8]] },
      { title: '1...Nf6 2.Nc3 g6 (KID set-up)', lines: [['2...g6 3.Bf4 Bg7 4.e4 d6', 'main', 0, 9], ['5.Qd2 O-O 6.O-O-O', 'main', 1, 10], ['5...c6 6.Bh6', 'side', 1, 8], ['4...d5 5.e5 Nh5', 'side', 0, 8], ['4...O-O 5.e5 Ne8', 'side', 0, 7]] },
      { title: '1...d5 2.Nc3 c6 / Bf5', lines: [['2...Bf5 3.Bf4 e6 4.f3', 'main', 0, 8], ['2...c6 3.Bf4 Bf5 4.e3', 'side', 0, 7], ['2...Nc6 3.Bf4 Bf5', 'side', 0, 7], ['2...e6 3.e4', 'side', 0, 7]] },
      { title: '1...c5 and 1...e6', lines: [['1...c5 2.d5 e5 3.e4', 'main', 0, 7], ['1...e6 2.Nc3 d5 3.e4: into a French', 'side', 0, 7], ['1...e6 2.Nc3 Bb4 3.Bd2', 'side', 0, 6], ['1...c5 2.d5 Nf6 3.Nc3 d6', 'side', 0, 7], ['2...e6 3.e4 exd5', 'side', 1, 7]] },
      { title: '1...f5 and 1...d6', lines: [['Dutch 1...f5 2.Nc3 Nf6 3.Bg5', 'side', 0, 7], ['1...d6 2.e4 Nf6 3.Nc3', 'side', 0, 6], ['2...g6 3.Bf4 Bg7', 'side', 1, 6]] },
      { title: 'Early mistakes', lines: [['2...Bg4 3.f3 Bh5 4.e4', 'punish', 0, 6], ['3...e5 4.Bxe5 Nc6', 'punish', 0, 6], ['3...Nh5 4.Be5', 'punish', 0, 6], ['3...Qb6 4.Rb1', 'punish', 0, 5], ['3...c5 4.Nb5 Na6', 'punish', 1, 6], ['1...b6 2.e4 Bb7 3.Bd3', 'side', 0, 6], ['1...g5 2.Bxg5', 'punish', 0, 4], ['2...dxe4 3.f3', 'side', 0, 6], ['3...h6 4.Nb5 Na6', 'punish', 0, 5], ['2...a6 3.e4 dxe4', 'side', 0, 6], ['3...Bd6 4.Bxd6', 'side', 0, 5]] },
    ],
  });

  // a fourth state for checking: the waiting stop is the first of a new branch, so the finished branch above it stays open
  const gate = build({
    courseId: 'jobava2', title: 'Jobava London', side: 'white', sub: 'state: #5 waits for tomorrow', done: 4, mode: 'wait', due: {},
    branches: [
      { title: '1...d5 2.Nc3 Nf6 3.Bf4', lines: [['Main: 3...e6 4.e3 Bd6 5.Bb5+', 'main', 0, 9], ['4...c5 5.Nb5', 'main', 1, 8], ['3...c5 4.e3 e6 5.Nb5', 'side', 0, 8], ['3...Bf5 4.f3 e6 5.g4', 'side', 0, 8]] },
      { title: '1...Nf6 2.Nc3 d5 3.Bf4 g6', lines: [['3...g6 4.Qd2 Bg7 5.Bh6', 'main', 0, 9], ['5...O-O 6.Bxg7 Kxg7 7.h4', 'main', 1, 9], ['3...a6 4.e3 e6', 'side', 0, 7]] },
    ],
  });

  const ideas = {
    caro: { courseId: 'caro', lines: [{ id: 'caro.idea-hillbilly', title: 'Hillbilly Attack 2.Bc4', leaves: 'leaves 1.e4 c6 at 2.Bc4', reach: 'About 1 game in 60' }, { id: 'caro.idea-apocalypse', title: 'Apocalypse Attack 3.exd5 cxd5 4.Ne5', leaves: 'leaves Exchange at 4.Ne5', reach: 'Rare at your level' }, { id: 'caro.idea-goldman', title: "Goldman 2.Nc3 d5 3.Qf3", reach: 'About 1 game in 120' }] },
    jobava: { courseId: 'jobava', lines: [] },
  };

  root.O4_FIXTURES = { slav, caro, jobava, gate, ideas, all: [jobava, caro, slav] };
})(typeof window !== 'undefined' ? window : globalThis);

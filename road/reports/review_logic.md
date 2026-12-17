# Road rebuild: logic review (R5, read-only)

Branch agent/road-int @ 7f17965. Nothing in the source was edited. Throwaway proof scripts are in
`C:\Users\mateu\AppData\Local\Temp\claude\s\095626764377\scratchpad\review\` (harness.js = road_check's loader; grp.js, cardline.js, perf.js).

## Findings (most severe first)

### 1. HIGH: reviews ask a learned move inside a locked line you have not learned (every course, from the first review)
- Where: `openings2/ui/o2core.js:1307` `buildGroups()` groups due cards by `card.line` (the compiler's primary line). It does not use the road.
- What goes wrong: 21 cards have a `card.line` that comes later on the road than the first line that teaches the card (jobava 6, caro 3, slav 12; cardline.js).
  Proof (grp.js): learn stop #1 on Thu, open the review on Fri:
  - jobava: learned #1 `2e6-bd6`. The review has the group `c5-main` (#32, not learned) x2, plus `2e6-bd6` x9.
  - caro: learned #1 `ex-nf3`. The review has `bd3` (#17, not learned) x1.
  - slav: learned #1 `london-main`. The review has `dutch-main` (#32, not learned) x1.
  So the very first review, the one that decides whether #2 opens, plays a line the user has never seen. It plays from move 1, uses that line's title, and its "Missed" button opens Study on that line. `reviewLine()` (the "Review N" button on a road stop) goes through the same grouping.
- Fix: in `buildGroups`, pick the group line per card: the learned line that comes first on the road (`c.linesOf.get(id)` filtered by `lineLearned`, sorted by `RD.roadOrder` index). Fall back to `card.line`. For `reviewLine(c, l)`, pass `l` as the group line.

### 2. HIGH: the Move tree still offers "Learn this line" for locked stops and for idea lines (breaks strict order)
- Where: `o2core.js:1551` (tree panel: `i.learned ? '' : <button data-act="learn">Learn this line`) and `o2core.js:1603` (the `case 'learn'` handler never checks `lockInfo` or `l.idea`).
- Scenario: fresh start, open the course, tap "Move tree", go to any position of stop #9, tap "Learn this line". Stop #9 is learned out of order and shows as done. Side effects:
  - a later stop that shares moves with #9 now has fewer moves of its own;
  - if a learned out-of-order line covers all the moves of an earlier stop, that stop is later learned as a "refresher" with 0 own moves, counts as passed at once, and opens the next stop the same day (o4road rule (b));
  - an idea line learned this way gets an o2l row and a confusing "Stop #idx+1 of N" header.
  Spec items 3 and 4 say strict order, no skipping, and idea lines only in the Ideas tab.
- Fix: in the tree, show "Learn this line" only when `!l.idea && RD.stopState(...)?.state === 'open'`, otherwise show Study only (and maybe the lock reason). Also guard the handler: `if (l.idea || lockInfo(c, l)) { toast(lockInfo(c,l)?.text || 'Study it in the Ideas tab'); return; }`. Keep the BACKLOG "Learn anyway" (force=1): it never skips order.

### 3. MEDIUM: o3_check.js crashes halfway, so its later sections never run
- Where: `openings2/tools/tests/o3_check.js:152-154`. After `learned('adv-main')`, `nextLine(C)` is null (correct under the new rule: #2 waits for #1's review). Line 154 then reads `.id` of null, and the whole file stops with `crash TypeError`.
- Obsolete failures (old rules or old UI, expected): section 2 "unlock rules" (8 FAILs: trunk always open, branch locked while parent..., twin...), section 3 "nextLine follows course.learn" (the crash and "locked branches ... are all skipped"), and section 10 "course screen" (7 FAILs: Main line marker, "leaves ... at", locked reason, "Learn anyway", o2-sub indent, Next up, mixed chapter: the old line list was replaced by the road).
- I re-ran it with sections 2 and 3 cut out (temp copy, deleted afterwards): **56 pass, 8 fail, and all 8 are obsolete** (listed above). So no real regressions: the review, Q1/Q2, branch learn (incl. the new plan screen and repeats) and the @4 key checks pass.
- Fix: rewrite sections 2, 3 and 10 for the road (or delete them, since road_check covers the rule) so that the file runs to the end again.
- Other tests: road_check 153/0. lapse_check 12/0. replay_check all PASS. srs_check: only "forecast: shape" fails, and that failure pre-existed.

### 4. MEDIUM/LOW: renderHome builds the full road model 9 times (3 are needed)
- Where: `o2core.js:614-626`: `COURSES.find(x => nextLine(x))`, `nextLine(c)` again, `roadOf(x)` twice per course in `anyLeft`, `roadOf(c)` for the number, and `roadOf` per course in `renderRoadHome`. Also `o2core.js:653` (course page) and `startLearn` (`roadNum` + `roadOf(c).total`).
- Measured (perf.js, node, laptop): with 25 stops learned per course, `show('home')` takes 13 ms; with everything learned (38/33/42), 27 ms (roadModel x9, roadNext x3). On a phone (~4x slower) that is about 110 ms per home render. One `roadOf(all 3)` = 4.6-6.8 ms. It is mostly `ownCards` (O(lines^2) with `isAncestor` walks) for every stop's `moves`.
- Fix: in renderHome compute `const models = COURSES.map(roadOf)` once and derive next, anyLeft and num from it. Optionally memo `roadOf` per (course, progress version, day) or cache `ownCards` for learned lines.

### 5. LOW: a scored answer on the learn day delays the unlock by 2 days
- Where: `o4road.js` cardRight (same day does not count) together with `srsAnswer`, where `ok` moves the card to box 2 = +3 days.
- Scenario: the user learns #4 on Thu. A practice drill miss (`pwrong` sets `due = now`) or any other path makes one of its cards due today, and the user answers it right in Thursday's review. The answer does not count (same day), but it moves the card to box 2, due Sun. So #5 opens Sun, not Fri. Hard to reach today (Difficult-moves drill needs w>=2; there is no Practise button on the road), so low.
- Fix (optional): in `srsAnswer`, if the card has `n===0` and was learned today, treat the answer as practice (do not score it).

### 6. LOW: DST night: "First review: tomorrow" can be the day after tomorrow
- Where: `o2core.js:363` `srsLearn`: `due: t + IV[1] * DAY` (a fixed 24 h).
- Scenario (TZ Europe/Warsaw): learn on Sat 27 Mar 2027 at 23:30. Due becomes Mon 29 Mar 00:30, because Sunday has only 23 hours. The finish card said "First review: tomorrow", and the next stop opens a day late. The reason text stays honest, since it is computed from `due`.
- Fix: put the learn due at the same local time on the next calendar day (`new Date(y, m, d+1, hh, mm)`), or at `endOfDay(t)` + a few hours.

### 7. LOW: sync edge cases for the learn row and the frozen order (last writer wins per row)
- `o2l <course>@4/<line>`: when two devices learn the same line before syncing, the later row wins, and its `at` (= learn day) wins with it. Also, a row written on device B without `p` (for example a refresher on B before B synced) can overwrite A's sticky pass mark, because its `t` is newer. Rare.
- `o2l <course>@4/_road`: when two devices both do a first learn before syncing, the later imp wins, and the road can reorder under a stop that is already done. Rare. The row itself is harmless: nothing iterates o2l rows. courseInfo, lineInfo, Today (app.html), o2stats, stats2, today2 and games2 only read o2c/o2d or specific o2l keys, and mergeInto handles it like any row.
- The freeze itself is fine. `freezeRoad` re-stringifies the imp every call (cheap, about 45 entries), but it rebuilds the Map only when the content changes, so the `road()` memo (keyed on the `c.roadImp` identity) stays valid. More games do not reorder a frozen road. Only course-data changes (new or re-parented lines) can, because a new line uses `l.reach` as its importance.

### 8. NOTE: streak and day points are not "fresh"
- `o2dKey` still uses the `3:` prefix, so the o2d day points and the streak carry over from the @3 era, while card and line progress start from zero. Probably fine, but it does not literally match decision 6.

## Checked and OK
- Unlock rule: stop N+1 opens only when N is learned and every own move has a scored first-try right answer on a later local calendar day. It is sticky (`p` mark written by `markPassed` right after `srsAnswer`, and by `sweepPassed` on init/refresh). Order is strict: only the first not-learned stop can be open. Idea lines are not on the road (`isTrainable`). No zero-move stops exist in the current data (road_order.txt).
- Every scored path: `srsAnswer` has exactly one scored caller (`startReview`, `o2core.js:1426`), and `markPassed` follows it. reviewCourse, startDaily (Today's session in app.html), reviewLine and Keep going all go through it. Practice and drill (`pwrong`) never pass a line: they keep `r` and `a`. Hints set r=0, so a hinted move does not pass. Lapses: the line passes once the missed move is right on a later review.
- Shared cards: `markPassed` walks `c.linesOf`, so a move asked inside another line's group still marks the right stop.
- spreadLapses/DAY_CAP: `{...x.s, due}` keeps `a` and `r`. `put` strips `t`, then app.html `record()` re-stamps `t`, which is why `answerTime` prefers `a`. Pushed reviews only delay the pass, and the reason text follows `due`.
- Midnight: a review at 23:55 on the learn day does not count, and one at 00:10 the next day does (road_check covers this). `dayKey` string comparison is safe.
- startLearn: `srsLearn` only for fresh moves, and only at the end (leaving mid-learn writes nothing). A relearn keeps `at` and `p`. Cancel works: `begin()` bumps `P.gen`, and `chk()` throws. `askTimedHint` leaks no arrows: the timer checks `P.expect === e` and is cleared in `finally`, and a stale timer after leaving is a no-op. The progress bar never goes over 100% (Math.min).
- Empty progress and old @3 rows: stop #1 is open and the rest show "Opens after #N". @3 rows are ignored. `hasProgress` and `reviewedSince` use the @4 namespace.
- Other tabs: app.html, today2, stats2, games2, train2 and watch2 do not use `@3`, `nextLine`, `c.num`, `c.learnOrder` or `gate`. build.py inlines o4road.js and o4roadui.js before o2core.js. `RD` is a lazy proxy, and both files attach to `self`/`window` inside the module script.

# Openings "road" rebuild (o4) — plan

Started 2026-12-17. User asleep; work runs unattended. **Do NOT push / publish** — user approves a summary first.

## What the user decided (2026-12-17)
1. **Look: a road (Duolingo style), one per opening** (Jobava, Caro-Kann, Slav). Stops = lines, in the exact order you learn them.
2. **Order: branch by branch.** Branch 1 line 1, branch 1 line 2, ..., then branch 2 line 1, ...
   - A "branch" = a family: a root line (trunk, or a line with no parent) plus all its descendants (via `parent`).
   - Branches ordered **most common first** (at the user's level: reuse importanceOrder data / `reach`).
   - Inside a branch: tree order (depth-first): the root, then child 1 and its children, then child 2 ... ; siblings by importance.
   - User: "I don't care that branch 1 line 3 is less common than branch 2 line 1, I want to learn all anyway."
3. **One unlock rule only:** stop N+1 opens when stop N was learned AND later reviewed right **on a later day** (every move of the line right in a review; first try). Once open it stays open (sticky).
   - So about 1 new line every 1-2 days per opening. Strict order, no skipping, no "Learn anyway".
   - Remove the old rules: gate() (reviews-first / first-review / tomorrow-full) and treeLock (3 in a row). DAY_CAP for reviews stays as is.
   - A locked stop must say exactly why and when, e.g. "Opens when you get #3 right in tomorrow's review (Fri 18 Dec)" or "after #4".
4. **"Know the idea" lines (idea:true): NOT on the road** — only in the Ideas tab (Study button there).
5. **Easier learning:** (a) a **plan screen first** — 2-3 sentence idea of the line (l.intro) + the final position board + "you will learn N moves"; (b) **repeat right away**: after the walk-through, play the whole line 3 times in the same sitting with fading help (1: hint arrow appears after a short pause / on wrong, 2: hint only after a wrong move, 3: no hints). Then first review tomorrow.
6. **Fresh start:** opening progress starts from zero under a new key namespace `<course>@4/...` (old @3 rows ignored, not deleted).
7. **Today tab unchanged:** Start the session = reviews only; new lines are learned only from the Openings tab road.

## Tasks (agents work in worktrees C:\Users\mateu\chess-trainer-work\<name>, branch agent/<name>; only main copy edits app.html)
| id | who | what | files |
|---|---|---|---|
| R1 | Opus | road logic: `roadOrder(c)`, `stopState(c, line)` + pass rule + tests | openings2/ui/o4road.js, openings2/tools/tests/road_check.js |
| R2 | Opus | road screen UI (home cards with "stop 4 of 38", course road with branch headers, stop states, Ideas tab gets idea lines) | openings2/ui/o4roadui.js, openings2/ui/o4.css, dev page road/dev.html |
| R3 | Opus | learn flow: plan screen + 3 fading repeats (startLearn) | o2core.js startLearn region only |
| R4 | lead (main session) | integrate into o2core.js: @4 namespace, replace gate/treeLock/nextLine, wire UI, build.py | o2core.js, build.py |
| R5 | separate agents | bug hunt: logic review + headless-Edge e2e of the real flow (learn → next day review → next opens; fresh start; Today unaffected) | reports in road/reports/ |
| R6 | lead | fix bugs, write road/SUMMARY.md for the user, update memory. NO push. |

## Contract between R1 and R2 (model the UI renders)
```
roadModel(c) -> {
  courseId, title, side,
  total,               // trainable stops
  doneCount,           // learned stops
  current,             // index of the stop to learn next (open) or null
  branches: [ { id, title, from, to } ],   // stop index ranges [from, to)
  stops: [ {
    i, num,            // 0-based index, 1-based number shown "#num"
    lineId, title, branchId, depth,        // depth inside branch tree (0 = root)
    kind,              // 'main' | 'side' | 'punish'
    state,             // 'done' | 'open' | 'locked'
    passed,            // bool: reviewed right on a later day (unlocks the next)
    learnedAt, nextReview,   // ms or null
    due,               // moves of this line due now
    reason,            // locked: "Opens when #3 is right in tomorrow's review (Fri 18 Dec)" / "Opens after #4"; done & !passed: "Review it tomorrow to open #5"
    opensOn            // ms estimate or null
  } ]
}
```

## Status
- 2026-12-17: plan written; R1-R3 started.
- R1 (07cb79b), R2 (d21eecf), R3 (a6f9dc2) DONE. Integrated on branch agent/road-int (worktree chess-trainer-work/road-int, commits 0616174 + 7f17965): @4 keys, O4Road wired (markPassed after scored review answers, sweepPassed on init/refresh, road order frozen in o2l `<course>@4/_road` on first learn), road home/tab, idea lines in Ideas tab, learn flow. Tests: road_check 153/153, lapse/replay OK, srs_check only the old "forecast: shape" fail, o3_check old lock-rule cases obsolete.
- R5 running: logic review agent -> road-int/road/reports/review_logic.md; e2e agent (headless Edge) -> road-int/road/reports/e2e.md. Next: fix findings on agent/road-int, re-test, then merge into main locally (build.py full, commit), SUMMARY.md. No push.
- 2026-12-18: DONE. Review fixes (5790668, 9558468), tests cleaned (o3_check 58/58), e2e re-run all PASS. Merged into local main + build app v130 (commit 0dea68f, main ahead of origin by 11). SUMMARY.md written. NOT pushed: waiting for the user's approval.

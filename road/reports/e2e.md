# E2E report (headless Edge + Playwright, real mouse clicks, clock via localStorage ct.o2now)

Scripts and screenshots: C:\Users\mateu\AppData\Local\Temp\claude\s\095626764377\scratchpad\e2e\ (shots\*.png)

| # | Check | Result |
|---|---|---|
| a1 | Home: 3 road cards "Stop 1 of 38/33/42" | PASS |
| a2 | Fresh Caro road: only #1 open | PASS |
| a3 | All others locked with reason ("Opens after #1", ...) | PASS |
| a4 | No "Know the idea" lines on the road (9 idea lines exist, none on road) | PASS |
| a5 | Ideas tab shows idea lines | NOT CHECKED (road text checked only) |
| b1 | Plan screen: intro, final position, "You will learn 11 new moves" | PASS |
| b2 | Walk-through then 3 repeats | PASS |
| b3 | Repeat 1 arrow absent at start, present after ~2 s | PASS |
| b4 | Repeat 2 no arrow; arrow after wrong move | PASS |
| b5 | Repeat 3 no hints; deliberate mistake -> "Repeat 3 of 3 . Try 2", replays | PASS |
| b6 | Finish card: first review tomorrow + "Next stop: #2 ... Opens when #1 is right in tomorrow's review (date)" | PASS |
| c | Same day: #1 done, #2 locked | PASS |
| d | Next day all right: #2 open, Learn #2 button on road | PASS |
| e | Next day one wrong: #2 locked, "Get it right in its next review (Tue 22 Dec)"; next day right -> #2 opens | PASS |
| f | Reload: #2 still open | PASS |
| g | Today/Games/Openings/Train/Watch/Stats open, no console errors | PASS |
| h | 375x812: home, Caro road, plan, repeat render, no horizontal overflow | PASS |

## Observations (no hard FAILs)
1. After a review ends ("Review finished"), clicking the Openings tab bottom/side nav keeps showing the finished review card; the road home only appears after "Stop for today". Repro: Today > start session > finish > click Openings tab. Likely pre-existing.
2. Mobile plan screen: the plan text is partly hidden behind the sticky Start bar until scrolled.
3. Review feedback text "a6 is not the course move" + "THE COURSE MOVE" concatenated heading looks duplicated (e_review text "a6 IS NOT THE COURSE MOVETHE COURSE MOVE").
4. Today forecast lists one move of line #1 under another line's title ("4.Bd3: swap bishops, then ...Qb6-a6 . 1"), and that review screen header names that line while playing #1 moves (shared card attributed to a different primary line). Cosmetic.
5. Today header date uses the real clock, not ct.o2now (test-only; dues follow o2now).

## Console
Only "Service Worker registration blocked by Playwright" warnings (test artefact). No errors or page errors.

## Re-run on 9558468 (app version 131)
Checks a-h all re-run and PASS (same method). Fix verification:

| Fix | Result |
|---|---|
| 1. Next-day review (Today session and course Review) asks #1's moves inside "Exchange: 4.Nf3 Nf6 5.Bd3"; Today list names only that line ("Caro-Kann Defence: Exchange: 4.Nf3 Nf6 5.Bd3 . 11") | PASS |
| 2. Move tree: locked #2 position and idea line "4.h3?!" show Study only, no Learn button | PASS |
| 3. Wrong-move heading now "a6 IS NOT THE COURSE MOVE" / "THE COURSE MOVE" on separate lines (small redundancy: the second line repeats the eyebrow) | PASS |
| 4. 375px plan screen: at scroll end the plan card bottom (515) is above the sticky Start bar (691) | PASS |
| 5. Ideas tab: "Know the idea" section, 9 idea lines, each with Study | PASS |

Notes: a few runs hit "Target crashed" / click timeouts only when several Edge instances ran at once or right after a review; they did not repeat when run alone (load artefact, not reproduced). Console again only the Playwright service-worker warning. Observation 1 (Openings nav tab after "Review finished") was not re-tested.

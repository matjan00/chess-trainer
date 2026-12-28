# Chess trainer

Personal chess training app for Janczu00 with two tabs: **Openings** (three courses in numbered chapters, starting with a Quickstart; daily review; where your games left your lines) and **Puzzles** (one mixed session a day: rated puzzles, the ones you missed, and positions from your own games), published at https://claude.ai/artifact/EE2Q6jMmP6EM89uMvvW2NP

## Everyday use
- **New games:** double-click `update.bat`, wait for "Done", then ask Claude to "publish my chess trainer".
- **Lichess games too:** put your Lichess username in `config.json` (`"lichess": "yourname"`).

## Backups
- The project is a git repository: every change is kept in its history.
- **Automatic backup:** Windows Task Scheduler runs `backup.ps1` daily at 21:00 (task "Chess trainer daily backup"; if the PC is off, it runs at the next start).
  It saves a snapshot of any changes, then copies the whole history to `OneDrive\Backups\chess-trainer\` as one `.bundle` file. The newest 14 are kept. `backup.log` in that folder lists every run.
- **Restore:** in a terminal, `git clone "C:\Users\mateu\OneDrive\Backups\chess-trainer\<newest>.bundle" chess-trainer-restored`, then copy the `engine` folder back in (or re-download Stockfish).
- Not backed up (on purpose): `engine/` (Stockfish, 100 MB, re-downloadable) and `dist/` (rebuilt by `build.py`).

## Working with several Claude agents
- Each agent gets its own copy of the project, a git *worktree*, in `C:\Users\mateu\chess-trainer-work\<name>`, on its own branch `agent/<name>`. The main copy here is never edited by agents.
- Each agent is told which files it may change. `app.html` is only changed in the main copy, one change at a time.
- Claude reviews each branch, runs the Stockfish checks, merges it into `main` and tests before anything is published. Only the main copy is published.
- Tag `before-agents` marks the state before the first multi-agent round (`git reset --hard before-agents` undoes everything after it).

## Main files
| File | What it is |
|---|---|
| `app.html` | The web page: the frame, sync, sounds, the engine |
| `openings2/courses/<id>.txt` | Opening courses (Openings tab); `openings2/tools/compile_courses2.py` checks every move with Stockfish (`verify_course.py`) and writes `data/courses2.json`. Rebuild one course: `python openings2/tools/compile_courses2.py <id>`, then `python build.py --skip-drills`. See `openings2/BLUEPRINT.md` and `openings2/tools/README.md` |
| `openings2/courses/<id>.toc` | The table of contents of a course: Quickstart, parts, chapters, the order and names of the lines (`openings2/tools/toc.py` explains the format). Moving or renaming a line here never touches saved progress |
| `openings2/ui/` | The Openings tab: `o2core.js`, `o2stats.js`, `o5course.js` (home cards, chapter list, chapter pages), `o2.css`, `o5.css`, `o2.html`, inlined into the page by `build.py` (placeholders `/*O2_JS*/`, `/*O2_CSS*/`, `<!--O2_HTML-->` in `app.html`); `dev.html` is a test page for it |
| `train2/ui/` | The Puzzles tab: `pz.js`, `pz.css`, `pz.html`, inlined into the page by `build.py` (placeholders `/*PZ_JS*/`, `/*PZ_CSS*/`, `<!--PZ_HTML-->` in `app.html`) |
| `data/puzzles2.json` | The puzzle pool (about 12,000 checked Lichess puzzles with explanations); built once by `train2/tools/fetch_puzzles2.py` → `verify_puzzles.py` → `build_puzzles2.py` |
| `data/mine2.json` | Positions from your own games for the Puzzles tab; `train2/tools/build_mine2.py` (nightly, cached in `train2/cache/mine_evals.jsonl`) |
| `analyze.py` | Game analysis (Stockfish) → `data/analysis.json` |
| `update.py` / `update.bat` | Pull new games, analyse them, rebuild the own-game positions (`build_mine2.py --max-minutes 20`) and the page (`build.py`) |
| `build.py` | Puts the page together: `docs/` (the installed app) and `dist/` (the Claude version). Only the parts of the data the page reads are copied |
| `build_explorer.py` | What 1200-1600 players play (Lichess), traps, extra lines, longer lines, model games (`data/explorer.json`); runs weekly in the GitHub job "Opening statistics" with the `LICHESS_TOKEN` secret |
| `supabase/` | The phone reminders (a database job). They read `progress.day`: `n` = 4 when both opening reviews and puzzles are done, 2 when one is, and the names of what is left |

## Progress is never deleted
Older versions of the app had more tabs (Today, Path, Games, Train lessons, Watch, Stats). What they stored stays in your progress: the app merges and saves parts it does not know untouched (`mergeInto` in `app.html`, tested by `train2/tools/tests/progress_check.js`). The removed code is in the git history (last version with everything: app version 138).

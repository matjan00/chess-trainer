# train2 tools: the data behind the Puzzles tab

Python 3.12 + `python-chess`; Stockfish is found with `engine_path.find_engine`. Nothing here touches `app.html` or `openings2/`.

| file | purpose |
|---|---|
| `build_mine2.py` | positions from your own games: `data/analysis.json` -> `data/mine2.json` (run every night by `update.py`; cached in `cache/mine_evals.jsonl`, report in `reports/`). The app uses the `fix`, `pun` and `tq` cards; `build.py` leaves the rest (threat cards, judgements, play-outs) out |
| `fetch_puzzles2.py` -> `verify_puzzles.py` -> `build_puzzles2.py` | the puzzle pool `data/puzzles2.json` (built once; only needed again to change the pool) |
| `explain.py` | the short explanation under every puzzle |
| `t2common.py` | win %, `SafeEngine` (watchdog), `bulk()` + JSONL cache, paths. Imports `openings2/tools/common.py` |

## Tests

```
node train2/tools/tests/srs_check.js                    scheduling and the mixed session (no server, no browser)
node train2/tools/tests/progress_check.js               stored progress is never lost; the phone reminders' daily entry
python -m unittest discover -s train2/tools/tests -v    t2common.py and explain.py (one test uses the real Stockfish)
```

## Engine, watchdog, cache

* **No uncapped search.** `SafeEngine.analyse()` refuses a `Limit` without `time=`, and a timer kills the engine process when no
  answer comes within cap + 15 s (`EngineTimeout`; the next call starts a fresh process). Content searches use `O2_MAXTIME`
  (default 60 s here), `O2_THREADS` (6), `O2_HASH` (1024) exactly as in Openings 2.
* **Bulk search** `t2common.bulk(fens, cache.jsonl, depth=16, time_cap=4, multipv=3, workers=5, max_minutes=45)`: N processes with a
  one-thread watchdog engine each; appends `{"k": "<fen>|<depth>|<multipv>", "r": [...] | "timeout"}` lines (lock-safe, a half
  last line after a crash is ignored); positions already cached (same or deeper/wider, or a recorded timeout) are skipped, so a
  restart continues. Stops cleanly at `max_minutes`. Returns `{results, searched, cached, timeouts, left, stopped_by_time}`.
  `T2_WORKERS` sets the default workers.

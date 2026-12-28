"""Tests of t2common.py (win %, the evaluation cache, the engine watchdog, the bulk search used by build_mine2.py).
Run:  python -m unittest discover -s train2/tools/tests -v      (uses the real Stockfish for one test)
"""
import sys, tempfile, textwrap, time, unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import chess, chess.engine
import t2common as tc

PY = sys.executable

FAKE_ENGINE = textwrap.dedent("""
    import sys
    # answers the UCI handshake, then never answers 'go'
    for line in sys.stdin:
        line = line.strip()
        if line == 'uci':
            print('id name Fake'); print('uciok'); sys.stdout.flush()
        elif line == 'isready':
            print('readyok'); sys.stdout.flush()
        elif line == 'quit':
            break
""")


class CommonTests(unittest.TestCase):
    def test_win_pct(self):
        self.assertAlmostEqual(tc.win_pct(0), 50.0, places=3)
        self.assertGreater(tc.win_pct(300), 70); self.assertLess(tc.win_pct(300), 80)
        self.assertEqual(tc.win_pct(10000), 100.0); self.assertEqual(tc.win_pct(-10000), 0.0)
        self.assertAlmostEqual(tc.win_pct(5000), tc.win_pct(1000), places=6)        # clamp at +-1000

    def test_jsonl_cache_resume_and_deeper_entry_serves(self):
        with tempfile.TemporaryDirectory() as d:
            c = tc.JsonlCache(Path(d) / "x.jsonl")
            c.append([("f1", 16, 3, [{"m": "a", "cp": 1, "pv": [], "d": 16}, {"m": "b", "cp": 0, "pv": [], "d": 16}]), ("f2", 16, 3, "timeout")])
            c2 = tc.JsonlCache(Path(d) / "x.jsonl")
            self.assertEqual(c2.n, 2)
            self.assertEqual(c2.find("f1", 12, 2)[0]["m"], "a")            # deeper + wider serves shallower + narrower
            self.assertEqual(len(c2.find("f1", 12, 1)), 1)
            self.assertIsNone(c2.find("f1", 20, 3))
            self.assertEqual(c2.find("f2", 16, 3), "timeout")
            with open(Path(d) / "x.jsonl", "a") as f:
                f.write('{"k": "half')                                       # a crash left half a line
            self.assertEqual(tc.JsonlCache(Path(d) / "x.jsonl").n, 2)


class WatchdogTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fake = Path(tempfile.mkdtemp()) / "fake_engine.py"
        cls.fake.write_text(FAKE_ENGINE, encoding="utf-8")

    def test_no_uncapped_search(self):
        e = tc.SafeEngine([PY, str(self.fake)])
        with self.assertRaises(ValueError):
            e.analyse(chess.Board(), chess.engine.Limit(depth=5))

    def test_hung_engine_is_killed_within_cap_plus_15(self):
        e = tc.SafeEngine([PY, str(self.fake)], threads=1)
        t0 = time.time()
        with self.assertRaises(tc.EngineTimeout):
            e.analyse(chess.Board(), chess.engine.Limit(time=2))
        dt = time.time() - t0
        self.assertLess(dt, 2 + 15 + 5, f"took {dt:.1f}s")
        self.assertEqual(e.kills, 1)
        self.assertIsNone(e.eng)                                              # next call would start a fresh process

    def test_bulk_survives_a_hung_engine_and_records_timeouts(self):
        with tempfile.TemporaryDirectory() as d:
            t0 = time.time()
            r = tc.bulk([chess.STARTING_FEN, "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"], Path(d) / "c.jsonl",
                        depth=5, time_cap=2, workers=2, cmd=[PY, str(self.fake)], max_minutes=2)
            self.assertLess(time.time() - t0, 2 + 15 + 25)
            self.assertEqual(r["timeouts"], 2)
            r2 = tc.bulk([chess.STARTING_FEN], Path(d) / "c.jsonl", depth=5, time_cap=2, workers=1, cmd=[PY, str(self.fake)])
            self.assertEqual(r2["searched"], 0)                                # the timeout is cached: skipped, not retried

    def test_bulk_real_engine_resumable(self):
        fens = [chess.STARTING_FEN, "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
                "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3"]
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "b.jsonl"
            r = tc.bulk(fens, p, depth=8, time_cap=3, multipv=2, workers=2)
            self.assertEqual(r["searched"], 3); self.assertEqual(r["timeouts"], 0)
            self.assertTrue(all(len(v) == 2 for v in r["results"].values()))
            r2 = tc.bulk(fens, p, depth=8, time_cap=3, multipv=2, workers=2)
            self.assertEqual(r2["searched"], 0); self.assertEqual(r2["cached"], 3)
            r3 = tc.bulk(fens + ["4k3/8/8/8/8/8/8/4K2R w K - 0 1"], p, depth=8, time_cap=3, multipv=2, workers=2)
            self.assertEqual(r3["searched"], 1)                                # only the new position
            r4 = tc.bulk(fens + ["4k3/8/8/8/8/8/8/4K2R w - - 0 1"], p, depth=8, time_cap=3, multipv=2, workers=1, max_minutes=0)
            self.assertTrue(r4["stopped_by_time"] or r4["searched"] <= 1)


if __name__ == "__main__":
    unittest.main()

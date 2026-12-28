"""Table of contents of a course: how its lines are grouped into numbered chapters, like a Chessable course.

`openings2/courses/<id>.txt` holds the moves and notes (checked by the engine). `openings2/courses/<id>.toc` only says
how they are shown: the parts, the chapters, the order inside a chapter and the short name of each line. compile_courses2.py
applies it last, so moving a line to another chapter never touches a move, a note, a line id or a node id (= saved progress).

Format (one entry per line, `#` = comment):
  quick: <intro of the Quickstart chapter>
  q: <lineId>@<plies> | <title> | <intro>      a short version: the first <plies> plies of that line, as its own line "q-<lineId>"
  part: <title>                                a heading above the chapters that follow
  ## <chapterId> | <title> | <lineId>@<plies>  a chapter; the last field is the position on its board
  > <intro>
  <lineId> | <title>                           a line of the chapter, in learning order ("know the idea" lines are shown last)
Every line of the course must stand in exactly one chapter.

Result in courses2.json: chapters get "part", "board" (moves), "share" (how often you get there, Lichess 1200-1600); the first
chapter is "quick"; lines get "quick" (bool); "learn", "parent" and "split" follow the new order.
"""
import re
from pathlib import Path
import chess
from common import explorer, pos_key

MIN_SHARED = 3          # a line that shares fewer plies than this with every earlier line starts from scratch


class TocError(ValueError):
    pass


def parse(text):
    toc = {"quick": "", "q": [], "chapters": []}
    part = ch = None

    def at(s):
        m = re.fullmatch(r"([\w-]+)@(\d+)", s)
        if not m: raise TocError(f"expected <line>@<plies>, got {s!r}")
        return m[1], int(m[2])

    for no, raw in enumerate(text.splitlines(), 1):
        s = raw.strip()
        if not s or (s.startswith("#") and not s.startswith("##")): continue
        try:
            if s.startswith("quick:"): toc["quick"] = s[6:].strip()
            elif s.startswith("q:"):
                ref, title, intro = [x.strip() for x in s[2:].split("|")]
                toc["q"].append((*at(ref), title, intro))
            elif s.startswith("part:"): part = s[5:].strip()
            elif s.startswith("##"):
                cid, title, board = [x.strip() for x in s[2:].split("|")]
                ch = {"id": cid, "title": title, "board": at(board), "intro": "", "part": part, "lines": []}
                toc["chapters"].append(ch)
            elif s.startswith(">"): ch["intro"] = s[1:].strip()
            else:
                lid, title = [x.strip() for x in s.split("|")]
                ch["lines"].append((lid, title))
        except (ValueError, TypeError) as e:
            raise TocError(f"line {no}: {e}: {s[:80]}") from None
    return toc


def shared(a, b):
    n = 0
    while n < min(len(a), len(b)) and a[n] == b[n]: n += 1
    return n


def visits(course, own, stats, kmax=9, floor=2e-4):
    """How often each chapter is reached when you play the course moves and the opponent plays what Lichess players rated
    1200-1600 play. own: position key -> chapter id, for the positions only that chapter has. Follows positions, so other
    move orders count too. Out of the games where White's first move belongs to the course."""
    mine, firsts = {}, set()
    for l in course["lines"]:
        firsts.add(course["nodes"][l["nodes"][0]]["san"])
        for i in l["nodes"]:
            n = course["nodes"][i]
            if n["mine"]: mine.setdefault(n["k"], n["san"])
    white, got, total = course["side"] == "white", {}, 0.0

    def go(b, p, seen):
        k = pos_key(b)
        ch = own.get(k)
        if ch and ch not in seen: got[ch] = got.get(ch, 0) + p; seen = seen | {ch}
        if b.ply() > 2 * kmax: return
        if (b.turn == chess.WHITE) == white:
            if k in mine: b.push_san(mine[k]); go(b, p, seen); b.pop()
            return
        st = stats.get(k)
        for san, n, *_ in (st["m"] if st else []):
            q = p * n / st["n"]
            if q < floor or (not b.ply() and san not in firsts): continue
            b.push_san(san); go(b, q, seen); b.pop()

    if not white:
        st = stats.get(pos_key(chess.Board()))
        total = sum(n for san, n, *_ in st["m"] if san in firsts) / st["n"] if st else 0
    go(chess.Board(), 1.0, frozenset())
    return {ch: v / (total or 1.0) for ch, v in got.items()}


def apply(course, toc, stats):
    """rewrite chapters / learn / titles / parents of a compiled course (in place)"""
    nodes, by = course["nodes"], {l["id"]: l for l in course["lines"]}
    placed = [lid for ch in toc["chapters"] for lid, _ in ch["lines"]]
    problems = [f"unknown line {x}" for x in placed if x not in by] + [f"line {x} is in no chapter" for x in by if x not in placed] \
        + [f"line {x} stands twice" for x in sorted({x for x in placed if placed.count(x) > 1})]
    for lid, n, *_ in toc["q"]:
        if lid not in by: problems.append(f"quickstart: unknown line {lid}")
        elif not 0 < n <= len(by[lid]["nodes"]): problems.append(f"quickstart: {lid} has no ply {n}")
        elif not nodes[by[lid]["nodes"][n - 1]]["mine"]: problems.append(f"quickstart: {lid}@{n} must end on your own move")
    for ch in toc["chapters"]:
        if ch["board"][0] not in by: problems.append(f"chapter {ch['id']}: unknown board line {ch['board'][0]}")
    if problems: raise TocError(f"{course['id']}.toc: " + "; ".join(problems))

    chapters = []
    for ch in toc["chapters"]:
        ls = [lid for lid, _ in ch["lines"]]
        for lid, title in ch["lines"]: by[lid].update(title=title, ch=ch["id"], quick=False)
        ls.sort(key=lambda x: by[x]["idea"])                               # "know the idea" lines last (stable sort)
        lid, n = ch["board"]
        chapters.append({"id": ch["id"], "title": ch["title"], "intro": ch["intro"], "part": ch["part"], "lines": ls,
                         "trunk": next(x for x in ls), "mixed": False, "board": by[lid]["nodes"][:n]})
    quick = []
    for lid, n, title, intro in toc["q"]:
        src = by[lid]; ids = src["nodes"][:n]
        quick.append({"id": "q-" + lid, "ch": "quick", "title": title, "intro": intro, "kind": src["kind"], "nodes": ids, "to": None,
                      "reach": src["reach"], "ev": nodes[ids[-1]]["ev"], "trunk": False, "parent": None, "split": None, "twins": [],
                      "idea": False, "quick": True})
    if quick:
        chapters.insert(0, {"id": "quick", "title": "Quickstart", "intro": toc["quick"], "part": None, "lines": [l["id"] for l in quick],
                            "trunk": quick[0]["id"], "mixed": True, "board": quick[0]["nodes"][:3 if course["side"] == "white" else 2]})
    course["lines"] = quick + course["lines"]
    by = {l["id"]: l for l in course["lines"]}

    # learning order = reading order; each line continues the earlier line it shares the longest start with
    order = [x for ch in chapters for x in ch["lines"]]
    learn = [x for x in order if not by[x]["idea"]]
    for lid in order:
        l = by[lid]
        cand = [x for x in (learn if l["idea"] else learn[:learn.index(lid)])]
        best = max(cand, default=None, key=lambda x: (shared(by[x]["nodes"], l["nodes"]), x == "q-" + lid, by[x]["ch"] == l["ch"], -learn.index(x)))
        n = shared(by[best]["nodes"], l["nodes"]) if best else 0
        l["trunk"] = lid == next(ch for ch in chapters if ch["id"] == l["ch"])["trunk"]
        l["parent"], l["split"] = (best, n) if MIN_SHARED <= n < len(l["nodes"]) else (None, None)
    course["learn"], course["start"] = learn, [l["id"] for l in quick]

    # how often you reach a chapter
    own = {}
    for l in course["lines"]:
        if l["ch"] == "quick": continue
        b = chess.Board()
        for i in l["nodes"]:
            b.push_uci(nodes[i]["uci"]); own.setdefault(pos_key(b), set()).add(l["ch"])
    share = visits(course, {k: next(iter(v)) for k, v in own.items() if len(v) == 1}, stats)
    for ch in chapters: ch["share"] = round(share[ch["id"]], 4) if ch["id"] in share else None

    # notes that send you to another line name it by its id: show the name
    names = {l["id"]: l["title"] for l in course["lines"] if not l["quick"]}
    pat = re.compile(r"\b(lines?) (" + "|".join(sorted(map(re.escape, names), key=len, reverse=True)) + r")(?![\w-])")
    fix = lambda s: pat.sub(lambda m: f"{m[1]} “{names[m[2]]}”", s) if s else s
    for l in course["lines"]: l["intro"] = fix(l["intro"])
    for t in course["traps"]: t["intro"] = fix(t["intro"])
    for n in nodes.values(): n["c"] = fix(n["c"])
    course["chapters"] = chapters
    return course


def apply_file(course, folder):
    p = Path(folder) / f"{course['id']}.toc"
    return apply(course, parse(p.read_text(encoding="utf-8")), explorer().get("stats", {})) if p.exists() else course

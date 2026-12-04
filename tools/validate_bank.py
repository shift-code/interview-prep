"""Validates the question bank in src/InterviewPrep/web/data.

Checks every category file listed in index.json:
  - required fields and types (l: 0..3, q, a non-empty, k: list of key concepts)
  - no duplicate questions inside the bank
  - every level is represented in each category
Run: python tools/validate_bank.py   (exit code 1 on errors)
"""
import json
import sys
from collections import Counter
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "src" / "InterviewPrep" / "web" / "data"


def check_translations(ids: list[str]) -> list[str]:
    """data/<lang>/<id>.json must mirror the Russian file: same questions in the same order, linked via `src`."""
    errors: list[str] = []
    for lang_dir in sorted(p for p in DATA.iterdir() if p.is_dir()):
        lang = lang_dir.name
        done = 0
        for cid in ids:
            path = lang_dir / f"{cid}.json"
            if not path.exists():
                continue
            ru = json.loads((DATA / f"{cid}.json").read_text(encoding="utf-8"))
            tr = json.loads(path.read_text(encoding="utf-8"))
            where = f"{lang}/{cid}"
            for field in ("id", "name", "mono", "color", "questions"):
                if field not in tr:
                    errors.append(f"{where}: missing '{field}'")
            if tr.get("id") != cid:
                errors.append(f"{where}: id mismatch")
            if tr.get("mono") != ru.get("mono") or tr.get("color") != ru.get("color"):
                errors.append(f"{where}: mono/color must equal the Russian file")
            rq, tq = ru["questions"], tr.get("questions", [])
            if len(rq) != len(tq):
                errors.append(f"{where}: {len(tq)} questions, Russian has {len(rq)}")
            for i, (a, b) in enumerate(zip(rq, tq)):
                if b.get("src") != a["q"]:
                    errors.append(f"{where}[{i}]: 'src' must be the exact Russian question text")
                if b.get("l") != a["l"]:
                    errors.append(f"{where}[{i}]: level differs from the Russian question")
                if not str(b.get("q", "")).strip() or not str(b.get("a", "")).strip():
                    errors.append(f"{where}[{i}]: empty question or answer")
                k = b.get("k")
                if not isinstance(k, list) or not k or not all(isinstance(x, str) and x.strip() for x in k):
                    errors.append(f"{where}[{i}]: 'k' must be a non-empty list of strings")
            done += 1
        print(f"{lang}: {done}/{len(ids)} categories translated")
    return errors


def main() -> int:
    errors: list[str] = []
    ids = json.loads((DATA / "index.json").read_text(encoding="utf-8"))
    seen: dict[str, str] = {}
    total = 0
    for cid in ids:
        path = DATA / f"{cid}.json"
        cat = json.loads(path.read_text(encoding="utf-8"))
        for field in ("id", "name", "mono", "color", "questions"):
            if field not in cat:
                errors.append(f"{cid}: missing '{field}'")
        if cat.get("id") != cid:
            errors.append(f"{cid}: id mismatch ({cat.get('id')})")
        levels = Counter()
        for i, q in enumerate(cat.get("questions", [])):
            where = f"{cid}[{i}]"
            if q.get("l") not in (0, 1, 2, 3):
                errors.append(f"{where}: bad level {q.get('l')!r}")
            if not str(q.get("q", "")).strip() or not str(q.get("a", "")).strip():
                errors.append(f"{where}: empty question or answer")
            k = q.get("k")
            if not isinstance(k, list) or not k or not all(isinstance(x, str) and x.strip() for x in k):
                errors.append(f"{where}: 'k' must be a non-empty list of strings")
            key = q.get("q", "").strip().lower()
            if key in seen:
                errors.append(f"{where}: duplicate of {seen[key]}")
            seen[key] = where
            levels[q.get("l")] += 1
        missing = [lvl for lvl in (0, 1, 2, 3) if not levels[lvl]]
        if missing:
            errors.append(f"{cid}: no questions for levels {missing}")
        total += len(cat.get("questions", []))
        print(f"{cid:14} {len(cat['questions']):4}  " + "  ".join(f"L{lvl}:{levels[lvl]:<3}" for lvl in range(4)))
    print(f"{'total':14} {total:4}")
    errors += check_translations(ids)
    for e in errors:
        print("ERROR", e)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())

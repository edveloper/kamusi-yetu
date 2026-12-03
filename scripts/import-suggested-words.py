# Add word candidates from scripts/align-words.py to the dictionary as
# suggestions: entries awaiting review (validation_status 'pending',
# source_type 'import', human_reviewed false). The public site and the
# dictionary totals only count verified entries; Translate shows these as
# "Suggested Word", labelled as not yet checked, until a reviewer approves them.
#
#   python -I scripts/import-suggested-words.py ki reports/word-candidates/kikuyu-all.csv [--go]
#
# Only High and Medium confidence, real words (not "Same Word" rows, not
# one- or two-letter tokens), and never a headword the language already has.
# The words come from CC BY 4.0 sentence pairs, not from a translation model.
import csv, json, re, sys, urllib.request, urllib.error

sys.stdout.reconfigure(encoding="utf-8")
CODE, PATH = sys.argv[1], sys.argv[2]
GO = "--go" in sys.argv
# --include-low adds Low confidence too, for languages with speakers ready to
# review (Taita, 3 December 2026). In the Dholuo review, Low was 86% right.
INCLUDE_LOW = "--include-low" in sys.argv
env = {}
for line in open(".env.local", encoding="utf-8"):
    m = re.match(r"\s*([A-Z_]+)\s*=\s*(.*)\s*$", line)
    if m:
        env[m.group(1)] = m.group(2).strip().strip('"').strip("'")
URL, KEY = env["NEXT_PUBLIC_SUPABASE_URL"], env["SUPABASE_SERVICE_ROLE_KEY"]
CONFIDENCE = {"High": 0.8, "Medium": 0.6, **({"Low": 0.4} if INCLUDE_LOW else {})}


def call(method, path, body=None, prefer="return=representation"):
    req = urllib.request.Request(
        f"{URL}/rest/v1/{path}", method=method,
        data=None if body is None else json.dumps(body).encode(),
        headers={"apikey": KEY, "Authorization": f"Bearer {KEY}",
                 "Content-Type": "application/json", "Prefer": prefer})
    try:
        with urllib.request.urlopen(req) as r:
            t = r.read().decode()
            return json.loads(t) if t else None
    except urllib.error.HTTPError as e:
        raise SystemExit(f"{e.code} {e.read().decode()[:500]}")


lang = call("GET", f"languages?select=id&code=eq.{CODE}")[0]["id"]
existing, offset = set(), 0
while True:
    page = call("GET", f"entries?select=headword&language_id=eq.{lang}&order=id&limit=1000&offset={offset}")
    existing |= {e["headword"].strip().lower() for e in page}
    if len(page) < 1000:
        break
    offset += 1000

rows = list(csv.reader(open(PATH, encoding="utf-8-sig")))[1:]
picked, skipped = [], {"low": 0, "same word": 0, "short": 0, "already in dictionary": 0}
seen = set()
for r in rows:
    word, sw, conf, kind = r[1].strip(), r[2].strip().lower(), r[5], r[8]
    if conf not in CONFIDENCE:
        skipped["low"] += 1; continue
    if kind:
        skipped["same word"] += 1; continue
    if len(word) <= 2:
        skipped["short"] += 1; continue
    if word.lower() in existing or word.lower() in seen:
        skipped["already in dictionary"] += 1; continue
    seen.add(word.lower())
    picked.append({"word": word, "sw": sw, "conf": conf,
                   "examples": [(r[10], r[11]), (r[12], r[13])], "sources": r[16]})

print(CODE, "to add", len(picked), skipped)
if not GO:
    print("dry run; --go to write"); sys.exit()

REF = ("Suggested by matching words across CC BY 4.0 sentence pairs ({sources}). "
       "Not yet checked by a speaker.")
for i in range(0, len(picked), 200):
    batch = picked[i:i + 200]
    created = call("POST", "entries?select=id,headword", [{
        "language_id": lang, "headword": x["word"], "swahili_translation": x["sw"],
        "primary_definition": x["sw"], "validation_status": "pending", "human_reviewed": False,
        "confidence": CONFIDENCE[x["conf"]], "trust_score": 0, "source_type": "import",
        "licence": "CC-BY-4.0", "source_reference": REF.format(sources=x["sources"] or "sentence pairs"),
    } for x in batch])
    ids = {c["headword"]: c["id"] for c in created}
    examples = [{"entry_id": ids[x["word"]], "example_text": t, "swahili_translation": s,
                 "source_name": x["sources"], "validation_status": "pending"}
                for x in batch for (t, s) in x["examples"] if t and s]
    if examples:
        call("POST", "entry_usage_examples", examples, prefer="return=minimal")
    print("added", i + len(batch))

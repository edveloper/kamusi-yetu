# English meanings found by scripts/align-words.py against English sentence
# pairs (bridge "en"), added as suggestions awaiting review:
#   - a suggested entry with no English yet gets it on the entry itself;
#   - a checked entry gets a suggested extra sense (entry_senses, pending),
#     so nothing unchecked is written into a checked entry;
#   - a word the language does not have yet becomes a suggested entry.
#
#   python -I scripts/import-english-suggestions.py luo reports/word-candidates/dholuo-english-all.csv [--go]
import csv, json, re, sys, urllib.request, urllib.error

sys.stdout.reconfigure(encoding="utf-8")
CODE, PATH = sys.argv[1], sys.argv[2]
GO = "--go" in sys.argv
env = {}
for line in open(".env.local", encoding="utf-8"):
    m = re.match(r"\s*([A-Z_]+)\s*=\s*(.*)\s*$", line)
    if m:
        env[m.group(1)] = m.group(2).strip().strip('"').strip("'")
URL, KEY = env["NEXT_PUBLIC_SUPABASE_URL"], env["SUPABASE_SERVICE_ROLE_KEY"]
# --include-low adds Low confidence too, for languages with speakers ready to review.
CONFIDENCE = {"High": 0.8, "Medium": 0.6, **({"Low": 0.4} if "--include-low" in sys.argv else {})}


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
entries, offset = {}, 0
while True:
    page = call("GET", f"entries?select=id,headword,english_translation,validation_status,source_type"
                       f"&language_id=eq.{lang}&order=id&limit=1000&offset={offset}")
    for e in page:
        entries[e["headword"].strip().lower()] = e
    if len(page) < 1000:
        break
    offset += 1000

REF = ("Suggested by matching words across CC BY 4.0 sentence pairs ({sources}). "
       "Not yet checked by a speaker.")
plan = {"fill": [], "sense": [], "new": []}
skipped = {"low": 0, "same word": 0, "short": 0, "already has it": 0, "archived": 0}
for r in list(csv.reader(open(PATH, encoding="utf-8-sig")))[1:]:
    word, en, conf, kind = r[1].strip(), r[2].strip().lower(), r[5], r[8]
    if conf not in CONFIDENCE:
        skipped["low"] += 1; continue
    if kind:
        skipped["same word"] += 1; continue
    if len(word) <= 2:
        skipped["short"] += 1; continue
    item = {"word": word, "en": en, "conf": conf, "sources": r[16],
            "examples": [(r[10], r[11]), (r[12], r[13])]}
    e = entries.get(word.lower())
    if not e:
        plan["new"].append(item); continue
    if e["validation_status"] == "archived":
        skipped["archived"] += 1; continue
    have = re.split(r"[;,/]", (e["english_translation"] or "").lower())
    if en in [h.strip() for h in have]:
        skipped["already has it"] += 1; continue
    if e["validation_status"] == "pending" and e["source_type"] == "import" and not e["english_translation"]:
        plan["fill"].append((e, item))
    else:
        plan["sense"].append((e, item))

print(CODE, {k: len(v) for k, v in plan.items()}, skipped)
if not GO:
    print("dry run; --go to write"); sys.exit()

for e, x in plan["fill"]:
    call("PATCH", f"entries?id=eq.{e['id']}", {"english_translation": x["en"]}, prefer="return=minimal")

ids = [e["id"] for e, _ in plan["sense"]]
taken, had = {}, set()
for i in range(0, len(ids), 100):
    for s in call("GET", f"entry_senses?select=entry_id,position,english_translation&entry_id=in.({','.join(ids[i:i + 100])})"):
        taken[s["entry_id"]] = max(taken.get(s["entry_id"], 1), s["position"])
        had.add((s["entry_id"], (s["english_translation"] or "").strip().lower()))
plan["sense"] = [(e, x) for e, x in plan["sense"] if (e["id"], x["en"]) not in had]
senses = [{"entry_id": e["id"], "position": taken.get(e["id"], 1) + 1, "english_translation": x["en"],
           "validation_status": "pending",
           "usage_note": REF.format(sources=x["sources"] or "sentence pairs")} for e, x in plan["sense"]]
for i in range(0, len(senses), 200):
    call("POST", "entry_senses", senses[i:i + 200], prefer="return=minimal")

for i in range(0, len(plan["new"]), 200):
    batch = plan["new"][i:i + 200]
    created = call("POST", "entries?select=id,headword", [{
        "language_id": lang, "headword": x["word"], "english_translation": x["en"], "primary_definition": x["en"],
        "validation_status": "pending", "human_reviewed": False, "confidence": CONFIDENCE[x["conf"]],
        "trust_score": 0, "source_type": "import", "licence": "CC-BY-4.0",
        "source_reference": REF.format(sources=x["sources"] or "sentence pairs"),
    } for x in batch])
    ids = {c["headword"]: c["id"] for c in created}
    examples = [{"entry_id": ids[x["word"]], "example_text": t, "english_translation": s,
                 "source_name": x["sources"], "validation_status": "pending"}
                for x in batch for (t, s) in x["examples"] if t and s]
    if examples:
        call("POST", "entry_usage_examples", examples, prefer="return=minimal")
print("done", {k: len(v) for k, v in plan.items()})

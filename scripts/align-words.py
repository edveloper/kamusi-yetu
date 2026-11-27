# Word candidates from sentence pairs: IBM Model 1 both ways, Viterbi links
# kept where both directions agree, then counted per word pair.
#   python -I scripts/align-words.py data/training/pairs.tsv luo sw entries.json out
# Pilot (2026-11-27): Dholuo-Kiswahili, written to reports/word-candidates/.
# Uses only the CC BY sentence pairs, no machine translation model.
import csv, json, math, re, sys
from collections import Counter, defaultdict

pairs_path, LANG, BRIDGE, entries_path, out_path = sys.argv[1:6]
TOKEN = re.compile(r"[^\W\d_]+(?:'[^\W\d_]+)?", re.UNICODE)
tok = lambda s: TOKEN.findall(s.lower())

rows = []
with open(pairs_path, encoding="utf-8") as fh:
    next(fh)
    for line in fh:
        p = line.rstrip("\n").split("\t")
        if len(p) < 5 or p[0] != LANG or p[1] != BRIDGE:
            continue
        a, b = tok(p[2]), tok(p[3])
        if 2 <= len(a) <= 40 and 2 <= len(b) <= 40:
            rows.append((a, b, p[2], p[3], p[4]))
print("pairs", len(rows))


def ibm1(src_of, tgt_of, iters=6):
    # t[f][e] = p(target word f | source word e); None is the empty word.
    t = defaultdict(lambda: defaultdict(lambda: 1.0))
    for _ in range(iters):
        count = defaultdict(lambda: defaultdict(float))
        total = defaultdict(float)
        for r in rows:
            es = src_of(r) + [None]
            for f in tgt_of(r):
                tf = t[f]
                z = sum(tf[e] for e in es)
                for e in es:
                    c = tf[e] / z
                    count[f][e] += c
                    total[e] += c
        t = defaultdict(lambda: defaultdict(lambda: 1e-9))
        for f, ce in count.items():
            for e, c in ce.items():
                t[f][e] = c / total[e]
    return t


t_bridge = ibm1(lambda r: r[0], lambda r: r[1])  # bridge word given lang word
t_lang = ibm1(lambda r: r[1], lambda r: r[0])    # lang word given bridge word
print("trained")

links = defaultdict(Counter)
lang_count, bridge_count = Counter(), Counter()
examples = defaultdict(list)
for i, (a, b, *_rest) in enumerate(rows):
    lang_count.update(set(a))
    bridge_count.update(set(b))
    fwd = {j: max(range(len(a) + 1), key=lambda k: t_bridge[f][a[k] if k < len(a) else None]) for j, f in enumerate(b)}
    back = {k: max(range(len(b) + 1), key=lambda j: t_lang[e][b[j] if j < len(b) else None]) for k, e in enumerate(a)}
    for j, k in fwd.items():
        if k < len(a) and back.get(k) == j:
            links[a[k]][b[j]] += 1
            if len(examples[(a[k], b[j])]) < 40:
                examples[(a[k], b[j])].append(i)

entries = {}
for e in json.load(open(entries_path, encoding="utf-8")):
    w = e["headword"].strip().lower()
    if " " not in w:
        entries[w] = (e.get("swahili_translation") or "", e.get("english_translation") or "")

out = []
for w, c in links.items():
    n = lang_count[w]
    if n < 8:
        continue
    (best, k), *rest = c.most_common(3)
    share = k / n                     # of the sentences with w, how often it linked to best
    back = k / bridge_count[best]     # of the sentences with best, how often it linked to w
    if share < 0.2:
        continue
    score = math.sqrt(share * back) * math.log10(k + 1)
    ex = sorted(examples[(w, best)], key=lambda i: abs(len(rows[i][0]) - 7))
    seen, picked = set(), []
    for i in ex:
        if rows[i][2] in seen:
            continue
        seen.add(rows[i][2]); picked.append(i)
        if len(picked) == 3:
            break
    known = entries.get(w)
    agrees = ""
    if known:
        agrees = "Yes" if best in tok(known[0] if BRIDGE == "sw" else known[1]) else "No"
    out.append({
        "word": w, "sentences_with_word": n, "candidate": best, "times_linked": k,
        "share": round(share, 2), "reverse_share": round(back, 2), "score": round(score, 3),
        "other_candidates": ", ".join(f"{x} ({y})" for x, y in rest),
        "in_dictionary_as": " / ".join(x for x in known if x) if known else "",
        "dictionary_agrees": agrees,
        "examples": [(rows[i][2], rows[i][3], rows[i][4]) for i in picked],
    })
out.sort(key=lambda r: -r["score"])
json.dump(out, open(out_path + ".json", "w", encoding="utf-8"), ensure_ascii=False)
print("candidates", len(out))
for limit in (300, 1000, 3000):
    print(limit, "strong" if limit <= len(out) else "", sum(1 for r in out[:limit] if r["score"] >= 0.5))
known = [r for r in out if r["dictionary_agrees"]]
print("overlap with dictionary", len(known), "agree", sum(r["dictionary_agrees"] == "Yes" for r in known))
for r in out[:60]:
    print(r["word"], "->", r["candidate"], r["score"], r["sentences_with_word"], r["other_candidates"])

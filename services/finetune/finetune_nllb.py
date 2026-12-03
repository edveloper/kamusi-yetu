# %% [markdown]
# # Fine-tuning NLLB-200 for LughaKonnect, run 3
#
# Run 1 (19 November 2026) adapted NLLB-200 distilled 1.3B (Meta, CC BY-NC
# 4.0) to Dholuo and Kikuyu. Run 2 (21 November) added Kidaw'ida (Taita),
# Kalenjin and the Luhya dialects. Run 3 starts from run 2 and:
# - trains Kamba and Somali on our own pairs (NLLB knew both a little),
# - teaches Maasai, which NLLB has never seen,
# - adds direct Dholuo-Kikuyu and Dholuo-Kalenjin pairs: the same Kiswahili
#   or English sentence translated into both languages,
# - keeps a sample of the run 2 languages so the model keeps what it learned.
#
# Pairs come from `scripts/export-training-pairs.mjs`: AfriVoices-KE, KenTrans,
# thinkKenya and Thiomi (all CC BY 4.0), with the translation test's held-out
# sentences removed. The result is still an NLLB derivative under CC BY-NC
# 4.0: free use only.
#
# At the end the notebook runs the translation test itself, on the held-out
# sentences in `heldout.tsv`, so the live translator's GPU allowance is not
# spent on it. It also compares Dholuo-Kikuyu and Dholuo-Kalenjin translated
# directly against going through Kiswahili.
#
# **Before running** (Kaggle):
# 1. Settings: Accelerator **GPU T4 x2** or **P100** (only one GPU is used), Internet **on**.
# 2. Input: your private dataset holding the new `pairs.tsv` **and** `heldout.tsv`.
# 3. Add-ons, Secrets: `HF_MODEL_TOKEN` ticked. It is needed at the start to
#    read the private run 2 model, and at the end to upload.
#
# The result goes to the `run3` branch of the same model repo, so the live
# translator keeps using run 2 until we switch. Training takes roughly 7 hours,
# the test about 20 minutes more.

# %%
MODEL_ID = "Edveloper/lughakonnect-nllb"   # private
MODEL_REVISION = "run2"                    # start from run 2
OUTPUT_REPO = "Edveloper/lughakonnect-nllb"
OUTPUT_BRANCH = "run3"
EPOCHS = 1
LEARNING_RATE = 2e-4
BATCH_SIZE = 8         # per step; GRAD_ACCUM steps make one update of 16
GRAD_ACCUM = 2
MAX_LEN = 128
DEV_SIZE = 600        # pairs kept back to watch progress (the real test is separate)
SEED = 13
# Pairs per language at most. The run 2 languages are a reminder, not the main
# course; Kamba, Maasai and Somali are what this run is for.
LIMITS = {"luo": 14000, "ki": 12000, "dav": 10000, "kal": 12000, "rag": 1000, "lri": 1000, "som": 24000}
# Kamba and Maasai have only a few thousand pairs each, so they are seen twice.
# More than that and the model starts memorising them.
REPEAT = {"kam": 2, "mas": 2}
# Direct pairs between two of our languages, found through a shared Kiswahili
# or English sentence. DIRECT_TEST of each are kept out of training entirely
# (all their sentences, in every language) to compare direct with via Kiswahili.
DIRECT = [("luo", "ki"), ("luo", "kal")]
DIRECT_LIMIT = 8000
DIRECT_TEST = 150
# The translation test: at most this many held-out sentences per language and bridge.
TEST_PER_LANG = 120

# %%
!pip install -q "transformers>=4.44,<5" "peft>=0.11,<1" sacrebleu sentencepiece accelerate
# Kaggle ships an old torchao that new peft refuses to load; LoRA does not need it.
!pip uninstall -y -q torchao

# %%
import os
# One GPU only: with two, PyTorch copies the whole model to each and gathers
# everything on the first, which ran out of memory on Kaggle's T4s.
os.environ["CUDA_VISIBLE_DEVICES"] = "0"
os.environ["PYTORCH_CUDA_ALLOC_CONF"] = "expandable_segments:True"
import glob, random, csv
from collections import Counter, defaultdict
import torch
from datasets import Dataset
from transformers import (AutoModelForSeq2SeqLM, AutoTokenizer, DataCollatorForSeq2Seq,
                          Seq2SeqTrainer, Seq2SeqTrainingArguments)
from peft import LoraConfig, get_peft_model
import sacrebleu

try:
    from kaggle_secrets import UserSecretsClient
    HF_TOKEN = UserSecretsClient().get_secret("HF_MODEL_TOKEN")
except Exception:
    HF_TOKEN = os.environ.get("HF_TOKEN")
if not HF_TOKEN:
    raise SystemExit("Attach the HF_MODEL_TOKEN secret (Add-ons, Secrets): it is needed to read the run 2 model.")
# Some library calls ask Hugging Face about the model without passing a token
# (transformers 4.57 checks every tokenizer against Mistral's), which fails on
# a private model. They all read HF_TOKEN from the environment.
os.environ["HF_TOKEN"] = HF_TOKEN

random.seed(SEED)
# LughaKonnect codes -> NLLB codes. dav, kln, rag and lri were added in run 2
# and are already in the run 2 tokenizer; Bukusu (bxk) is left out from run 3.
NLLB = {"luo": "luo_Latn", "ki": "kik_Latn", "sw": "swh_Latn", "en": "eng_Latn",
        "dav": "dav_Latn", "kal": "kln_Latn", "rag": "rag_Latn", "lri": "lri_Latn",
        "kam": "kam_Latn", "som": "som_Latn", "mas": "mas_Latn"}
# New in run 3: Maasai, starting as a copy of Dholuo (both Nilotic).
NEW = {"mas_Latn": "luo_Latn"}

def find(name):
    found = glob.glob(f"/kaggle/input/**/{name}", recursive=True)
    if not found:
        raise SystemExit(f"No {name} in the input dataset. Upload pairs.tsv and heldout.tsv from data/training/.")
    return found[0]

def read_tsv(path):
    with open(path, encoding="utf-8") as f:
        return list(csv.DictReader(f, delimiter="\t", quoting=csv.QUOTE_NONE))

path = find("pairs.tsv")
rows = read_tsv(path)
heldout = read_tsv(find("heldout.tsv"))
print(len(rows), "pairs from", path, Counter(r["lang"] for r in rows))
missing = {"kam", "som", "mas"} - {r["lang"] for r in rows}
if missing:
    raise SystemExit(f"This pairs.tsv has no {sorted(missing)}: it is the run 2 file. Upload the new one as a new dataset version.")

# Direct pairs: the same bridge sentence translated into two of our languages.
norm = lambda s: " ".join(s.lower().split())
by_bridge = defaultdict(dict)   # lang -> (bridge, sentence) -> text
for r in rows:
    by_bridge[r["lang"]].setdefault((r["bridge"], norm(r["translation"])), r["text"])
direct, direct_test, test_texts = [], [], set()
for a, b in DIRECT:
    shared = sorted(set(by_bridge[a]) & set(by_bridge[b]))
    random.shuffle(shared)
    for i, key in enumerate(shared):
        pair = {"a": a, "b": b, "a_text": by_bridge[a][key], "b_text": by_bridge[b][key],
                "bridge": key[0], "bridge_text": key[1]}
        if i < DIRECT_TEST:
            direct_test.append(pair)
            test_texts |= {pair["a_text"], pair["b_text"], key[1]}
        elif i < DIRECT_TEST + DIRECT_LIMIT:
            direct.append(pair)
    print(f"{a}-{b}: {len(shared)} shared sentences, {min(len(shared), DIRECT_TEST)} kept for the test")
# Sentences in the direct test are not trained on in any language or direction.
rows = [r for r in rows if r["text"] not in test_texts and norm(r["translation"]) not in test_texts]
direct = [p for p in direct if p["a_text"] not in test_texts and p["b_text"] not in test_texts]

by_lang = defaultdict(list)
for r in rows:
    by_lang[r["lang"]].append(r)
chosen = []
for lang, items in by_lang.items():
    random.shuffle(items)
    items = items[:LIMITS.get(lang, len(items))]
    chosen += items * REPEAT.get(lang, 1)
print("chosen", Counter(r["lang"] for r in chosen))

# Both directions for every pair, so the model gets better at going into each
# language as well as out of it.
examples = []
for r in chosen:
    lang, bridge = NLLB[r["lang"]], NLLB[r["bridge"]]
    examples.append({"src": r["text"], "tgt": r["translation"], "src_lang": lang, "tgt_lang": bridge})
    examples.append({"src": r["translation"], "tgt": r["text"], "src_lang": bridge, "tgt_lang": lang})
for p in direct:
    a, b = NLLB[p["a"]], NLLB[p["b"]]
    examples.append({"src": p["a_text"], "tgt": p["b_text"], "src_lang": a, "tgt_lang": b})
    examples.append({"src": p["b_text"], "tgt": p["a_text"], "src_lang": b, "tgt_lang": a})
print("direct pairs", Counter(f'{p["a"]}-{p["b"]}' for p in direct))
random.shuffle(examples)
# No dev pair may appear in training, in either direction or as a repeat.
dev = examples[:DEV_SIZE]
dev_keys = {(e["src"], e["tgt"]) for e in dev} | {(e["tgt"], e["src"]) for e in dev}
train = [e for e in examples[DEV_SIZE:] if (e["src"], e["tgt"]) not in dev_keys]
print(len(train), "training examples,", len(dev), "dev")

# %%
tokenizer = AutoTokenizer.from_pretrained(MODEL_ID, revision=MODEL_REVISION, token=HF_TOKEN)
for code in ("dav_Latn", "kln_Latn", "rag_Latn", "lri_Latn"):  # run 2's codes must be there
    assert tokenizer.convert_tokens_to_ids(code) != tokenizer.unk_token_id, f"{code} missing: is this the run 2 tokenizer?"
tokenizer.add_special_tokens({"additional_special_tokens": list(NEW)}, replace_additional_special_tokens=False)
NEW_IDS = [tokenizer.convert_tokens_to_ids(code) for code in NEW]
FIRST_NEW = min(NEW_IDS)
assert NEW_IDS == list(range(FIRST_NEW, FIRST_NEW + len(NEW))), NEW_IDS
for code in NEW:  # each new code must stay one token
    assert tokenizer.tokenize(code) == [code], tokenizer.tokenize(code)

def encode(ex):
    tokenizer.src_lang, tokenizer.tgt_lang = ex["src_lang"], ex["tgt_lang"]
    return tokenizer(ex["src"], text_target=ex["tgt"], max_length=MAX_LEN, truncation=True)

train_ds = Dataset.from_list(train).map(encode, remove_columns=["src", "tgt", "src_lang", "tgt_lang"])
dev_ds = Dataset.from_list(dev).map(encode, remove_columns=["src", "tgt", "src_lang", "tgt_lang"])

# %%
model = AutoModelForSeq2SeqLM.from_pretrained(MODEL_ID, revision=MODEL_REVISION, dtype=torch.float32, token=HF_TOKEN)
model.resize_token_embeddings(len(tokenizer))
emb = model.get_input_embeddings().weight
with torch.no_grad():
    for code, like in NEW.items():
        row = emb[tokenizer.convert_tokens_to_ids(like)]
        # A little noise, so the new code does not start identical to its model.
        emb[tokenizer.convert_tokens_to_ids(code)] = row + torch.randn_like(row) * row.std() * 0.1

# Recompute activations instead of storing them: slower, but fits a 16 GB GPU.
# Non-reentrant: NLLB's scaled embeddings bypass the hook the older mode relies on.
model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})
lora = LoraConfig(r=16, lora_alpha=32, lora_dropout=0.05, task_type="SEQ_2_SEQ_LM",
                  target_modules=["q_proj", "k_proj", "v_proj", "out_proj", "fc1", "fc2"])
model = get_peft_model(model, lora)

# The new language codes need embeddings of their own. LoRA leaves embeddings
# frozen, and training the whole 256k-row table would not fit, so the new rows
# get a small trainable correction (1024 numbers each), added wherever a new
# code is looked up. It is folded into the table before upload.
class NewCodes(torch.nn.Module):
    def __init__(self, n, dim):
        super().__init__()
        self.delta = torch.nn.Parameter(torch.zeros(n, dim))

    def hook(self, module, inputs, output):
        ids = inputs[0]
        index = ids - FIRST_NEW
        mine = (index >= 0) & (index < self.delta.shape[0])
        if not mine.any():
            return output
        add = self.delta[index.clamp(0, self.delta.shape[0] - 1)] * mine.unsqueeze(-1).to(output.dtype)
        return output + add.to(output.dtype) * getattr(module, "embed_scale", 1.0)

new_codes = NewCodes(len(NEW_IDS), emb.shape[1])
model.base_model.model.add_module("new_codes", new_codes)
# After resizing, the encoder and decoder may share one lookup object, which
# named_modules() would list only once; each distinct object is hooked once.
lookups = {id(m): m for name, m in model.named_modules(remove_duplicate=False)
           if name.endswith(("embed_tokens", "shared"))}
hooked = [m.register_forward_hook(new_codes.hook) for m in lookups.values()]
print("embedding lookups hooked:", len(hooked))
assert hooked
model.print_trainable_parameters()

# %%
def translate(texts, src, tgt, m):
    m.eval()  # generating in training mode drops the decoder cache and gives "? ? ?"
    tokenizer.src_lang = src
    batch = tokenizer(texts, return_tensors="pt", padding=True, truncation=True, max_length=MAX_LEN).to(m.device)
    with torch.no_grad():
        out = m.generate(**batch, forced_bos_token_id=tokenizer.convert_tokens_to_ids(tgt),
                         max_new_tokens=MAX_LEN, num_beams=4)
    return tokenizer.batch_decode(out, skip_special_tokens=True)

def dev_chrf(m, n=300):
    """chrF on the dev examples, overall and per language pair."""
    groups = defaultdict(lambda: ([], []))
    for ex in dev[:n]:
        hyp = translate([ex["src"]], ex["src_lang"], ex["tgt_lang"], m)[0]
        for key in ("all", f'{ex["src_lang"][:3]}>{ex["tgt_lang"][:3]}'):
            groups[key][0].append(hyp)
            groups[key][1].append(ex["tgt"])
    m.train()
    return {k: round(sacrebleu.corpus_chrf(h, [r]).score, 1) for k, (h, r) in sorted(groups.items())}

model.to("cuda")
print("dev chrF before:", dev_chrf(model))

# %%
steps = len(train_ds) // (BATCH_SIZE * GRAD_ACCUM) * EPOCHS
print(steps, "updates")
args = Seq2SeqTrainingArguments(
    output_dir="/kaggle/working/run",
    num_train_epochs=EPOCHS,
    learning_rate=LEARNING_RATE,
    per_device_train_batch_size=BATCH_SIZE,
    per_device_eval_batch_size=BATCH_SIZE,
    gradient_accumulation_steps=GRAD_ACCUM,
    warmup_steps=max(1, int(steps * 0.03)),
    lr_scheduler_type="cosine",
    fp16=True,
    logging_steps=100,
    eval_strategy="steps",
    eval_steps=1000,
    save_steps=1000,
    save_total_limit=2,
    report_to="none",
    seed=SEED,
)
trainer = Seq2SeqTrainer(model=model, args=args, train_dataset=train_ds, eval_dataset=dev_ds,
                         data_collator=DataCollatorForSeq2Seq(tokenizer, model=model))
trainer.train()

# %%
print("dev chrF after:", dev_chrf(model))
for ex in dev[:8]:
    print(ex["src_lang"], "->", ex["tgt_lang"], "|", ex["src"])
    print("   model:", translate([ex["src"]], ex["src_lang"], ex["tgt_lang"], model)[0])
    print("   real: ", ex["tgt"])

# %%
# Always keep the trained adapter and the new codes (small) in the output, so
# the work is never lost.
model.save_pretrained("/kaggle/working/adapter")
tokenizer.save_pretrained("/kaggle/working/adapter")
torch.save(new_codes.delta.detach().cpu(), "/kaggle/working/adapter/new_codes.pt")
print("Adapter saved to /kaggle/working/adapter")

for h in hooked:
    h.remove()
merged = model.merge_and_unload()
with torch.no_grad():
    table = merged.get_input_embeddings()
    table.weight[FIRST_NEW:FIRST_NEW + len(NEW_IDS)] += new_codes.delta.detach().to(table.weight.dtype)
del merged.new_codes  # folded in; not part of the saved model
# Without the hooks the merged model must translate just as well.
print("check after merging:", translate([dev[0]["src"]], dev[0]["src_lang"], dev[0]["tgt_lang"], merged))
merged.save_pretrained("/kaggle/working/merged", safe_serialization=True)
tokenizer.save_pretrained("/kaggle/working/merged")

from huggingface_hub import create_branch
create_branch(OUTPUT_REPO, branch=OUTPUT_BRANCH, token=HF_TOKEN, exist_ok=True)
merged.push_to_hub(OUTPUT_REPO, token=HF_TOKEN, revision=OUTPUT_BRANCH, private=True,
                   commit_message="Run 3: trains Kamba and Somali, adds Maasai, direct Dholuo-Kikuyu and Dholuo-Kalenjin")
tokenizer.push_to_hub(OUTPUT_REPO, token=HF_TOKEN, revision=OUTPUT_BRANCH, private=True)
print("Uploaded to", OUTPUT_REPO, "branch", OUTPUT_BRANCH)

# %% [markdown]
# ## The translation test
#
# Held-out sentences the model never saw, translated into and out of each
# language, scored with chrF against the speaker's own translation. Then the
# direct pairs: Dholuo to Kikuyu (and back, and Kalenjin) translated straight,
# and through Kiswahili the way the live translator does today. Copy the two
# tables back into the chat; the scores are also saved in
# /kaggle/working/test_scores.json.

# %%
import json

def translate_many(texts, src, tgt, m, batch=16):
    out = []
    for i in range(0, len(texts), batch):
        out += translate(texts[i:i + batch], src, tgt, m)
    return out

def chrf(hyps, refs):
    return round(sacrebleu.corpus_chrf(hyps, [refs]).score, 1)

merged.to("cuda")
scores = {"heldout": {}, "direct": {}}
groups = defaultdict(list)
for r in heldout:
    if r["lang"] in NLLB and r["bridge"] in NLLB:
        groups[(r["lang"], r["bridge"])].append(r)
print(f"{'language':<6}{'bridge':<8}{'n':>5}{'into bridge':>14}{'from bridge':>14}")
for (lang, bridge), items in sorted(groups.items()):
    items = items[:TEST_PER_LANG]
    texts, trans = [r["text"] for r in items], [r["translation"] for r in items]
    into = chrf(translate_many(texts, NLLB[lang], NLLB[bridge], merged), trans)
    out_of = chrf(translate_many(trans, NLLB[bridge], NLLB[lang], merged), texts)
    scores["heldout"][f"{lang}-{bridge}"] = {"n": len(items), "into_bridge": into, "from_bridge": out_of}
    print(f"{lang:<6}{bridge:<8}{len(items):>5}{into:>14}{out_of:>14}")

print()
print(f"{'pair':<10}{'n':>5}{'direct':>10}{'via Kiswahili':>16}")
for a, b in DIRECT:
    tests = [p for p in direct_test if p["a"] == a and p["b"] == b]
    for src, tgt in ((a, b), (b, a)):
        srcs = [p[f"{'a' if src == a else 'b'}_text"] for p in tests]
        refs = [p[f"{'a' if tgt == a else 'b'}_text"] for p in tests]
        straight = chrf(translate_many(srcs, NLLB[src], NLLB[tgt], merged), refs)
        swahili = translate_many(srcs, NLLB[src], NLLB["sw"], merged)
        pivot = chrf(translate_many(swahili, NLLB["sw"], NLLB[tgt], merged), refs)
        scores["direct"][f"{src}-{tgt}"] = {"n": len(tests), "direct": straight, "via_sw": pivot}
        print(f"{src + '>' + tgt:<10}{len(tests):>5}{straight:>10}{pivot:>16}")

with open("/kaggle/working/test_scores.json", "w") as f:
    json.dump(scores, f, indent=1)
print("Saved /kaggle/working/test_scores.json")

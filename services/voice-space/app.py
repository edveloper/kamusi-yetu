# LughaKonnect reading-aloud service (Hugging Face Space, ZeroGPU).
#
# Two sets of voices, each used only where speakers accepted it in the
# December 2026 listening test:
#   mms   Meta's MMS voices: Kiswahili, Somali, Kikuyu. Small enough for the
#         processor, so they cost none of the GPU allowance. They run in
#         their own process (mms_worker.py says why).
#   omni  OmniVoice (k2-fsa): Dholuo, Kalenjin, Taita, Kamba. Needs the GPU.
#         The voice is invented from a description, never copied from a person.
#         Every try is played to a speech recogniser (Meta's MMS) and the one
#         closest to the sentence is kept, because OmniVoice sometimes returns
#         a rumble, a tone or other sounds instead of words.
# Both are CC BY-NC 4.0, so clips are free, unsold and labelled.
#
# The Space is private: only LughaKonnect's server calls it, with a token.
# Deployed by: node --env-file=.env.local scripts/deploy-translate-space.mjs voice

import base64
import io
import json
import os
import subprocess
import sys
import threading

import gradio as gr
import soundfile as sf
import spaces
import torch
import torchaudio
from omnivoice import OmniVoice
from transformers import AutoProcessor, Wav2Vec2ForCTC

from sound import even_loudness, is_speech, matches

MMS = ["sw", "som", "ki"]
OMNI = {"luo": "Luo", "kal": "Kalenjin", "dav": "Taita", "kam": "Kamba"}
VOICE = "female, young adult, moderate pitch"
MAX_CHARS = 400
# Several tries at once, round by round until one is good. "steady" follows the
# clip in voices.json, itself an invented voice that speakers accepted in the
# listening test. "invented" makes up a new voice and is only the last resort:
# in Dholuo the recogniser understood 4 of 30 of those, and every steady one.
TRIES = 3
ROUNDS = ["steady", "steady", "invented"]
# Stop as soon as a clip is this close to the sentence; never play one below MIN.
GOOD = 0.7
MIN = 0.45
HERE = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(HERE, "voices.json"), encoding="utf-8") as f:
    STEADY = json.load(f)
# The recogniser knows Dholuo and Kamba. Kalenjin and Taita are heard with
# Kiswahili ears, which is enough to tell words from noise.
EARS = {"luo": "luo", "kam": "kam", "kal": "swh", "dav": "swh"}


class MmsWorker:
    def __init__(self):
        self.lock = threading.Lock()
        self._start()

    def _start(self):
        self.process = subprocess.Popen(
            [sys.executable, os.path.join(HERE, "mms_worker.py")],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            bufsize=1,
            env={**os.environ, "CUDA_VISIBLE_DEVICES": ""},
        )
        if not self.process.stdout.readline():
            raise RuntimeError("The MMS worker did not start")

    def speak(self, text, language):
        with self.lock:
            if self.process.poll() is not None:
                self._start()
            self.process.stdin.write(json.dumps({"text": text, "language": language}) + "\n")
            answer = json.loads(self.process.stdout.readline() or '{"error": "worker stopped"}')
        if "error" in answer:
            raise gr.Error(answer["error"])
        audio, rate = sf.read(answer["path"], dtype="float32")
        os.remove(answer["path"])
        return audio, rate


mms = MmsWorker()
omni = OmniVoice.from_pretrained("k2-fsa/OmniVoice", device_map="cuda", dtype=torch.float16)
hearing = {ear: AutoProcessor.from_pretrained("facebook/mms-1b-all", target_lang=ear) for ear in set(EARS.values())}
listener = Wav2Vec2ForCTC.from_pretrained("facebook/mms-1b-all", target_lang="luo", ignore_mismatched_sizes=True, dtype=torch.float16)
for ear in hearing:
    listener.load_adapter(ear)  # fetched now, so a request never waits for it
listener.to("cuda").eval()


def _hear(clip, rate, ear):
    sound = torchaudio.functional.resample(torch.as_tensor(clip, dtype=torch.float32), rate, 16000)
    inputs = hearing[ear](sound.numpy(), sampling_rate=16000, return_tensors="pt").input_values
    with torch.inference_mode():
        ids = listener(inputs.to("cuda", torch.float16)).logits.argmax(-1)[0]
    return hearing[ear].decode(ids)


def _mp3(audio, rate):
    out = io.BytesIO()
    sf.write(out, even_loudness(audio), rate, format="MP3")
    return base64.b64encode(out.getvalue()).decode()


def _gpu_seconds(text, language):
    return int(min(60, 15 + len(text) / 8))


@spaces.GPU(duration=_gpu_seconds)
def _omni(text, code):
    ear = EARS[code]
    listener.load_adapter(ear)
    best, best_score = None, 0.0
    for mode in ROUNDS:
        if mode == "steady":
            sound, rate = sf.read(io.BytesIO(base64.b64decode(STEADY[code]["flac"])), dtype="float32")
            voice = omni.create_voice_clone_prompt(ref_audio=(torch.from_numpy(sound)[None], rate), ref_text=STEADY[code]["text"])
            how = {"voice_clone_prompt": [voice] * TRIES}
        else:
            how = {"instruct": [VOICE] * TRIES}
        clips = omni.generate(text=[text] * TRIES, language=[OMNI[code]] * TRIES, **how)
        scores = []
        for clip in clips:
            score = matches(_hear(clip, omni.sampling_rate, ear), text) if is_speech(clip, omni.sampling_rate, text) else 0.0
            scores.append(round(score, 2))
            if score > best_score:
                best, best_score = clip, score
        # Scores only: the sentence itself is never logged.
        print("scores", code, mode, scores, flush=True)
        if best_score >= GOOD:
            break
    return best if best_score >= MIN else None


def speak(text: str, language: str) -> str:
    """One sentence in, one MP3 out as base64. Empty when no try was clear enough."""
    text = " ".join(str(text or "").split())
    if not text or len(text) > MAX_CHARS:
        raise gr.Error(f"1 to {MAX_CHARS} characters")
    if language in MMS:
        return _mp3(*mms.speak(text, language))
    if language in OMNI:
        audio = _omni(text, language)
        return _mp3(audio, omni.sampling_rate) if audio is not None else ""
    raise gr.Error("No voice for this language")


demo = gr.Interface(
    fn=speak,
    inputs=[gr.Textbox(label="Text"), gr.Dropdown([*MMS, *OMNI], value="sw", label="Language")],
    outputs=gr.Textbox(label="MP3, base64"),
    title="LughaKonnect voices",
    description="MMS by Meta and OmniVoice by k2-fsa, both CC BY-NC 4.0. For LughaKonnect's own use.",
    api_name="speak",
    flagging_mode="never",
)

demo.queue(max_size=32).launch(show_error=True)

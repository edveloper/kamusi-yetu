# LughaKonnect reading-aloud service (Hugging Face Space, ZeroGPU).
#
# Two sets of voices, each used only where speakers accepted it in the
# December 2026 listening test:
#   mms   Meta's MMS voices: Kiswahili, Somali, Kikuyu. Small enough for the
#         processor, so they cost none of the GPU allowance. They run in
#         their own process (mms_worker.py says why).
#   omni  OmniVoice (k2-fsa): Dholuo, Kalenjin, Taita, Kamba. Needs the GPU.
#         The voice is invented from a description, never copied from a person.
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
from omnivoice import OmniVoice

from sound import even_loudness, is_speech

MMS = ["sw", "som", "ki"]
OMNI = {"luo": "Luo", "kal": "Kalenjin", "dav": "Taita", "kam": "Kamba"}
VOICE = "female, young adult, moderate pitch"
MAX_CHARS = 400
# Several tries at once: some come out as a rumble, and the first good one is kept.
# Some Dholuo sentences fail six times running, so up to four rounds of five.
TRIES = 5
ROUNDS = 4


class MmsWorker:
    def __init__(self):
        self.lock = threading.Lock()
        self._start()

    def _start(self):
        self.process = subprocess.Popen(
            [sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), "mms_worker.py")],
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


def _mp3(audio, rate):
    out = io.BytesIO()
    sf.write(out, even_loudness(audio), rate, format="MP3")
    return base64.b64encode(out.getvalue()).decode()


def _gpu_seconds(text, language):
    return int(min(60, 12 + len(text) / 10))


@spaces.GPU(duration=_gpu_seconds)
def _omni(text, language):
    for _ in range(ROUNDS):
        clips = omni.generate(text=[text] * TRIES, language=[language] * TRIES, instruct=[VOICE] * TRIES)
        for clip in clips:
            if is_speech(clip, omni.sampling_rate, text):
                return clip
    return None


def speak(text: str, language: str) -> str:
    """One sentence in, one MP3 out as base64. Empty when no try was clear enough."""
    text = " ".join(str(text or "").split())
    if not text or len(text) > MAX_CHARS:
        raise gr.Error(f"1 to {MAX_CHARS} characters")
    if language in MMS:
        return _mp3(*mms.speak(text, language))
    if language in OMNI:
        audio = _omni(text, OMNI[language])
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

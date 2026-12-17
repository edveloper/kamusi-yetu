# LughaKonnect reading-aloud service (Hugging Face Space, ZeroGPU).
#
# Two sets of voices, each used only where speakers accepted it in the
# December 2026 listening test:
#   mms   Meta's MMS voices: Kiswahili, Somali, Kikuyu. Small enough for the
#         processor, so they cost none of the GPU allowance.
#   omni  OmniVoice (k2-fsa): Dholuo, Kalenjin, Taita, Kamba. Needs the GPU.
#         The voice is invented from a description, never copied from a person.
# Both are CC BY-NC 4.0, so clips are free, unsold and labelled.
#
# The Space is private: only LughaKonnect's server calls it, with a token.
# Deployed by: node --env-file=.env.local scripts/deploy-translate-space.mjs voice

import base64
import io

import gradio as gr
import soundfile as sf
import spaces
import torch
from omnivoice import OmniVoice
from transformers import AutoTokenizer, VitsModel

from sound import even_loudness, is_speech

MMS = {"sw": "facebook/mms-tts-swh", "som": "facebook/mms-tts-som", "ki": "facebook/mms-tts-kik"}
OMNI = {"luo": "Luo", "kal": "Kalenjin", "dav": "Taita", "kam": "Kamba"}
VOICE = "female, young adult, moderate pitch"
MAX_CHARS = 400
# Several tries at once: some come out as a rumble, and the first good one is kept.
TRIES = 3

mms = {code: (AutoTokenizer.from_pretrained(name), VitsModel.from_pretrained(name).eval()) for code, name in MMS.items()}
omni = OmniVoice.from_pretrained("k2-fsa/OmniVoice", device_map="cuda", dtype=torch.float16)


def _mp3(audio, rate):
    out = io.BytesIO()
    sf.write(out, even_loudness(audio), rate, format="MP3")
    return base64.b64encode(out.getvalue()).decode()


def _gpu_seconds(text, language):
    return int(min(60, 12 + len(text) / 10))


@spaces.GPU(duration=_gpu_seconds)
def _omni(text, language):
    for _ in range(2):
        clips = omni.generate(text=[text] * TRIES, language=[language] * TRIES, instruct=[VOICE] * TRIES)
        for clip in clips:
            if is_speech(clip, omni.sampling_rate, text):
                return clip
    return None


def speak(text: str, language: str) -> str:
    """One sentence in, one MP3 out as base64."""
    text = " ".join(str(text or "").split())
    if not text or len(text) > MAX_CHARS:
        raise gr.Error(f"1 to {MAX_CHARS} characters")
    if language in MMS:
        tokenizer, model = mms[language]
        with torch.inference_mode():
            audio = model(**tokenizer(text, return_tensors="pt")).waveform[0].numpy()
        return _mp3(audio, model.config.sampling_rate)
    if language in OMNI:
        audio = _omni(text, OMNI[language])
        if audio is None:
            raise gr.Error("No usable clip")
        return _mp3(audio, omni.sampling_rate)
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

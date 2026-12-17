"""Meta's MMS voices in a process of their own, on the processor.

Run inside app.py they stopped the GPU voices from working: after one MMS clip,
every ZeroGPU call failed with "No CUDA GPUs are available".

Reads one JSON request a line ({"text", "language"}) and answers each with the
path of a WAV file, or an error. Prints {"ready": true} once loaded.
"""

import json
import os
import sys
import tempfile

# Libraries may print; only answers may reach the real output.
answers = os.fdopen(os.dup(1), "w", encoding="utf-8", buffering=1)
os.dup2(2, 1)

import soundfile as sf
import torch
from transformers import AutoTokenizer, VitsModel

VOICES = {"sw": "facebook/mms-tts-swh", "som": "facebook/mms-tts-som", "ki": "facebook/mms-tts-kik"}
loaded = {code: (AutoTokenizer.from_pretrained(name), VitsModel.from_pretrained(name).eval()) for code, name in VOICES.items()}
answers.write(json.dumps({"ready": True}) + "\n")

for line in sys.stdin:
    try:
        request = json.loads(line)
        tokenizer, model = loaded[request["language"]]
        with torch.inference_mode():
            audio = model(**tokenizer(request["text"], return_tensors="pt")).waveform[0].numpy()
        handle, path = tempfile.mkstemp(suffix=".wav")
        os.close(handle)
        sf.write(path, audio, model.config.sampling_rate)
        answer = {"path": path}
    except Exception as error:
        answer = {"error": f"{type(error).__name__}: {error}"[:300]}
    answers.write(json.dumps(answer) + "\n")

"""Is this clip really speech? And make every clip about equally loud.

Calibrated on the December 2026 listening test: about one OmniVoice clip in
five came out as a low rumble or near silence that listeners could not hear.
In those, 84% or more of the sound energy is below 300 Hz; in every OmniVoice
clip a listener accepted it is 37% or less. The limit does not suit other
voices: good clips from Meta's deeper MMS voices reach 91%.

Others came out as a steady tone, like a bird cooing. Speech keeps moving
between low and high sounds; those clips do not (_movement).

matches() compares what a speech recogniser heard with the sentence.
"""

import re
import unicodedata

import numpy as np

LOW_LIMIT = 0.6


def is_speech(audio, rate, text):
    audio = np.asarray(audio, dtype=np.float32).squeeze()
    # Far too short for the sentence. Normal speech is about 0.07 s a letter.
    if len(audio) < rate * max(0.4, 0.035 * len(text)):
        return False
    size = int(rate * 0.02)
    frames = audio[: len(audio) // size * size].reshape(-1, size)
    level = 20 * np.log10(np.sqrt((frames**2).mean(axis=1)) + 1e-6)
    if (level > -40).mean() < 0.5:
        return False
    power = np.abs(np.fft.rfft(frames * np.hanning(size), axis=1)) ** 2
    low = np.fft.rfftfreq(size, 1 / rate) < 300
    if power[:, low].sum() / (power.sum() + 1e-12) >= LOW_LIMIT:
        return False
    spread, change = _movement(audio, rate)
    return bool(spread >= 1.6 and change >= 0.55)


def _movement(audio, rate):
    """How much the balance of low and high sounds varies over the clip, and
    from moment to moment. Accepted clips: 1.88 and 0.68 or more. Tones: 1.57
    or less and 0.49 or less."""
    size = int(rate * 0.03)
    frames = np.stack([audio[i : i + size] for i in range(0, len(audio) - size, size // 2)]).astype(np.float64)
    power = np.abs(np.fft.rfft(frames * np.hanning(size), 1024, axis=1)) ** 2
    total = power.sum(axis=1)
    power = power[total > total.max() * 1e-3]
    pitch = np.fft.rfftfreq(1024, 1 / rate)
    edges = [0, 200, 400, 700, 1100, 1700, 2500, 3600, 5000, 7500]
    bands = np.stack([np.log(power[:, (pitch >= a) & (pitch < b)].sum(axis=1) + 1e-9) for a, b in zip(edges, edges[1:])], axis=1)
    bands -= bands.mean(axis=1, keepdims=True)
    return bands.std(axis=0).mean(), np.abs(np.diff(bands, axis=0)).mean()


def _letters(text):
    plain = unicodedata.normalize("NFD", str(text).lower())
    return re.sub(r"[^a-z]", "", plain)


def matches(heard, text):
    """0 to 1: the share of the sentence's letters the recogniser heard."""
    a, b = _letters(heard), _letters(text)
    if not a or not b:
        return 0.0
    row = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        last, row[0] = row[0], i
        for j, y in enumerate(b, 1):
            last, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, last + (x != y))
    return max(0.0, 1 - row[-1] / len(b))


def even_loudness(audio, target_db=-17.0):
    audio = np.asarray(audio, dtype=np.float32).squeeze()
    rms = float(np.sqrt((audio**2).mean())) + 1e-9
    audio = audio * (10 ** (target_db / 20) / rms)
    peak = float(np.abs(audio).max()) + 1e-9
    return audio * min(1.0, 0.95 / peak)

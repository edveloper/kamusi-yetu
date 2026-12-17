"""Is this clip really speech? And make every clip about equally loud.

Calibrated on the December 2026 listening test: about one OmniVoice clip in
five came out as a low rumble or near silence that listeners could not hear.
In those, 84% or more of the sound energy is below 300 Hz; in every OmniVoice
clip a listener accepted it is 37% or less. The limit does not suit other
voices: good clips from Meta's deeper MMS voices reach 91%.
"""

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
    return bool(power[:, low].sum() / (power.sum() + 1e-12) < LOW_LIMIT)


def even_loudness(audio, target_db=-17.0):
    audio = np.asarray(audio, dtype=np.float32).squeeze()
    rms = float(np.sqrt((audio**2).mean())) + 1e-9
    audio = audio * (10 ** (target_db / 20) / rms)
    peak = float(np.abs(audio).max()) + 1e-9
    return audio * min(1.0, 0.95 / peak)

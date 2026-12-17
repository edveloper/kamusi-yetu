"""Finds translations where the model got stuck repeating itself."""

import re

# A piece of a word four times running: "tsitsitsitsi".
INSIDE_WORD = re.compile(r"(\w{2,8}?)\1{3,}")


def is_looping(text):
    words = str(text or "").lower().split()
    for size in range(1, len(words) // 3 + 1):
        run = 0
        for i in range(len(words) - size):
            run = run + 1 if words[i] == words[i + size] else 0
            if run >= 2 * size:
                return True
    return bool(INSIDE_WORD.search(str(text or "").lower()))


def got_stuck(translation, source):
    """Looping, unless the person wrote it that way ("twende twende twende")."""
    return is_looping(translation) and not is_looping(source)

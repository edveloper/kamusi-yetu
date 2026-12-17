---
title: Lughakonnect Voice
emoji: 🔊
colorFrom: yellow
colorTo: red
sdk: gradio
sdk_version: 6.10.0
python_version: '3.12'
app_file: app.py
pinned: false
license: cc-by-nc-4.0
short_description: Reads LughaKonnect translations aloud
---

Reads translations aloud for [LughaKonnect](https://lughakonnect.co.ke), with
[MMS](https://huggingface.co/facebook/mms-tts) by Meta and
[OmniVoice](https://huggingface.co/k2-fsa/OmniVoice) by k2-fsa (both models
CC BY-NC 4.0). Private: called only by LughaKonnect's server.

The source lives in the LughaKonnect repository under `services/voice-space/`
and is uploaded with `node --env-file=.env.local scripts/deploy-translate-space.mjs voice`.

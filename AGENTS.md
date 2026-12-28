---
description: Project guidelines for vector.rush, including muting audio during visual browser inspection and verification scripts.
---

# vector.rush Agent Guidelines

## Audio Muting During Browser Visual Inspection & Automation

To avoid playing game music or synthesized sound effects over the user's speakers during automated verification or visual inspection:

1. **Always pass `--mute-audio`** whenever launching Chrome / Chromium directly (e.g., via `spawn`, CDP scripts in `scratch/`, Puppeteer, or Playwright).
2. **Always include `?mute=1`** in the URL when opening the game in a browser for visual inspection (e.g., `http://localhost:8000/?mute=1`), unless the user explicitly asks to test or inspect audio playback.
3. The client also automatically mutes music and Web Audio SFX when `navigator.webdriver === true` or `HeadlessChrome` is detected (see `src/client/audioMute.ts`). If you explicitly need to test audio in an automated browser, pass `?mute=0`.

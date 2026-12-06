# Hedgent demo video

Standalone Remotion project (not part of the pnpm workspace). 1920x1080, 30 fps, composition `HedgentDemo`.
The product UI is recreated as animated React, so no screen recordings are needed.

```sh
npm i                # once, inside video/
npm run narrate      # voiceover via the ElevenLabs CLI (needs `elevenlabs` logged in, and ffprobe)
npm run render       # writes out/hedgent-demo.mp4
```

- `npm run narrate` writes `public/narration/<id>.mp3` and `manifest.json` from `narration.json`. Existing files are kept;
  add `-- --force` to regenerate. Set `ELEVENLABS_VOICE_ID` to change the voice (default George, `JBFqnCBsd6RMkjVDRZzb`).
- Scene length is the audio length plus 0.4 s. Without the manifest the video renders silently with estimated durations.
- Preview with `npm run dev`. Edit the script and on-screen headlines in `narration.json`.

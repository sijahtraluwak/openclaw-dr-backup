# Dolphins Intuition — Video Pipeline

One-command generator for the locked documentary format: photorealistic AI dolphin
footage + an on-Bible character narrator (Finn / Echo) who **acts** in the corner and
narrates, with bottom subtitles + a signature bubble, in any of 53 languages.

Runs **on the droplet** (`root@165.232.173.166`) from inside the agent-router tree so
`googleapis` resolves and the dolphinsintuition Google auth + Kling key are available.

```
/opt/agent-router/dolphins-pipeline/     ← deploy target (run here)
```

## Everyday use — generate an episode

```bash
cd /opt/agent-router/dolphins-pipeline
node generate.js <episodeId> <langs>
# e.g.
node generate.js finn-intro en,zh
```

For each language it: translates the script → synthesises the narrator's voice
(`<locale>-Chirp3-HD-Charon` for Finn, `-Aoede` for Echo — same persona in every
language) → times subtitles → composites the paced dolphin footage with the
**expression-acting** narrator (pose switches on each sentence, cross-dissolved) →
burns subtitles + the opening bubble → uploads. It also builds one **switchable MKV
master** (neutral narrator + every audio + every subtitle track) for the website/YouTube.

Output: a standalone MP4 per language (social / embeds) + the MKV master + `.vtt` files.
Drive links are printed at the end.

### Languages
Short codes map to locales in `lib.js` (`LOCALE`): `en, gb, zh, yue, es, fr, de, it,
pt, ja, ko, ar, hi, th, vi, id, ru`. Add more from the 53 Chirp3-HD locales as needed.

## Add an episode
Create `episodes/<id>.json`:
```json
{
  "id": "finn-echolocation",
  "character": "finn",
  "baseLanguage": "en",
  "shots": ["<driveId1>", "<driveId2>", "<driveId3>"],
  "script": [
    { "text": "First sentence.", "expr": "greeting" },
    { "text": "Something wonderful.", "expr": "delight" },
    { "text": "Here's the clever bit —", "expr": "explaining" }
  ]
}
```
`expr` ∈ `greeting | delight | curiosity | explaining` (the narrator's pose for that
sentence). `shots` are Drive IDs of NatGeo-style dolphin clips (generate via Kling
`kling-v2-master` text2video; reuse the intro's three as default B-roll).

## Add / rebuild a character (one-time, heavy)
```bash
node build-character.js echo
```
Generates Echo's photoreal still from her Bible prompt (already in `characters.json`),
generates an expression-motion clip per state (prompts keep her **fully in frame** and
make `explaining` gesture toward the scene), removes the background (rembg), builds
margin-safe transparent sprites, uploads, and prints a JSON block to paste back into
`characters.json` (`canonicalStill`, `swimSource`, `sprites`). Run the same command for
Finn to regenerate his clips with the in-frame / point-right fixes.

## How the fixes are handled
- **Stays in frame:** motion prompts enforce "fully within frame, centered"; sprites are
  also padded (content 290 inside a 320 canvas) for screen-edge margin.
- **Points right at the scene:** `flipExpressions` in `characters.json` (Finn:
  `["explaining"]`) horizontally flips that pose at composite time, so the narrator in the
  bottom-LEFT corner gestures toward the dolphins on the right.
- **Background-independent:** the narrator is a matted transparent sprite — no halo on any
  ocean (dark, light, reef).

## Dependencies (already installed on the droplet)
- ffmpeg/ffprobe, Noto Sans CJK font, `rembg` in venv `/opt/finn-matte-venv`
- dolphinsintuition Google auth (`/root/rag/agents/dolphinsintuition/google_auth`)
- Kling API key in `/root/rag/agents/dolphinsintuition/.env`

See also the memory note `project-dolphins-video-template` and the Notion Character
Bibles (Finn / Echo v1.0).

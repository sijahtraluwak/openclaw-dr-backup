'use strict';
// One-command episode generator.
//   node generate.js <episodeId> <langs>
//   e.g.  node generate.js finn-intro en,zh
// Produces, per language: a burned-in standalone MP4 (expression-acting narrator,
// bottom-corner, subtitles + signature bubble). Plus one switchable multi-track MKV
// master (neutral narrator + all audio + all subtitle tracks). Uploads everything to Drive.
const fs = require('fs');
const path = require('path');
const L = require('./lib');

const NOSPACE = new Set(['zh', 'yue', 'ja']);

async function main() {
  const [episodeId, langsCsv] = process.argv.slice(2);
  if (!episodeId || !langsCsv) { console.error('usage: node generate.js <episodeId> <langs>  e.g. finn-intro en,zh'); process.exit(1); }
  const langs = langsCsv.split(',').map(s => s.trim()).filter(Boolean);
  const chars = JSON.parse(fs.readFileSync(path.join(__dirname, 'characters.json'), 'utf8'));
  const ep = JSON.parse(fs.readFileSync(path.join(__dirname, 'episodes', `${episodeId}.json`), 'utf8'));
  const char = chars[ep.character];
  if (!char) throw new Error(`unknown character ${ep.character}`);
  if (!char.sprites || !char.sprites.greeting) throw new Error(`character ${ep.character} has no sprites — run: node build-character.js ${ep.character}`);
  const flipSet = new Set(char.flipExpressions || []);

  const wd = `/tmp/pipe_${episodeId}`; fs.mkdirSync(wd, { recursive: true });
  const drive = await L.getDrive();

  console.log('· downloading shots…');
  const shotPaths = [];
  for (let i = 0; i < ep.shots.length; i++) { const p = `${wd}/shot${i}.mp4`; await L.dlDrive(drive, ep.shots[i], p); shotPaths.push(p); }

  console.log('· downloading sprites…');
  const spritePaths = {};
  for (const [expr, id] of Object.entries(char.sprites)) { const p = `${wd}/spr_${expr}.mov`; await L.dlDrive(drive, id, p); spritePaths[expr] = p; }

  const sentences = ep.script.map(s => s.text);
  const exprs = ep.script.map(s => s.expr);
  const result = { perLang: {}, master: null, mkv: null };
  const audioPaths = {}, srtPaths = {}, durations = {};

  for (const lang of langs) {
    console.log(`\n=== ${lang} ===`);
    const locale = L.LOCALE[lang]; if (!locale) throw new Error(`no locale for ${lang}`);
    const voiceFull = `${locale}-${char.voice}`;
    const cues = await L.translateSentences(sentences, lang);            // per-sentence → subtitle timing
    // TTS needs natural sentence punctuation, so synthesize from a FULL-paragraph
    // translation (concatenated fragments lack the sentence breaks Chirp3-HD chunks on).
    const scriptText = sentences.join(' ');
    const ttsText = lang === 'en' ? scriptText : (await L.translateSentences([scriptText], lang))[0];
    const audioMp3 = `${wd}/audio_${lang}.mp3`;
    console.log(`· TTS (${voiceFull})…`); await L.synth(ttsText, voiceFull, locale, audioMp3);
    const audioDur = await L.dur(audioMp3);
    audioPaths[lang] = audioMp3; durations[lang] = audioDur;
    console.log(`  ${audioDur.toFixed(1)}s`);

    const tl = L.timeline(cues, audioDur);
    const bubble = cues[0].replace(/[—\-\s]+$/, '').trim();
    const assPath = `${wd}/${lang}.ass`;
    fs.writeFileSync(assPath, L.buildAss(tl, cues, bubble, char.corner));
    const srtPath = `${wd}/${lang}.srt`; fs.writeFileSync(srtPath, L.buildSrt(tl, cues)); srtPaths[lang] = srtPath;
    fs.writeFileSync(`${wd}/${lang}.vtt`, L.buildVtt(tl, cues));

    const outMp4 = `${wd}/${episodeId}_${lang}.mp4`;
    console.log('· compositing (expression-acting)…');
    await L.buildExprVideo({ shotPaths, spritePaths, flipSet, corner: char.corner, audioPath: audioMp3, audioDur, cues, exprs, assPath, outPath: outMp4 });
    const id = await L.upload(drive, outMp4, `${episodeId}-${lang}.mp4`, 'video/mp4');
    const vttId = await L.upload(drive, `${wd}/${lang}.vtt`, `${episodeId}-${lang}.vtt`, 'text/vtt');
    result.perLang[lang] = { video: id, vtt: vttId };
    console.log(`  ✓ ${lang} → https://drive.google.com/file/d/${id}/view`);
  }

  // switchable master (neutral narrator, longest language length)
  const masterDur = Math.max(...langs.map(l => durations[l]));
  const masterMp4 = `${wd}/master.mp4`;
  console.log('\n· building neutral master…');
  await L.buildIdleMaster({ shotPaths, greetingSprite: spritePaths.greeting, corner: char.corner, audioDur: masterDur, outPath: masterMp4 });
  const mkvPath = `${wd}/master.mkv`;
  await L.buildMkv(masterMp4, langs, audioPaths, srtPaths, char.name, mkvPath);
  result.mkv = await L.upload(drive, mkvPath, `${episodeId}-master-switchable.mkv`, 'video/x-matroska');

  console.log('\n========== DONE ==========');
  for (const lang of langs) console.log(`${lang}:  https://drive.google.com/file/d/${result.perLang[lang].video}/view`);
  console.log(`MKV: https://drive.google.com/file/d/${result.mkv}/view`);
  console.log('JSON=' + JSON.stringify(result));
}
main().catch(e => { console.error('FATAL:', e.message); process.exit(1); });

'use strict';
// Dolphins Intuition video pipeline — shared library.
// Runs on the droplet from /opt/agent-router/dolphins-pipeline (so `googleapis` resolves).
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { Readable } = require('stream');
const { google } = require('googleapis');

const AGENT = 'dolphinsintuition';
const GCLIENT = `/root/rag/agents/${AGENT}/google_auth/googleClient.js`;
const CREDS = `/root/rag/agents/${AGENT}/google_auth/credentials.json`;
const FONT = 'Noto Sans CJK SC';
const FONTFILE = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';

// locale map: short code -> Google TTS / Translate locale
const LOCALE = {
  en: 'en-US', gb: 'en-GB', zh: 'cmn-CN', yue: 'yue-HK', es: 'es-ES',
  fr: 'fr-FR', de: 'de-DE', it: 'it-IT', pt: 'pt-BR', ja: 'ja-JP',
  ko: 'ko-KR', ar: 'ar-XA', hi: 'hi-IN', th: 'th-TH', vi: 'vi-VN', id: 'id-ID', ru: 'ru-RU'
};
const TRANSLATE_TGT = { zh: 'zh-CN', yue: 'zh-TW', en: 'en', es: 'es', fr: 'fr', de: 'de', it: 'it', pt: 'pt', ja: 'ja', ko: 'ko', ar: 'ar', hi: 'hi', th: 'th', vi: 'vi', id: 'id', ru: 'ru' };

function run(cmd, args, opts = {}) {
  return new Promise((res, rej) => execFile(cmd, args, opts,
    (e, so, se) => e ? rej(new Error((se || '').slice(-2000) || e.message)) : res(so + se)));
}
function dur(p) {
  return new Promise((res, rej) => execFile('/usr/bin/ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nk=1:nw=1', p],
    (e, o) => e ? rej(e) : res(parseFloat(o.trim()))));
}
async function getDrive() { const gc = require(GCLIENT); return await gc.getDriveClientFresh(); }
function getAuth() { return require(GCLIENT).oauth2Client; }
function projectId() { const c = JSON.parse(fs.readFileSync(CREDS, 'utf8')); return c.project_id || (c.installed && c.installed.project_id) || (c.web && c.web.project_id); }

function dlDrive(drive, id, dest) {
  return new Promise((res, rej) => drive.files.get({ fileId: id, alt: 'media' }, { responseType: 'stream' },
    (e, r) => { if (e) return rej(e); const ws = fs.createWriteStream(dest); r.data.on('error', rej).pipe(ws); ws.on('finish', res).on('error', rej); }));
}
async function upload(drive, p, name, mime) {
  const r = await drive.files.create({ requestBody: { name, mimeType: mime }, media: { mimeType: mime, body: Readable.from(fs.readFileSync(p)) }, fields: 'id' });
  await drive.permissions.create({ fileId: r.data.id, requestBody: { role: 'reader', type: 'anyone' } });
  return r.data.id;
}
async function updateDrive(drive, id, p, name, mime) {
  await drive.files.update({ fileId: id, requestBody: { name }, media: { mimeType: mime, body: Readable.from(fs.readFileSync(p)) } });
}

// --- language ---
async function translateSentences(sentences, lang) {
  if (lang === 'en') return sentences.slice();
  const tts = google.translate({ version: 'v3', auth: getAuth() });
  const tgt = TRANSLATE_TGT[lang] || lang;
  const r = await tts.projects.translateText({
    parent: `projects/${projectId()}/locations/global`,
    requestBody: { contents: sentences, sourceLanguageCode: 'en', targetLanguageCode: tgt, mimeType: 'text/plain' }
  });
  return r.data.translations.map(t => t.translatedText);
}
// Split into chunks <= max chars at sentence (then comma/space) boundaries.
// Chirp3-HD rejects over-long "sentences" (esp. CJK where it may not split on 。),
// so we synthesize chunk-by-chunk and concatenate the audio.
function chunkText(text, max = 160) {
  const parts = text.match(/[^。！？!?.]+[。！？!?.]?/g) || [text];
  const chunks = []; let cur = '';
  for (let p of parts) {
    if ((cur + p).length > max && cur) { chunks.push(cur); cur = p; } else cur += p;
    while (cur.length > max) {
      let cut = cur.lastIndexOf('，', max); if (cut < 0) cut = cur.lastIndexOf(',', max);
      if (cut < 0) cut = cur.lastIndexOf(' ', max); if (cut <= 0) cut = max;
      chunks.push(cur.slice(0, cut + 1)); cur = cur.slice(cut + 1);
    }
  }
  if (cur.trim()) chunks.push(cur);
  return chunks;
}
async function synth(text, voiceFull, locale, outMp3) {
  const tts = google.texttospeech({ version: 'v1', auth: getAuth() });
  const chunks = chunkText(text, 160);
  const tmp = [];
  for (let i = 0; i < chunks.length; i++) {
    const r = await tts.text.synthesize({ requestBody: { input: { text: chunks[i] }, voice: { languageCode: locale, name: voiceFull }, audioConfig: { audioEncoding: 'MP3' } } });
    const f = `${outMp3}.part${i}.mp3`; fs.writeFileSync(f, Buffer.from(r.data.audioContent, 'base64')); tmp.push(f);
  }
  if (tmp.length === 1) { fs.renameSync(tmp[0], outMp3); return; }
  const list = `${outMp3}.list`; fs.writeFileSync(list, tmp.map(f => `file '${f}'`).join('\n'));
  await run('/usr/bin/ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', outMp3]);
  tmp.forEach(f => fs.unlinkSync(f)); fs.unlinkSync(list);
}

// --- timing / subtitles ---
function timeline(cues, total) {
  const w = cues.map(x => ([...x.replace(/[\s—,.。，、！？!?\-]/g, '')].length || 1));
  const sum = w.reduce((a, b) => a + b, 0); let t = 0; const o = [];
  for (let i = 0; i < cues.length; i++) { const d = total * w[i] / sum; const s = t; t += d; o.push({ start: s, end: t }); }
  return o;
}
function runsFromExpr(exprs, tl) {
  const out = []; let cur = null;
  tl.forEach((c, i) => { const e = exprs[i]; if (!cur || cur.expr !== e) { if (cur) out.push(cur); cur = { expr: e, start: c.start, end: c.end }; } else cur.end = c.end; });
  if (cur) out.push(cur); return out;
}
const pad2 = n => String(n).padStart(2, '0');
const fmtAss = t => { const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t - h * 3600 - m * 60; return `${h}:${pad2(m)}:${s.toFixed(2).padStart(5, '0')}`; };
function fmt(t, sep) { const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t - h * 3600 - m * 60; const [a, b] = s.toFixed(3).split('.'); return `${pad2(h)}:${pad2(m)}:${pad2(a)}${sep}${b}`; }

function buildAss(tl, cues, bubbleText, corner) {
  const subML = corner === 'left' ? 420 : 40, subMR = corner === 'left' ? 40 : 420;
  const bubX = corner === 'left' ? 210 : 1070;
  const head = `[Script Info]
ScriptType: v4.00+
PlayResX: 1280
PlayResY: 720
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Sub,${FONT},34,&H00FFFFFF,&H000000FF,&H00303030,&H90000000,-1,0,0,0,100,100,0,0,1,2,2,2,${subML},${subMR},52,1
Style: Bubble,${FONT},28,&H0040250A,&H000000FF,&H00FFFFFF,&H00FFFFFF,-1,0,0,0,100,100,0,0,3,8,0,5,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  let ev = `Dialogue: 0,${fmtAss(0.3)},${fmtAss(3.3)},Bubble,,0,0,0,,{\\pos(${bubX},300)}${bubbleText}\n`;
  tl.forEach((c, i) => { if (i === 0) return; ev += `Dialogue: 0,${fmtAss(c.start)},${fmtAss(c.end)},Sub,,0,0,0,,${cues[i]}\n`; });
  return head + ev;
}
function buildSrt(tl, cues) { let s = '', n = 1; tl.forEach((c, i) => { if (i === 0) return; s += `${n}\n${fmt(c.start, ',')} --> ${fmt(c.end, ',')}\n${cues[i]}\n\n`; n++; }); return s; }
function buildVtt(tl, cues) { let s = 'WEBVTT\n\n'; tl.forEach((c, i) => { if (i === 0) return; s += `${fmt(c.start, '.')} --> ${fmt(c.end, '.')}\n${cues[i]}\n\n`; }); return s; }

// --- compositing ---
const CF = 0.35; // crossfade seconds between expressions

// Build the expression-acting narrator video for one language.
// opts: { shotPaths[3], spritePaths{expr->path}, flipSet:Set, corner, audioPath, audioDur, cues[], exprs[], assPath, outPath }
// Crossfade-chain any number N of shots, each slow-mo paced so all N fill the narration.
// Returns { chain[], N } leaving a [bg] label as the composited background.
function bgChain(shotPaths, sd, audioDur, T, BW, BH) {
  const N = shotPaths.length;
  const L = (audioDur + (N - 1) * T) / N;
  const scaleF = i => `[${i}:v]scale=${BW}:${BH}:force_original_aspect_ratio=increase,crop=${BW}:${BH},setsar=1,format=yuv420p,setpts=${(L / sd[i]).toFixed(5)}*PTS,fps=25`;
  const chain = [];
  if (N === 1) { chain.push(`${scaleF(0)}[bg]`); return { chain, N }; }
  for (let i = 0; i < N; i++) chain.push(`${scaleF(i)}[v${i}]`);
  let xp = 'v0';
  for (let k = 1; k < N; k++) {
    const off = (k * (L - T)).toFixed(3);
    const out = k === N - 1 ? 'bg' : `xf${k}`;
    chain.push(`[${xp}][v${k}]xfade=transition=fade:duration=${T}:offset=${off}[${out}]`);
    xp = out;
  }
  return { chain, N };
}

async function buildExprVideo(o) {
  const BW = 1280, BH = 720, PM = 24, FS = 320, T = 1.0, C = '\\,';
  const PX = o.corner === 'left' ? PM : BW - FS - PM, PY = BH - FS - PM;
  const tl = timeline(o.cues, o.audioDur), R = runsFromExpr(o.exprs, tl);
  const sd = await Promise.all(o.shotPaths.map(dur));
  const { chain, N } = bgChain(o.shotPaths, sd, o.audioDur, T, BW, BH);
  // sprite inputs come after the N shots; map expr -> input index
  const exprList = Object.keys(o.spritePaths);
  const inputIdx = {}; exprList.forEach((e, i) => inputIdx[e] = N + i);
  const useCount = {}; R.forEach(r => useCount[r.expr] = (useCount[r.expr] || 0) + 1);
  const splitCursor = {};
  Object.entries(useCount).forEach(([e, n]) => { if (n > 1) { chain.push(`[${inputIdx[e]}:v]split=${n}${Array.from({ length: n }, (_, i) => `[s_${e}_${i}]`).join('')}`); splitCursor[e] = 0; } });
  let prev = 'bg';
  R.forEach((r, idx) => {
    let inb = useCount[r.expr] > 1 ? `s_${r.expr}_${splitCursor[r.expr]++}` : `${inputIdx[r.expr]}:v`;
    const a = r.start.toFixed(2), b = r.end.toFixed(2);
    const flip = o.flipSet.has(r.expr) ? 'hflip,' : '';
    chain.push(`[${inb}]${flip}fade=t=in:st=${a}:d=${CF}:alpha=1,fade=t=out:st=${b}:d=${CF}:alpha=1[f${idx}]`);
    chain.push(`[${prev}][f${idx}]overlay=${PX}:${PY}:enable=between(t${C}${a}${C}${(r.end + CF).toFixed(2)})[ov${idx}]`);
    prev = `ov${idx}`;
  });
  chain.push(`[${prev}]ass=${o.assPath}[out]`);
  const args = ['-y']; o.shotPaths.forEach(s => args.push('-i', s));
  exprList.forEach(e => args.push('-stream_loop', '-1', '-i', o.spritePaths[e]));
  args.push('-i', o.audioPath, '-filter_complex', chain.join(';'), '-map', '[out]', '-map', `${N + exprList.length}:a`,
    '-c:a', 'aac', '-b:a', '160k', '-c:v', 'libx264', '-preset', 'medium', '-crf', '21', '-pix_fmt', 'yuv420p', '-shortest', o.outPath);
  await run('/usr/bin/ffmpeg', args, { timeout: 360000 });
}

// neutral (greeting-only) text-free master visual, language-agnostic
async function buildIdleMaster(o) {
  const BW = 1280, BH = 720, PM = 24, FS = 320, T = 1.0;
  const PX = o.corner === 'left' ? PM : BW - FS - PM, PY = BH - FS - PM;
  const sd = await Promise.all(o.shotPaths.map(dur));
  const { chain, N } = bgChain(o.shotPaths, sd, o.audioDur, T, BW, BH);
  chain.push(`[bg][${N}:v]overlay=${PX}:${PY}[out]`);
  const args = ['-y']; o.shotPaths.forEach(s => args.push('-i', s));
  args.push('-stream_loop', '-1', '-i', o.greetingSprite, '-filter_complex', chain.join(';'), '-map', '[out]', '-c:v', 'libx264', '-preset', 'medium', '-crf', '21', '-pix_fmt', 'yuv420p', '-t', o.audioDur.toFixed(2), o.outPath);
  await run('/usr/bin/ffmpeg', args, { timeout: 360000 });
}

async function buildMkv(masterPath, langs, audioPaths, srtPaths, charName, outPath) {
  const args = ['-y', '-i', masterPath];
  langs.forEach(l => args.push('-i', audioPaths[l]));
  langs.forEach(l => args.push('-i', srtPaths[l]));
  args.push('-map', '0:v');
  langs.forEach((l, i) => args.push('-map', `${1 + i}:a`));
  langs.forEach((l, i) => args.push('-map', `${1 + langs.length + i}:0`));
  args.push('-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-c:s', 'srt');
  const iso = { en: 'eng', zh: 'zho', yue: 'yue', es: 'spa', fr: 'fra', de: 'deu', it: 'ita', pt: 'por', ja: 'jpn', ko: 'kor' };
  langs.forEach((l, i) => { args.push(`-metadata:s:a:${i}`, `language=${iso[l] || l}`, `-metadata:s:a:${i}`, `title=${l.toUpperCase()} (${charName})`); });
  langs.forEach((l, i) => args.push(`-metadata:s:s:${i}`, `language=${iso[l] || l}`));
  args.push(outPath);
  await run('/usr/bin/ffmpeg', args, { timeout: 240000 });
}

module.exports = {
  AGENT, FONT, FONTFILE, LOCALE, CF, run, dur, getDrive, getAuth, projectId, dlDrive, upload, updateDrive,
  translateSentences, synth, timeline, runsFromExpr, buildAss, buildSrt, buildVtt, buildExprVideo, buildIdleMaster, buildMkv
};

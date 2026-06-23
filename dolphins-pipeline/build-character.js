'use strict';
// One-time character builder (HEAVY: Kling generation + AI matting).
//   node build-character.js <character>
// Generates the photoreal canonical still (per the Bible prompt in characters.json),
// generates an expression-motion clip per state, removes the background (rembg),
// builds transparent margin-safe sprites, uploads everything, and prints a JSON block
// to paste into characters.json (canonicalStill / swimSource / sprites).
//
// Fixes baked into the motion prompts: the narrator stays FULLY in frame (no drifting
// off-screen) and the "explaining" pose gestures toward the scene (flip → points right).
const fs = require('fs');
const path = require('path');
const https = require('https');
const { execFile } = require('child_process');
const L = require('./lib');
// NOTE: the agent-router tools.js (executeTool) is loaded lazily only when we must
// generate a new canonical still — it pulls ~469 tools into memory and, alongside the
// rembg model, can trigger an OOM-kill on the matte step. Keep it out of memory otherwise.

const VENV = '/opt/finn-matte-venv/bin/python';
function klingKey() { const env = fs.readFileSync(`/root/rag/agents/${L.AGENT}/.env`, 'utf8'); return (env.match(/KLING_API_KEY=(.+)/) || [])[1].trim(); }
function kling(method, p, body, key) {
  return new Promise((resolve, reject) => { const pl = body ? JSON.stringify(body) : null;
    const req = https.request({ hostname: 'api.klingai.com', path: p, method, headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json', ...(pl ? { 'Content-Length': Buffer.byteLength(pl) } : {}) } },
      r => { let d = ''; r.on('data', c => d += c); r.on('end', () => { try { resolve(JSON.parse(d)); } catch { resolve(d); } }); });
    req.on('error', reject); if (pl) req.write(pl); req.end(); });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

const MOTION = (name) => ({
  greeting: `${name} the dolphin swims gently facing the camera, calm and welcoming, staying fully within the frame at all times, full body always visible, centered with margin, never swimming out of frame, soft bubbles, photorealistic underwater wildlife documentary motion`,
  delight: `${name} arches in a small gentle joyful curve then settles facing the camera, delighted and alive, staying fully within the frame, full body always visible, centered, never exiting frame, soft bubbles`,
  curiosity: `${name} tilts its head slightly with pectoral fins raised, looking curiously and attentively toward the camera, inquisitive, staying fully within the frame, full body visible, centered, gentle hovering motion, soft bubbles`,
  explaining: `${name} faces the camera then turns slightly and extends a pectoral fin to gesture toward something in the scene as if presenting it to the viewer, engaged and warm, staying fully within the frame, full body visible, centered, gentle motion, soft bubbles`
});

async function genClip(key, stillB64, prompt, outMp4) {
  let r = await kling('POST', '/v1/videos/image2video', { model_name: 'kling-v1-6', mode: 'pro', image: `data:image/png;base64,${stillB64}`, prompt, cfg_scale: 0.5, duration: '5' }, key);
  if (r.code !== 0) throw new Error('kling submit: ' + JSON.stringify(r));
  const id = r.data.task_id; let url;
  for (let i = 0; i < 80; i++) { await sleep(8000); const q = await kling('GET', `/v1/videos/image2video/${id}`, null, key);
    const s = q.data && q.data.task_status; if (s === 'succeed') { url = q.data.task_result.videos[0].url; break; } if (s === 'failed') throw new Error('kling failed: ' + JSON.stringify(q.data)); }
  if (!url) throw new Error('kling timeout');
  await new Promise((res, rej) => { const ch = []; const g = u => https.get(u, x => { if (x.statusCode === 301 || x.statusCode === 302) return g(x.headers.location); x.on('data', c => ch.push(c)); x.on('end', () => { fs.writeFileSync(outMp4, Buffer.concat(ch)); res(); }); x.on('error', rej); }).on('error', rej); g(url); });
}

async function matteToSprite(clipMp4, name, outMov) {
  const fr = `/tmp/cb_fr_${name}`, cut = `/tmp/cb_cut_${name}`;
  fs.rmSync(fr, { recursive: true, force: true }); fs.rmSync(cut, { recursive: true, force: true });
  fs.mkdirSync(fr, { recursive: true }); fs.mkdirSync(cut, { recursive: true });
  await L.run('/usr/bin/ffmpeg', ['-y', '-i', clipMp4, '-vf', 'scale=384:384', `${fr}/f%04d.png`]);
  const py = `/tmp/cb_matte_${name}.py`;
  // u2netp (lightweight) + capped threads — the droplet's RAM is too tight for isnet (OOM-kills).
  fs.writeFileSync(py, `import os\nos.environ["OMP_NUM_THREADS"]="2"\nfrom rembg import remove,new_session\nfrom PIL import Image\ns=new_session("u2netp")\nfor fn in sorted(os.listdir("${fr}")):\n  if fn.endswith(".png"):\n    remove(Image.open(os.path.join("${fr}",fn)).convert("RGBA"),session=s).save(os.path.join("${cut}",fn))\nprint("ok")\n`);
  await L.run(VENV, [py], { timeout: 600000 });
  // assemble: ping-pong + margin (290 in 320) + soft alpha edge
  await L.run('/usr/bin/ffmpeg', ['-y', '-framerate', '30', '-i', `${cut}/f%04d.png`, '-filter_complex',
    `[0:v]scale=290:290,format=rgba,pad=320:320:15:15:color=#00000000,setsar=1[s];[s]split[a][b];[b]reverse[rb];[a][rb]concat=n=2:v=1[pp];[pp]split[c][al];[al]alphaextract,gblur=sigma=1[alm];[c][alm]alphamerge[out]`,
    '-map', '[out]', '-c:v', 'qtrle', outMov], { timeout: 240000 });
}

async function main() {
  const character = process.argv[2];
  if (!character) { console.error('usage: node build-character.js <character>'); process.exit(1); }
  const charsPath = path.join(__dirname, 'characters.json');
  const chars = JSON.parse(fs.readFileSync(charsPath, 'utf8'));
  const char = chars[character]; if (!char) throw new Error('unknown character ' + character);
  const key = klingKey();
  const drive = await L.getDrive();
  const wd = `/tmp/cb_${character}`; fs.mkdirSync(wd, { recursive: true });

  // 1. canonical still
  let stillPath = `${wd}/still.png`;
  if (char.canonicalStill) { await L.dlDrive(drive, char.canonicalStill, stillPath); }
  else {
    console.log('· generating canonical still (gemini_image)…');
    const { executeTool } = require('/opt/agent-router/tools.js');
    const r = await executeTool('gemini_image', { prompt: char.bibleStillPrompt, drive_filename: `${character}-photoreal-canonical-v1.png` }, L.AGENT);
    char.canonicalStill = r.drive_file_id;
    await L.dlDrive(drive, r.drive_file_id, stillPath);
  }
  const b64 = fs.readFileSync(stillPath).toString('base64');

  // 2. expression clips + sprites
  const prompts = MOTION(char.name);
  const out = { canonicalStill: char.canonicalStill, sprites: {} };
  for (const expr of Object.keys(prompts)) {
    console.log(`· expression: ${expr} — generating clip…`);
    const clip = `${wd}/${expr}.mp4`;
    await genClip(key, b64, prompts[expr], clip);
    if (expr === 'greeting') out.swimSource = await L.upload(drive, clip, `${character}-photoreal-swim-v1.mp4`, 'video/mp4');
    console.log(`  matting → sprite…`);
    const mov = `${wd}/spr_${expr}.mov`;
    await matteToSprite(clip, expr, mov);
    out.sprites[expr] = await L.upload(drive, mov, `${character}-sprite-${expr}.mov`, 'video/quicktime');
    console.log(`  ✓ ${expr} sprite = ${out.sprites[expr]}`);
  }

  console.log('\n=== paste into characters.json under "' + character + '" ===');
  console.log(JSON.stringify(out, null, 2));
}
main().catch(e => { console.error('FATAL:', e.message); process.exit(1); });

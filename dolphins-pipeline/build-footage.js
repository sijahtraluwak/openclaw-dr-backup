'use strict';
// Generate an episode's background footage from its "scenes" descriptions (Kling text2video),
// upload to Drive, and write the resulting shot IDs back into the episode JSON's "shots".
//   node build-footage.js <episodeId>
// Run this ONCE per episode (footage is the expensive part); then generate.js can be run
// many times / many languages off the same footage.
const fs = require('fs');
const path = require('path');
const https = require('https');
const L = require('./lib');

const STYLE = ', cinematic underwater wildlife documentary, BBC Planet Earth aesthetic, photorealistic, hyper-detailed, 8K, natural color grading';
const NEG = 'cartoon, illustration, cgi, 3d render, anime, painting, distorted anatomy, extra fins, deformed, blurry, low quality, oversaturated, fake, plastic, watermark, text';

function klingKey() { const e = fs.readFileSync(`/root/rag/agents/${L.AGENT}/.env`, 'utf8'); return (e.match(/KLING_API_KEY=(.+)/) || [])[1].trim(); }
function kling(m, p, b, k) {
  return new Promise((res, rej) => { const pl = b ? JSON.stringify(b) : null;
    const r = https.request({ hostname: 'api.klingai.com', path: p, method: m, headers: { 'Authorization': `Bearer ${k}`, 'Content-Type': 'application/json', ...(pl ? { 'Content-Length': Buffer.byteLength(pl) } : {}) } },
      x => { let d = ''; x.on('data', c => d += c); x.on('end', () => { try { res(JSON.parse(d)); } catch { res(d); } }); });
    r.on('error', rej); if (pl) r.write(pl); r.end(); });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
function download(url) {
  return new Promise((res, rej) => { const ch = []; const g = u => https.get(u, x => { if (x.statusCode === 301 || x.statusCode === 302) return g(x.headers.location); x.on('data', c => ch.push(c)); x.on('end', () => res(Buffer.concat(ch))); x.on('error', rej); }).on('error', rej); g(url); });
}

async function main() {
  const episodeId = process.argv[2];
  if (!episodeId) { console.error('usage: node build-footage.js <episodeId>'); process.exit(1); }
  const epPath = path.join(__dirname, 'episodes', `${episodeId}.json`);
  const ep = JSON.parse(fs.readFileSync(epPath, 'utf8'));
  if (!ep.scenes || !ep.scenes.length) throw new Error('episode has no "scenes" array to generate footage from');
  const key = klingKey();
  const drive = await L.getDrive();

  console.log(`· generating ${ep.scenes.length} footage shots (Kling v2-master, parallel)…`);
  const tasks = [];
  for (let i = 0; i < ep.scenes.length; i++) {
    const r = await kling('POST', '/v1/videos/text2video', { model_name: 'kling-v2-master', prompt: ep.scenes[i] + STYLE, negative_prompt: NEG, cfg_scale: 0.5, duration: '10' }, key);
    if (r.code !== 0) throw new Error(`shot ${i + 1} submit: ${JSON.stringify(r)}`);
    tasks.push({ i, id: r.data.task_id }); console.log(`  submitted ${i + 1}/${ep.scenes.length}`);
  }
  const done = {};
  for (let it = 0; it < 90; it++) {
    await sleep(8000); let all = true;
    for (const t of tasks) { if (done[t.i]) continue; const q = await kling('GET', `/v1/videos/text2video/${t.id}`, null, key); const s = q.data && q.data.task_status;
      if (s === 'succeed') { done[t.i] = q.data.task_result.videos[0].url; console.log(`  shot ${t.i + 1} ✓`); }
      else if (s === 'failed') { throw new Error(`shot ${t.i + 1} failed: ${JSON.stringify(q.data.task_status_msg || q.data)}`); }
      else all = false; }
    if (all) break;
  }
  const shots = new Array(ep.scenes.length);
  for (const t of tasks) {
    const buf = await download(done[t.i]); const f = `/tmp/foot_${episodeId}_${t.i}.mp4`; fs.writeFileSync(f, buf);
    shots[t.i] = await L.upload(drive, f, `${episodeId}-shot${t.i + 1}.mp4`, 'video/mp4');
    console.log(`  shot ${t.i + 1} = ${shots[t.i]}`);
  }
  ep.shots = shots;
  fs.writeFileSync(epPath, JSON.stringify(ep, null, 2));
  console.log(`\n✓ wrote ${shots.length} shot IDs into ${episodeId}.json`);
  console.log(`Now run: node generate.js ${episodeId} <langs>`);
}
main().catch(e => { console.error('FATAL:', e.message); process.exit(1); });

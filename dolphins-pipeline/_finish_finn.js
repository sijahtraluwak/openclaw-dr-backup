'use strict';
process.chdir('/opt/agent-router/dolphins-pipeline');
const fs=require('fs'); const https=require('https');
const L=require('./lib');
const STILL='1bUD6A2aIHKSDYT2Br6v8klte9HcikSiO';
function klingKey(){const e=fs.readFileSync('/root/rag/agents/dolphinsintuition/.env','utf8');return (e.match(/KLING_API_KEY=(.+)/)||[])[1].trim();}
function kling(m,p,b,k){return new Promise((res,rej)=>{const pl=b?JSON.stringify(b):null;const r=https.request({hostname:'api.klingai.com',path:p,method:m,headers:{'Authorization':`Bearer ${k}`,'Content-Type':'application/json',...(pl?{'Content-Length':Buffer.byteLength(pl)}:{})}},x=>{let d='';x.on('data',c=>d+=c);x.on('end',()=>{try{res(JSON.parse(d))}catch{res(d)}});});r.on('error',rej);if(pl)r.write(pl);r.end();});}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function genClip(key,b64,prompt,out){
  let r=await kling('POST','/v1/videos/image2video',{model_name:'kling-v1-6',mode:'pro',image:`data:image/png;base64,${b64}`,prompt,cfg_scale:0.5,duration:'5'},key);
  if(r.code!==0)throw new Error('submit '+JSON.stringify(r)); const id=r.data.task_id; let url;
  for(let i=0;i<80;i++){await sleep(8000);const q=await kling('GET',`/v1/videos/image2video/${id}`,null,key);const s=q.data&&q.data.task_status;if(s==='succeed'){url=q.data.task_result.videos[0].url;break;}if(s==='failed')throw new Error('failed '+JSON.stringify(q.data));}
  if(!url)throw new Error('timeout');
  await new Promise((res,rej)=>{const ch=[];const g=u=>https.get(u,x=>{if(x.statusCode===301||x.statusCode===302)return g(x.headers.location);x.on('data',c=>ch.push(c));x.on('end',()=>{fs.writeFileSync(out,Buffer.concat(ch));res();});x.on('error',rej);}).on('error',rej);g(url);});
}
async function matte(clip,name){
  const fr=`/tmp/fz_fr_${name}`,cut=`/tmp/fz_cut_${name}`;
  fs.rmSync(fr,{recursive:true,force:true});fs.rmSync(cut,{recursive:true,force:true});fs.mkdirSync(fr,{recursive:true});fs.mkdirSync(cut,{recursive:true});
  await L.run('/usr/bin/ffmpeg',['-y','-i',clip,'-vf','scale=480:480',`${fr}/f%04d.png`]);
  const py=`/tmp/fz_m_${name}.py`;
  fs.writeFileSync(py,`import os\nfrom rembg import remove,new_session\nfrom PIL import Image\ns=new_session("isnet-general-use")\nfor fn in sorted(os.listdir("${fr}")):\n  if fn.endswith(".png"):\n    remove(Image.open(os.path.join("${fr}",fn)).convert("RGBA"),session=s).save(os.path.join("${cut}",fn))\nprint("ok")\n`);
  await L.run('/opt/finn-matte-venv/bin/python',[py],{timeout:600000});
  return cut;
}
async function assemble(cutDir,out){
  await L.run('/usr/bin/ffmpeg',['-y','-framerate','30','-i',`${cutDir}/f%04d.png`,'-filter_complex',
    `[0:v]scale=290:290,format=rgba,pad=320:320:15:15:color=#00000000,setsar=1[s];[s]split[a][b];[b]reverse[rb];[a][rb]concat=n=2:v=1[pp];[pp]split[c][al];[al]alphaextract,gblur=sigma=1[alm];[c][alm]alphamerge[out]`,
    '-map','[out]','-c:v','qtrle',out],{timeout:240000});
}
const P={
  curiosity:'Finn the dolphin tilts its head slightly with pectoral fins raised, looking curiously and attentively toward the camera, inquisitive, staying fully within the frame at all times, full body always visible, centered with margin, never exiting frame, gentle hovering motion, soft bubbles, photorealistic underwater documentary',
  explaining:'Finn the dolphin faces the camera then turns slightly and extends a pectoral fin to gesture toward something in the scene as if presenting it to the viewer, engaged and warm, staying fully within the frame at all times, full body always visible, centered with margin, never exiting frame, gentle motion, soft bubbles, photorealistic'
};
(async()=>{
  const key=klingKey(); const drive=await L.getDrive();
  const ids={greeting:'1t5KcMrCmiU9jYHi4DvzzeIXS5ALY5dv7'};
  // 1. delight: cut frames already produced by rerun
  if(fs.existsSync('/tmp/cb_cut_delight') && fs.readdirSync('/tmp/cb_cut_delight').length>=150){
    console.log('· delight: assembling from existing matte…');
    await assemble('/tmp/cb_cut_delight','/tmp/fz_spr_delight.mov');
  } else {
    console.log('· delight: matting /tmp/cb_finn/delight.mp4…');
    const c=await matte('/tmp/cb_finn/delight.mp4','delight'); await assemble(c,'/tmp/fz_spr_delight.mov');
  }
  ids.delight=await L.upload(drive,'/tmp/fz_spr_delight.mov','finn-sprite-delight-v2.mov','video/quicktime');
  console.log('  delight =',ids.delight);
  // 2. canonical still for image2video
  await L.dlDrive(drive,STILL,'/tmp/fz_still.png'); const b64=fs.readFileSync('/tmp/fz_still.png').toString('base64');
  // 3. curiosity + explaining: gen (parallel) then matte sequentially
  console.log('· generating curiosity + explaining clips…');
  await Promise.all([genClip(key,b64,P.curiosity,'/tmp/fz_curiosity.mp4'),genClip(key,b64,P.explaining,'/tmp/fz_explaining.mp4')]);
  for(const name of ['curiosity','explaining']){
    console.log(`· ${name}: matting…`); const c=await matte(`/tmp/fz_${name}.mp4`,name);
    await assemble(c,`/tmp/fz_spr_${name}.mov`);
    ids[name]=await L.upload(drive,`/tmp/fz_spr_${name}.mov`,`finn-sprite-${name}-v2.mov`,'video/quicktime');
    console.log(`  ${name} =`,ids[name]);
  }
  console.log('SPRITES='+JSON.stringify(ids));
  console.log('DONE');
})().catch(e=>{console.error('FATAL:',e.message);process.exit(1);});

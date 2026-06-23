'use strict';
process.chdir('/opt/agent-router/dolphins-pipeline');
const fs=require('fs');
const L=require('./lib');
(async()=>{
  const fr='/tmp/ce_fr_explaining', cut='/tmp/ce_cut_explaining';
  if(!fs.existsSync(fr)||fs.readdirSync(fr).length<150){fs.rmSync(fr,{recursive:true,force:true});fs.mkdirSync(fr,{recursive:true});await L.run('/usr/bin/ffmpeg',['-y','-i','/tmp/ce_explaining.mp4','-vf','scale=384:384',`${fr}/f%04d.png`]);}
  fs.rmSync(cut,{recursive:true,force:true});fs.mkdirSync(cut,{recursive:true});
  // lightweight u2netp + single-thread onnx to keep memory low
  const py='/tmp/exp_u2.py';
  fs.writeFileSync(py,`import os\nos.environ["OMP_NUM_THREADS"]="2"\nfrom rembg import remove,new_session\nfrom PIL import Image\ns=new_session("u2netp")\nd="${fr}";o="${cut}"\nfor fn in sorted(os.listdir(d)):\n  if fn.endswith(".png"):\n    remove(Image.open(os.path.join(d,fn)).convert("RGBA"),session=s).save(os.path.join(o,fn))\nprint("ok")\n`);
  await L.run('/opt/finn-matte-venv/bin/python',[py],{timeout:600000});
  await L.run('/usr/bin/ffmpeg',['-y','-framerate','30','-i',`${cut}/f%04d.png`,'-filter_complex',
    `[0:v]scale=290:290,format=rgba,pad=320:320:15:15:color=#00000000,setsar=1[s];[s]split[a][b];[b]reverse[rb];[a][rb]concat=n=2:v=1[pp];[pp]split[c][al];[al]alphaextract,gblur=sigma=1[alm];[c][alm]alphamerge[out]`,
    '-map','[out]','-c:v','qtrle','/tmp/ce_spr_explaining.mov'],{timeout:240000});
  const drive=await L.getDrive();
  const id=await L.upload(drive,'/tmp/ce_spr_explaining.mov','finn-sprite-explaining-v2.mov','video/quicktime');
  console.log('explaining = '+id); console.log('DONE');
})().catch(e=>{console.error('FATAL:',e.message);process.exit(1);});

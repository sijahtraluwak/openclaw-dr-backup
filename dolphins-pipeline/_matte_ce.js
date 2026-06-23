'use strict';
process.chdir('/opt/agent-router/dolphins-pipeline');
const fs=require('fs');
const L=require('./lib');
async function matteAssemble(name){
  const fr=`/tmp/ce_fr_${name}`,cut=`/tmp/ce_cut_${name}`;
  if(!fs.existsSync(fr)||fs.readdirSync(fr).length<150){ fs.rmSync(fr,{recursive:true,force:true});fs.mkdirSync(fr,{recursive:true}); await L.run('/usr/bin/ffmpeg',['-y','-i',`/tmp/ce_${name}.mp4`,'-vf','scale=480:480',`${fr}/f%04d.png`]); }
  fs.rmSync(cut,{recursive:true,force:true});fs.mkdirSync(cut,{recursive:true});
  const py=`/tmp/ce2_${name}.py`;
  fs.writeFileSync(py,`import os\nfrom rembg import remove,new_session\nfrom PIL import Image\ns=new_session("isnet-general-use")\nfor fn in sorted(os.listdir("${fr}")):\n  if fn.endswith(".png"):\n    remove(Image.open(os.path.join("${fr}",fn)).convert("RGBA"),session=s).save(os.path.join("${cut}",fn))\nprint("ok")\n`);
  await L.run('/opt/finn-matte-venv/bin/python',[py],{timeout:600000});
  await L.run('/usr/bin/ffmpeg',['-y','-framerate','30','-i',`${cut}/f%04d.png`,'-filter_complex',
    `[0:v]scale=290:290,format=rgba,pad=320:320:15:15:color=#00000000,setsar=1[s];[s]split[a][b];[b]reverse[rb];[a][rb]concat=n=2:v=1[pp];[pp]split[c][al];[al]alphaextract,gblur=sigma=1[alm];[c][alm]alphamerge[out]`,
    '-map','[out]','-c:v','qtrle',`/tmp/ce_spr_${name}.mov`],{timeout:240000});
}
(async()=>{
  const drive=await L.getDrive(); const ids={};
  for(const name of ['curiosity','explaining']){ console.log(`· ${name}…`); await matteAssemble(name); ids[name]=await L.upload(drive,`/tmp/ce_spr_${name}.mov`,`finn-sprite-${name}-v2.mov`,'video/quicktime'); console.log(`  ${name} = ${ids[name]}`); }
  console.log('SPRITES='+JSON.stringify(ids)); console.log('DONE');
})().catch(e=>{console.error('FATAL:',e.message);process.exit(1);});

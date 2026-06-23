'use strict';
process.chdir('/opt/agent-router/dolphins-pipeline');
const fs=require('fs'); const path=require('path'); const https=require('https');
const L=require('./lib');
function klingKey(){const e=fs.readFileSync('/root/rag/agents/dolphinsintuition/.env','utf8');return (e.match(/KLING_API_KEY=(.+)/)||[])[1].trim();}
function kling(m,p,k){return new Promise((res,rej)=>{const r=https.request({hostname:'api.klingai.com',path:p,method:m,headers:{'Authorization':`Bearer ${k}`,'Content-Type':'application/json'}},x=>{let d='';x.on('data',c=>d+=c);x.on('end',()=>{try{res(JSON.parse(d))}catch{res(d)}});});r.on('error',rej);r.end();});}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function download(url){return new Promise((res,rej)=>{const ch=[];const g=u=>https.get(u,x=>{if(x.statusCode===301||x.statusCode===302)return g(x.headers.location);x.on('data',c=>ch.push(c));x.on('end',()=>res(Buffer.concat(ch)));x.on('error',rej);}).on('error',rej);g(url);});}
const IDS=['898275348449329169','898275352526200930','898275355553828962','898275358838628392']; // scene order 1..4
(async()=>{
  const key=klingKey(); const drive=await L.getDrive();
  const urls={};
  for(let it=0;it<90;it++){ await sleep(8000); let all=true;
    for(let i=0;i<IDS.length;i++){ if(urls[i])continue; const q=await kling('GET',`/v1/videos/text2video/${IDS[i]}`,key); const s=q.data&&q.data.task_status;
      if(s==='succeed'){urls[i]=q.data.task_result.videos[0].url;console.log(`shot ${i+1} ✓`);} else if(s==='failed'){console.log(`shot ${i+1} FAILED`);urls[i]='X';} else all=false; }
    if(all)break;
  }
  const shots=[];
  for(let i=0;i<IDS.length;i++){ if(!urls[i]||urls[i]==='X')continue; const buf=await download(urls[i]); const f=`/tmp/echospeech_shot${i}.mp4`; fs.writeFileSync(f,buf); const id=await L.upload(drive,f,`echo-speech-shot${i+1}.mp4`,'video/mp4'); shots.push(id); console.log(`shot ${i+1} = ${id}`); }
  const epPath=path.join(__dirname,'episodes','echo-speech.json');
  const ep=JSON.parse(fs.readFileSync(epPath,'utf8')); ep.shots=shots; ep.scenes=ep.scenes.slice(0,shots.length);
  fs.writeFileSync(epPath,JSON.stringify(ep,null,2));
  console.log('SHOTS='+JSON.stringify(shots)); console.log('DONE');
})().catch(e=>{console.error('FATAL:',e.message);process.exit(1);});

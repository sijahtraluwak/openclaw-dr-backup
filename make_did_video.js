'use strict';
process.chdir('/opt/agent-router');

const https = require('https');
const http  = require('http');
const fs    = require('fs');
const path  = require('path');
const { Readable } = require('stream');

// D-ID credentials
const DID_KEY = 'Basic ' + Buffer.from('ZG9scGhpbnNpbnR1aXRpb25AZ21haWwuY29t:bah0d4OcK862o9Jj2u3o1').toString('base64');
const AGENT_ID = 'dolphinsintuition';

// Finn's Drive file IDs (from this session)
const FINN_PORTRAIT_ID = '1INMlNvizHfE3PnoqUImfBRHFQGrxaJO5';
const FINN_AUDIO_ID    = '1xTij7ObyGDuCHrX-3MieRXjL3Yfvg_9Z';

function didRequest(method, path, body, contentType) {
  return new Promise((resolve, reject) => {
    const payload = body ? (typeof body === 'string' ? body : JSON.stringify(body)) : null;
    const req = https.request({
      hostname: 'api.d-id.com',
      path,
      method,
      headers: {
        'Authorization': DID_KEY,
        'accept': 'application/json',
        ...(contentType && payload ? { 'Content-Type': contentType, 'Content-Length': Buffer.byteLength(payload) } : {})
      }
    }, res => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => { try { resolve(JSON.parse(data)); } catch { resolve(data); } });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function downloadFromDrive(fileId) {
  const gc = require(`/root/rag/agents/${AGENT_ID}/google_auth/googleClient.js`);
  const drive = await gc.getDriveClientFresh();
  const r = await drive.files.get({ fileId, alt: 'media' }, { responseType: 'arraybuffer' });
  return Buffer.from(r.data);
}

async function uploadImageToDid(imgBuf, filename) {
  // D-ID /images expects multipart/form-data
  const boundary = '----DID' + Date.now();
  const header = `--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="${filename}"\r\nContent-Type: image/png\r\n\r\n`;
  const footer = `\r\n--${boundary}--\r\n`;
  const body = Buffer.concat([Buffer.from(header), imgBuf, Buffer.from(footer)]);
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'api.d-id.com', path: '/images', method: 'POST',
      headers: { 'Authorization': DID_KEY, 'accept': 'application/json', 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': body.length }
    }, res => {
      let data = ''; res.on('data', c => data += c);
      res.on('end', () => { try { resolve(JSON.parse(data)); } catch { resolve(data); } });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function serveFile(filePath, port) {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      const buf = fs.readFileSync(filePath);
      res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': buf.length });
      res.end(buf);
    });
    server.listen(port, () => {
      console.log(`[audio server] serving on port ${port}`);
      resolve(server);
    });
  });
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function main() {
  // 1. Download + upload portrait to D-ID
  console.log('[1/4] Downloading Finn portrait from Drive...');
  const imgBuf = await downloadFromDrive(FINN_PORTRAIT_ID);
  console.log(`      ${Math.round(imgBuf.length/1024)}KB downloaded`);

  console.log('[1/4] Uploading portrait to D-ID...');
  const imgResult = await uploadImageToDid(imgBuf, 'finn-portrait.png');
  console.log('      D-ID image result:', JSON.stringify(imgResult));
  if (!imgResult.url) { console.error('Image upload failed'); process.exit(1); }
  const sourceUrl = imgResult.url;

  // 2. Download audio, serve locally so D-ID can fetch it
  console.log('[2/4] Downloading Finn audio from Drive...');
  const audioBuf = await downloadFromDrive(FINN_AUDIO_ID);
  const audioPath = '/tmp/finn_did_audio.mp3';
  fs.writeFileSync(audioPath, audioBuf);
  console.log(`      ${Math.round(audioBuf.length/1024)}KB, serving on :19550`);
  const audioServer = await serveFile(audioPath, 19550);
  const audioUrl = `http://165.232.173.166:19550/audio.mp3`;

  // 3. Create D-ID talk
  console.log('[3/4] Creating D-ID talk...');
  const talk = await didRequest('POST', '/talks', {
    source_url: sourceUrl,
    script: { type: 'audio', audio_url: audioUrl },
    config: { fluent: false, pad_audio: 0, stitch: true, result_format: 'mp4' }
  }, 'application/json');
  console.log('      Talk created:', JSON.stringify(talk));
  if (!talk.id) { audioServer.close(); console.error('Talk creation failed'); process.exit(1); }
  const talkId = talk.id;

  // 4. Poll until done
  console.log('[4/4] Polling for result...');
  let result;
  for (let i = 0; i < 60; i++) {
    await sleep(5000);
    result = await didRequest('GET', `/talks/${talkId}`);
    console.log(`      [${i+1}] status: ${result.status}`);
    if (result.status === 'done') break;
    if (result.status === 'error') { console.error('D-ID error:', result); break; }
  }
  audioServer.close();

  console.log('\n=== RESULT ===');
  console.log(JSON.stringify(result, null, 2));
  if (result.result_url) {
    console.log('\nVideo URL:', result.result_url);
  }
}

main().catch(e => { console.error('FATAL:', e.message, e.stack); process.exit(1); });

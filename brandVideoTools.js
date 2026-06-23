'use strict';
// brandVideoTools.js -- CRC-091: Brand Asset Registry + Video Compose
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const BRAND_REGISTRY_SHEET = '1LQMM1tXxQ9UEXEhbf2x6DiEssM5RO7EBuAvILKsUzyw';
const FALLBACK_AGENT = 'cransford';

async function getSheetsForAgent(agentId) {
  for (const aid of [agentId, FALLBACK_AGENT]) {
    const gcPath = `/root/rag/agents/${aid}/google_auth/googleClient.js`;
    if (fs.existsSync(gcPath)) {
      try {
        delete require.cache[require.resolve(gcPath)];
        const gc = require(gcPath);
        const s = gc.getSheetsClient(); return s instanceof Promise ? await s : s;
      } catch (_) {}
    }
  }
  return null;
}

async function getDriveForAgent(agentId) {
  for (const aid of [agentId, FALLBACK_AGENT]) {
    const gcPath = `/root/rag/agents/${aid}/google_auth/googleClient.js`;
    if (fs.existsSync(gcPath)) {
      try {
        delete require.cache[require.resolve(gcPath)];
        const gc = require(gcPath);
        if (!gc.getDriveClientFresh) continue;
        const d = gc.getDriveClientFresh(); return d instanceof Promise ? await d : d;
      } catch (_) {}
    }
  }
  return null;
}

const BRAND_TOOL_DEFS = [
  {
    name: 'brand_asset_lookup',
    description: 'Look up brand assets from the fleet Brand Asset Registry. Returns Drive file IDs and public URLs. Use before social posting or video composition to find logos, banners, product shots.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        agent_id: { type: 'string', description: 'Agent ID (e.g. holodive). Use "*" for all agents.' },
        asset_type: { type: 'string', description: 'Filter by type: logo, banner, hero, icon, product_shot, headshot, cover, thumbnail, ad, brand, general. Omit for all.' },
        limit: { type: 'number', description: 'Max results. Default 10.' }
      },
      required: ['agent_id']
    },
    handler: async (params, agentId) => {
      try {
        const sheets = await getSheetsForAgent(agentId);
        if (!sheets) return { success: false, error: 'No Sheets client available' };
        const res = await sheets.spreadsheets.values.get({ spreadsheetId: BRAND_REGISTRY_SHEET, range: 'Assets!A2:J5000' });
        const rows = res.data.values || [];
        const targetAgent = (params.agent_id || '').toLowerCase();
        const filterType  = params.asset_type ? params.asset_type.toLowerCase() : null;
        const limit = params.limit || 10;
        const matches = [];
        for (const row of rows) {
          const [rowAgent, rowBusiness, assetName, assetType, filename, driveFileId, driveUrl, mimeType, addedAt, notes] = row;
          if (!rowAgent) continue;
          if (targetAgent !== '*' && rowAgent.toLowerCase() !== targetAgent) continue;
          if (filterType && (assetType || '').toLowerCase() !== filterType) continue;
          matches.push({ agent_id: rowAgent, business: rowBusiness || '', asset_name: assetName || '', asset_type: assetType || 'general', filename: filename || '', drive_file_id: driveFileId || '', drive_url: driveUrl || '', mime_type: mimeType || '', added_at: addedAt || '' });
          if (matches.length >= limit) break;
        }
        return { success: true, count: matches.length, total_rows: rows.length, assets: matches };
      } catch (e) { return { success: false, error: e.message }; }
    }
  },

  {
    name: 'video_compose',
    description: 'Compose a slideshow MP4 video from Google Drive images using ffmpeg on the droplet. Each frame shown for configurable duration. Optional audio. Saves MP4 back to Drive. Returns Drive file ID and URL.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        frames: { type: 'array', description: 'Ordered frames. Min 2. Each: {drive_file_id, duration_seconds}', items: { type: 'object', properties: { drive_file_id: { type: 'string' }, duration_seconds: { type: 'number' } }, required: ['drive_file_id'] } },
        audio_drive_file_id: { type: 'string', description: 'Optional Drive file ID for audio track (mp3/aac)' },
        output_filename: { type: 'string', description: 'Output filename without extension' },
        fps: { type: 'number', description: 'Frames per second. Default 25.' },
        resolution: { type: 'string', description: 'WxH resolution. Default 1280x720.' }
      },
      required: ['frames']
    },
    handler: async (params, agentId) => {
      try {
        if (!params.frames || params.frames.length < 1) return { success: false, error: 'At least 1 frame required' };
        const drive = await getDriveForAgent(agentId);
        if (!drive) return { success: false, error: 'No Drive client available' };
        const fps = params.fps || 25;
        const resolution = params.resolution || '1280x720';
        const resW = parseInt(resolution.split('x')[0]); const resH = parseInt(resolution.split('x')[1]);
        const ts = Date.now();
        const tmpDir = `/dev/shm/vc_${ts}`;
        fs.mkdirSync(tmpDir, { recursive: true });
        const cleanupFiles = [];
        try {
          const framePaths = [];
          for (let i = 0; i < params.frames.length; i++) {
            const frame = params.frames[i]; const dur = frame.duration_seconds || 3;
            let imgBuf;
            try { const r = await drive.files.get({ fileId: frame.drive_file_id, alt: 'media' }, { responseType: 'arraybuffer' }); imgBuf = Buffer.from(r.data); }
            catch (e) { return { success: false, error: `Frame ${i} download failed (${frame.drive_file_id}): ${e.message}` }; }
            const imgPath = path.join(tmpDir, `frame_${String(i).padStart(3,'0')}.jpg`);
            fs.writeFileSync(imgPath, imgBuf); cleanupFiles.push(imgPath);
            framePaths.push({ imgPath, duration: dur });
          }
          let audioPath = null;
          if (params.audio_drive_file_id) { try { const ar = await drive.files.get({ fileId: params.audio_drive_file_id, alt: 'media' }, { responseType: 'arraybuffer' }); audioPath = path.join(tmpDir, 'audio.mp3'); fs.writeFileSync(audioPath, Buffer.from(ar.data)); cleanupFiles.push(audioPath); } catch (e) { console.warn('[VIDEO_COMPOSE] audio skip:', e.message); } }
          const concatFile = path.join(tmpDir, 'concat.txt');
          const concatLines = framePaths.map(f => "file '" + f.imgPath + "'\nduration " + f.duration).join('\n');
          // ffmpeg concat demuxer: list last frame again without duration to flush EOF correctly
          const lastImgPath = framePaths[framePaths.length - 1].imgPath;
          fs.writeFileSync(concatFile, concatLines + "\nfile '" + lastImgPath + "'"); cleanupFiles.push(concatFile);
          const outFilename = (params.output_filename || `video_compose_${ts}`) + '.mp4';
          const outPath = path.join(tmpDir, outFilename); cleanupFiles.push(outPath);
          const vf = `scale=${resW}:${resH}:force_original_aspect_ratio=decrease,pad=${resW}:${resH}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1`;
          // All inputs must come before output options in ffmpeg argument order
          const ffArgs = ['-y','-f','concat','-safe','0','-i',concatFile];
          if (audioPath) ffArgs.push('-i', audioPath);
          ffArgs.push('-vf',vf,'-r',String(fps),'-c:v','libx264','-preset','fast','-crf','23','-pix_fmt','yuv420p');
          if (audioPath) ffArgs.push('-c:a', 'aac', '-b:a', '128k', '-shortest');
          ffArgs.push(outPath);
          await new Promise((resolve, reject) => { execFile('/usr/bin/ffmpeg', ffArgs, { timeout: 180000 }, (err, _so, stderr) => { if (err) reject(new Error('ffmpeg: ' + (stderr || err.message).slice(0,400))); else resolve(); }); });
          if (!fs.existsSync(outPath)) return { success: false, error: 'ffmpeg produced no output' };
          const videoBuf = fs.readFileSync(outPath);
          const { Readable } = require('stream');
          const up = await drive.files.create({ requestBody: { name: outFilename, mimeType: 'video/mp4' }, media: { mimeType: 'video/mp4', body: Readable.from(videoBuf) }, fields: 'id,name,webViewLink' });
          try { await drive.permissions.create({ fileId: up.data.id, requestBody: { role: 'reader', type: 'anyone' } }); } catch (_) {}
          const publicUrl = `https://drive.google.com/file/d/${up.data.id}/view`;
          for (const f of cleanupFiles) { try { fs.unlinkSync(f); } catch (_) {} }
          try { fs.rmdirSync(tmpDir); } catch (_) {}
          return { success: true, drive_file_id: up.data.id, drive_url: publicUrl, web_view_link: up.data.webViewLink, filename: outFilename, size_kb: Math.round(videoBuf.length/1024), frame_count: params.frames.length, total_duration_s: framePaths.reduce((s,f)=>s+f.duration,0), resolution, fps, has_audio: !!audioPath };
        } catch (innerErr) { for (const f of cleanupFiles) { try { fs.unlinkSync(f); } catch(_){} } try { fs.rmdirSync(tmpDir,{recursive:true}); } catch(_){} return { success: false, error: innerErr.message }; }
      } catch (e) { return { success: false, error: e.message }; }
    }
  }
];

module.exports = { BRAND_TOOL_DEFS };

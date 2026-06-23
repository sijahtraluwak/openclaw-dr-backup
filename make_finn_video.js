'use strict';
process.chdir('/opt/agent-router');

const { AI_TOOL_DEFS } = require('./googleAITools.js');
const { BRAND_TOOL_DEFS } = require('./brandVideoTools.js');
const { executeTool } = require('./tools.js');

const tts    = AI_TOOL_DEFS.find(t => t.name === 'tts_synthesize').handler;
const video  = BRAND_TOOL_DEFS.find(t => t.name === 'video_compose').handler;

const agentId = 'dolphinsintuition';

const FINN_SCRIPT = `Hey there. I'm Finn — and I'm really glad you're here.

I love the ocean. Not just because it's beautiful — though it really is — but because every single day it surprises me. There's always something new to discover, something worth getting curious about.

That's what we do at Dolphins Intuition. We help teams see what they might be missing — the patterns beneath the surface, the opportunities hiding in the noise.

I'm here to help you think differently. Ready when you are.`;

async function main() {
  // Step 1: TTS — agentId inside params, voice param is voiceName
  console.log('\n[1/3] Synthesising Finn voice (en-US-Chirp3-HD-Charon)...');
  const audioResult = await tts({
    agentId,
    text: FINN_SCRIPT,
    voiceName: 'en-US-Chirp3-HD-Charon',
    languageCode: 'en-US',
    drive_filename: 'finn-character-intro-charon.mp3'
  });
  console.log('Audio:', JSON.stringify({ success: audioResult.success, drive_file_id: audioResult.drive_file_id, duration_s: audioResult.duration_seconds, chars: audioResult.character_count }, null, 2));
  if (!audioResult.success || !audioResult.drive_file_id) { console.error('FAIL audio:', audioResult); process.exit(1); }

  // Step 2: Generate Finn portrait image via registry (executeTool handles agentId internally)
  console.log('\n[2/3] Generating Finn portrait image...');
  const imgResult = await executeTool('gemini_image', {
    prompt: 'A warm and genuine dolphin character portrait named Finn. Bright curious eyes, a relaxed confident smile. Clean modern digital illustration style — professional, suitable for a business analytics brand. Ocean blues and teals, soft natural lighting. He looks trustworthy, calm, and genuinely engaged. Square format, centered portrait, soft gradient ocean background. No text.',
    drive_filename: 'finn-character-portrait.png'
  }, agentId);
  console.log('Image:', JSON.stringify({ success: imgResult.success, drive_file_id: imgResult.drive_file_id }, null, 2));
  if (!imgResult.drive_file_id) { console.error('FAIL image:', imgResult); process.exit(1); }

  // Step 3: Compose video — handler takes (params, agentId)
  const durationS = audioResult.duration_seconds || 28;
  console.log(`\n[3/3] Composing video (${durationS}s)...`);
  const videoResult = await video({
    frames: [{ drive_file_id: imgResult.drive_file_id, duration_seconds: durationS + 0.5 }],
    audio_drive_file_id: audioResult.drive_file_id,
    output_filename: 'finn-character-intro-charon',
    fps: 25,
    resolution: '1280x720'
  }, agentId);

  console.log('\n=== VIDEO RESULT ===');
  console.log(JSON.stringify(videoResult, null, 2));
  if (videoResult.success) {
    console.log('\nDrive URL:', videoResult.drive_url);
    console.log('File ID:', videoResult.drive_file_id);
  } else {
    console.error('FAIL video:', videoResult.error);
    process.exit(1);
  }
}

main().catch(e => { console.error('FATAL:', e.message, e.stack); process.exit(1); });

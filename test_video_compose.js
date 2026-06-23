'use strict';
process.chdir('/opt/agent-router');
const AGENT_ID = 'dolphinsintuition';
const { BRAND_TOOL_DEFS } = require('./brandVideoTools.js');
const videoCompose = BRAND_TOOL_DEFS.find(t => t.name === 'video_compose');

// Use the Drive IDs we just uploaded
const ECHO_IMAGE_ID = '1tTiEqIKzQru6ZxApWerRUpSAfN1_Otrn';  // echo-portrait-fresh.png
const FINN_IMAGE_ID = '138AluOanx84YTKaiv16UKYqtRA_rY19J';  // finn-portrait-fresh.png
const ECHO_AUDIO_ID = '1rwRCOnatAuI_74caJQosckGDuqhR2Fzj';  // Echo-Character-Intro.mp3
const FINN_AUDIO_ID = '1vcXED-6lknT6MG7aIHl87b_AfZg3g5dP';  // finn-voice-intro.mp3

(async () => {
  console.log('Composing Echo video...');
  const r1 = await videoCompose.handler({
    frames: [{ drive_file_id: ECHO_IMAGE_ID, duration_seconds: 35 }],
    audio_drive_file_id: ECHO_AUDIO_ID,
    output_filename: 'echo-character-intro-final',
    resolution: '1280x720'
  }, AGENT_ID);
  console.log('Echo result:', JSON.stringify(r1, null, 2));
  
  if (r1.success) {
    console.log('\nComposing Finn video...');
    const r2 = await videoCompose.handler({
      frames: [{ drive_file_id: FINN_IMAGE_ID, duration_seconds: 35 }],
      audio_drive_file_id: FINN_AUDIO_ID,
      output_filename: 'finn-character-intro-final',
      resolution: '1280x720'
    }, AGENT_ID);
    console.log('Finn result:', JSON.stringify(r2, null, 2));
    
    if (r2.success) {
      console.log('\n=== SUCCESS ===');
      console.log('Echo video:', r1.drive_url);
      console.log('Finn video:', r2.drive_url);
    }
  }
})().catch(e => console.error('FATAL:', e.message, e.stack));

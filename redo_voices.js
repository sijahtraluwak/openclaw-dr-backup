'use strict';
process.chdir('/opt/agent-router');

const { BRAND_TOOL_DEFS } = require('./brandVideoTools.js');
const { AI_TOOL_DEFS: googleAITools } = require("./googleAITools.js");
const videoCompose = BRAND_TOOL_DEFS.find(t => t.name === 'video_compose');
const ttsTool = googleAITools.find(t => t.name === 'tts_synthesize');

const AGENT_ID = 'dolphinsintuition';

// Reuse existing portraits — only audio changes
const ECHO_IMAGE_ID = '1tTiEqIKzQru6ZxApWerRUpSAfN1_Otrn';
const FINN_IMAGE_ID = '138AluOanx84YTKaiv16UKYqtRA_rY19J';

const ECHO_TEXT = "Hi. I am Echo. I am a bottlenose dolphin, two point two metres, about a hundred and seventy kilograms, if you are counting. I live in the warm waters around the Coral Triangle, and I know every current, every reef, every hiding spot for three hundred kilometres in any direction. My friends say I notice things others miss. They are right. I mapped the entire northern reef system when I was six. Not because anyone asked me to. Because the gaps in the data bothered me. I do not know how to leave a mystery alone. That has got me into trouble once or twice, maybe more. But it has also saved my pod, more than once. I am not going to pretend I am easy. I am not. But if you want to understand how this ocean actually works, you are in the right place. I am Echo. And I have been waiting for someone who asks the right questions.";

const FINN_TEXT = "Hello! I am Finn. Bottlenose dolphin, two point five metres, built for speed. Home is wherever the current takes me, but I keep coming back to the Sulu Sea. The water is warm, the fish are fast, and there is always something new happening. I love new. I love fast. I love the moment when everything clicks and a plan that looked impossible suddenly works. My pod will tell you I leap before I look. True. Also true, I usually land on my fins. I have been chased by three sharks, outsmarted two fishing nets, and once convinced an entire school of yellowfin to swim into shallower water so my pod could reach them. Did not plan any of that. It just happened. That is how most of my best ideas work. If you are here to learn, I promise you this. We are going to cover a lot of ground, at speed, and you are going to love every second of it. I am Finn. Lets go!";

(async () => {
  // Echo: British female, soft + precise — closest to Carey Mulligan
  console.log('Generating Echo voice (en-GB-Chirp3-HD-Leda — soft British female)...');
  const echoAudio = await ttsTool.handler({
    agentId: AGENT_ID,
    text: ECHO_TEXT,
    languageCode: 'en-GB',
    voiceName: 'en-GB-Chirp3-HD-Leda',
    audioEncoding: 'MP3',
    drive_filename: 'echo-voice-carey-mulligan.mp3'
  });
  console.log('Echo audio:', JSON.stringify(echoAudio));
  if (!echoAudio.drive_file_id) { console.error('Echo audio failed'); process.exit(1); }

  // Finn: warm American male — closest to Brad Pitt
  console.log('Generating Finn voice (en-US-Chirp3-HD-Charon — deep warm US male)...');
  const finnAudio = await ttsTool.handler({
    agentId: AGENT_ID,
    text: FINN_TEXT,
    languageCode: 'en-US',
    voiceName: 'en-US-Chirp3-HD-Charon',
    audioEncoding: 'MP3',
    drive_filename: 'finn-voice-brad-pitt.mp3'
  });
  console.log('Finn audio:', JSON.stringify(finnAudio));
  if (!finnAudio.drive_file_id) { console.error('Finn audio failed'); process.exit(1); }

  // Compose Echo video
  console.log('Composing Echo video...');
  const echoVid = await videoCompose.handler({
    frames: [{ drive_file_id: ECHO_IMAGE_ID, duration_seconds: 38 }],
    audio_drive_file_id: echoAudio.drive_file_id,
    output_filename: 'echo-intro-carey-mulligan-voice',
    resolution: '1280x720'
  }, AGENT_ID);
  console.log('Echo video:', JSON.stringify(echoVid));

  // Compose Finn video
  console.log('Composing Finn video...');
  const finnVid = await videoCompose.handler({
    frames: [{ drive_file_id: FINN_IMAGE_ID, duration_seconds: 38 }],
    audio_drive_file_id: finnAudio.drive_file_id,
    output_filename: 'finn-intro-brad-pitt-voice',
    resolution: '1280x720'
  }, AGENT_ID);
  console.log('Finn video:', JSON.stringify(finnVid));

  console.log('\n=== DONE ===');
  console.log('Echo:', echoVid.drive_url || echoVid.error);
  console.log('Finn:', finnVid.drive_url || finnVid.error);
})().catch(e => console.error('FATAL:', e.message, e.stack));

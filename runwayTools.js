'use strict';
// runwayTools.js — Runway ML media generation for fleet agents
// Adds: runway_generate_video, runway_generate_image, runway_get_task
// Requires: RUNWAY_API_KEY in /root/.env
//
// API routes (confirmed 2026-06-06):
//   Text-only video  → POST /text_to_video  — models: gen4.5, kling3.0_pro, seedance2, veo3.1
//                                             ratios: 1280:720 | 720:1280 only, duration 1–10
//   Image+text video → POST /image_to_video — models: gen3a_turbo, gen4_turbo
//                                             requires promptImage (URL), duration 5 or 10
//   Still image      → POST /text_to_image  — model: gen4_image, wide ratio set

const https = require('https');

let runwayCost;
try { runwayCost = require('./runwayCostTracker'); } catch (e) {
  console.log('[RUNWAY] runwayCostTracker not loaded:', e.message);
}

const RUNWAY_HOST = 'api.dev.runwayml.com';
const RUNWAY_VERSION = '2024-11-06';

// Models that only work on /image_to_video (require an input image)
const IMAGE_ONLY_MODELS = new Set(['gen3a_turbo', 'gen4_turbo']);
// Models that work text-only on /text_to_video
const TEXT_MODELS = new Set(['gen4.5', 'kling3.0_pro', 'kling2.5_turbo_pro', 'kling3.0_4k', 'kling3.0_standard', 'klingO3_pro', 'klingO3_standard', 'klingO3_4k', 'seedance2', 'seedance2_fast', 'veo3', 'veo3.1', 'veo3.1_fast', 'happyhorse_1_0']);

function getApiKey() {
  return process.env.RUNWAY_API_KEY;
}

function runwayRequest(method, path, body) {
  const apiKey = getApiKey();
  if (!apiKey) return Promise.resolve({ success: false, error: 'RUNWAY_API_KEY not configured.' });
  const bodyStr = body ? JSON.stringify(body) : null;
  const headers = {
    'Authorization': `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
    'X-Runway-Version': RUNWAY_VERSION
  };
  if (bodyStr) headers['Content-Length'] = Buffer.byteLength(bodyStr);
  return new Promise((resolve) => {
    const req = https.request({ hostname: RUNWAY_HOST, path: `/v1${path}`, method, headers }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (res.statusCode >= 400) {
            const issues = parsed.issues ? parsed.issues.map(i => i.message || JSON.stringify(i)).join('; ') : null;
            resolve({ success: false, http_status: res.statusCode, error: issues || parsed.error || `HTTP ${res.statusCode}` });
          } else {
            resolve({ success: true, ...parsed });
          }
        } catch (e) {
          resolve({ success: false, error: 'JSON parse error: ' + e.message, raw: data.slice(0, 500) });
        }
      });
    });
    req.on('error', e => resolve({ success: false, error: e.message }));
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

// Upload a video/image buffer to Slack as a native file (downloadable on iPhone).
// Falls back to link posting if the upload fails.
async function uploadMediaToSlack(token, channel, mediaUrl, filename, label, costLine) {
  // 1. Download the media
  const dlRes = await fetch(mediaUrl);
  if (!dlRes.ok) throw new Error(`fetch media failed: ${dlRes.status}`);
  const buf = Buffer.from(await dlRes.arrayBuffer());

  // 2. Get Slack upload URL
  const getUrlRes = await fetch('https://slack.com/api/files.getUploadURLExternal', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ filename, length: buf.length.toString() })
  }).then(r => r.json());
  if (!getUrlRes.ok) throw new Error(`getUploadURLExternal: ${getUrlRes.error}`);

  // 3. PUT the file to Slack's upload URL
  await fetch(getUrlRes.upload_url, {
    method: 'PUT',
    headers: { 'Content-Type': filename.endsWith('.mp4') ? 'video/mp4' : 'image/png' },
    body: buf
  });

  // 4. Complete upload and post to channel
  const completeRes = await fetch('https://slack.com/api/files.completeUploadExternal', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      files: [{ id: getUrlRes.file_id }],
      channel_id: channel,
      initial_comment: `🎬 *${label}* — tap to download or share as MP4!${costLine}`
    })
  }).then(r => r.json());

  if (!completeRes.ok) throw new Error(`completeUploadExternal: ${completeRes.error}`);
  return completeRes;
}

// Background poller — fires after job submission, posts result to Slack when done.
// Fire-and-forget: tool returns immediately, this runs silently in the background.
async function bgPollAndNotify(taskId, agentId, label, model, type, durationSecs, prompt, taskRef) {
  let slackTools;
  try { slackTools = require('./slack-tools-patch'); } catch (e) {
    console.log(`[RUNWAY:${agentId}] bgPoll: slack-tools-patch not available, will skip Slack notify`);
  }

  const maxAttempts = 16; // up to ~4 minutes at 15s intervals
  for (let i = 0; i < maxAttempts; i++) {
    await new Promise(r => setTimeout(r, 15000));
    const poll = await runwayRequest('GET', `/tasks/${taskId}`, null);
    const pct = poll.progress != null ? ` ${Math.round(poll.progress * 100)}%` : '';
    console.log(`[RUNWAY:${agentId}] bgPoll ${i + 1}/${maxAttempts}: ${poll.status}${pct}`);

    if (poll.status === 'SUCCEEDED') {
      const urls = Array.isArray(poll.output) ? poll.output : (poll.output ? [poll.output] : []);
      console.log(`[RUNWAY:${agentId}] Task ${taskId} SUCCEEDED — ${urls.length} output(s)`);

      // Get cost summary (also logs to fleet JSONL)
      let costLine = '';
      try {
        if (runwayCost) costLine = '\n' + await runwayCost.getCostSummary(agentId, model, type, durationSecs, taskRef || taskId.slice(0, 8));
      } catch (e) { console.error(`[RUNWAY-COST] ${e.message}`); }

      if (slackTools) {
        try {
          const token = slackTools.getSlackBotToken(agentId);
          const channel = slackTools.AGENT_CHANNEL_MAP[agentId];
          if (token && channel) {
            // Try to upload each output as a native Slack file (downloadable on iPhone)
            const ext = type === 'image' ? 'png' : 'mp4';
            let uploaded = 0;
            for (let idx = 0; idx < urls.length; idx++) {
              const fileLabel = label + (urls.length > 1 ? ` ${idx + 1}` : '');
              const filename = fileLabel.replace(/[^a-z0-9_-]/gi, '_') + '.' + ext;
              try {
                await uploadMediaToSlack(token, channel, urls[idx], filename, fileLabel, idx === 0 ? costLine : '');
                console.log(`[RUNWAY:${agentId}] Uploaded ${filename} to Slack channel ${channel}`);
                uploaded++;
              } catch (uploadErr) {
                console.error(`[RUNWAY:${agentId}] Upload failed for ${filename}: ${uploadErr.message} — falling back to link`);
                const msg = `🎬 *${fileLabel} ready!*\n<${urls[idx]}|▶ Download video>\n_Task \`${taskId}\` • ${agentId}_${idx === 0 ? costLine : ''}`;
                await slackTools.slackApiCall('chat.postMessage', token, { channel, text: msg });
              }
            }
            console.log(`[RUNWAY:${agentId}] Slack notify done (${uploaded}/${urls.length} uploaded as files)`);
          }
        } catch (e) {
          console.error(`[RUNWAY:${agentId}] bgPoll Slack notify error: ${e.message}`);
        }
      }
      return;
    }

    if (poll.status === 'FAILED') {
      const code = poll.failureCode || poll.failure || 'unknown';
      console.error(`[RUNWAY:${agentId}] Task ${taskId} FAILED — ${code}`);
      if (slackTools) {
        try {
          const token = slackTools.getSlackBotToken(agentId);
          const channel = slackTools.AGENT_CHANNEL_MAP[agentId];
          if (token && channel) {
            let errMsg = `❌ *${label} generation failed* — \`${code}\`\n_Task \`${taskId}\`_`;
            if (code === 'INPUT_PREPROCESSING.SAFETY.TEXT') {
              const promptSnip = prompt ? `\n> _"${prompt.slice(0, 120)}${prompt.length > 120 ? '…' : ''}"_` : '';
              errMsg = `❌ *${label} generation failed* — Runway rejected the prompt for safety reasons.\`${code}\`${promptSnip}\n\nTry rephrasing: avoid words like "fight", "weapon", "blood", "real person names", or anything that could be read as violent/adult content.\n_Task \`${taskId}\`_`;
            }
            await slackTools.slackApiCall('chat.postMessage', token, { channel, text: errMsg });
          }
        } catch (e) { /* silent */ }
      }
      return;
    }
  }
  console.warn(`[RUNWAY:${agentId}] bgPoll: task ${taskId} still running after ${maxAttempts} attempts — giving up`);
}


const RUNWAY_TOOL_DEFS = [
  {
    name: 'runway_generate_video',
    description: `Generate a video using Runway AI. Two modes:
1. TEXT-ONLY (no image_url): POST /text_to_video — models: gen4.5 (default), kling3.0_pro, seedance2, veo3.1. Ratios: 1280:720 or 720:1280. Duration 1–10s.
2. IMAGE+TEXT (image_url provided): POST /image_to_video — models: gen3a_turbo (default), gen4_turbo. Duration 5 or 10s.
Returns immediately with task_id. Result is posted to your Slack channel automatically when ready (~30–120s).`,
    permission: 'confirm',
    input_schema: {
      type: 'object',
      properties: {
        prompt:     { type: 'string', description: 'Text prompt describing the video.' },
        image_url:  { type: 'string', description: 'Optional: public HTTPS URL of source image. Triggers image-to-video mode.' },
        model:      { type: 'string', description: 'Model. Text: gen4.5 (default), kling3.0_pro, seedance2, veo3.1. Image: gen3a_turbo (default), gen4_turbo.' },
        duration:   { type: 'number', description: 'Seconds. Text mode: 1–10 (default 5). Image mode: 5 or 10.' },
        ratio:      { type: 'string', enum: ['1280:720', '720:1280'], description: '1280:720 = landscape (default), 720:1280 = portrait.' },
        seed:       { type: 'number', description: 'Optional seed for reproducible results.' },
        task_ref:   { type: 'string', description: 'Optional task reference to show in the cost notification, e.g. HLD-023 or 14T-011.' }
      },
      required: ['prompt']
    },
    handler: async (params, agentId) => {
      if (!getApiKey()) return { success: false, error: 'RUNWAY_API_KEY not configured.' };

      const hasImage = !!params.image_url;
      const duration = params.duration || 5;
      const ratio = params.ratio || '1280:720';
      let endpoint, model, body;

      if (hasImage) {
        const requested = params.model || 'gen3a_turbo';
        model = IMAGE_ONLY_MODELS.has(requested) ? requested : 'gen3a_turbo';
        if (model !== requested) console.log(`[RUNWAY:${agentId}] Model auto-corrected ${requested} → ${model} (image mode)`);
        endpoint = '/image_to_video';
        body = { model, promptImage: params.image_url, promptText: params.prompt, duration: [5, 10].includes(duration) ? duration : 5, ratio };
      } else {
        const requested = params.model || 'gen4.5';
        model = TEXT_MODELS.has(requested) ? requested : 'gen4.5';
        if (model !== requested) console.log(`[RUNWAY:${agentId}] Model auto-corrected ${requested} → ${model} (text mode)`);
        endpoint = '/text_to_video';
        body = { model, promptText: params.prompt, duration: Math.min(10, Math.max(1, Math.round(duration))), ratio };
      }
      if (params.seed) body.seed = params.seed;

      console.log(`[RUNWAY:${agentId}] Submitting ${endpoint} — model=${model} ratio=${ratio} duration=${body.duration}`);
      const result = await runwayRequest('POST', endpoint, body);
      if (!result.success) {
        console.error("[RUNWAY:" + agentId + "] SUBMIT_FAILED: endpoint=" + endpoint + " model=" + model + " http_status=" + (result.http_status || "n/a") + " error=" + result.error);
        return result;
      }
      const taskId = result.id;
      if (!taskId) return { success: false, error: 'Runway returned no task ID.' };

      console.log(`[RUNWAY:${agentId}] Video task submitted: ${taskId}`);

      // Background poller — posts to Slack when done, no agent action needed
      bgPollAndNotify(taskId, agentId, 'Video', model, 'video', body.duration, params.prompt, params.task_ref).catch(() => {});

      return {
        success: true,
        task_id: taskId,
        model,
        duration: body.duration,
        ratio,
        status: 'PENDING',
        slack_message: `🎬 *Video generation started*\nModel: \`${model}\` | ${body.duration}s | ${ratio}\nTask ID: \`${taskId}\`\n\nI'll post the video link here automatically when it's ready (~30–120s).`
      };
    }
  },

  {
    name: 'runway_generate_image',
    description: 'Generate a still image using Runway AI (gen4_image). Returns immediately — result is posted to your Slack channel automatically when ready (~10–30s).',
    permission: 'confirm',
    input_schema: {
      type: 'object',
      properties: {
        prompt:    { type: 'string', description: 'Text description of the image.' },
        ratio:     {
          type: 'string',
          enum: ['1024:1024', '1080:1080', '1360:768', '1920:1080', '1080:1920', '1168:880', '1440:1080', '1080:1440', '1280:720', '720:1280', '720:720', '960:720', '720:960'],
          description: 'Resolution. 1024:1024 = square (default), 1920:1080 = landscape, 1080:1920 = portrait.'
        },
        model:     { type: 'string', description: 'Image model. Default: gen4_image.' },
        seed:      { type: 'number', description: 'Optional seed.' },
        task_ref:  { type: 'string', description: 'Optional task reference to show in the cost notification, e.g. HLD-023 or 14T-011.' }
      },
      required: ['prompt']
    },
    handler: async (params, agentId) => {
      if (!getApiKey()) return { success: false, error: 'RUNWAY_API_KEY not configured.' };

      const model = params.model || 'gen4_image';
      const ratio = params.ratio || '1024:1024';
      const body = { model, promptText: params.prompt, ratio };
      if (params.seed) body.seed = params.seed;

      console.log(`[RUNWAY:${agentId}] Submitting /text_to_image — model=${model} ratio=${ratio}`);
      const result = await runwayRequest('POST', '/text_to_image', body);
      if (!result.success) return result;
      const taskId = result.id;
      if (!taskId) return { success: false, error: 'Runway returned no task ID.' };

      console.log(`[RUNWAY:${agentId}] Image task submitted: ${taskId}`);

      // Background poller — posts to Slack when done
      bgPollAndNotify(taskId, agentId, 'Image', model, 'image', null, params.prompt, params.task_ref).catch(() => {});

      return {
        success: true,
        task_id: taskId,
        model,
        ratio,
        status: 'PENDING',
        slack_message: `🖼️ *Image generation started*\nModel: \`${model}\` | ${ratio}\nTask ID: \`${taskId}\`\n\nI'll post the image link here automatically when it's ready (~10–30s).`
      };
    }
  },

  {
    name: 'runway_get_task',
    description: 'Manually check the status of a Runway task. Note: for tasks submitted via runway_generate_video or runway_generate_image, results are posted to Slack automatically — you only need this for manual debugging.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        task_id: { type: 'string', description: 'The task ID to check.' }
      },
      required: ['task_id']
    },
    handler: async (params, agentId) => {
      if (!getApiKey()) return { success: false, error: 'RUNWAY_API_KEY not configured.' };
      if (!params.task_id) return { success: false, error: 'task_id is required.' };

      const result = await runwayRequest('GET', `/tasks/${params.task_id}`, null);
      if (!result.success) return result;

      const out = { success: true, task_id: params.task_id, status: result.status, progress: result.progress != null ? result.progress : null };

      if (result.status === 'SUCCEEDED') {
        out.output_urls = Array.isArray(result.output) ? result.output : (result.output ? [result.output] : []);
        out.slack_message = `✅ Task \`${params.task_id}\` — *SUCCEEDED*\n${out.output_urls.map(u => `<${u}|▶ Download>`).join('\n')}`;
      } else if (result.status === 'FAILED') {
        out.failure_code = result.failureCode || result.failure || 'unknown';
        out.slack_message = `❌ Task \`${params.task_id}\` — *FAILED*: ${out.failure_code}`;
      } else {
        const pct = out.progress != null ? ` (${Math.round(out.progress * 100)}%)` : '';
        out.slack_message = `⏳ Task \`${params.task_id}\` — *${result.status}*${pct}. Check again in ~15s.`;
      }

      return out;
    }
  }
];

module.exports = { RUNWAY_TOOL_DEFS };

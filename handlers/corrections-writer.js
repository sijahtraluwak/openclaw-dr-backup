// corrections-writer.js
const fs = require('fs').promises;
const path = require('path');

const safe = (v, d="") => (v === undefined || v === null) ? d : String(v);

async function writeFeedbackEntry(feedbackEvent) {
  const { agent_id, signal, trigger_message, response_that_triggered, task_type, model_used, inferred_rule, confidence, user } = feedbackEvent;
  
  const safeAgentId = safe(agent_id, "unknown").trim();
  
  if (!/^[a-z0-9._-]+$/i.test(safeAgentId)) {
    throw new Error(`Invalid agent_id: ${agent_id}`);
  }
  
  let correctionsPath = `/root/.openclaw/agents/${safeAgentId}/workspace/CORRECTIONS.md`;
  let exists = await fileExists(correctionsPath);
  
  if (!exists) {
    correctionsPath = `/root/rag/agents/${safeAgentId}/CORRECTIONS.md`;
    exists = await fileExists(correctionsPath);
  }
  
  if (!exists) {
    throw new Error(`CORRECTIONS.md not found for agent ${safeAgentId}`);
  }
  
  console.log(`[CORRECTIONS] Using path: ${correctionsPath}`);
  
  // Pre-write validation: check write access
  try {
    await fs.access(correctionsPath, fs.constants.W_OK);
    console.log(`[CORRECTIONS] Write access confirmed for ${correctionsPath}`);
  } catch (accessErr) {
    throw new Error(`No write access to ${correctionsPath}: ${accessErr.message}`);
  }
  
  const content = await fs.readFile(correctionsPath, 'utf-8');
  const feedbackMatches = content.match(/^## FEEDBACK-(\d+)/gm) || [];
  const nextNum = feedbackMatches.length > 0 
    ? Math.max(...feedbackMatches.map(m => parseInt(m.match(/\d+/)[0]))) + 1
    : 1;
  
  const entryNum = String(nextNum).padStart(3, '0');
  const probeString = `FEEDBACK-${entryNum}`;
  
  const entry = `
## ${probeString}
- date: ${new Date().toISOString().split('T')[0]}
- signal: ${safe(signal, "unknown")}
- trigger_message: "${escapeCsv(safe(trigger_message, ""))}"
- response_that_triggered: "${escapeCsv(safe(response_that_triggered, "N/A"))}"
- task_type: ${safe(task_type, "unknown")}
- model_used: ${safe(model_used, "unknown")}
- inferred_rule: "${escapeCsv(safe(inferred_rule, ""))}"
- confidence: ${safe(confidence, "unknown")}
- occurrences: 1
- status: monitoring
- user: ${safe(user, "unknown")}
`;
  
  console.log(`[CORRECTIONS] Appending ${probeString} to ${correctionsPath}`);
  const sizeBeforeAppend = (await fs.stat(correctionsPath)).size;
  console.log(`[CORRECTIONS] File size before append: ${sizeBeforeAppend} bytes`);
  
  await fs.appendFile(correctionsPath, entry + '\n', 'utf-8');
  console.log(`[CORRECTIONS] Append call completed`);
  
  // Post-write verification: re-read and confirm probe exists
  const contentAfter = await fs.readFile(correctionsPath, 'utf-8');
  const sizeAfterAppend = (await fs.stat(correctionsPath)).size;
  console.log(`[CORRECTIONS] File size after append: ${sizeAfterAppend} bytes`);
  
  if (!contentAfter.includes(probeString)) {
    throw new Error(`Post-write verification failed: '${probeString}' not found in file after append. File size: before=${sizeBeforeAppend}, after=${sizeAfterAppend}`);
  }
  
  console.log(`[CORRECTIONS] ✓ Verified ${probeString} successfully written to ${safeAgentId}/CORRECTIONS.md`);
  return { entry_id: `FEEDBACK-${entryNum}`, agent_id: safeAgentId, path: correctionsPath };
}


function normalizeExperimentEvent(e) {
  return {
    agent_id: e.agent_id || 'unknown',
    experiment_id: e.experiment_id || 'EXPERIMENT-UNKNOWN',
    date: e.date || new Date().toISOString().split('T')[0],
    type: e.type || 'experiment_proposal',
    category: e.category || '',
    description: e.description || '',
    hypothesis: e.hypothesis || '',
    risk: e.risk || 'unknown',
    cost_estimate_usd: e.cost_estimate_usd || e.cost_estimate || 0,
    status: e.status || 'unknown',
    shadow_interactions: e.shadow_interactions || '0/5',
    result: e.result || 'pending',
    user: e.user || 'unknown'
  };
}

async function writeExperimentEntry(experimentEvent) {
  const normalized = normalizeExperimentEvent(experimentEvent);
  const { agent_id, experiment_id, date, type, category, description, hypothesis, risk, cost_estimate_usd, status, shadow_interactions, result, user } = normalized;
  
  if (!/^[a-z0-9._-]+$/i.test(agent_id)) {
    throw new Error(`Invalid agent_id: ${agent_id}`);
  }
  
  let correctionsPath = `/root/.openclaw/agents/${agent_id}/workspace/CORRECTIONS.md`;
  let exists = await fileExists(correctionsPath);
  
  if (!exists) {
    correctionsPath = `/root/rag/agents/${agent_id}/CORRECTIONS.md`;
    exists = await fileExists(correctionsPath);
  }
  
  if (!exists) {
    throw new Error(`CORRECTIONS.md not found for agent ${agent_id}`);
  }
  
  console.log(`[CORRECTIONS] Using path: ${correctionsPath}`);
  
  // Pre-write validation: check write access
  try {
    await fs.access(correctionsPath, fs.constants.W_OK);
    console.log(`[CORRECTIONS] Write access confirmed for ${correctionsPath}`);
  } catch (accessErr) {
    throw new Error(`No write access to ${correctionsPath}: ${accessErr.message}`);
  }
  
  const content = await fs.readFile(correctionsPath, 'utf-8');
  const expMatches = content.match(/^## EXPERIMENT-(\d+)/gm) || [];
  const nextNum = expMatches.length > 0 
    ? Math.max(...expMatches.map(m => parseInt(m.match(/\d+/)[0]))) + 1
    : 1;
  
  const entryNum = String(nextNum).padStart(3, '0');
  const probeString = `EXPERIMENT-${entryNum}`;
  
  const entry = `
## ${probeString}
- date: ${date}
- type: ${type}
- category: ${category}
- description: ${description}
- hypothesis: ${hypothesis}
- risk: ${risk}
- cost_estimate_usd: ${cost_estimate_usd}
- status: ${status}
- shadow_interactions: ${shadow_interactions}
- result: ${result}
- experiment_id: ${experiment_id}
- user: ${user}
`;
  
  console.log(`[CORRECTIONS] Appending ${probeString} to ${correctionsPath}`);
  const sizeBeforeAppend = (await fs.stat(correctionsPath)).size;
  
  await fs.appendFile(correctionsPath, entry + '\n', 'utf-8');
  console.log(`[CORRECTIONS] Append call completed`);
  
  // Post-write verification: re-read and confirm probe exists
  const contentAfter = await fs.readFile(correctionsPath, 'utf-8');
  const sizeAfterAppend = (await fs.stat(correctionsPath)).size;
  
  if (!contentAfter.includes(probeString)) {
    throw new Error(`Post-write verification failed: '${probeString}' not found in file after append`);
  }
  
  console.log(`[CORRECTIONS] ✓ Verified ${probeString} successfully written to ${agent_id}/CORRECTIONS.md`);
  return { entry_id: `EXPERIMENT-${entryNum}`, agent_id, path: correctionsPath };
}

async function fileExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function escapeCsv(str) {
  if (!str) return '';
  return String(str).replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

module.exports = {
  writeFeedbackEntry,
  writeExperimentEntry
};

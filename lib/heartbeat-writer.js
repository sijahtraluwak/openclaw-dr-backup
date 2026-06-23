'use strict';
// heartbeat-writer.js — Write a heartbeat entry when an agent responds.
// Called by index.js after each successful LLM response.
// Storage: append-only JSONL at fleetConfig.heartbeatLogPath

const fs          = require('fs');
const fleetConfig = require('./fleet-config');

const LOG_PATH = fleetConfig.heartbeatLogPath;

function write(agentId, status) {
  if (!agentId) return;
  const entry = JSON.stringify({
    agent:     agentId,
    timestamp: new Date().toISOString(),
    status:    status || 'online'
  });
  try {
    fs.appendFileSync(LOG_PATH, entry + '\n', 'utf8');
  } catch(e) {
    // Non-fatal — never crash the router over a heartbeat write
    console.warn('[heartbeat-writer] Write failed for', agentId, ':', e.message);
  }
}

module.exports = { write };

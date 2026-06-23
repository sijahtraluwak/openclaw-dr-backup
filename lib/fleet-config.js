'use strict';
// fleet-config.js — Single source of truth for fleet-wide settings.
// Usage: const fleetConfig = require('./fleet-config');
//        fleetConfig.healthPingTrigger  → 'agent health report'

const path = require('path');
const fs   = require('fs');

const CONFIG_PATH = path.join(__dirname, '..', 'config', 'fleet.config.json');

let _config = null;

function load() {
  if (_config) return _config;
  try {
    _config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch (e) {
    console.error('[fleet-config] Failed to load fleet.config.json:', e.message);
    // Safe defaults so the router never crashes if config is missing
    _config = {
      healthPingTrigger: 'agent health report',
      heartbeatTTLMinutes: 180,
      heartbeatLogPath: '/root/rag/logs/agent-heartbeats.jsonl',
      alertSlackChannel: 'C0AP3KPBWEB'
    };
  }
  return _config;
}

module.exports = load();

/**
 * Scope Validator
 * Validates that target (Notion DB, Slack channel) is in agent's allowed scope
 */

const fs = require('fs');
const path = require('path');

// Allowed Slack channels (can be extended per agent)
const ALLOWED_SLACK_CHANNELS = [
  '#general',
  '#openclaw-approvals',
  '#proj-*',  // Any project channel
  'D*'        // Any DM
];

/**
 * Check if Slack channel is in allowed list
 * @param {string} channel - Channel name or ID (#general, C1234, D5678)
 * @returns {boolean} true if allowed
 */
function isSlackChannelAllowed(channel) {
  if (!channel) return false;

  const ch = channel.toLowerCase();

  // Direct match
  if (ALLOWED_SLACK_CHANNELS.includes(ch)) return true;

  // Pattern match
  for (const pattern of ALLOWED_SLACK_CHANNELS) {
    if (pattern.includes('*')) {
      const regex = new RegExp('^' + pattern.replace('*', '.*') + '$', 'i');
      if (regex.test(ch)) return true;
    }
  }

  return false;
}

/**
 * Check if Notion database is in task scope
 * @param {string} taskId - Task ID (e.g., CK-510)
 * @param {string} databaseId - Notion database ID
 * @returns {Promise} { valid: bool, reason?: string }
 */
async function isNotionDatabaseInScope(taskId, databaseId) {
  try {
    // In Phase 2: Accept any database (Phase 3 will implement task → DB mapping)
    // For now, just validate format
    if (!databaseId || typeof databaseId !== 'string') {
      return { valid: false, reason: 'INVALID_DATABASE_ID' };
    }

    // Notion IDs are 32 hex chars or UUID format
    if (!/^[a-f0-9-]{32,}$/i.test(databaseId.replace(/-/g, ''))) {
      return { valid: false, reason: 'INVALID_DATABASE_FORMAT' };
    }

    return { valid: true, reason: 'DB_IN_SCOPE' };
  } catch (err) {
    return { valid: false, reason: 'SCOPE_CHECK_ERROR', error: err.message };
  }
}

/**
 * Main scope validator
 * @param {string} action - Action type (notion_read, slack_post, etc.)
 * @param {string} target - Target (database_id, channel_name, etc.)
 * @param {string} taskId - Task ID for context
 * @returns {Promise} { valid: bool, reason?: string }
 */
async function validate(action, target, taskId) {
  if (!action || !target) {
    return { valid: false, reason: 'INVALID_SCOPE_CHECK' };
  }

  const act = action.toLowerCase().trim();

  // Notion actions
  if (act.startsWith('notion_')) {
    return await isNotionDatabaseInScope(taskId, target);
  }

  // Slack actions
  if (act.includes('slack')) {
    const allowed = isSlackChannelAllowed(target);
    return {
      valid: allowed,
      reason: allowed ? 'CHANNEL_IN_SCOPE' : 'CHANNEL_OUT_OF_SCOPE'
    };
  }

  // Other actions (http_call, etc.) - phase 2 allows all targets
  return { valid: true, reason: 'TARGET_IN_SCOPE' };
}

module.exports = { validate, isSlackChannelAllowed };

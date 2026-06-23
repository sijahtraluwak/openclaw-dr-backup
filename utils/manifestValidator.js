/**
 * Manifest Validator
 * Checks if an action is in the agent's granted tools
 */

const { GRANTED_TOOLS, DENIED_TOOLS } = require('../utils/capabilityManifest');

/**
 * Validate if action is in agent's manifest
 * @param {string} action - Action to validate (notion_read, slack_post, etc.)
 * @returns {object} { valid: bool, reason?: string }
 */
function validate(action) {
  if (!action || typeof action !== 'string') {
    return { valid: false, reason: 'INVALID_ACTION' };
  }

  const normalizedAction = action.toLowerCase().trim();

  // Check if in granted tools
  if (GRANTED_TOOLS.includes(normalizedAction)) {
    return { valid: true, reason: 'IN_MANIFEST' };
  }

  // Check if explicitly denied
  if (DENIED_TOOLS.includes(normalizedAction)) {
    return { valid: false, reason: 'ACTION_DENIED' };
  }

  // Not in manifest
  return { valid: false, reason: 'ACTION_NOT_IN_MANIFEST' };
}

/**
 * Get available actions for agent
 * @returns {array} List of granted tools
 */
function getAvailableActions() {
  return GRANTED_TOOLS;
}

module.exports = { validate, getAvailableActions };

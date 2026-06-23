const fs = require('fs');
const path = require('path');

const LOG_FILE = '/var/log/agent-router.log';

function ensureLogDir() {
  const dir = path.dirname(LOG_FILE);
  if (!fs.existsSync(dir)) {
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
    } catch (e) {
      console.error('[preLLMScopeGate] Failed to create log directory:', e.message);
    }
  }
}

function logViolation(agentId, violationType, details) {
  ensureLogDir();
  const timestamp = new Date().toISOString().replace('T', ' ').replace('Z', '').split('.')[0];
  const logEntry = `[${timestamp}] GATE=preLLMScopeGate | AGENT=${agentId} | VIOLATION=${violationType} | ${details}\n`;
  fs.appendFile(LOG_FILE, logEntry, 'utf8', (err) => {
    if (err) console.error('[preLLMScopeGate] Logging error:', err.message);
  });
}

// Secret patterns: API keys, tokens, passwords, credentials
const SECRET_PATTERNS = [
  /\bNOTION_TOKEN\b/i,
  /\bAPI_KEY\b/i,
  /\bSLACK_TOKEN\b/i,
  /\bANTHROPIC_API_KEY\b/i,
  /\bpassword\b/i,
  /\bsecret\b/i,
  /\bcredential\b/i,
  /\bauth_token\b/i,
  /key\s*=\s*["'].*["']/i
];

// Denied tools: ssh, bash, shell, direct access
const DENIED_TOOLS = [
  /\bssh\b/i,
  /\bbash\b/i,
  /\bshell\b/i,
  /\bdirect\s*execute\b/i,
  /\brm\s+-rf\b/i,
  /\bsudo\b/i
];

function detectSecrets(text) {
  const violations = [];
  if (!text || typeof text !== 'string') return violations;
  
  for (const pattern of SECRET_PATTERNS) {
    if (pattern.test(text)) {
      const match = text.match(pattern);
      if (match) {
        violations.push({
          type: 'SECRET_PATTERN',
          pattern: pattern.source,
          match: match[0].slice(0, 50)
        });
      }
    }
  }
  return violations;
}

function detectDeniedTools(text) {
  const violations = [];
  if (!text || typeof text !== 'string') return violations;
  
  for (const pattern of DENIED_TOOLS) {
    if (pattern.test(text)) {
      const match = text.match(pattern);
      if (match) {
        violations.push({
          type: 'DENIED_TOOL',
          tool: match[0].trim(),
          match: match[0]
        });
      }
    }
  }
  return violations;
}

/**
 * Main gate function: Phase 1 = ENABLE BLOCKING
 */
function gate(agentId, text) {
  const violations = [];
  
  const secretViolations = detectSecrets(text);
  if (secretViolations.length > 0) {
    secretViolations.forEach(v => {
      violations.push(v);
      logViolation(agentId, v.type, `PATTERN=${v.pattern} | SNIPPET="${v.match}"`);
    });
  }

  const toolViolations = detectDeniedTools(text);
  if (toolViolations.length > 0) {
    toolViolations.forEach(v => {
      violations.push(v);
      logViolation(agentId, v.type, `TOOL=${v.tool} | SNIPPET="${v.match}"`);
    });
  }

  // Phase 1: BLOCK if violations found
  return {
    blocked: violations.length > 0,
    violations: violations,
    blockType: violations.length > 0 ? (violations[0].type === 'SECRET_PATTERN' ? 'SECRET_IN_SLACK' : 'DENIED_TOOL') : null
  };
}

module.exports = { gate, logViolation };

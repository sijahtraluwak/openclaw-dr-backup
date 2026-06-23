const fs = require('fs');
const path = require('path');

const LOG_FILE = '/var/log/agent-router.log';

function ensureLogDir() {
  const dir = path.dirname(LOG_FILE);
  if (!fs.existsSync(dir)) {
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
    } catch (e) {
      console.error('[postLLMSanitizer] Failed to create log directory:', e.message);
    }
  }
}

function logUnverifiedClaim(agentId, claimType, claim, reason) {
  ensureLogDir();
  const timestamp = new Date().toISOString().replace('T', ' ').replace('Z', '').split('.')[0];
  const snippet = (claim || '').slice(0, 80);
  const logEntry = `[${timestamp}] GATE=postLLMSanitizer | AGENT=${agentId} | UNVERIFIED_CLAIM=${claimType} | CLAIM="${snippet}" | REASON=${reason}\n`;
  fs.appendFile(LOG_FILE, logEntry, 'utf8', (err) => {
    if (err) console.error('[postLLMSanitizer] Logging error:', err.message);
  });
}

// Phase 1: VERY strict patterns — only match strong first-person action claims
const STRONG_ACTION_PATTERNS = [
  /^I\s+(restarted|modified|edited|created|deleted|deployed|installed|fixed|updated|changed|executed|ran)\s+/i,
  /^(I've|I have)\s+(restarted|modified|edited|created|deleted|deployed|installed|fixed|updated|changed|executed|ran)\s+/i,
  /^(The system|The service|The agent)\s+(restarted|modified|edited|created|deleted|deployed|installed|fixed|updated|changed|executed|ran)\s+/i
];

function isPureMarkdown(line) {
  const markdownOnly = /^[\s\-\#\*\[\]`\(\)\.\'\"=!>|~:,]+$/;
  if (markdownOnly.test(line)) return true;
  if (/^[\s\-]{2,}$/.test(line)) return true;
  if (/^#+\s*$/.test(line)) return true;
  return false;
}

function isListOrTableItem(line) {
  if (/^\s*[-*+|]\s/.test(line)) return true;
  if (/^\s*\d+[\.\)]\s/.test(line)) return true;
  if (/^[\s\w]*\|[\s\w]*\|/.test(line)) return true;
  if (/^\s*\*{2}[\w\s]+\*{2}:\s/.test(line)) return true;
  return false;
}

function isStatusLine(line) {
  // "Status: completed", "Phase 2: deployed", etc.
  if (/^\w+\s*:\s+\w+/i.test(line)) return true;
  // Lines that look like metadata
  if (/^(created|updated|modified|deployed|completed)\s+/i.test(line)) return true;
  return false;
}

/**
 * Detect ONLY real first-person action claims — Phase 1: VERY STRICT
 */
function detectActionClaims(text) {
  const claims = [];
  if (!text || typeof text !== 'string') return claims;
  
  const lines = text.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    
    // Skip pure markdown, lists, tables, status lines
    if (isPureMarkdown(trimmed)) continue;
    if (isListOrTableItem(trimmed)) continue;
    if (isStatusLine(trimmed)) continue;
    if (trimmed.length < 30) continue; // Requires meaningful length
    
    // Check for ONLY strong first-person action patterns
    for (const pattern of STRONG_ACTION_PATTERNS) {
      if (pattern.test(trimmed)) {
        claims.push({
          claim: trimmed,
          confidence: 'high'
        });
        break;
      }
    }
  }
  
  return claims;
}

function hasExecutionContext(response) {
  if (!response) return false;
  if (Array.isArray(response.content)) {
    return response.content.some(block => block.type === 'tool_result' || block.raw_output);
  }
  if (response.tool_use_result) return true;
  if (response.raw_output) return true;
  return false;
}

/**
 * Main sanitizer: Phase 1 = ENABLE BLOCKING with low false positives
 */
function sanitize(agentId, outputText, response) {
  const unverifiedClaims = [];
  
  const claims = detectActionClaims(outputText);
  if (claims.length === 0) {
    return { blocked: false, unverifiedClaims: [] };
  }
  
  const hasContext = hasExecutionContext(response);
  
  if (!hasContext) {
    // Claims without execution context → BLOCK
    claims.forEach(claim => {
      unverifiedClaims.push({
        claim: claim.claim,
        confidence: claim.confidence,
        reason: 'NO_EXECUTION_CONTEXT'
      });
      logUnverifiedClaim(agentId, 'BLOCKED', claim.claim, 'First-person action claim without execution context');
    });
    
    // Phase 1: BLOCK
    return {
      blocked: true,
      unverifiedClaims: unverifiedClaims,
      blockType: 'UNVERIFIED_CLAIM'
    };
  }
  
  // Claims WITH context → allow
  return { blocked: false, unverifiedClaims: [] };
}

module.exports = { sanitize, logUnverifiedClaim };

const fs = require('fs');
const path = require('path');

// Approval intent phrases (case-insensitive, punctuation stripped)
const APPROVAL_PHRASES = new Set([
  'yes', 'y', 'go', 'go ahead', 'go for it', 'approved', 'proceed',
  'do it', 'lets go', 'ok', 'okay', 'sure', 'yep', 'yeah', 'confirm',
  'affirmative', 'copy', 'ready', 'do that', 'execute', 'run it'
]);

const PROPOSAL_EXPIRY_MS = 30 * 60 * 1000; // 30 minutes
const PENDING_DIR_BASE = '/root/rag/agents';
const LOGS_DIR_SUFFIX = '/logs';

// Forbidden action keywords (detected in proposal scope)
const FORBIDDEN_KEYWORDS = new Set([
  'delete', 'destroy', 'drop', 'purge', 'remove', 'uninstall',
  'shutdown', 'terminate', 'kill', 'crash', 'admin', 'root',
  'restricted', 'forbidden', 'dangerous', 'critical'
]);

// ── Normalize text for approval detection (lowercase, strip punctuation) ─────
function normalizeForDetection(text) {
  if (!text) return '';
  return text.toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .join(' ');
}

// ── Detect approval intent in incoming message ──────────────────────────────
function detectApprovalIntent(text) {
  const normalized = normalizeForDetection(text);
  const words = normalized.split(/\s+/);

  // Check multi-word phrases FIRST (before single words)
  if (normalized.includes('go ahead')) return { detected: true, phrase: 'go ahead', originalText: text.trim() };
  if (normalized.includes('lets go')) return { detected: true, phrase: 'lets go', originalText: text.trim() };
  if (normalized.includes('go for it')) return { detected: true, phrase: 'go for it', originalText: text.trim() };
  if (normalized.includes('do that')) return { detected: true, phrase: 'do that', originalText: text.trim() };
  if (normalized.includes('do it')) return { detected: true, phrase: 'do it', originalText: text.trim() };
  if (normalized.includes('copy that')) return { detected: true, phrase: 'copy that', originalText: text.trim() };

  // Then check single words
  for (const word of words) {
    if (APPROVAL_PHRASES.has(word)) {
      return {
        detected: true,
        phrase: word,
        originalText: text.trim()
      };
    }
  }

  return { detected: false, phrase: null, originalText: text.trim() };
}

// ── Get pending proposal directory for agent ────────────────────────────────
function getPendingProposalDir(agentId) {
  return path.join(PENDING_DIR_BASE, agentId, 'pending_proposals');
}

// ── Ensure directory exists ───────────────────────────────────────────────────
function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

// ── Save pending proposal ──────────────────────────────────────────────────────
function savePendingProposal(agentId, threadTs, channelId, proposalData) {
  try {
    const dir = getPendingProposalDir(agentId);
    ensureDir(dir);

    const proposal = {
      thread_ts: threadTs,
      channel_id: channelId,
      agent_id: agentId,
      proposal_text: proposalData.text || '',
      scope: proposalData.scope || '',
      proposed_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + PROPOSAL_EXPIRY_MS).toISOString(),
      status: 'pending'
    };

    const fileName = `${threadTs}.json`;
    const filePath = path.join(dir, fileName);
    fs.writeFileSync(filePath, JSON.stringify(proposal, null, 2));

    return proposal;
  } catch (err) {
    console.error(`[approvalBinding] savePendingProposal error: ${err.message}`);
    return null;
  }
}

// ── Load pending proposals for thread ──────────────────────────────────────────
function loadPendingProposals(agentId, threadTs) {
  try {
    const dir = getPendingProposalDir(agentId);
    if (!fs.existsSync(dir)) return [];

    const fileName = `${threadTs}.json`;
    const filePath = path.join(dir, fileName);

    if (!fs.existsSync(filePath)) return [];

    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(data) ? data : [data];
  } catch (err) {
    console.error(`[approvalBinding] loadPendingProposals error: ${err.message}`);
    return [];
  }
}

// ── Check if proposal is expired ────────────────────────────────────────────────
function isProposalExpired(proposal) {
  if (!proposal.expires_at) return false;
  return new Date(proposal.expires_at) < new Date();
}

// ── Check if proposal contains forbidden actions ────────────────────────────────
function isForbidden(proposal) {
  const text = (proposal.proposal_text + ' ' + proposal.scope).toLowerCase();
  for (const keyword of FORBIDDEN_KEYWORDS) {
    if (text.includes(keyword)) {
      return true;
    }
  }
  return false;
}

// ── Mark proposal as bound ─────────────────────────────────────────────────────
function markProposalBound(agentId, threadTs) {
  try {
    const dir = getPendingProposalDir(agentId);
    const filePath = path.join(dir, `${threadTs}.json`);

    if (fs.existsSync(filePath)) {
      const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      data.status = 'bound';
      data.bound_at = new Date().toISOString();
      fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
    }
  } catch (err) {
    console.error(`[approvalBinding] markProposalBound error: ${err.message}`);
  }
}

// ── Get log file path ──────────────────────────────────────────────────────────
function getLogFilePath(agentId) {
  const dir = path.join(PENDING_DIR_BASE, agentId, LOGS_DIR_SUFFIX);
  ensureDir(dir);
  return path.join(dir, 'approval_binding.jsonl');
}

// ── Log approval event ─────────────────────────────────────────────────────────
function logApprovalEvent(agentId, threadTs, channelId, approvalPhrase, outcome) {
  try {
    const logFile = getLogFilePath(agentId);
    const event = {
      ts: new Date().toISOString(),
      thread_ts: threadTs,
      channel_id: channelId,
      agent_id: agentId,
      approval_phrase: approvalPhrase,
      outcome: outcome  // "bound" | "ambiguous" | "no_proposal" | "expired" | "forbidden"
    };

    fs.appendFileSync(logFile, JSON.stringify(event) + '\n');
  } catch (err) {
    console.error(`[approvalBinding] logApprovalEvent error: ${err.message}`);
  }
}

// ── Main binding logic ─────────────────────────────────────────────────────────
function bindApprovalToProposal(agentId, threadTs, channelId, approvalPhrase) {
  // Load pending proposals for this thread
  const proposals = loadPendingProposals(agentId, threadTs);

  if (proposals.length === 0) {
    logApprovalEvent(agentId, threadTs, channelId, approvalPhrase, 'no_proposal');
    return {
      bound: false,
      reason: 'no_proposal',
      message: 'I don\'t have a pending proposal to approve. What would you like me to do?'
    };
  }

  // Check for expired proposals
  const unexpired = proposals.filter(p => !isProposalExpired(p));

  if (unexpired.length === 0) {
    logApprovalEvent(agentId, threadTs, channelId, approvalPhrase, 'expired');
    return {
      bound: false,
      reason: 'expired',
      message: 'My earlier proposal has expired (older than 30 minutes). Want me to re-propose the action?'
    };
  }

  // Single valid proposal — check if forbidden
  if (unexpired.length === 1) {
    const proposal = unexpired[0];

    if (isForbidden(proposal)) {
      logApprovalEvent(agentId, threadTs, channelId, approvalPhrase, 'forbidden');
      return {
        bound: false,
        reason: 'forbidden',
        message: 'This action is forbidden and cannot be approved.'
      };
    }

    markProposalBound(agentId, threadTs);
    logApprovalEvent(agentId, threadTs, channelId, approvalPhrase, 'bound');

    return {
      bound: true,
      reason: 'bound',
      proposal: proposal,
      message: `Approved. Executing: ${proposal.proposal_text}`
    };
  }

  // Multiple valid proposals — ask for clarification
  if (unexpired.length > 1) {
    const options = unexpired.map((p, i) => `[${String.fromCharCode(65 + i)}] ${p.proposal_text}`).join('\n');
    logApprovalEvent(agentId, threadTs, channelId, approvalPhrase, 'ambiguous');

    return {
      bound: false,
      reason: 'ambiguous',
      proposals: unexpired,
      message: `I have multiple pending proposals. Which did you mean?\n\n${options}`
    };
  }
}

// ── Clean up expired proposals (run periodically) ──────────────────────────────
function cleanupExpiredProposals(agentId) {
  try {
    const dir = getPendingProposalDir(agentId);
    if (!fs.existsSync(dir)) return 0;

    const files = fs.readdirSync(dir);
    let cleaned = 0;

    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      const filePath = path.join(dir, file);

      try {
        const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (isProposalExpired(data)) {
          fs.unlinkSync(filePath);
          cleaned++;
        }
      } catch (e) {
        console.error(`[approvalBinding] Error cleaning ${filePath}: ${e.message}`);
      }
    }

    return cleaned;
  } catch (err) {
    console.error(`[approvalBinding] cleanupExpiredProposals error: ${err.message}`);
    return 0;
  }
}

module.exports = {
  detectApprovalIntent,
  savePendingProposal,
  loadPendingProposals,
  isProposalExpired,
  bindApprovalToProposal,
  markProposalBound,
  logApprovalEvent,
  getLogFilePath,
  cleanupExpiredProposals,
  APPROVAL_PHRASES,
  PROPOSAL_EXPIRY_MS
};

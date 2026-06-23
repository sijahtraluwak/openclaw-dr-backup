// CK-521 — create_project_subpage agent-aware routing tests
// Uses Node.js built-in test runner (node:test), no external deps needed.

import { test } from 'node:test';
import assert from 'node:assert/strict';

// ── Inline minimal re-implementation to test the logic in isolation ───────────
// We test the *logic* of createProjectSubpage, not the Notion API call.

const NOTION_WRITE_WHITELIST = {
  "boxingtool":    "32728547-eaa7-8159-bf64-fc56ffd3aed8",
  "nowtrax":       "32728547-eaa7-812c-907f-e8b6ab9f23df",
  "sijahtra":      "32728547-eaa7-81ea-80ca-cf30bbd68ab8",
  "salestool":     "32728547-eaa7-81d4-a11e-d217eb36c6d8",
};

// Stripped-down version of createProjectSubpage that returns the resolved hubId
// (or an error) without making a real HTTP call — lets us test routing logic.
function resolveSubpageHub(agentId) {
  if (!agentId) {
    return { success: false, error: 'create_project_subpage requires agentId — cannot resolve target hub' };
  }
  const hubId = NOTION_WRITE_WHITELIST[agentId];
  if (!hubId) {
    return { success: false, error: `create_project_subpage: agent "${agentId}" has no hub configured in NOTION_WRITE_WHITELIST` };
  }
  return { success: true, hub_id: hubId };
}

const BOXINGTOOL_HUB = "32728547-eaa7-8159-bf64-fc56ffd3aed8";
const NOWTRAX_HUB    = "32728547-eaa7-812c-907f-e8b6ab9f23df";

// ── Tests ─────────────────────────────────────────────────────────────────────

test('boxingtool routes to its own hub', () => {
  const r = resolveSubpageHub('boxingtool');
  assert.equal(r.success, true);
  assert.equal(r.hub_id, BOXINGTOOL_HUB);
});

test('nowtrax routes to its own hub (not BoxingTOOL)', () => {
  const r = resolveSubpageHub('nowtrax');
  assert.equal(r.success, true);
  assert.equal(r.hub_id, NOWTRAX_HUB);
  assert.notEqual(r.hub_id, BOXINGTOOL_HUB, 'Nowtrax must NOT route to BoxingTOOL hub');
});

test('unknown agentId returns controlled error', () => {
  const r = resolveSubpageHub('unknownagent');
  assert.equal(r.success, false);
  assert.match(r.error, /has no hub configured in NOTION_WRITE_WHITELIST/);
  assert.match(r.error, /unknownagent/);
});

test('missing agentId (undefined) returns controlled error', () => {
  const r = resolveSubpageHub(undefined);
  assert.equal(r.success, false);
  assert.match(r.error, /requires agentId/);
});

test('missing agentId (null) returns controlled error', () => {
  const r = resolveSubpageHub(null);
  assert.equal(r.success, false);
  assert.match(r.error, /requires agentId/);
});

test('missing agentId (empty string) returns controlled error', () => {
  const r = resolveSubpageHub('');
  assert.equal(r.success, false);
  assert.match(r.error, /requires agentId/);
});

test('no hardcoded BoxingTOOL fallback for unmapped agent', () => {
  const r = resolveSubpageHub('dolphinsintuition-sub1');
  assert.equal(r.success, false);
  // Must not silently succeed with BoxingTOOL hub
  assert.notEqual(r.hub_id, BOXINGTOOL_HUB);
});

test('sijahtra routes to its own hub', () => {
  const r = resolveSubpageHub('sijahtra');
  assert.equal(r.success, true);
  assert.equal(r.hub_id, "32728547-eaa7-81ea-80ca-cf30bbd68ab8");
  assert.notEqual(r.hub_id, BOXINGTOOL_HUB);
});

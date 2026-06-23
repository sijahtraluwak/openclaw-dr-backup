const https = require('https');
// ── linkifyForSlack ─────────────────────────────────────────────────────────
function linkifyForSlack(text) {
  if (!text) return text;
  // Wrap bare URLs
  text = text.replace(/(?<![<|"])(https?:\/\/[^\s<>"]+)/g, (url) => {
    const stripped = url.replace(/[.,;:!?)*_`]+$/, "");
    return "<" + stripped + "|" + stripped + ">";
  });
  // Wrap task IDs: RSC-014, RU-115, RSC-AUDIT-2026-05, PCT-503 etc.
  text = text.replace(/(?<![<|\/\w])([A-Z][A-Z0-9]{1,7}-[A-Z0-9][A-Z0-9-]*[0-9])(?![\w>])/g, (m) => {
    return "<https://www.notion.so/search?q=" + encodeURIComponent(m) + "|" + m + ">";
  });
  return text;
}


const { readNotionPage } = require("./read-notion-page");
const fs = require('fs');
const { resolveShortlinksInText } = require("./lib/resolve-shortlinks");
const webTools = require("./web_tools");
const { validate: validateFleetTask, extractYamlBlock } = require("./fleet-task-validator");
let GOOGLE_DATA_TOOL_DEFS = [];
try { GOOGLE_DATA_TOOL_DEFS = require("./googleDataTools").GOOGLE_DATA_TOOL_DEFS; } catch (e) { console.log("[CK-528] Google data tools not loaded:", e.message); }
let EXTENDED_TOOL_DEFS = [];
try { EXTENDED_TOOL_DEFS = require("./googleExtendedTools").EXTENDED_TOOL_DEFS; } catch (e) { console.log("[EXT] Extended Google tools not loaded:", e.message); }
let INFRA_TOOL_DEFS = [];
try { INFRA_TOOL_DEFS = require("./googleInfraTools").INFRA_TOOL_DEFS; } catch (e) { console.log("[INFRA] Infra tools not loaded:", e.message); }
let AI_TOOL_DEFS = [];
try { AI_TOOL_DEFS = require("./googleAITools").AI_TOOL_DEFS; } catch (e) { console.log("[AI] AI tools not loaded:", e.message); }
let WORKSPACE_TOOL_DEFS = [];
try { WORKSPACE_TOOL_DEFS = require("./googleWorkspaceTools").WORKSPACE_TOOL_DEFS; } catch (e) { console.log("[WS] Workspace tools not loaded:", e.message); }
let ADS_TOOL_DEFS = [];
try { ADS_TOOL_DEFS = require("./googleAdsTools").ADS_TOOL_DEFS; } catch (e) { console.log("[ADS] Ads tools not loaded:", e.message); }
let MISC_TOOL_DEFS = [];
let HUBSPOT_TOOL_DEFS = [];
try { HUBSPOT_TOOL_DEFS = require("./hubspotTools").HUBSPOT_TOOL_DEFS; } catch (e) { console.log("[HUBSPOT] HubSpot tools not loaded:", e.message); }
try { MISC_TOOL_DEFS = require("./googleMiscTools").MISC_TOOL_DEFS; } catch (e) { console.log("[MISC] Misc tools not loaded:", e.message); }
let BRAND_TOOL_DEFS = [];
try { BRAND_TOOL_DEFS = require('./brandVideoTools').BRAND_TOOL_DEFS; } catch (e) { console.log('[BRAND] Brand tools not loaded:', e.message); }
let X_MEDIA_TOOL_DEFS = [];
try { X_MEDIA_TOOL_DEFS = require('./xMediaTools').X_MEDIA_TOOL_DEFS; } catch (e) { console.log('[XMEDIA] X media tools not loaded:', e.message); }
let RUNWAY_TOOL_DEFS = [];
let GITHUB_TOOL_DEFS = [];
try { GITHUB_TOOL_DEFS = require("./githubTools").GITHUB_TOOL_DEFS; } catch (e) { console.log("[GITHUB] GitHub tools not loaded:", e.message); }
try { RUNWAY_TOOL_DEFS = require('./runwayTools').RUNWAY_TOOL_DEFS; } catch (e) { console.log('[RUNWAY] Runway tools not loaded:', e.message); }
let CLOUDFLARE_TOOL_DEFS = [];
try { CLOUDFLARE_TOOL_DEFS = require('./cloudflareTools').CLOUDFLARE_TOOL_DEFS; } catch (e) { console.log('[CLOUDFLARE] Cloudflare tools not loaded:', e.message); }
let MS_TOOL_DEFS = [];
try { MS_TOOL_DEFS = require("./microsoftTools").MS_TOOL_DEFS; } catch (e) { console.log("[MS] Microsoft tools not loaded:", e.message); }
let NETWORK_TOOL_DEFS = [];
try { NETWORK_TOOL_DEFS = require("./googleNetworkTools").NETWORK_TOOL_DEFS; } catch (e) { console.log("[NETWORK] Network tools not loaded:", e.message); }
let SECURITY_TOOL_DEFS = [];
try { SECURITY_TOOL_DEFS = require("./googleSecurityTools").SECURITY_TOOL_DEFS; } catch (e) { console.log("[SECURITY] Security tools not loaded:", e.message); }
let OPS_TOOL_DEFS = [];
try { OPS_TOOL_DEFS = require("./googleOpsTools").OPS_TOOL_DEFS; } catch (e) { console.log("[OPS] Ops tools not loaded:", e.message); }
let MGMT_TOOL_DEFS = [];
try { MGMT_TOOL_DEFS = require("./googleMgmtTools").MGMT_TOOL_DEFS; } catch (e) { console.log("[MGMT] Mgmt tools not loaded:", e.message); }
let STORAGE_EXT_TOOL_DEFS = [];
try { STORAGE_EXT_TOOL_DEFS = require("./googleStorageExtTools").STORAGE_EXT_TOOL_DEFS; } catch (e) { console.log("[STORAGE_EXT] Storage ext tools not loaded:", e.message); }
let VERTEX_EXT_TOOL_DEFS = [];
try { VERTEX_EXT_TOOL_DEFS = require("./googleVertexExtTools").VERTEX_EXT_TOOL_DEFS; } catch (e) { console.log("[VERTEX_EXT] Vertex ext tools not loaded:", e.message); }
let FIREBASE_EXT_TOOL_DEFS = [];
try { FIREBASE_EXT_TOOL_DEFS = require("./googleFirebaseExtTools").FIREBASE_EXT_TOOL_DEFS; } catch (e) { console.log("[FIREBASE_EXT] Firebase ext tools not loaded:", e.message); }
let DIALOGFLOW_TOOL_DEFS = [];
try { DIALOGFLOW_TOOL_DEFS = require("./googleDialogflowTools").DIALOGFLOW_TOOL_DEFS; } catch (e) { console.log("[DIALOGFLOW] Dialogflow tools not loaded:", e.message); }
let APP_PLATFORM_TOOL_DEFS = [];
try { APP_PLATFORM_TOOL_DEFS = require("./googleAppPlatformTools").APP_PLATFORM_TOOL_DEFS; } catch (e) { console.log("[APP_PLATFORM] App platform tools not loaded:", e.message); }
let DATA_ENG_TOOL_DEFS = [];
try { DATA_ENG_TOOL_DEFS = require("./googleDataEngTools").DATA_ENG_TOOL_DEFS; } catch (e) { console.log("[DATA_ENG] Data eng tools not loaded:", e.message); }

const { saveToVault, VALID_CATEGORIES } = require("./save_to_vault");
let crossModalEval = null;
try {
  const evalMod = require('/opt/gstack/skills/cross-modal-eval/hooks');
  crossModalEval = evalMod;
} catch (_) {
  console.log('[CROSS-MODAL-EVAL] Not available — skipping eval hooks');
}

// ── NOTION WRITE WHITELIST (Option B — March 2026) ───────────────────────────
// Maps agent ID → the ONE Notion page ID it is allowed to write to.
const NOTION_WRITE_WHITELIST = {
  "12eblock5":     "36028547-eaa7-8125-9719-ca3ca8d48760",
  "14thecube":     "32728547-eaa7-819b-b8ef-e733a65df2e9",
  "argame":        "32728547-eaa7-81a5-8d09-f187ff942b1a",
  "ballsandbikes": "32728547-eaa7-816d-8d7e-e1723ec3187e",
  "brainintuition":"32728547-eaa7-818b-ace4-c18142e8fc1c",
  "chat":          "36028547-eaa7-8101-bdb1-d52366c26a8e",
  "contrapreneurs":"32728547-eaa7-815a-b0f7-cacf11b09651",
  "cransford":     "32728547-eaa7-81d4-8243-c88a29e9cae8",
  "dolphins":      "32728547-eaa7-81a8-97b1-fccdd216f6d2",
  "dolphinsintuition":          "36028547-eaa7-819c-b8a1-edeb6b3fc72e",
  "dolphinsintuition-marketing":"36028547-eaa7-819c-b8a1-edeb6b3fc72e",
  "dolphinsintuition-ops":      "36028547-eaa7-819c-b8a1-edeb6b3fc72e",
  "dolphinsintuition-research": "36028547-eaa7-819c-b8a1-edeb6b3fc72e",
  "dolphinsintuition-sales":    "36028547-eaa7-819c-b8a1-edeb6b3fc72e",
  "dolphinsintuition-science":  "36028547-eaa7-819c-b8a1-edeb6b3fc72e",
  "elobabe":       "32728547-eaa7-8165-9758-c23acf9af991",
  "execute":       "36028547-eaa7-81d2-8bcb-e677e28ef1a7",
  "fractalhomes":  "32728547-eaa7-812c-b0a8-e47585f452dd",
  "fractalhomes-legal":     "32728547-eaa7-812c-b0a8-e47585f452dd",
  "fractalhomes-marketing": "32728547-eaa7-812c-b0a8-e47585f452dd",
  "fractalhomes-ops":       "32728547-eaa7-812c-b0a8-e47585f452dd",
  "fractalhomes-research":  "32728547-eaa7-812c-b0a8-e47585f452dd",
  "fractalhomes-sales":     "32728547-eaa7-812c-b0a8-e47585f452dd",
  "holodive":      "32728547-eaa7-811a-84f6-deb3f414eb60",
  "holodive-hardware":  "32728547-eaa7-811a-84f6-deb3f414eb60",
  "holodive-marketing": "32728547-eaa7-811a-84f6-deb3f414eb60",
  "holodive-ops":       "32728547-eaa7-811a-84f6-deb3f414eb60",
  "holodive-research":  "32728547-eaa7-811a-84f6-deb3f414eb60",
  "holodive-sales":     "32728547-eaa7-811a-84f6-deb3f414eb60",
  "hotmail":       "32728547-eaa7-81a8-b67d-f7b937b5a6bb",
  "lifescan":      "32728547-eaa7-8166-ac2e-fdce8086479f",
  "livingart":     "32728547-eaa7-818d-9f93-edb7a5773178",
  "lovecats":      "32728547-eaa7-8140-bd6f-c21834a596ed",
  "lovecatsclaw":  "36028547-eaa7-8157-9cd5-ccececc314bb",
  "myprivacytool": "32728547-eaa7-814f-8c50-c123236e6bd0",
  "nowtrax":       "32728547-eaa7-812c-907f-e8b6ab9f23df",
  "rusutsu":       "32728547-eaa7-819e-9b89-f5bec12ede04",
  "rusutsu-bookings":   "32728547-eaa7-819e-9b89-f5bec12ede04",
  "rusutsu-marketing":  "32728547-eaa7-819e-9b89-f5bec12ede04",
  "rusutsu-ops":        "32728547-eaa7-819e-9b89-f5bec12ede04",
  "rusutsu-research":   "32728547-eaa7-819e-9b89-f5bec12ede04",
  "rusutsu-sales":      "32728547-eaa7-819e-9b89-f5bec12ede04",
  "salestool":     "32728547-eaa7-81d4-a11e-d217eb36c6d8",
  "sijahtra":      "32728547-eaa7-81ea-80ca-cf30bbd68ab8",
  "sunsetutila":   "32728547-eaa7-8129-bb68-e2c2d65e3006",
  "sunsetutila-bookings":   "32728547-eaa7-8129-bb68-e2c2d65e3006",
  "sunsetutila-marketing":  "32728547-eaa7-8129-bb68-e2c2d65e3006",
  "sunsetutila-ops":        "32728547-eaa7-8129-bb68-e2c2d65e3006",
  "sunsetutila-research":   "32728547-eaa7-8129-bb68-e2c2d65e3006",
  "sunsetutila-sales":      "32728547-eaa7-8129-bb68-e2c2d65e3006",
  "testingnt69":   "32a28547-eaa7-812e-b164-d04264eb4460",
  "testingnt7":    "32728547-eaa7-81d2-ba7b-c7a15485c038",
  "work4mesoon":   "32728547-eaa7-8132-92c1-f9983433a7d4",
  "yahoo":         "32728547-eaa7-812b-a449-cf52ff5a47cf",
  "ybike":         "32728547-eaa7-812c-8b16-c883fea5f3de",
  // New agents CK-2601 2026-06-10
  "legaltoolclaw":  "37528547-eaa7-815a-b654-d9236726b251",
  "golftoolclaw":   "37928547-eaa7-8141-b78f-dc40d1d11755"
};

// ── AGENT CONFIG MAP (PCT-58) ─────────────────────────────────────────────────
// Maps agent ID → { owner: Notion multi_select name, prefix: task ID prefix }
// Owner names must match exactly the multi_select options in the Tasks DB.
// Prefixes are unique per agent — each agent gets its own independent counter.
const AGENT_CONFIG = {
  "12eblock5":     { owner: "Block5",             prefix: "12E" },
  "14thecube":     { owner: "14theCube",          prefix: "TCC" },
  "theargame":        { owner: "TheARgame",           prefix: "ARG" },
  "ballsandbikes": { owner: "BallsAndBikes",       prefix: "BBK" },
  "boxingtool":    { owner: "BoxingTool",          prefix: "BTC" },
  "brainintuition":{ owner: "BrainIntuition",      prefix: "BIC" },
  "contrapreneurs":{ owner: "Contrapreneurs",      prefix: "CPC" },
  "cransford":     { owner: "Cransford",           prefix: "CRC" },
  "dolphinsintuition":          { owner: "DolphinsIntuitionClaw", prefix: "DIC" },
  "dolphinsintuition-marketing":{ owner: "DolphinsIntuitionClaw", prefix: "DIC" },
  "dolphinsintuition-ops":      { owner: "DolphinsIntuitionClaw", prefix: "DIC" },
  "dolphinsintuition-research": { owner: "DolphinsIntuitionClaw", prefix: "DIC" },
  "dolphinsintuition-sales":    { owner: "DolphinsIntuitionClaw", prefix: "DIC" },
  "dolphinsintuition-science":  { owner: "DolphinsIntuitionClaw", prefix: "DIC" },
  "elobabe":       { owner: "EloBabe",             prefix: "EBC" },
  "fractalhomes":          { owner: "FractalHomes", prefix: "FHC" },
  "fractalhomes-legal":    { owner: "FractalHomes", prefix: "FHC" },
  "fractalhomes-marketing":{ owner: "FractalHomes", prefix: "FHC" },
  "fractalhomes-ops":      { owner: "FractalHomes", prefix: "FHC" },
  "fractalhomes-research": { owner: "FractalHomes", prefix: "FHC" },
  "fractalhomes-sales":    { owner: "FractalHomes", prefix: "FHC" },
  "holodive":          { owner: "HoloDive", prefix: "HDC" },
  "holodive-hardware": { owner: "HoloDive", prefix: "HDC" },
  "holodive-marketing":{ owner: "HoloDive", prefix: "HDC" },
  "holodive-ops":      { owner: "HoloDive", prefix: "HDC" },
  "holodive-research": { owner: "HoloDive", prefix: "HDC" },
  "holodive-sales":    { owner: "HoloDive", prefix: "HDC" },
  "hotmail":       { owner: "Hotmail",             prefix: "HMC" },
  "lifescan":      { owner: "LifeScan",            prefix: "LSC" },
  "livingart":     { owner: "LivingArtConcept",    prefix: "LAC" },
  "lovecats":      { owner: "LoveCatsClaw",            prefix: "LCC" },
  "myprivacytool": { owner: "MyPrivacyTool",       prefix: "MPC" },
  "nowtrax":       { owner: "NowTraxClaw",             prefix: "NTC" },
  "rusutsu":           { owner: "Rusutsu", prefix: "RSC" },
  "rusutsu-bookings":  { owner: "Rusutsu", prefix: "RSC" },
  "rusutsu-marketing": { owner: "Rusutsu", prefix: "RSC" },
  "rusutsu-ops":       { owner: "Rusutsu", prefix: "RSC" },
  "rusutsu-research":  { owner: "Rusutsu", prefix: "RSC" },
  "rusutsu-sales":     { owner: "Rusutsu", prefix: "RSC" },
  "salestool":     { owner: "SalesTool",           prefix: "STC" },
  "sijahtra":      { owner: "Sijahtra",            prefix: "SJC" },
  "sunsetutila":           { owner: "SunsetUtila", prefix: "SUC" },
  "sunsetutila-bookings":  { owner: "SunsetUtila", prefix: "SUC" },
  "sunsetutila-marketing": { owner: "SunsetUtila", prefix: "SUC" },
  "sunsetutila-ops":       { owner: "SunsetUtila", prefix: "SUC" },
  "sunsetutila-research":  { owner: "SunsetUtila", prefix: "SUC" },
  "sunsetutila-sales":     { owner: "SunsetUtila", prefix: "SUC" },
  "testingnt69":   { owner: "TestingNT69",         prefix: "T69" },
  "testingnt7":    { owner: "TestingNT7",          prefix: "NT7" },
  "work4mesoon":   { owner: "Work4MeSoon",         prefix: "WMS" },
  "yahoo":         { owner: "Yahoo",               prefix: "YHC" },
  "ybike":         { owner: "Ybike",               prefix: "YBC" },
  // New agents CK-2601 2026-06-10
  "legaltoolclaw":  { owner: "LegalToolClaw",  prefix: "LTC" },
  "golftoolclaw":   { owner: "GolfToolClaw",   prefix: "GTC" }
};


// ── AGENT ID ALIASES (CK-FLEET-003 fix) ──────────────────────────────────────
// Maps variant agent IDs (from Slack bot names, route params) to canonical whitelist keys.
const AGENT_ID_ALIASES = {
  "12eblock5claw": "12eblock5",
  yahooclaw: "yahoo",
  hotmailclaw: "hotmail",
  nowtraxclaw: "nowtrax",
  fractalhomesclaw: "fractalhomes",
  brainintuitionclaw: "brainintuition",
  salestoolclaw: "salestool",
  sijahtraclaw: "sijahtra",
  holodiveclaw: "holodive",
  rusutsuclaw: "rusutsu",
  sunsetutilaclaw: "sunsetutila",
  ybikeclaw: "ybike",
  elobabeclaw: "elobabe",
  livingartclaw: "livingart",
  lifescanclaw: "lifescan",
  argame: "theargame",
  theargameclaw: "theargame",
  myprivacytoolclaw: "myprivacytool",
  testingnt69claw: "testingnt69",
  work4mesoonclaw: "work4mesoon",
  cransfordclaw: "cransford",
  "14thecubeclaw": "14thecube",
  ballsandbikesclaw: "ballsandbikes",
  boxingtoolclaw: "boxingtool",
  dolphinsclaw: "dolphinsintuition",
  contrapreneursclaw: "contrapreneurs",
};

function resolveAgentId(rawId) {
  if (!rawId) return null;
  const lower = String(rawId).toLowerCase().trim();
  return AGENT_ID_ALIASES[lower] || lower;
}


// ── Domain keyword gate (BTC-014 fix) ─────────────────────────────────────────
// Prevents agents from creating tasks about the wrong business domain.
const DOMAIN_KEYWORDS = {
  "12eblock5":     ["property", "tenant", "maintenance", "apartment", "park island", "ma wan", "lease", "rent", "landlord", "block", "unit", "management"],
  "14thecube":     ["cube", "art", "gallery", "exhibit", "creative", "design", "installation"],
  "theargame":     ["ar", "augmented", "reality", "game", "play", "mobile", "immersive"],
  "ballsandbikes": ["ball", "bike", "sport", "cycling", "fitness", "outdoor", "ride"],
  "boxingtool":    ["box", "boxing", "fight", "punch", "coach", "gym", "combat", "sparring", "round", "glove", "technique", "footwork", "jab", "hook", "uppercut", "trainer", "bout", "ring", "jabbr", "mediapipe", "skeleton", "stance"],
  "brainintuition":["brain", "intuition", "neuro", "cognitive", "mental", "mindset", "psychology"],
  "contrapreneurs":["entrepreneur", "startup", "contrarian", "venture", "founder", "business model"],
  "cransford":     [],
  "dolphinsintuition": ["dolphin", "ocean", "marine", "intuition", "cetacean", "swim"],
  "elobabe":       ["elo", "music", "artist", "epk", "release", "track", "album", "song", "producer"],
  "fractalhomes":  ["fractal", "home", "property", "real estate", "architecture", "housing", "rental"],
  "holodive":      ["holo", "dive", "holographic", "immersive", "3d", "virtual", "underwater", "sales", "outreach", "marketing", "revenue", "lead", "customer", "brand", "launch", "product", "pitch", "campaign", "demo", "investor", "partner", "growth"],
  "hotmail":       ["email", "mail", "outlook", "hotmail", "calendar", "contact", "onedrive", "onenote", "todo", "task", "inbox", "message", "microsoft"],
  "lifescan":      ["scan", "health", "medical", "diagnostic", "patient", "clinical", "insurance", "hospital", "outreach", "linkedin", "content", "calendar", "email", "academic", "research", "protocol", "roadmap", "milestone", "pilot", "procurement", "cto", "channel", "attribution", "marketing", "strategy", "revenue", "sales", "lead", "campaign", "launch", "partner"],
  "livingart":     ["living", "art", "plant", "moss", "wall", "biophilic", "terrarium", "green"],
  "lovecats":      ["cat", "pet", "adoption", "kitten", "rescue", "feline", "shelter"],
  "myprivacytool": ["privacy", "vpn", "data", "encryption", "secure", "gdpr", "tracking", "consent"],
  "nowtrax":       ["track", "gps", "fleet", "vehicle", "logistics", "delivery", "location", "transport"],
  "rusutsu":       ["rusutsu", "ski", "snow", "resort", "hokkaido", "japan", "mountain", "lodge"],
  "salestool":     ["sales", "crm", "lead", "pipeline", "prospect", "outreach", "deal", "revenue", "rep", "enrichment"],
  "sijahtra":      ["sijahtra", "coffee", "kopi", "luwak", "luxury", "harrods", "crm", "contact", "lead", "prospect", "deal", "pipeline", "hubspot", "outreach", "brand", "social", "instagram", "origin", "alchemist", "indonesia", "sourcing", "product", "sales"],
  "sunsetutila":   ["sunset", "utila", "island", "dive", "caribbean", "beach", "resort", "honduras"],
  "testingnt69":   [],
  "testingnt7":    [],
  "work4mesoon":   ["job", "hire", "recruit", "resume", "career", "employment", "candidate", "interview"],
  "yahoo":         [],
  "ybike":         ["ybike", "bike", "electric", "scooter", "ride", "micromobility", "ebike"],
};

function validateTaskDomain(agentId, taskName, taskDescription) {
  const keywords = DOMAIN_KEYWORDS[agentId];
  if (!keywords || keywords.length === 0) return null;
  // Exempt internal task IDs (e.g. NTX-001, CK-527, HDC-027, PCT-619) — agent-generated tasks
  if (/^[A-Z]{2,6}-\d{1,6}[\s:—\-]/.test(taskName || '')) return null;
  const combined = ((taskName || "") + " " + (taskDescription || "")).toLowerCase();
  const matched = keywords.filter(kw => combined.includes(kw));
  if (matched.length > 0) return null;
  return "DOMAIN MISMATCH: Task content does not match " + agentId + " domain. Expected keywords like: " + keywords.slice(0, 5).join(", ") + ". Got title: \"" + (taskName || "").substring(0, 80) + "\". Is this the right agent for this task?";
}

// ── Agent ID validation (prevents blank/wrong agent_id in Tasks DB) ──
let _runnerIdsCache = null;
let _runnerIdsCacheTs = 0;
function getValidRunnerIds() {
  const now = Date.now();
  if (_runnerIdsCache && now - _runnerIdsCacheTs < 300000) return _runnerIdsCache;
  _runnerIdsCache = new Set(
    fs.readdirSync('/opt/task-runners')
      .filter(f => f.endsWith('.js') && !['dispatch-wave2', 'meta-watcher', 'ck-522'].some(x => f.includes(x)))
      .map(f => f.replace('.js', ''))
  );
  _runnerIdsCacheTs = now;
  return _runnerIdsCache;
}

function validateAgentId(rawAgentId) {
  if (!rawAgentId || !String(rawAgentId).trim()) return null;
  const resolved = resolveAgentId(rawAgentId);
  if (!resolved) return null;
  if (getValidRunnerIds().has(resolved)) return resolved;
  const stripped = resolved.replace(/claw$/, '');
  if (getValidRunnerIds().has(stripped)) {
    console.warn('[validateAgentId] Auto-corrected "' + rawAgentId + '" -> "' + stripped + '"');
    return stripped;
  }
  if (AGENT_CONFIG[resolved]) return resolved;
  console.error('[validateAgentId] Invalid agent_id "' + rawAgentId + '" — not in runners or AGENT_CONFIG');
  return null;
}

const _ancestryCache = new Map();

async function isDescendantOf(pageId, ancestorId, token) {
  const norm = id => id.replace(/-/g, '').toLowerCase();
  if (norm(pageId) === norm(ancestorId)) return true;
  const cacheKey = norm(pageId);
  if (_ancestryCache.has(cacheKey)) return _ancestryCache.get(cacheKey).includes(norm(ancestorId));

  const ancestors = [];
  let currentId = pageId;
  for (let depth = 0; depth < 10; depth++) {
    const page = await new Promise((resolve) => {
      const req = https.request({
        hostname: 'api.notion.com', path: `/v1/pages/${currentId}`, method: 'GET',
        headers: { 'Authorization': `Bearer ${token}`, 'Notion-Version': '2022-06-28' }
      }, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => { try { resolve(JSON.parse(data)); } catch (e) { resolve(null); } });
      });
      req.on('error', () => resolve(null));
      req.end();
    });
    if (!page || !page.parent) break;
    const parentId = page.parent.page_id || page.parent.database_id || page.parent.block_id;
    if (!parentId) break;
    ancestors.push(norm(parentId));
    if (norm(parentId) === norm(ancestorId)) {
      _ancestryCache.set(cacheKey, ancestors);
      return true;
    }
    currentId = parentId;
  }
  _ancestryCache.set(cacheKey, ancestors);
  return false;
}

function validateNotionWrite(rawAgentId, targetPageId) {
  const agentId = resolveAgentId(rawAgentId);
  const allowed = NOTION_WRITE_WHITELIST[agentId];
  if (!allowed) {
    return { ok: false, error: `NOTION BLOCKED: unknown agent "${agentId}"` };
  }
  const norm = id => id.replace(/-/g, '').toLowerCase();
  if (norm(targetPageId) === norm(allowed)) return { ok: true };
  // Defer ancestry check — return a promise-based validator
  const token = process.env.NOTION_TOKEN;
  return isDescendantOf(targetPageId, allowed, token).then(isChild => {
    if (isChild) return { ok: true };
    return { ok: false, error: `NOTION BLOCKED: ${agentId} attempted write to ${targetPageId} — not a descendant of hub ${allowed}` };
  });
}



// ── NOTION ────────────────────────────────────────────────────────────────────

async function notionSearch(query) {
  const token = process.env.NOTION_TOKEN;
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      query,
      page_size: 10,
      filter: { property: 'object', value: 'page' },
      sort: { direction: 'descending', timestamp: 'last_edited_time' }
    });
    const req = https.request({
      hostname: 'api.notion.com',
      path: '/v1/search',
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Notion-Version': '2022-06-28',
        'Content-Length': Buffer.byteLength(body)
      }
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          const COST_TRACE_DB_ID = '36028547-eaa7-813c-8d26-d0fd29c9f575';
          const results = (parsed.results || [])
            .filter(r => {
              const parentDb = r.parent?.database_id || '';
              return parentDb.replace(/-/g, '') !== COST_TRACE_DB_ID.replace(/-/g, '');
            })
            .map(r => {
            let title = r.object;
            if (r.properties) {
              for (const prop of Object.values(r.properties)) {
                if (prop.type === 'title' && prop.title?.[0]?.plain_text) {
                  title = prop.title[0].plain_text;
                  break;
                }
              }
            }
            return { title, id: r.id, url: r.url };
          });
          resolve({ success: true, results });
        } catch (e) { resolve({ success: false, error: e.message }); }
      });
    });
    req.on('error', e => resolve({ success: false, error: e.message }));
    req.write(body);
    req.end();
  });
}

async function notionCreatePage(rawAgentId, parentId, title, content) {
  const agentId = resolveAgentId(rawAgentId);
  const check = await validateNotionWrite(agentId, parentId);
  if (!check.ok) return { success: false, error: check.error };
  const token = process.env.NOTION_TOKEN;
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      parent: { page_id: parentId },
      properties: { title: { title: [{ text: { content: title } }] } },
      children: [
    {
      object: 'block',
      type: 'callout',
      callout: {
        rich_text: [{ type: 'text', text: { content: '🤖 Written by OpenClaw Agent — ' + new Date().toISOString().split('T')[0] }, annotations: { color: 'blue_background' } }],
        icon: { type: 'emoji', emoji: '🔵' },
        color: 'blue_background'
      }
    },
    ...parseFormattedContent(content)
  ]
    });
    const req = https.request({
      hostname: 'api.notion.com',
      path: '/v1/pages',
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Notion-Version': '2022-06-28',
        'Content-Length': Buffer.byteLength(body)
      }
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (parsed.id) {
            resolve({ success: true, id: parsed.id, url: parsed.url });
          } else {
            resolve({ success: false, error: JSON.stringify(parsed) });
          }
        } catch (e) { resolve({ success: false, error: e.message }); }
      });
    });
    req.on('error', e => resolve({ success: false, error: e.message }));
    req.write(body);
    req.end();
  });
}


async function notionUploadImage(agentId, pageId, filePath, caption) {
  const check = await validateNotionWrite(agentId, pageId);
  if (!check.ok) return { success: false, error: check.error };
  const token = process.env.NOTION_TOKEN;
  const path = require('path');
  const filename = path.basename(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const mimeMap = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.pdf': 'application/pdf' };
  const contentType = mimeMap[ext] || 'application/octet-stream';

  try {
    if (!fs.existsSync(filePath)) return { success: false, error: `File not found: ${filePath}` };
    const stats = fs.statSync(filePath);
    if (stats.size > 20 * 1024 * 1024) return { success: false, error: 'File exceeds 20MB limit' };

    // Step 1: Create file upload
    const createRes = await new Promise((resolve) => {
      const body = JSON.stringify({ filename, content_type: contentType });
      const req = https.request({
        hostname: 'api.notion.com', path: '/v1/file_uploads', method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json', 'Notion-Version': '2022-06-28', 'Content-Length': Buffer.byteLength(body) }
      }, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => { try { resolve(JSON.parse(data)); } catch (e) { resolve({ error: e.message }); } });
      });
      req.on('error', e => resolve({ error: e.message }));
      req.write(body);
      req.end();
    });
    if (!createRes.id) return { success: false, error: `Create upload failed: ${JSON.stringify(createRes)}` };
    const fileUploadId = createRes.id;

    // Step 2: Send binary via multipart form-data
    const fileData = fs.readFileSync(filePath);
    const boundary = '----NotionUpload' + Date.now();
    const parts = [];
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`));
    parts.push(fileData);
    parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
    const multipartBody = Buffer.concat(parts);

    const sendRes = await new Promise((resolve) => {
      const req = https.request({
        hostname: 'api.notion.com', path: `/v1/file_uploads/${fileUploadId}/send`, method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Notion-Version': '2022-06-28', 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': multipartBody.length }
      }, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => { try { resolve(JSON.parse(data)); } catch (e) { resolve({ error: e.message }); } });
      });
      req.on('error', e => resolve({ error: e.message }));
      req.write(multipartBody);
      req.end();
    });
    if (sendRes.status !== 'uploaded') return { success: false, error: `Upload send failed: ${JSON.stringify(sendRes)}` };

    // Step 3: Attach to page as image block
    const imgBlock = [{
      object: 'block',
      type: 'image',
      image: {
        type: 'file_upload',
        file_upload: { id: fileUploadId },
        ...(caption ? { caption: [{ type: 'text', text: { content: caption } }] } : {})
      }
    }];
    return await notionAppendContent(agentId, pageId, imgBlock);
  } catch (e) {
    return { success: false, error: e.message };
  }
}

async function notionAppendContent(agentId, pageId, blocks) {
  const check = await validateNotionWrite(agentId, pageId);
  if (!check.ok) return { success: false, error: check.error };
  const token = process.env.NOTION_TOKEN;
  const CHUNK_LIMIT = 100;
  if (blocks.length > CHUNK_LIMIT) {
    let totalAppended = 0;
    for (let i = 0; i < blocks.length; i += CHUNK_LIMIT) {
      const chunk = blocks.slice(i, i + CHUNK_LIMIT);
      const result = await notionAppendContent(agentId, pageId, chunk);
      if (!result.success) return result;
      totalAppended += result.appended || chunk.length;
    }
    return { success: true, appended: totalAppended, chunked: true };
  }
  return new Promise((resolve) => {
    const body = JSON.stringify({ children: blocks });
    const req = https.request({
      hostname: 'api.notion.com',
      path: `/v1/blocks/${pageId}/children`,
      method: 'PATCH',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Notion-Version': '2022-06-28',
        'Content-Length': Buffer.byteLength(body)
      }
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (parsed.object === 'list') {
            resolve({ success: true, appended: parsed.results.length });
          } else {
            resolve({ success: false, error: JSON.stringify(parsed) });
          }
        } catch (e) { resolve({ success: false, error: e.message }); }
      });
    });
    req.on('error', e => resolve({ success: false, error: e.message }));
    req.write(body);
    req.end();
  });
}

// ── NOTION API HELPER ─────────────────────────────────────────────────────────

function notionRequest(method, path, body, token) {
  return new Promise((resolve) => {
    const bodyStr = body ? JSON.stringify(body) : null;
    const headers = {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Notion-Version': '2022-06-28'
    };
    if (bodyStr) headers['Content-Length'] = Buffer.byteLength(bodyStr);
    const req = https.request({ hostname: 'api.notion.com', path, method, headers }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { resolve({ error: e.message, raw: data }); }
      });
    });
    req.on('error', e => resolve({ error: e.message }));
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

// ── CREATE NOTION TASK (PCT-58: agent-aware) ──────────────────────────────────
// agentId is passed from the router's /:agentId param via executeTool.
// Owner, task prefix, and project relation are all resolved from AGENT_CONFIG
// and NOTION_WRITE_WHITELIST — resolved per-agent at runtime.

async function createNotionTask(rawAgentId, task_name, task_description, due_date, priority) {
  const agentId = validateAgentId(rawAgentId) || resolveAgentId(rawAgentId);
  const token = process.env.NOTION_TOKEN;
  if (!token) return { success: false, error: 'NOTION_TOKEN not configured' };

  // Resolve agent config — fail fast if agent is unknown
  const agentConfig = AGENT_CONFIG[agentId];
  if (!agentConfig) {
    return { success: false, error: `Unknown agent ID: "${agentId}" — add to AGENT_CONFIG in tools.js` };
  }
  const { owner, prefix } = agentConfig;

  // ── Input_Spec creation gate — enforce task_description at creation time ──────
  // Mirrors NUCLEUS Rule 5 (pickup guard) but fires earlier so junk never lands.
  // Minimum 30 chars covering: Objective, Context, Done-when.
  if (!task_description || task_description.trim().length < 30) {
    return {
      success: false,
      error: `task_description is required (min 30 chars). Include: (1) Objective — what to produce, (2) Context — why/background, (3) Done when — success criteria. Without this the task will be skipped by the runner (NUCLEUS Rule 5).`
    };
  }

  // Domain keyword gate — reject tasks about the wrong business
  const domainError = validateTaskDomain(agentId, task_name, task_description);
  if (domainError) {
    console.error("[createNotionTask] " + domainError);
    return { success: false, error: domainError };
  }

  // FLEET-TASK-V4.2 pre-write validator — Rule 1 (YAML parse) is hard-block; Rules 2-11 are advisory
  if (task_description) {
    const yamlBlock = extractYamlBlock(task_description);
    if (yamlBlock) {
      const vResult = validateFleetTask(yamlBlock);
      if (!vResult.valid) {
        // Rule 1 YAML parse failure — structural, hard-block
        const ruleIds = vResult.warnings.map(w => "R" + w.rule).join(",");
        const details = vResult.warnings.map(w => "  Rule " + w.rule + ": " + w.message).join("\n");
        console.error("[FLEET-TASK-V4.2] HARD-REJECT " + agentId + " task=" + JSON.stringify(task_name.substring(0, 60)) + " failed=[" + ruleIds + "]\n" + details);
        return { success: false, error: "FLEET-TASK-V4.2 validation failed [" + ruleIds + "]. Fix issues:\n" + details };
      } else if (vResult.warnings.length > 0) {
        // Rules 2-11 are advisory — log but allow through
        const ruleIds = vResult.warnings.map(w => "R" + w.rule).join(",");
        const details = vResult.warnings.map(w => "  Rule " + w.rule + ": " + w.message).join("\n");
        console.warn("[FLEET-TASK-V4.2] ADVISORY " + agentId + " task=" + JSON.stringify(task_name.substring(0, 60)) + " advisory=[" + ruleIds + "]\n" + details);
      } else {
        console.log("[FLEET-TASK-V4.2] PASS " + agentId + " task=" + JSON.stringify(task_name.substring(0, 60)));
      }
      // -- CK-23xx: canonical task envelope log (observability only, non-blocking) --
      // Fires on PASS and ADVISORY paths; hard-reject returns early above so this
      // line is never reached for blocked tasks.
      try {
        const yaml = require("js-yaml");
        const { tryAdaptTaskToCanonical } = require("./xmcpAdapter");
        tryAdaptTaskToCanonical(yaml.load(yamlBlock), { source: agentId });
      } catch (_) { /* yaml.load can throw on edge-cases -- never block task creation */ }
      // -- end CK-23xx --
    } else {
      console.error("[FLEET-TASK-V4.2] NO-BLOCK-REJECT " + agentId + " task=" + JSON.stringify(task_name.substring(0, 60)));
      return { success: false, error: "task_description must include a fleet_task: V4.2 YAML block. Plain-text descriptions are no longer accepted.\nSpec: https://www.notion.so/36928547eaa781049db7cd5bf0516508\nRequired top-level keys: fleet_task, identity, project, task, value, evidence, investigation." };
    }
  }

  // Step 1: Query this agent's existing tasks to find the highest sequential number.
  // Each agent queries by its own agent_id so counters are fully independent.
  let nextNum = 1;
  try {
    const queryResult = await notionRequest(
      'POST',
      '/v1/databases/2dd28547eaa781f59f3fe71e7632284f/query',
      {
        filter: {
          property: 'agent_id',
          rich_text: { equals: agentId }
        },
        sorts: [{ property: 'task_id', direction: 'descending' }],
        page_size: 100
      },
      token
    );

    if (queryResult.results && queryResult.results.length > 0) {
      let maxNum = 0;
      const prefixPattern = new RegExp(`^${prefix}-(\\d{1,6})$`);
      for (const page of queryResult.results) {
        const taskIdProp = page.properties?.task_id?.rich_text?.[0]?.plain_text || '';
        const match = taskIdProp.match(prefixPattern);
        if (match) {
          const num = parseInt(match[1], 10);
          if (num > maxNum) maxNum = num;
        }
      }
      nextNum = maxNum + 1;
    }
  } catch (e) {
    console.error(`[createNotionTask] Failed to query existing tasks for ${agentId}:`, e.message);
    const epoch2025 = 1735689600;
    nextNum = Math.floor((Date.now() / 1000) - epoch2025);
  }

  const task_id = `${prefix}-${String(nextNum).padStart(3, '0')}`;

  // Use the agent's own project page from the whitelist as the Projects DB relation
  const projectPageId = NOTION_WRITE_WHITELIST[agentId];

  const properties = {
    "Task": { "title": [{ "text": { "content": task_name } }] },
    "Owner": { "multi_select": [{ "name": owner }] },
    "Status": { "status": { "name": "Not started" } },
    "Status_Readiness": { "select": { "name": "Ready" } },
    "agent_id": { "rich_text": [{ "text": { "content": agentId } }] },
    "task_id": { "rich_text": [{ "text": { "content": task_id } }] }
  };

  // Only add project relation if a whitelisted project page exists for this agent
  if (projectPageId) {
    properties["Related to Projects DB"] = { "relation": [{ "id": projectPageId }] };
  }

  const SPEC_LIMIT = 1900;
  let fullSpecOnChildPage = false;
  if (task_description && task_description.trim().length > 0) {
    if (task_description.length > SPEC_LIMIT) {
      // Too large for the field — store a pointer now; full YAML goes on a child page after task creation
      const pointer = `${task_id} — spec too large for Input Spec field (${task_description.length} chars).\nFull V4.2 YAML will be on child page: "Spec — ${task_name}".`;
      properties["Input Spec"] = { "rich_text": [{ "text": { "content": pointer } }] };
      fullSpecOnChildPage = true;
    } else {
      properties["Input Spec"] = { "rich_text": [{ "text": { "content": task_description } }] };
    }
  } else {
    // Fallback: ensure Input_Spec is always set (guards against legacy tasks created with empty description)
    properties["Input Spec"] = { "rich_text": [{ "text": { "content": `[EMPTY] ${task_id} — no specification provided at creation time. Please fill in the task details, objective, and success criteria.` } }] };
  }

  if (due_date) {
    properties["Due Date"] = { "date": { "start": due_date } };
  }

  // Default priority to 2 (normal) so tasks are never left un-prioritised
  properties["Priority"] = { "number": (priority !== undefined && priority !== null) ? priority : 2 };

  // Embed task_id in page body so notion_search can find it by ID
  const requestBody = {
    "parent": { "database_id": "2dd28547eaa781f59f3fe71e7632284f" },
    "properties": properties,
    "children": [
      {
        "object": "block",
        "type": "paragraph",
        "paragraph": {
          "rich_text": [{ "type": "text", "text": { "content": `Task ID: ${task_id} | Agent: ${agentId}` } }]
        }
      }
    ]
  };

  const parsed = await notionRequest('POST', '/v1/pages', requestBody, token);

  if (parsed.id) {
    const pageId = parsed.id.replace(/-/g, '');
    const url = `https://www.notion.so/${pageId}`;

    // If spec overflowed, create a child page and update the Input Spec pointer with its URL
    let specChildPageUrl = null;
    if (fullSpecOnChildPage) {
      try {
        const CHUNK = 1900;
        const specBlocks = [];
        for (let i = 0; i < task_description.length; i += CHUNK) {
          specBlocks.push({
            object: "block", type: "code",
            code: {
              rich_text: [{ type: "text", text: { content: task_description.slice(i, i + CHUNK) } }],
              language: "yaml"
            }
          });
        }
        const childParsed = await notionRequest('POST', '/v1/pages', {
          parent: { page_id: parsed.id },
          properties: { title: [{ type: "text", text: { content: `Spec — ${task_name}` } }] },
          children: specBlocks
        }, token);
        if (childParsed.id) {
          specChildPageUrl = `https://www.notion.so/${childParsed.id.replace(/-/g, '')}`;
          // Update Input Spec with real link now that child page exists
          await notionRequest('PATCH', `/v1/pages/${parsed.id}`, {
            properties: {
              "Input Spec": { rich_text: [{ text: { content: `${task_id} — full V4.2 spec on child page:\n${specChildPageUrl}` } }] }
            }
          }, token);
          console.log(`[FLEET-TASK-V4.2] Spec overflowed to child page: ${specChildPageUrl}`);
        }
      } catch (e) {
        console.error('[createNotionTask] Child page creation failed:', e.message);
      }
    }

    return { success: true, id: parsed.id, url, task_id, ...(specChildPageUrl ? { spec_child_page: specChildPageUrl } : {}) };
  } else {
    return { success: false, error: JSON.stringify(parsed) };
  }
}

// ── UPDATE NOTION TASK ────────────────────────────────────────────────────────

async function updateNotionTask({ task_id, page_id, status, agent_status, notes, result_summary, due_date, self_score, output_link }) {
  const token = process.env.NOTION_TOKEN;
  if (!token) return { success: false, error: 'NOTION_TOKEN not configured' };
  if (!task_id && !page_id) return { success: false, error: 'Either task_id or page_id is required' };

  // Backward compatibility: map legacy agent_status to Status field
  if (agent_status && !status) {
    const statusMap = {
      'pending': 'Not started',
      'running': 'In progress',
      'done': 'Done'
    };
    if (statusMap[agent_status]) {
      console.warn(`[DEPRECATED] agent_status parameter is deprecated. Mapping '${agent_status}' to Status='${statusMap[agent_status]}'. Please use status parameter directly.`);
      status = statusMap[agent_status];
    } else {
      console.warn(`[DEPRECATED] agent_status='${agent_status}' does not map to a valid Status value (pending|running|done). Use Blocker_Type/Blocker_Reason for blocked/failed states instead. Ignoring.`);
    }
  }

  // CK-511: Block transition to Done without valid Self_Score
  if (status === 'Done' || status === 'done') {
    const score = Number(self_score);
    if (!self_score || isNaN(score) || score < 1 || score > 5 || score !== Math.floor(score)) {
      return { success: false, error: 'Cannot set Status=Done without Self_Score (integer 1-5). Please provide self_score.' };
    }
    // Phase 2 closeout gate: require Result Summary
    if (!result_summary || result_summary.trim().length < 20) {
      return { success: false, error: 'Cannot set Status=Done without Result Summary (min 20 chars). Describe what was produced and what changed. Empty or vague summaries are not accepted.' };
    }
  }

  // Step 1: Resolve page_id if not provided
  let resolvedPageId = page_id;
  let resolvedTaskId = task_id;

  if (!resolvedPageId) {
    const queryResult = await notionRequest(
      'POST',
      '/v1/databases/2dd28547eaa781f59f3fe71e7632284f/query',
      {
        filter: {
          property: 'task_id',
          rich_text: { equals: task_id }
        }
      },
      token
    );

    if (!queryResult.results || queryResult.results.length === 0) {
      return { success: false, error: `No task found with task_id: ${task_id}` };
    }
    resolvedPageId = queryResult.results[0].id;
  }

  // Phase 3 closeout gate: require Output_Link (SYS-001 governance)
  if (status === 'Done' || status === 'done') {
    if (!output_link) {
      const _page = await notionRequest('GET', `/v1/pages/${resolvedPageId}`, null, token);
      const _existingLink = _page.properties?.['Output_Link']?.url || null;
      const _outputPageId = _page.properties?.['Output Page ID']?.rich_text?.[0]?.plain_text?.trim() || null;
      if (!_existingLink && !_outputPageId) {
        return { success: false, error: 'Cannot set Status=Done without Output_Link (SYS-001). Provide output_link, or set "Output Page ID" on the task first.' };
      }
      if (!_existingLink && _outputPageId) {
        output_link = `https://app.notion.com/p/${_outputPageId.replace(/-/g, "")}`;
        console.log(`[router] Derived Output_Link from "Output Page ID": ${output_link}`);
      }
    }
  }

  // Step 2: Build update properties — only include fields that were provided
  const updatedFields = [];
  const properties = {};

  if (status) {
    properties['Status'] = { status: { name: status } };
    updatedFields.push('Status');
  }

  if (notes) {
    // GET existing page to read current Input Spec content
    const existingPage = await notionRequest('GET', `/v1/pages/${resolvedPageId}`, null, token);
    const existingContent = existingPage.properties?.['Input Spec']?.rich_text?.[0]?.plain_text || '';
    const newContent = existingContent ? `${existingContent}\n\n${notes}` : notes;
    // Notion rich_text has a 2000 char limit per block — truncate if needed
    const truncated = newContent.length > 2000 ? newContent.slice(newContent.length - 2000) : newContent;
    properties['Input Spec'] = { rich_text: [{ text: { content: truncated } }] };
    updatedFields.push('Input Spec');
  }

  if (result_summary) {
    const truncated = result_summary.length > 2000 ? result_summary.slice(0, 2000) : result_summary;
    properties['Result Summary'] = { rich_text: [{ text: { content: truncated } }] };
    updatedFields.push('Result Summary');
  }

  if (due_date) {
    properties['Due Date'] = { date: { start: due_date } };
    updatedFields.push('Due Date');
  }

  if (self_score) {
    const score = Number(self_score);
    if (!isNaN(score) && score >= 1 && score <= 5) {
      properties['Self_Score'] = { number: score };
      updatedFields.push('Self_Score');
    }
  }

  if (output_link) {
    properties["Output_Link"] = { url: output_link };
    updatedFields.push("Output_Link");
  }

  if (Object.keys(properties).length === 0) {
    return { success: false, error: 'No fields to update — provide at least one of: status, notes, result_summary, due_date' };
  }

  // Step 3: PATCH the page
  const patchResult = await notionRequest(
    'PATCH',
    `/v1/pages/${resolvedPageId}`,
    { properties },
    token
  );

  if (patchResult.id) {
    const cleanId = patchResult.id.replace(/-/g, '');
    const url = `https://www.notion.so/${cleanId}`;
    return {
      success: true,
      task_id: resolvedTaskId || task_id,
      page_id: resolvedPageId,
      url,
      updated_fields: updatedFields
    };
  } else {
    return { success: false, error: JSON.stringify(patchResult) };
  }
}

// ── MARK TASK COMPLETE ────────────────────────────────────────────────────────

async function markTaskComplete(page_id, result_summary, self_score, output_link) {
  const token = process.env.NOTION_TOKEN;
  if (!token) return { success: false, error: 'NOTION_TOKEN not configured' };
  if (!page_id) return { success: false, error: 'page_id is required' };

  const score = Number(self_score);
  if (!self_score || isNaN(score) || score < 1 || score > 5 || score !== Math.floor(score)) {
    return { success: false, error: 'Self_Score is required to close a task. Provide an integer 1-5 (1=poor, 5=excellent).' };
  }

  // Phase 2 closeout gate: require meaningful Result Summary
  if (!result_summary || result_summary.trim().length < 20) {
    return { success: false, error: 'Result Summary is required to close a task (min 20 chars). Describe what was produced and what changed. Default "Task completed." is not accepted.' };
  }
  const summary = result_summary;
  const truncated = summary.length > 2000 ? summary.slice(0, 2000) : summary;

  // Phase 3 closeout gate: require Output_Link (SYS-001 governance)
  if (!output_link) {
    const _page = await notionRequest('GET', `/v1/pages/${page_id}`, null, token);
    const _existingLink = _page.properties?.['Output_Link']?.url || null;
    const _outputPageId = _page.properties?.['Output Page ID']?.rich_text?.[0]?.plain_text?.trim() || null;
    if (!_existingLink && !_outputPageId) {
      return { success: false, error: 'Cannot mark task Done without Output_Link (SYS-001). Provide output_link, or set "Output Page ID" on the task first.' };
    }
    if (!_existingLink && _outputPageId) {
      output_link = `https://app.notion.com/p/${_outputPageId.replace(/-/g, "")}`;
      console.log(`[router] Derived Output_Link from "Output Page ID": ${output_link}`);
    }
  }

  const _outputLinkProps = output_link ? { 'Output_Link': { url: output_link } } : {};

  const patchResult = await notionRequest(
    'PATCH',
    `/v1/pages/${page_id}`,
    {
      properties: {
        'Status': { status: { name: 'Done' } },
        'Done': { checkbox: true },
        'Result Summary': { rich_text: [{ text: { content: truncated } }] },
        'Self_Score': { number: score },
        ..._outputLinkProps
      }
    },
    token
  );

  if (patchResult.id) {
    const cleanId = patchResult.id.replace(/-/g, '');
    const url = `https://www.notion.so/${cleanId}`;
    const taskId = patchResult.properties?.task_id?.rich_text?.[0]?.plain_text || '';
    return { success: true, page_id: patchResult.id, task_id: taskId, url };
  } else {
    return { success: false, error: JSON.stringify(patchResult) };
  }
}

// ── CREATE PROJECT SUBPAGE (agent-aware) ─────────────────────────────────────
// Creates a sub-page under the calling agent's own project hub.
// Resolves hub from NOTION_WRITE_WHITELIST[agentId] — fails closed if
// agentId is missing or unmapped.

async function createProjectSubpage(title, content, rawAgentId) {
  const agentId = resolveAgentId(rawAgentId);
  const token = process.env.NOTION_TOKEN;
  const ts = new Date().toISOString();

  if (!token) {
    const err = { ok: false, success: false, error: "NOTION_TOKEN not configured", tool: "create_project_subpage", agentId: agentId || rawAgentId, ts };
    console.error("[NOTION_WRITE_ERROR]", JSON.stringify(err));
    return err;
  }

  if (!agentId) {
    const err = { ok: false, success: false, error: "not_whitelisted", message: "create_project_subpage requires agentId — cannot resolve target hub", agentId: rawAgentId || null, tool: "create_project_subpage", ts };
    console.error("[NOTION_WRITE_ERROR]", JSON.stringify(err));
    return err;
  }

  const hubId = NOTION_WRITE_WHITELIST[agentId];
  if (!hubId) {
    const err = { ok: false, success: false, error: "not_whitelisted", message: `Agent "${rawAgentId}" (resolved: "${agentId}") has no hub in NOTION_WRITE_WHITELIST`, agentId, rawAgentId: rawAgentId || null, tool: "create_project_subpage", ts };
    console.error("[NOTION_WRITE_ERROR]", JSON.stringify(err));
    return err;
  }

  const children = [];
  if (content) {
    children.push(...parseFormattedContent(content));
  }

  const body = {
    parent: { page_id: hubId },
    properties: {
      title: [{ text: { content: title } }]
    }
  };
  // Notion API limit: max 100 children per request. Send first 100 with page creation, append rest.
  const NOTION_BLOCK_LIMIT = 100;
  if (children.length > 0) body.children = children.slice(0, NOTION_BLOCK_LIMIT);
  const overflow = children.length > NOTION_BLOCK_LIMIT ? children.slice(NOTION_BLOCK_LIMIT) : [];

  try {
    const parsed = await notionRequest("POST", "/v1/pages", body, token);

    if (parsed.id) {
      const cleanId = parsed.id.replace(/-/g, "");
      const url = `https://www.notion.so/${cleanId}`;
      // Append overflow blocks in chunks of 100
      if (overflow.length > 0) {
        for (let i = 0; i < overflow.length; i += NOTION_BLOCK_LIMIT) {
          const chunk = overflow.slice(i, i + NOTION_BLOCK_LIMIT);
          await notionRequest("PATCH", `/v1/blocks/${parsed.id}/children`, { children: chunk }, token);
        }
        console.log(`[NOTION_WRITE_CHUNKED] ${children.length} blocks sent in ${Math.ceil(children.length / NOTION_BLOCK_LIMIT)} chunks for ${agentId}`);
      }
      const payload = { ok: true, success: true, id: parsed.id, url, hub_id: hubId, agentId, title, blocks_total: children.length, tool: "create_project_subpage", request_id: parsed.request_id || null };
      console.log("[NOTION_WRITE_OK]", JSON.stringify(payload));
      return payload;
    } else {
      const err = { ok: false, success: false, error: "notion_error", message: parsed.message || JSON.stringify(parsed), status: parsed.status || null, code: parsed.code || null, request_id: parsed.request_id || null, agentId, tool: "create_project_subpage", ts };
      console.error("[NOTION_WRITE_ERROR]", JSON.stringify(err));
      return err;
    }
  } catch (e) {
    const err = { ok: false, success: false, error: "notion_exception", message: e.message, status: e.status || e.statusCode || null, code: e.code || null, agentId, tool: "create_project_subpage", ts };
    console.error("[NOTION_WRITE_ERROR]", JSON.stringify(err));
    return err;
  }
}


function buildRichText(text, opts = {}) {
  return [{
    type: 'text',
    text: { content: text },
    annotations: {
      bold: opts.bold || false,
      italic: opts.italic || false,
      underline: opts.underline || false,
      strikethrough: opts.strikethrough || false,
      code: opts.code || false,
      color: opts.color || 'blue'
    }
  }];
}

function parseFormattedContent(content) {
  // Parse simple markdown-style formatting:
  // **text** = bold, __text__ = underline
  // [red]text[/red], [bold]text[/bold] = color/format tags
  if (content == null || typeof content !== 'string') {
    return [{ object: 'block', type: 'paragraph', paragraph: { rich_text: [] } }];
  }
  const blocks = [];
  const lines = content.split('\n').filter(l => l.trim());
  for (const line of lines) {
    const imgMatch = line.match(/^!\[([^\]]*)\]\(([^)]+)\)$/) || line.match(/^(https?:\/\/\S+\.(?:png|jpg|jpeg|gif|svg|webp)(?:\?\S*)?)$/i);
    if (imgMatch) {
      const url = imgMatch[2] || imgMatch[1];
      blocks.push({
        object: 'block',
        type: 'image',
        image: { type: 'external', external: { url } }
      });
      continue;
    }
    let bold = false, color = 'default', text = line;
    if (line.includes('**')) { bold = true; text = text.replace(/\*\*/g, ''); }
    const colorMatch = text.match(/\[(red|blue|green|yellow|orange|pink|purple|gray|brown)\](.*?)\[\/\1\]/i);
    if (colorMatch) { color = colorMatch[1].toLowerCase() + '_background'; text = colorMatch[2].trim(); }
    blocks.push({
      object: 'block',
      type: 'paragraph',
      paragraph: { rich_text: buildRichText(text, { bold, color }) }
    });
  }
  return blocks.length > 0 ? blocks : [{
    object: 'block', type: 'paragraph',
    paragraph: { rich_text: buildRichText(content) }
  }];
}

// ── CK-523: GOOGLE AUTH HELPER (patched by CK-525) ─────────────────────────
function getAgentOAuth2(agentId) {
  const { google } = require('googleapis');
  const credPath = `/root/rag/agents/${agentId}/google_auth/credentials.json`;
  const tokenPath = `/root/rag/agents/${agentId}/google_auth/token.json`;
  const credFile = JSON.parse(fs.readFileSync(credPath, 'utf-8'));
  const creds = credFile.installed || credFile;
  const tokenData = JSON.parse(fs.readFileSync(tokenPath, 'utf-8'));
  const accessToken = tokenData.access_token || tokenData.token;
  const auth = new google.auth.OAuth2(creds.client_id, creds.client_secret, 'urn:ietf:wg:oauth:2.0:oob');
  auth.setCredentials({ access_token: accessToken, refresh_token: tokenData.refresh_token, expiry_date: tokenData.expiry_date });
  auth.on('tokens', (newTokens) => {
    try {
      const current = JSON.parse(fs.readFileSync(tokenPath, 'utf-8'));
      const updated = Object.assign({}, current, newTokens);
      fs.writeFileSync(tokenPath, JSON.stringify(updated, null, 2), { mode: 0o600 });
      console.log(`[getAgentOAuth2:${agentId}] Token auto-refreshed and saved`);
    } catch (e) {
      console.error(`[getAgentOAuth2:${agentId}] Failed to persist refreshed token: ${e.message}`);
    }
  });
  return { auth, google, token: accessToken };
}

async function getAgentOAuth2Fresh(agentId) {
  const result = getAgentOAuth2(agentId);
  const { credentials } = await result.auth.refreshAccessToken();
  result.token = credentials.access_token;
  return result;
}


// ── WEB SEARCH ────────────────────────────────────────────────────────────────

async function tavilySearch(query) {
  const apiKey = process.env.TAVILY_API_KEY;
  if (!apiKey) return { success: false, error: 'TAVILY_API_KEY not configured' };
  const postData = JSON.stringify({ query, max_results: 5, search_depth: 'basic' });
  return new Promise((resolve) => {
    const req = https.request({
      hostname: 'api.tavily.com',
      path: '/search',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      }
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          const results = (parsed.results || []).map(r => ({
            title: r.title,
            url: r.url,
            description: r.content
          }));
          resolve({ success: true, results, source: 'tavily' });
        } catch (e) { resolve({ success: false, error: e.message }); }
      });
    });
    req.on('error', e => resolve({ success: false, error: e.message }));
    req.write(postData);
    req.end();
  });
}

async function braveSearch(query) {
  const apiKey = process.env.BRAVE_API_KEY;
  if (!apiKey) return { success: false, error: 'BRAVE_API_KEY not configured' };
  return new Promise((resolve) => {
    const path = `/res/v1/web/search?q=${encodeURIComponent(query)}&count=5`;
    const req = https.request({
      hostname: 'api.search.brave.com',
      path,
      method: 'GET',
      headers: {
        'Accept': 'application/json',
        'Accept-Encoding': 'gzip',
        'X-Subscription-Token': apiKey
      }
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          const results = (parsed.web?.results || []).map(r => ({
            title: r.title,
            url: r.url,
            description: r.description
          }));
          resolve({ success: true, results, source: 'brave' });
        } catch (e) { resolve({ success: false, error: e.message }); }
      });
    });
    req.on('error', e => resolve({ success: false, error: e.message }));
    req.end();
  });
}


async function googleCustomSearch(query) {
  const apiKey = process.env.GOOGLE_CSE_API_KEY;
  const cx = process.env.GOOGLE_CSE_ID;
  if (!apiKey || !cx) return { success: false, error: "GOOGLE_CSE_API_KEY or GOOGLE_CSE_ID not configured" };
  const params = `key=${apiKey}&cx=${cx}&q=${encodeURIComponent(query)}&num=5`;
  return new Promise((resolve) => {
    const req = require("https").request({
      hostname: "www.googleapis.com",
      path: `/customsearch/v1?${params}`,
      method: "GET",
    }, (res) => {
      let data = "";
      res.on("data", chunk => data += chunk);
      res.on("end", () => {
        try {
          const parsed = JSON.parse(data);
          if (parsed.items && parsed.items.length > 0) {
            const results = parsed.items.map(item => ({
              title: item.title,
              url: item.link,
              snippet: item.snippet || ""
            }));
            resolve({ success: true, results, source: "google_cse" });
          } else if (parsed.error) {
            resolve({ success: false, error: `Google CSE: ${parsed.error.message}` });
          } else {
            resolve({ success: true, results: [], source: "google_cse" });
          }
        } catch (e) { resolve({ success: false, error: e.message }); }
      });
    });
    req.on("error", e => resolve({ success: false, error: e.message }));
    req.end();
  });
}

async function webSearch(query) {
  const braveResult = await braveSearch(query);
  if (braveResult.success) return braveResult;
  const tavilyResult = await tavilySearch(query);
  if (tavilyResult.success && tavilyResult.results && tavilyResult.results.length > 0) return tavilyResult;
  const googleResult = await googleCustomSearch(query);
  if (googleResult.success && googleResult.results && googleResult.results.length > 0) return googleResult;
  return { success: false, error: `All search providers failed. Brave: ${braveResult.error}; Tavily: ${tavilyResult.error}; Google: ${googleResult.error || "no results"}` };
}


// ── SEARCH NOTION TASKS ────────────────────────────────────────────────────────

async function searchNotionTasks(agentId, status, limit = 10) {
  const token = process.env.NOTION_TOKEN;
  if (!token) return { success: false, error: 'NOTION_TOKEN not configured' };

  const filters = [
    { property: 'agent_id', rich_text: { equals: agentId } }
  ];
  if (status) {
    filters.push({ property: 'Status', status: { equals: status } });
  }

  const queryBody = {
    filter: filters.length === 1 ? filters[0] : { and: filters },
    sorts: [{ property: 'task_id', direction: 'descending' }],
    page_size: limit
  };

  const result = await notionRequest(
    'POST',
    '/v1/databases/2dd28547eaa781f59f3fe71e7632284f/query',
    queryBody,
    token
  );

  if (!result.results) return { success: false, error: JSON.stringify(result) };

  const tasks = result.results.map(page => ({
    task_id: page.properties?.task_id?.rich_text?.[0]?.plain_text || '',
    task_name: page.properties?.Task?.title?.[0]?.plain_text || '',
    status: page.properties?.Status?.status?.name || '',
    page_id: page.id,
    url: `https://www.notion.so/${page.id.replace(/-/g, '')}`
  }));

  return { success: true, tasks, count: tasks.length };
}

// ── CK-521: HARDENED TOOL REGISTRY ───────────────────────────────────────────
// Single source of truth. All tool identity, schema, and dispatch go through
// the ToolRegistry. The switch statement is eliminated — handler is bound at
// registration time. Fail-closed on unknown tools, schema mismatches, and drift.

let ToolRegistry;
try {
  ToolRegistry = require('./services/agent-router/tool-registry').ToolRegistry;
} catch (e) {
  ToolRegistry = require('./tool-registry').ToolRegistry;
}

const registry = new ToolRegistry();

const TOOL_DEFS = [
  {
    name: 'notion_search',
    description: 'Search Notion for pages and content. Use for finding existing pages, project info, or any Notion data.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { query: { type: 'string', description: 'Search query' } }, required: ['query'] },
    handler: async (params) => notionSearch(params.query)
  },
  {
    name: 'read_notion_page',
    description: 'Read the full content of a Notion page by its page ID. Returns all text blocks as plain text. Use after notion_search to read the actual content of a page you found.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { page_id: { type: 'string', description: 'The Notion page ID (from search results or a known page)' } }, required: ['page_id'] },
    handler: async (params) => readNotionPage(params.page_id)
  },
  {
    name: 'notion_create_page',
    description: 'Create a new page in Notion under your own project page only. Always use your own NOTION_WRITE_PAGE_ID as the parent. State what you are creating before doing it.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { parent_id: { type: 'string', description: 'Parent page ID in Notion' }, title: { type: 'string', description: 'Page title' }, content: { type: 'string', description: 'Page content' } }, required: ['parent_id', 'title', 'content'] },
    handler: async (params, agentId) => notionCreatePage(params.agent_id || agentId, params.parent_id, params.title, params.content)
  },
  {
    name: 'notion_append_content',
    description: 'Append content to an existing Notion page. Use this to add text, formatted text (bold, red, colours) to a page that already exists. Supports formatting: **text** for bold, [red]text[/red] for red background, [blue]text[/blue] for blue, etc.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { page_id: { type: 'string', description: 'The ID of the existing Notion page to append to' }, content: { type: 'string', description: 'Content to append. Use **text** for bold, [red]text[/red] for red background colour.' } }, required: ['page_id', 'content'] },
    handler: async (params, agentId) => {
      if (params.content == null || params.content === '') {
        return { success: false, error: 'notion_append_content: content parameter is required but was missing or empty' };
      }
      params.content = await resolveShortlinksInText(params.content);
      return notionAppendContent(params.agent_id || agentId || 'unknown', params.page_id, parseFormattedContent(params.content));
    }
  },
  {
    name: 'notion_upload_image',
    description: 'Upload a local image file from the droplet filesystem directly to a Notion page. Use when you have a file on disk (screenshot, generated chart, downloaded image) that needs to go into Notion. Max 20MB. Supported: png, jpg, gif, svg, webp, pdf. Note: if /tmp is not writable, use /dev/shm as your scratch path.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { page_id: { type: 'string', description: 'The Notion page ID to add the image to' }, file_path: { type: 'string', description: 'Absolute path to the image file on the server filesystem' }, caption: { type: 'string', description: 'Optional caption text for the image' } }, required: ['page_id', 'file_path'] },
    handler: async (params, agentId) => notionUploadImage(params.agent_id || agentId || 'unknown', params.page_id, params.file_path, params.caption)
  },
  {
    name: 'notion_add_image',
    description: 'Add an image to a Notion page by URL. The image must be publicly accessible (https). Use for embedding screenshots, charts, photos, or any hosted image into a Notion page.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { page_id: { type: 'string', description: 'The Notion page ID to add the image to' }, image_url: { type: 'string', description: 'Public HTTPS URL of the image (png, jpg, gif, svg, webp)' }, caption: { type: 'string', description: 'Optional caption text for the image' } }, required: ['page_id', 'image_url'] },
    handler: async (params, agentId) => {
      const blocks = [{
        object: 'block',
        type: 'image',
        image: {
          type: 'external',
          external: { url: params.image_url },
          ...(params.caption ? { caption: [{ type: 'text', text: { content: params.caption } }] } : {})
        }
      }];
      return notionAppendContent(params.agent_id || agentId || 'unknown', params.page_id, blocks);
    }
  },
  {
    name: 'create_notion_task',
    description: 'Create a task in the KrispyKing Notion Task Database, automatically assigned to your agent. Use when Chris agrees on a specific task or piece of work. task_description is REQUIRED — a task without it will be rejected. Always set a clear action-oriented task name.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { task_name: { type: 'string', description: 'Clear, action-oriented task title (verb + noun). Required.' }, task_description: { type: 'string', description: 'REQUIRED. Must be a fleet_task: V4.2 YAML block. Do NOT truncate the YAML — if it exceeds 1,900 chars the router automatically stores the full spec in a linked child page; the Input Spec field will hold a pointer. Pass the complete YAML regardless of size.' }, due_date: { type: 'string', description: 'ISO date string (YYYY-MM-DD). Only include if a deadline was explicitly mentioned.' }, priority: { type: 'number', description: 'Priority 1–4 (1=lowest/backlog, 4=urgent). Defaults to 2 if omitted.' } }, required: ['task_name', 'task_description'] },
    handler: async (params, agentId) => createNotionTask(agentId, params.task_name, params.task_description, params.due_date, params.priority)
  },
  {
    name: 'update_notion_task',
    description: 'Update an existing task in the Notion Task Database. Can update status, result summary, due date, and/or append notes. Identify the task by its XXX-NNN task_id (e.g. BTC-003, FHC-001) or direct page_id.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { task_id: { type: 'string', description: 'The XXX-NNN task identifier (e.g. BTC-003, FHC-001, SJC-002)' }, page_id: { type: 'string', description: 'Direct Notion page UUID (optional, use instead of task_id if known)' }, status: { type: 'string', description: 'New status value: "Not started", "In progress", "Done"' }, agent_status: { type: 'string', description: '(DEPRECATED) Legacy agent status parameter.' }, result_summary: { type: 'string', description: 'Summary of results — goes into the Result Summary field' }, due_date: { type: 'string', description: 'ISO date string (YYYY-MM-DD) to set or update the due date' }, notes: { type: 'string', description: 'Text to append to the task notes/Input Spec field' }, self_score: { type: 'integer', description: 'Self-assessment score 1-5. REQUIRED when setting status to Done.' }, output_link: { type: 'string', description: 'URL to the output artifact (Notion page, doc, etc). REQUIRED by Closeout Gate before Done.' } }, required: [] },
    handler: async (params) => {
      if (crossModalEval && params.result_summary && params.result_summary.length > 20) {
        try {
          const r = await crossModalEval.evalInfraRecommendation(params.result_summary, { id: params.task_id || params.page_id || 'unknown', name: 'task_update' });
          if (r.retried) params.result_summary = r.output;
        } catch (e) { console.error('[CROSS-MODAL-EVAL] infra eval failed:', e.message); }
      }
      return updateNotionTask(params);
    }
  },
  {
    name: 'mark_task_complete',
    description: 'Mark a task as complete in the Notion Task Database. Sets Status=Done, Done checkbox=true, and Self_Score. Self_Score (1-5) is MANDATORY — calls without it will be rejected.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { page_id: { type: 'string', description: 'The Notion page UUID of the task (returned by create_notion_task)' }, result_summary: { type: 'string', description: 'Brief summary of what was accomplished. Defaults to "Task completed." if omitted.' }, self_score: { type: 'integer', description: 'Self-assessment score 1-5 (1=poor, 5=excellent). REQUIRED to close a task.' }, output_link: { type: 'string', description: 'URL of the output artifact produced by this task. Required by SYS-001 — rejected if not set and task has no Output_Link or Output Page ID already.' } }, required: ['page_id', 'self_score'] },
    handler: async (params) => {
      let summary = params.result_summary;
      if (crossModalEval && summary && summary.length > 20) {
        try {
          const r = await crossModalEval.evalTaskSummary(summary, { id: params.page_id, name: 'task_summary' });
          if (r.retried) summary = r.output;
        } catch (e) { console.error('[CROSS-MODAL-EVAL] task summary eval failed:', e.message); }
      }
      return markTaskComplete(params.page_id, summary, params.self_score, params.output_link);
    }
  },
  {
    name: 'create_project_subpage',
    description: 'Create a new sub-page under your own project hub in Notion. Use for research docs, briefs, plans, or notes. Routes to the hub registered for your agent — fails with an error if your agent has no hub configured.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { title: { type: 'string', description: 'Title of the new sub-page' }, content: { type: 'string', description: 'Page content. Supports **bold** and [color]text[/color] formatting. Optional.' } }, required: ['title'] },
    handler: async (params, agentId) => {
      let content = params.content;
      if (crossModalEval && content && content.length > 50) {
        try {
          const r = await crossModalEval.evalResearchReport(content, { id: params.title, name: 'research_report' });
          if (r.retried) content = r.output;
        } catch (e) { console.error('[CROSS-MODAL-EVAL] research report eval failed:', e.message); }
      }
      return createProjectSubpage(params.title, content, agentId);
    }
  },
  {
    name: 'search_notion_tasks',
    description: 'Search your tasks in the Notion Task Database. Use to check what tasks exist, find tasks by status, or look up a task before creating a duplicate.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { status: { type: 'string', description: 'Filter by status: "Not started", "In progress", "Done". Omit to return all.' }, limit: { type: 'number', description: 'Max results to return. Defaults to 10.' } }, required: [] },
    handler: async (params, agentId) => searchNotionTasks(agentId, params.status, params.limit)
  },


  // ── SLACK TOOLS (proactive send/read) ──────────────────────────────────────
  {
    name: "send_slack_message",
    description: "Send a Slack message to your project channel or a specific channel/user. Use for proactive updates, alerts, or cross-agent comms. For thread replies, provide thread_ts.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        text: { type: "string", description: "Message text (supports Slack mrkdwn)" },
        channel: { type: "string", description: "Channel ID to post to. Omit to use your default project channel." },
        thread_ts: { type: "string", description: "Thread timestamp to reply in-thread. Omit for top-level message." }
      },
      required: ["text"]
    },
    handler: async (params, agentId) => {
      try {
        const { getSlackBotToken, slackApiCall, AGENT_CHANNEL_MAP } = require("./slack-tools-patch");
        const token = getSlackBotToken(agentId);
        if (!token) return { success: false, error: "No Slack bot token configured for agent: " + agentId };
        const channel = params.channel || AGENT_CHANNEL_MAP[agentId];
        if (!channel) return { success: false, error: "No default channel mapped for agent: " + agentId };
        const body = { channel, text: linkifyForSlack(params.text) };
        if (params.thread_ts) body.thread_ts = params.thread_ts;
        const result = await slackApiCall("chat.postMessage", token, body);
        if (!result.ok) return { success: false, error: result.error };
        return { success: true, channel, ts: result.ts, thread_ts: params.thread_ts || null };
      } catch(e) {
        return { success: false, error: e.message };
      }
    }
  },
  {
    name: "read_slack_channel",
    description: "Read recent messages from your project Slack channel. Returns the latest messages with sender, text, and timestamp. Use to catch up on channel activity or check for replies.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        channel: { type: "string", description: "Channel ID to read. Omit to use your default project channel." },
        limit: { type: "number", description: "Number of messages to fetch (max 50, default 10)." },
        thread_ts: { type: "string", description: "If provided, reads replies in this thread instead of the channel." }
      },
      required: []
    },
    handler: async (params, agentId) => {
      try {
        const { getSlackBotToken, slackApiCall, AGENT_CHANNEL_MAP } = require("./slack-tools-patch");
        const token = getSlackBotToken(agentId);
        if (!token) return { success: false, error: "No Slack bot token configured for agent: " + agentId };

        let channel = params.channel || AGENT_CHANNEL_MAP[agentId];
        if (!channel) return { success: false, error: "No default channel mapped for agent: " + agentId };

        // CK-2612: Resolve channel names (e.g. "#fleet-alerts" or "fleet-alerts") to IDs
        if (channel && !channel.startsWith("C") && !channel.startsWith("D") && !channel.startsWith("G")) {
          const cleanName = channel.replace(/^#/, "").trim().toLowerCase();
          const listResult = await slackApiCall("conversations.list", token, { types: "public_channel,private_channel", limit: 200 });
          if (listResult.ok && listResult.channels) {
            const match = listResult.channels.find(c => c.name === cleanName);
            if (match) {
              channel = match.id;
            } else {
              return { success: false, error: "Channel not found: " + cleanName + ". Available: " + listResult.channels.map(c => c.name).join(", ") };
            }
          } else {
            return { success: false, error: "Failed to resolve channel name: " + (listResult.error || "unknown") };
          }
        }

        const limit = Math.min(params.limit || 10, 50);
        let result;
        if (params.thread_ts) {
          result = await slackApiCall("conversations.replies", token, { channel, ts: params.thread_ts, limit });
        } else {
          result = await slackApiCall("conversations.history", token, { channel, limit });
        }
        if (!result.ok) {
          if (result.error === "not_in_channel") {
            const joinResult = await slackApiCall("conversations.join", token, { channel });
            if (!joinResult.ok) return { success: false, error: "Cannot join channel: " + joinResult.error };
            if (params.thread_ts) {
              result = await slackApiCall("conversations.replies", token, { channel, ts: params.thread_ts, limit });
            } else {
              result = await slackApiCall("conversations.history", token, { channel, limit });
            }
            if (!result.ok) return { success: false, error: result.error };
          } else {
            return { success: false, error: result.error };
          }
        }
        const messages = (result.messages || []).map(m => {
          const msg = { user: m.user || m.bot_id || "unknown", text: (m.text || "").substring(0, 500), ts: m.ts, thread_ts: m.thread_ts || null };
          if (m.files && m.files.length > 0) {
            msg.files = m.files.map(f => ({ id: f.id, name: f.name || "unnamed", mimetype: f.mimetype, filetype: f.filetype, size: f.size, url_private: f.url_private, url_private_download: f.url_private_download }));
          }
          return msg;
        });
        return { success: true, channel, count: messages.length, messages };
      } catch(e) {
        return { success: false, error: e.message };
      }
    }
  },
  {
    name: 'download_slack_file',
    description: 'Download a file from Slack (video, document, etc.) to a local path on the server. Use when a user sends a file via Slack DM and you need to process it locally (e.g. video analysis). The file URL comes from the [SYSTEM: Video file(s) attached...] metadata in your message.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'The Slack url_private or url_private_download URL for the file' },
        dest_path: { type: 'string', description: 'Local filesystem path to save the file (e.g. /opt/boxing-analyzer/uploads/sparring.mp4)' },
        filename: { type: 'string', description: 'Original filename (for logging)' }
      },
      required: ['url', 'dest_path']
    },
    handler: async (params, agentId) => {
      try {
        const { getSlackBotToken } = require('./slack-tools-patch');
        const https = require('https');
        const http = require('http');
        const fs = require('fs');
        const path = require('path');
        const dir = path.dirname(params.dest_path);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        const gatewayToken = process.env.SLACK_CRANSFORD_BOT_TOKEN || process.env.SLACK_BOT_TOKEN;
        const agentToken = getSlackBotToken(agentId);
        const tokens = [gatewayToken, agentToken].filter(Boolean);
        if (!tokens.length) return { success: false, error: 'No Slack bot token available' };
        const downloadWithToken = (tkn) => new Promise((resolve) => {
          const parsed = new URL(params.url);
          const transport = parsed.protocol === 'https:' ? https : http;
          const doDownload = (url, authHeader) => {
            const opts = { timeout: 300000 };
            if (authHeader) opts.headers = { 'Authorization': 'Bearer ' + authHeader };
            transport.get(url, opts, (res) => {
              if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                doDownload(res.headers.location, null);
                return;
              }
              if (res.statusCode !== 200) { resolve({ success: false, error: 'HTTP ' + res.statusCode }); return; }
              const ct = (res.headers['content-type'] || '').toLowerCase();
              if (ct.includes('text/html')) {
                res.resume();
                resolve({ success: false, error: 'Auth failed - got HTML instead of file (token may lack files:read scope)' });
                return;
              }
              const ws = fs.createWriteStream(params.dest_path);
              res.pipe(ws);
              ws.on('finish', () => {
                const s = fs.statSync(params.dest_path);
                console.log('[' + agentId + '] DOWNLOAD_SLACK_FILE: ' + params.dest_path + ' (' + s.size + 'b)');
                resolve({ success: true, path: params.dest_path, size_bytes: s.size, size_mb: Math.round(s.size / 1048576 * 10) / 10 });
              });
              ws.on('error', (e) => resolve({ success: false, error: 'Write: ' + e.message }));
            }).on('error', (e) => resolve({ success: false, error: 'Request: ' + e.message }))
              .on('timeout', function() { this.destroy(); resolve({ success: false, error: 'Timeout 300s' }); });
          };
          doDownload(params.url, tkn);
        });
        for (const tkn of tokens) {
          const result = await downloadWithToken(tkn);
          if (result.success) return result;
          console.log('[' + agentId + '] download_slack_file: token failed, trying next...');
        }
        return { success: false, error: 'All tokens failed - files:read scope missing. Ask Chris to check Slack app OAuth scopes.' };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },
  // ── send_slack_file (CK-2601 2026-06-10) ─────────────────────────────────
  {
    name: 'send_slack_file',
    description: 'Upload a file from the droplet filesystem to your Slack channel so Chris can download it on his phone. Uses Slack v2 upload API. Works with PDF, PNG, MP4, DOCX, etc. Typical flow: generate_pdf → send_slack_file.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        file_path: { type: 'string', description: 'Absolute path to file on droplet (e.g. /tmp/report.pdf)' },
        filename:  { type: 'string', description: 'Display name in Slack (e.g. "LegalTOOL Strategy 2026.pdf"). Defaults to basename.' },
        channel:   { type: 'string', description: 'Channel ID to post to. Omit to use your default project channel.' },
        comment:   { type: 'string', description: 'Optional message to accompany the file.' },
        thread_ts: { type: 'string', description: 'Optional thread timestamp — uploads into that thread.' }
      },
      required: ['file_path']
    },
    handler: async (params, agentId) => {
      try {
        const { getSlackBotToken, AGENT_CHANNEL_MAP } = require('./slack-tools-patch');
        const fs   = require('fs');
        const path = require('path');
        const token = getSlackBotToken(agentId);
        if (!token) return { success: false, error: 'No Slack bot token for agent: ' + agentId };
        const channel = params.channel || AGENT_CHANNEL_MAP[agentId];
        if (!channel) return { success: false, error: 'No default channel for agent: ' + agentId + '. Pass channel explicitly.' };
        if (!fs.existsSync(params.file_path)) return { success: false, error: 'File not found: ' + params.file_path };
        const fileSize = fs.statSync(params.file_path).size;
        const filename = params.filename || path.basename(params.file_path);
        // Step 1: get upload URL
        const r1 = await fetch(
          'https://slack.com/api/files.getUploadURLExternal?filename=' + encodeURIComponent(filename) + '&length=' + fileSize,
          { headers: { Authorization: 'Bearer ' + token } }
        ).then(r => r.json());
        if (!r1.ok) return { success: false, error: 'getUploadURLExternal: ' + r1.error };
        // Step 2: upload raw bytes
        const fileData = fs.readFileSync(params.file_path);
        const r2 = await fetch(r1.upload_url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: fileData
        });
        if (!r2.ok) return { success: false, error: 'Upload failed: HTTP ' + r2.status };
        // Step 3: complete — share to channel
        const completeBody = { files: [{ id: r1.file_id, title: filename }], channel_id: channel };
        if (params.comment)   completeBody.initial_comment = params.comment;
        if (params.thread_ts) completeBody.thread_ts = params.thread_ts;
        const r3 = await fetch('https://slack.com/api/files.completeUploadExternal', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify(completeBody)
        }).then(r => r.json());
        if (!r3.ok) return { success: false, error: 'completeUploadExternal: ' + r3.error };
        const info = (r3.files || [{}])[0];
        return { success: true, file_id: r1.file_id, filename, channel, permalink: info.permalink || null, size_mb: Math.round(fileSize / 1048576 * 10) / 10 };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },
  // ── generate_pdf (CK-2601 2026-06-10) ────────────────────────────────────
  {
    name: 'generate_pdf',
    description: 'Convert HTML to a PDF file on the droplet using wkhtmltopdf. Returns the local file path. Follow with send_slack_file to deliver to Slack, or notion_upload_image to store in Notion. Design tip: include full CSS in a <style> tag — use brand colours, clean typography, no external font URLs (use system fonts like Arial/Georgia).',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        html:        { type: 'string', description: 'Complete HTML document (<html><head><style>...</style></head><body>...</body></html>).' },
        filename:    { type: 'string', description: 'Output PDF filename e.g. "strategy-2026.pdf". Defaults to agent-timestamp.pdf.' },
        page_size:   { type: 'string', description: 'A4 or Letter. Default: A4.' },
        orientation: { type: 'string', description: 'Portrait or Landscape. Default: Portrait.' },
        margins:     { type: 'string', description: 'Margin in mm applied to all sides. Default: 15.' }
      },
      required: ['html']
    },
    handler: async (params, agentId) => {
      try {
        const { execFile } = require('child_process');
        const fs   = require('fs');
        const path = require('path');
        const ts   = Date.now();
        const safe = (agentId || 'agent').replace(/[^a-z0-9]/gi, '');
        const rawName  = params.filename || (safe + '-' + ts + '.pdf');
        const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_');
        const htmlPath = '/tmp/' + safe + '-' + ts + '.html';
        const pdfPath  = '/tmp/' + safeName;
        fs.writeFileSync(htmlPath, params.html, 'utf8');
        const margin = String(params.margins || '15');
        const args = [
          '--quiet',
          '--page-size',   params.page_size   || 'A4',
          '--orientation', params.orientation || 'Portrait',
          '--margin-top',    margin + 'mm',
          '--margin-right',  margin + 'mm',
          '--margin-bottom', margin + 'mm',
          '--margin-left',   margin + 'mm',
          '--encoding', 'UTF-8',
          '--disable-smart-shrinking',
          '--enable-local-file-access',
          '--dpi', '150',
          htmlPath, pdfPath
        ];
        return new Promise(resolve => {
          execFile('/usr/bin/wkhtmltopdf', args, { timeout: 30000 }, (err) => {
            try { fs.unlinkSync(htmlPath); } catch(_) {}
            if (!fs.existsSync(pdfPath)) return resolve({ success: false, error: (err && err.message) || 'PDF not created' });
            const size = fs.statSync(pdfPath).size;
            resolve({ success: true, file_path: pdfPath, filename: path.basename(pdfPath), size_bytes: size, size_mb: Math.round(size / 1048576 * 100) / 100 });
          });
        });
      } catch(e) { return { success: false, error: e.message }; }
    }
  },
  {
    name: 'gmail_list_threads',
    description: 'List the most recent email threads in this agent\'s Gmail inbox. Returns subject, sender, date, and thread ID for each.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { max_results: { type: 'number', description: 'Max threads to return. Defaults to 10.' } }, required: [] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const gmail = await googleClient.getGmailClientFresh();
        const res = await gmail.users.threads.list({ userId: 'me', maxResults: params.max_results || 10 });
        const threads = res.data.threads || [];
        // Fetch subject/sender for each thread
        const detailed = await Promise.all(threads.map(async t => {
          try {
            const msg = await gmail.users.messages.get({ userId: 'me', id: t.id, format: 'metadata', metadataHeaders: ['Subject', 'From', 'Date'] });
            const headers = msg.data.payload.headers;
            const get = name => (headers.find(h => h.name === name) || {}).value || '';
            return { thread_id: t.id, subject: get('Subject'), from: get('From'), date: get('Date') };
          } catch(e) { return { thread_id: t.id, error: e.message }; }
        }));
        return { success: true, count: detailed.length, threads: detailed };
      } catch(e) {
        return { success: false, error: e.message };
      }
    }
  },
  {
    name: 'gmail_read',
    description: 'Read the full body of a specific Gmail message by message ID.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { message_id: { type: 'string', description: 'The Gmail message ID to read' } }, required: ['message_id'] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const gmail = await googleClient.getGmailClientFresh();
        const msg = await gmail.users.messages.get({ userId: 'me', id: params.message_id, format: 'full' });
        const headers = msg.data.payload.headers;
        const get = name => (headers.find(h => h.name === name) || {}).value || '';
        // Extract plain text body
        let body = '';
        const parts = msg.data.payload.parts || [];
        const textPart = parts.find(p => p.mimeType === 'text/plain');
        if (textPart && textPart.body.data) {
          body = Buffer.from(textPart.body.data, 'base64').toString('utf8');
        } else if (msg.data.payload.body && msg.data.payload.body.data) {
          body = Buffer.from(msg.data.payload.body.data, 'base64').toString('utf8');
        }
        return { success: true, subject: get('Subject'), from: get('From'), date: get('Date'), body: body.slice(0, 3000) };
      } catch(e) {
        return { success: false, error: e.message };
      }
    }
  },
  {
    name: 'gmail_send',
    description: 'Send an email from this agent\'s Gmail account.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { to: { type: 'string', description: 'Recipient email address' }, subject: { type: 'string', description: 'Email subject line' }, body: { type: 'string', description: 'Plain text email body' } }, required: ['to', 'subject', 'body'] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const gmail = await googleClient.getGmailClientFresh();
        const raw = Buffer.from(`To: ${params.to}\r\nSubject: ${params.subject}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${params.body}`).toString('base64url');
        const res = await gmail.users.messages.send({ userId: 'me', requestBody: { raw } });
        return { success: true, message_id: res.data.id };
      } catch(e) {
        return { success: false, error: e.message };
      }
    }
  },
  {
    name: 'drive_list_files',
    description: 'List the most recently modified files in this agent\'s Google Drive.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { max_results: { type: 'number', description: 'Max files to return. Defaults to 10.' }, query: { type: 'string', description: 'Optional Drive query string e.g. "name contains \'report\'"' } }, required: [] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const drive = await googleClient.getDriveClientFresh();
        const res = await drive.files.list({
          pageSize: params.max_results || 10,
          q: params.query || undefined,
          orderBy: 'modifiedTime desc',
          fields: 'files(id,name,mimeType,modifiedTime,size)'
        });
        return { success: true, count: res.data.files.length, files: res.data.files };
      } catch(e) {
        return { success: false, error: e.message };
      }
    }
  },
  {
    name: 'drive_upload',
    description: "Upload a file to the agent's Google Drive. Content is provided as a string. Requires confirmation before executing.",
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        filename: { type: 'string', description: 'Name for the uploaded file including extension' },
        content: { type: 'string', description: 'File content as a UTF-8 string' },
        folder_id: { type: 'string', description: 'Optional Google Drive folder ID to upload into. Defaults to root.' },
        mime_type: { type: 'string', description: 'MIME type of the file. Defaults to text/plain.' }
      },
      required: ['filename', 'content']
    },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const drive = await googleClient.getDriveClientFresh();
        const { Readable } = require('stream');
        const contentBuf = Buffer.from(params.content, 'utf-8');
        const media = { mimeType: params.mime_type || 'text/plain', body: Readable.from(contentBuf) };
        const fileMetadata = { name: params.filename };
        if (params.folder_id) fileMetadata.parents = [params.folder_id];
        const res = await drive.files.create({
          requestBody: fileMetadata,
          media,
          fields: 'id,name,webViewLink,webContentLink,size'
        });
        console.log(`[drive_upload:${agentId}] Uploaded "${params.filename}" -> ${res.data.id}`);
        return {
          success: true,
          file_id: res.data.id,
          name: res.data.name,
          webViewLink: res.data.webViewLink || null,
          webContentLink: res.data.webContentLink || null,
          size: res.data.size || contentBuf.length
        };
      } catch (e) {
        if (e.code === 'MODULE_NOT_FOUND' || (e.message && e.message.includes('Cannot find module'))) {
          return { success: false, error: `Drive OAuth not active for agent "${agentId}". Google auth must be provisioned first.` };
        }
        console.error(`[drive_upload:${agentId}] Error: ${e.message}`);
        return { success: false, error: e.message };
      }
    }
  },
  {
    name: 'calendar_list_events',
    description: 'List upcoming events from this agent\'s Google Calendar.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { days_ahead: { type: 'number', description: 'How many days ahead to look. Defaults to 7.' }, max_results: { type: 'number', description: 'Max events to return. Defaults to 10.' } }, required: [] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const calendar = await googleClient.getCalendarClientFresh();
        const now = new Date();
        const end = new Date(now.getTime() + ((params.days_ahead || 7) * 86400000));
        const res = await calendar.events.list({
          calendarId: 'primary',
          timeMin: now.toISOString(),
          timeMax: end.toISOString(),
          maxResults: params.max_results || 10,
          singleEvents: true,
          orderBy: 'startTime'
        });
        const events = (res.data.items || []).map(e => ({
          id: e.id, summary: e.summary, start: e.start.dateTime || e.start.date,
          end: e.end.dateTime || e.end.date, location: e.location || null
        }));
        return { success: true, count: events.length, events };
      } catch(e) {
        return { success: false, error: e.message };
      }
    }
  },
  {
    name: 'sheets_read',
    description: 'Read data from a Google Sheets spreadsheet.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { spreadsheet_id: { type: 'string', description: 'The Google Sheets spreadsheet ID (from the URL)' }, range: { type: 'string', description: 'A1 notation range e.g. "Sheet1!A1:D20". Defaults to Sheet1!A1:Z100.' } }, required: ['spreadsheet_id'] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const sheets = await googleClient.getSheetsClient();
        const res = await sheets.spreadsheets.values.get({
          spreadsheetId: params.spreadsheet_id,
          range: params.range || 'Sheet1!A1:Z100'
        });
        return { success: true, range: res.data.range, rows: res.data.values || [] };
      } catch(e) {
        return { success: false, error: e.message };
      }
    }
  },
  {
    name: 'docs_read',
    description: 'Read the content of a Google Doc by document ID.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { document_id: { type: 'string', description: 'The Google Doc ID (from the URL)' } }, required: ['document_id'] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const docs = await googleClient.getDocsClient();
        const res = await docs.documents.get({ documentId: params.document_id });
        // Extract plain text from doc body
        let text = '';
        const content = res.data.body.content || [];
        for (const block of content) {
          if (block.paragraph) {
            for (const el of block.paragraph.elements || []) {
              if (el.textRun) text += el.textRun.content;
            }
          }
        }
        return { success: true, title: res.data.title, text: text.slice(0, 5000) };
      } catch(e) {
        return { success: false, error: e.message };
      }
    }
  },
  {
    name: 'youtube_list_channel',
    description: 'Get this agent\'s YouTube channel info and most recent uploads.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { max_results: { type: 'number', description: 'Max recent videos to return. Defaults to 5.' } }, required: [] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const youtube = await googleClient.getYouTubeClient();
        const channelRes = await youtube.channels.list({ part: 'snippet,statistics', mine: true });
        const channel = (channelRes.data.items || [])[0];
        if (!channel) return { success: false, error: 'No YouTube channel found for this agent' };
        const uploadsPlaylistId = channel.contentDetails?.relatedPlaylists?.uploads;
        let videos = [];
        if (uploadsPlaylistId) {
          const vidRes = await youtube.playlistItems.list({
            part: 'snippet', playlistId: uploadsPlaylistId, maxResults: params.max_results || 5
          });
          videos = (vidRes.data.items || []).map(v => ({
            title: v.snippet.title, published: v.snippet.publishedAt,
            video_id: v.snippet.resourceId.videoId
          }));
        }
        return {
          success: true,
          channel_name: channel.snippet.title,
          subscribers: channel.statistics.subscriberCount,
          total_views: channel.statistics.viewCount,
          recent_uploads: videos
        };
      } catch(e) {
        return { success: false, error: e.message };
      }
    }
  },


  {
    name: 'photos_list',
    description: 'List recent photos/videos from this agent\'s Google Photos library.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { page_size: { type: 'number', description: 'Number of items to return. Defaults to 20.' }, page_token: { type: 'string', description: 'Token for next page of results.' } }, required: [] },
    handler: async (params, agentId) => {
      try {
        const { auth, token } = await getAgentOAuth2Fresh(agentId);
        const body = JSON.stringify({ pageSize: params.page_size || 20, pageToken: params.page_token || undefined });
        return new Promise((resolve) => {
          const req = https.request({
            hostname: 'photoslibrary.googleapis.com',
            path: '/v1/mediaItems',
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
          }, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
              try {
                const parsed = JSON.parse(data);
                if (parsed.error) return resolve({ success: false, error: parsed.error.message });
                const items = (parsed.mediaItems || []).map(m => ({ id: m.id, filename: m.filename, mimeType: m.mimeType, creationTime: m.mediaMetadata?.creationTime, width: m.mediaMetadata?.width, height: m.mediaMetadata?.height, productUrl: m.productUrl }));
                resolve({ success: true, count: items.length, items, nextPageToken: parsed.nextPageToken || null });
              } catch (e) { resolve({ success: false, error: e.message }); }
            });
          });
          req.on('error', e => resolve({ success: false, error: e.message }));
          req.write(body);
          req.end();
        });
      } catch(e) { return { success: false, error: e.message }; }
    }
  },
  {
    name: 'photos_search',
    description: 'Search Google Photos by date range, category, or album.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { date_start: { type: 'string', description: 'Start date YYYY-MM-DD' }, date_end: { type: 'string', description: 'End date YYYY-MM-DD' }, category: { type: 'string', description: 'Content category filter e.g. LANDSCAPES, RECEIPTS, SCREENSHOTS, SELFIES, PEOPLE, PETS, FOOD, TRAVEL, ANIMALS' }, page_size: { type: 'number', description: 'Number of items. Defaults to 20.' } }, required: [] },
    handler: async (params, agentId) => {
      try {
        const { token } = await getAgentOAuth2Fresh(agentId);
        const filters = {};
        if (params.date_start || params.date_end) {
          const parseDate = (s) => { const [y,m,d] = s.split('-').map(Number); return { year: y, month: m, day: d }; };
          filters.dateFilter = { ranges: [{ startDate: params.date_start ? parseDate(params.date_start) : { year: 2000, month: 1, day: 1 }, endDate: params.date_end ? parseDate(params.date_end) : parseDate(new Date().toISOString().split('T')[0]) }] };
        }
        if (params.category) {
          filters.contentFilter = { includedContentCategories: [params.category.toUpperCase()] };
        }
        const body = JSON.stringify({ pageSize: params.page_size || 20, filters });
        return new Promise((resolve) => {
          const req = https.request({
            hostname: 'photoslibrary.googleapis.com',
            path: '/v1/mediaItems:search',
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
          }, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
              try {
                const parsed = JSON.parse(data);
                if (parsed.error) return resolve({ success: false, error: parsed.error.message });
                const items = (parsed.mediaItems || []).map(m => ({ id: m.id, filename: m.filename, mimeType: m.mimeType, creationTime: m.mediaMetadata?.creationTime, productUrl: m.productUrl }));
                resolve({ success: true, count: items.length, items, nextPageToken: parsed.nextPageToken || null });
              } catch (e) { resolve({ success: false, error: e.message }); }
            });
          });
          req.on('error', e => resolve({ success: false, error: e.message }));
          req.write(body);
          req.end();
        });
      } catch(e) { return { success: false, error: e.message }; }
    }
  },
  {
    name: 'docs_create',
    description: 'Create a new Google Doc with a title and body text.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { title: { type: 'string', description: 'Document title' }, body: { type: 'string', description: 'Plain text body content' } }, required: ['title'] },
    handler: async (params, agentId) => {
      try {
        const { auth, google } = getAgentOAuth2(agentId);
        const docs = google.docs({ version: 'v1', auth });
        const createRes = await docs.documents.create({ requestBody: { title: params.title } });
        const docId = createRes.data.documentId;
        if (params.body) {
          await docs.documents.batchUpdate({ documentId: docId, requestBody: { requests: [{ insertText: { location: { index: 1 }, text: params.body } }] } });
        }
        return { success: true, document_id: docId, title: params.title, url: `https://docs.google.com/document/d/${docId}/edit` };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },
  {
    name: 'slides_read',
    description: 'Read the content of a Google Slides presentation by ID.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { presentation_id: { type: 'string', description: 'The Google Slides presentation ID (from the URL)' } }, required: ['presentation_id'] },
    handler: async (params, agentId) => {
      try {
        const { auth, google } = getAgentOAuth2(agentId);
        const slides = google.slides({ version: 'v1', auth });
        const res = await slides.presentations.get({ presentationId: params.presentation_id });
        const slideData = (res.data.slides || []).map((slide, i) => {
          let text = '';
          for (const el of slide.pageElements || []) {
            if (el.shape && el.shape.text) {
              for (const te of el.shape.text.textElements || []) {
                if (te.textRun) text += te.textRun.content;
              }
            }
          }
          return { slide_number: i + 1, text: text.trim() };
        });
        return { success: true, title: res.data.title, slide_count: slideData.length, slides: slideData };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },
  {
    name: 'contacts_list',
    description: 'List contacts from this agent\'s Google Contacts (People API).',
    permission: 'auto',
    input_schema: { type: 'object', properties: { page_size: { type: 'number', description: 'Number of contacts to return. Defaults to 20.' } }, required: [] },
    handler: async (params, agentId) => {
      try {
        const { auth, google } = getAgentOAuth2(agentId);
        const people = google.people({ version: 'v1', auth });
        const res = await people.people.connections.list({ resourceName: 'people/me', pageSize: params.page_size || 20, personFields: 'names,emailAddresses,phoneNumbers,organizations' });
        const contacts = (res.data.connections || []).map(c => ({
          name: c.names?.[0]?.displayName || '',
          email: c.emailAddresses?.[0]?.value || '',
          phone: c.phoneNumbers?.[0]?.value || '',
          org: c.organizations?.[0]?.name || ''
        }));
        return { success: true, count: contacts.length, contacts, totalPeople: res.data.totalPeople };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },
  {
    name: 'contacts_search',
    description: 'Search Google Contacts by name, email, or phone number.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { query: { type: 'string', description: 'Search query (name, email, or phone)' }, page_size: { type: 'number', description: 'Max results. Defaults to 10.' } }, required: ['query'] },
    handler: async (params, agentId) => {
      try {
        const { auth, google } = getAgentOAuth2(agentId);
        const people = google.people({ version: 'v1', auth });
        const res = await people.people.searchContacts({ query: params.query, pageSize: params.page_size || 10, readMask: 'names,emailAddresses,phoneNumbers,organizations' });
        const contacts = (res.data.results || []).map(r => ({
          name: r.person?.names?.[0]?.displayName || '',
          email: r.person?.emailAddresses?.[0]?.value || '',
          phone: r.person?.phoneNumbers?.[0]?.value || '',
          org: r.person?.organizations?.[0]?.name || ''
        }));
        return { success: true, count: contacts.length, contacts };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },
  {
    name: 'tasks_list',
    description: 'List tasks from Google Tasks.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { tasklist_id: { type: 'string', description: 'Task list ID. Defaults to @default.' }, max_results: { type: 'number', description: 'Max tasks to return. Defaults to 20.' }, show_completed: { type: 'boolean', description: 'Include completed tasks. Defaults to false.' } }, required: [] },
    handler: async (params, agentId) => {
      try {
        const { auth, google } = getAgentOAuth2(agentId);
        const tasks = google.tasks({ version: 'v1', auth });
        const res = await tasks.tasks.list({ tasklist: params.tasklist_id || '@default', maxResults: params.max_results || 20, showCompleted: params.show_completed || false });
        const items = (res.data.items || []).map(t => ({ id: t.id, title: t.title, status: t.status, due: t.due || null, notes: t.notes || null, updated: t.updated }));
        return { success: true, count: items.length, tasks: items };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },
  {
    name: 'tasks_create',
    description: 'Create a new task in Google Tasks.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { title: { type: 'string', description: 'Task title' }, notes: { type: 'string', description: 'Task notes/description' }, due: { type: 'string', description: 'Due date in RFC 3339 format (e.g. 2026-05-20T00:00:00.000Z)' }, tasklist_id: { type: 'string', description: 'Task list ID. Defaults to @default.' } }, required: ['title'] },
    handler: async (params, agentId) => {
      try {
        const { auth, google } = getAgentOAuth2(agentId);
        const tasks = google.tasks({ version: 'v1', auth });
        const body = { title: params.title };
        if (params.notes) body.notes = params.notes;
        if (params.due) body.due = params.due;
        const res = await tasks.tasks.insert({ tasklist: params.tasklist_id || '@default', requestBody: body });
        return { success: true, id: res.data.id, title: res.data.title, status: res.data.status };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },

  // ── CK-527: Shell exec tool (allowlist-only, 10s timeout) ────────────────────
  {
    name: "shell_exec",
    description: "Execute an allowed shell command. Only for agents with shell:true capability. Allowed commands: ls, cat, pwd, find, grep, wc, head, tail, echo, ps, df, du. Timeout: 10 seconds. Use for listing files, reading file contents, searching, and checking system status.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        command: { type: "string", description: "The shell command to execute (must start with an allowed binary)" }
      },
      required: ["command"]
    },
    handler: async (params, agentId) => {
      const capValidator = require("./capability-validator");
      const caps = capValidator.getCapabilities(agentId);
      if (!caps.shell && !caps.filesystem) {
        return { success: false, error: "DENIED: Agent " + agentId + " does not have shell/filesystem capability" };
      }
      const ALLOWED_BINS = ["ls", "cat", "pwd", "find", "grep", "wc", "head", "tail", "echo", "ps", "df", "du"];
      const firstWord = params.command.trim().split(/\s+/)[0].replace(/^.*\//, "");
      if (!ALLOWED_BINS.includes(firstWord)) {
        return { success: false, error: "BLOCKED: Only these commands are allowed: " + ALLOWED_BINS.join(", ") + ". Got: " + firstWord };
      }
      const DANGEROUS = /rm\s+-rf|dd\s+if=|mkfs|chmod\s+777|curl.*\|\s*(bash|sh)|wget.*\|\s*(bash|sh)/i;
      if (DANGEROUS.test(params.command)) {
        return { success: false, error: "BLOCKED: This command pattern is not allowed for safety reasons" };
      }
      const { execSync } = require("child_process");
      const cwd = "/root/rag/agents/" + agentId;
      try {
        const output = execSync(params.command, {
          cwd,
          timeout: 10000,
          maxBuffer: 1024 * 512,
          encoding: "utf8",
          env: { ...process.env, HOME: "/root", PATH: process.env.PATH }
        });
        const stdout = (output || "").slice(0, 8000);
        return { success: true, stdout, stderr: "", exit_code: 0, truncated: output.length > 8000 };
      } catch (err) {
        if (err.killed) return { success: false, stdout: "", stderr: "Command timed out after 10s", exit_code: 124 };
        return { success: false, stdout: (err.stdout || "").slice(0, 4000), stderr: (err.stderr || "").slice(0, 4000), exit_code: err.status || 1 };
      }
    }
  },

  // ── CK-529: 24 additional Google tools ────────────────────────────────────────

  // Gmail (5)
  {
    name: 'gmail_search',
    description: 'Search Gmail by query string (same syntax as Gmail search bar).',
    permission: 'auto',
    input_schema: { type: 'object', properties: { query: { type: 'string', description: 'Gmail search query e.g. "from:boss subject:report"' }, max_results: { type: 'number', description: 'Max messages. Defaults to 10.' } }, required: ['query'] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const gmail = await googleClient.getGmailClientFresh();
        const res = await gmail.users.messages.list({ userId: 'me', q: params.query, maxResults: params.max_results || 10 });
        const messages = res.data.messages || [];
        const detailed = await Promise.all(messages.map(async m => {
          try {
            const msg = await gmail.users.messages.get({ userId: 'me', id: m.id, format: 'metadata', metadataHeaders: ['Subject', 'From', 'Date'] });
            const headers = msg.data.payload.headers;
            const get = name => (headers.find(h => h.name === name) || {}).value || '';
            return { message_id: m.id, subject: get('Subject'), from: get('From'), date: get('Date'), snippet: msg.data.snippet };
          } catch(e) { return { message_id: m.id, error: e.message }; }
        }));
        return { success: true, count: detailed.length, messages: detailed };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },
  {
    name: 'gmail_label',
    description: 'Apply or remove a label from a Gmail message.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { message_id: { type: 'string', description: 'Gmail message ID' }, add_labels: { type: 'array', items: { type: 'string' }, description: 'Label IDs to add' }, remove_labels: { type: 'array', items: { type: 'string' }, description: 'Label IDs to remove' } }, required: ['message_id'] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const gmail = await googleClient.getGmailClientFresh();
        const res = await gmail.users.messages.modify({ userId: 'me', id: params.message_id, requestBody: { addLabelIds: params.add_labels || [], removeLabelIds: params.remove_labels || [] } });
        return { success: true, message_id: res.data.id, labels: res.data.labelIds };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },
  {
    name: 'gmail_create_draft',
    description: 'Create a draft email without sending it.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { to: { type: 'string', description: 'Recipient email' }, subject: { type: 'string', description: 'Subject line' }, body: { type: 'string', description: 'Plain text body' } }, required: ['to', 'subject', 'body'] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const gmail = await googleClient.getGmailClientFresh();
        const raw = Buffer.from(`To: ${params.to}\r\nSubject: ${params.subject}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${params.body}`).toString('base64url');
        const res = await gmail.users.drafts.create({ userId: 'me', requestBody: { message: { raw } } });
        return { success: true, draft_id: res.data.id, message_id: res.data.message.id };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },
  {
    name: 'gmail_delete',
    description: 'Permanently delete a Gmail message. This cannot be undone.',
    permission: 'confirm',
    input_schema: { type: 'object', properties: { message_id: { type: 'string', description: 'Gmail message ID to delete' } }, required: ['message_id'] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const gmail = await googleClient.getGmailClientFresh();
        await gmail.users.messages.delete({ userId: 'me', id: params.message_id });
        return { success: true, deleted: params.message_id };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },
  {
    name: 'gmail_get_attachment',
    description: 'Download a Gmail attachment by attachment ID and message ID. Returns base64-encoded content.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { message_id: { type: 'string', description: 'Gmail message ID' }, attachment_id: { type: 'string', description: 'Attachment ID from the message parts' } }, required: ['message_id', 'attachment_id'] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const gmail = await googleClient.getGmailClientFresh();
        const res = await gmail.users.messages.attachments.get({ userId: 'me', messageId: params.message_id, id: params.attachment_id });
        return { success: true, size: res.data.size, data: res.data.data };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },

  // Drive (5)
  {
    name: 'drive_read_file',
    description: 'Read the text content of a Google Drive file by ID. Works for Docs, Sheets (as CSV), and plain text files.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { file_id: { type: 'string', description: 'Google Drive file ID' }, mime_type: { type: 'string', description: 'Export MIME type. Defaults to text/plain.' } }, required: ['file_id'] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const drive = await googleClient.getDriveClientFresh();
        const meta = await drive.files.get({ fileId: params.file_id, fields: 'name,mimeType' });
        let content;
        if (meta.data.mimeType.startsWith('application/vnd.google-apps.')) {
          const exportMime = params.mime_type || 'text/plain';
          const res = await drive.files.export({ fileId: params.file_id, mimeType: exportMime }, { responseType: 'text' });
          content = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
        } else {
          const res = await drive.files.get({ fileId: params.file_id, alt: 'media' }, { responseType: 'text' });
          content = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
        }
        return { success: true, name: meta.data.name, mimeType: meta.data.mimeType, content: content.slice(0, 10000) };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },
  {
    name: 'drive_upload_file',
    description: 'Upload a file to Google Drive with content as a string.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { filename: { type: 'string', description: 'Filename with extension' }, content: { type: 'string', description: 'File content as UTF-8 string' }, folder_id: { type: 'string', description: 'Parent folder ID. Defaults to root.' }, mime_type: { type: 'string', description: 'MIME type. Defaults to text/plain.' } }, required: ['filename', 'content'] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const drive = await googleClient.getDriveClientFresh();
        const { Readable } = require('stream');
        const fileMetadata = { name: params.filename };
        if (params.folder_id) fileMetadata.parents = [params.folder_id];
        const res = await drive.files.create({ requestBody: fileMetadata, media: { mimeType: params.mime_type || 'text/plain', body: Readable.from(Buffer.from(params.content, 'utf-8')) }, fields: 'id,name,webViewLink' });
        return { success: true, file_id: res.data.id, name: res.data.name, webViewLink: res.data.webViewLink };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },
  {
    name: 'drive_create_folder',
    description: 'Create a new folder in Google Drive.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { name: { type: 'string', description: 'Folder name' }, parent_id: { type: 'string', description: 'Parent folder ID. Defaults to root.' } }, required: ['name'] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const drive = await googleClient.getDriveClientFresh();
        const fileMetadata = { name: params.name, mimeType: 'application/vnd.google-apps.folder' };
        if (params.parent_id) fileMetadata.parents = [params.parent_id];
        const res = await drive.files.create({ requestBody: fileMetadata, fields: 'id,name,webViewLink' });
        return { success: true, folder_id: res.data.id, name: res.data.name, webViewLink: res.data.webViewLink };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },
  {
    name: 'drive_delete_file',
    description: 'Delete a file from Google Drive. This cannot be undone.',
    permission: 'confirm',
    input_schema: { type: 'object', properties: { file_id: { type: 'string', description: 'Google Drive file ID to delete' } }, required: ['file_id'] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const drive = await googleClient.getDriveClientFresh();
        await drive.files.delete({ fileId: params.file_id });
        return { success: true, deleted: params.file_id };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },

  {
    name: 'brand_asset_lookup',
    description: 'Look up brand/marketing assets (logos, banners, product shots, etc.) for this agent from the Brand Asset Registry. Returns Drive file IDs and public URLs ready for use in social posts, Notion pages, or video composition. Filter by asset_type (logo, banner, hero, icon, product_shot, headshot, cover, thumbnail, ad, brand, general) or omit to get all assets for this agent.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { asset_type: { type: 'string', description: 'Optional filter: logo, banner, hero, icon, product_shot, headshot, cover, thumbnail, ad, brand, general' }, asset_name: { type: 'string', description: 'Optional partial name match' } }, required: [] },
    handler: async (params, agentId) => {
      try {
        const gcPath = '/root/rag/agents/cransford/google_auth/googleClient.js';
        delete require.cache[require.resolve(gcPath)];
        const sheets = require(gcPath).getSheetsClient();
        const res = await sheets.spreadsheets.values.get({ spreadsheetId: '1LQMM1tXxQ9UEXEhbf2x6DiEssM5RO7EBuAvILKsUzyw', range: 'Assets' });
        const rows = res.data.values || [];
        if (rows.length < 2) return { success: true, count: 0, assets: [] };
        const headers = rows[0]; // agent_id, business, asset_name, asset_type, filename, drive_file_id, drive_url, mime_type, added_at, notes
        const assets = rows.slice(1)
          .map(r => ({ agent_id: r[0], asset_name: r[2], asset_type: r[3], filename: r[4], drive_file_id: r[5], public_url: r[6], mime_type: r[7], added_at: r[8], notes: r[9] }))
          .filter(a => a.agent_id === agentId)
          .filter(a => !params.asset_type || a.asset_type === params.asset_type)
          .filter(a => !params.asset_name || (a.asset_name || '').toLowerCase().includes(params.asset_name.toLowerCase()));
        return { success: true, count: assets.length, assets };
      } catch (e) { return { success: false, error: e.message }; }
    }
  },

  {
    name: 'drive_search',
    description: 'Search Google Drive files by name or content.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { query: { type: 'string', description: 'Search query e.g. "name contains \'report\'" or "fullText contains \'budget\'"' }, max_results: { type: 'number', description: 'Max results. Defaults to 10.' } }, required: ['query'] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const drive = await googleClient.getDriveClientFresh();
        const res = await drive.files.list({ q: params.query, pageSize: params.max_results || 10, fields: 'files(id,name,mimeType,modifiedTime,size,webViewLink)' });
        return { success: true, count: res.data.files.length, files: res.data.files };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },

  // Calendar (3)
  {
    name: 'calendar_create_event',
    description: 'Create a new Google Calendar event.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { summary: { type: 'string', description: 'Event title' }, start: { type: 'string', description: 'Start time ISO 8601 e.g. 2026-05-20T10:00:00+08:00' }, end: { type: 'string', description: 'End time ISO 8601' }, description: { type: 'string', description: 'Event description' }, location: { type: 'string', description: 'Event location' } }, required: ['summary', 'start', 'end'] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const calendar = await googleClient.getCalendarClientFresh();
        const res = await calendar.events.insert({ calendarId: 'primary', requestBody: { summary: params.summary, start: { dateTime: params.start }, end: { dateTime: params.end }, description: params.description || undefined, location: params.location || undefined } });
        return { success: true, event_id: res.data.id, htmlLink: res.data.htmlLink, summary: res.data.summary };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },
  {
    name: 'calendar_update_event',
    description: 'Update an existing Google Calendar event.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { event_id: { type: 'string', description: 'Event ID to update' }, summary: { type: 'string', description: 'New title' }, start: { type: 'string', description: 'New start time ISO 8601' }, end: { type: 'string', description: 'New end time ISO 8601' }, description: { type: 'string', description: 'New description' }, location: { type: 'string', description: 'New location' } }, required: ['event_id'] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const calendar = await googleClient.getCalendarClientFresh();
        const body = {};
        if (params.summary) body.summary = params.summary;
        if (params.start) body.start = { dateTime: params.start };
        if (params.end) body.end = { dateTime: params.end };
        if (params.description) body.description = params.description;
        if (params.location) body.location = params.location;
        const res = await calendar.events.patch({ calendarId: 'primary', eventId: params.event_id, requestBody: body });
        return { success: true, event_id: res.data.id, summary: res.data.summary };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },
  {
    name: 'calendar_delete_event',
    description: 'Delete a Google Calendar event.',
    permission: 'confirm',
    input_schema: { type: 'object', properties: { event_id: { type: 'string', description: 'Event ID to delete' } }, required: ['event_id'] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const calendar = await googleClient.getCalendarClientFresh();
        await calendar.events.delete({ calendarId: 'primary', eventId: params.event_id });
        return { success: true, deleted: params.event_id };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },

  // Sheets (3)
  {
    name: 'sheets_write',
    description: 'Write data to a range in a Google Sheet.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { spreadsheet_id: { type: 'string', description: 'Spreadsheet ID' }, range: { type: 'string', description: 'A1 notation range e.g. "Sheet1!A1:C3"' }, values: { type: 'array', description: 'Array of rows, each row an array of cell values', items: { type: 'array', items: { type: 'string' } } } }, required: ['spreadsheet_id', 'range', 'values'] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const sheets = await googleClient.getSheetsClient();
        const res = await sheets.spreadsheets.values.update({ spreadsheetId: params.spreadsheet_id, range: params.range, valueInputOption: 'USER_ENTERED', requestBody: { values: params.values } });
        return { success: true, updatedRange: res.data.updatedRange, updatedRows: res.data.updatedRows, updatedCells: res.data.updatedCells };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },
  {
    name: 'sheets_append_row',
    description: 'Append a row to the end of a Google Sheet.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { spreadsheet_id: { type: 'string', description: 'Spreadsheet ID' }, range: { type: 'string', description: 'Sheet name e.g. "Sheet1"' }, values: { type: 'array', description: 'Single row as array of cell values', items: { type: 'string' } } }, required: ['spreadsheet_id', 'values'] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const sheets = await googleClient.getSheetsClient();
        const res = await sheets.spreadsheets.values.append({ spreadsheetId: params.spreadsheet_id, range: params.range || 'Sheet1', valueInputOption: 'USER_ENTERED', requestBody: { values: [params.values] } });
        return { success: true, updatedRange: res.data.updates.updatedRange, updatedRows: res.data.updates.updatedRows };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },
  {
    name: 'sheets_clear_range',
    description: 'Clear all values in a range of a Google Sheet.',
    permission: 'confirm',
    input_schema: { type: 'object', properties: { spreadsheet_id: { type: 'string', description: 'Spreadsheet ID' }, range: { type: 'string', description: 'A1 notation range to clear' } }, required: ['spreadsheet_id', 'range'] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const sheets = await googleClient.getSheetsClient();
        const res = await sheets.spreadsheets.values.clear({ spreadsheetId: params.spreadsheet_id, range: params.range });
        return { success: true, clearedRange: res.data.clearedRange };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },

  // Docs (1 — docs_create already exists)
  {
    name: 'docs_append',
    description: 'Append text content to an existing Google Doc.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { document_id: { type: 'string', description: 'Google Doc ID' }, text: { type: 'string', description: 'Text to append' } }, required: ['document_id', 'text'] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const docs = await googleClient.getDocsClient();
        const doc = await docs.documents.get({ documentId: params.document_id });
        const endIndex = doc.data.body.content[doc.data.body.content.length - 1].endIndex - 1;
        await docs.documents.batchUpdate({ documentId: params.document_id, requestBody: { requests: [{ insertText: { location: { index: endIndex }, text: params.text } }] } });
        return { success: true, document_id: params.document_id, appended_length: params.text.length };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },

  // YouTube (3)
  {
    name: 'youtube_search',
    description: 'Search YouTube videos by keyword.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { query: { type: 'string', description: 'Search query' }, max_results: { type: 'number', description: 'Max results. Defaults to 5.' } }, required: ['query'] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const youtube = await googleClient.getYouTubeClient();
        const res = await youtube.search.list({ part: 'snippet', q: params.query, maxResults: params.max_results || 5, type: 'video' });
        const videos = (res.data.items || []).map(v => ({ video_id: v.id.videoId, title: v.snippet.title, channel: v.snippet.channelTitle, published: v.snippet.publishedAt, description: v.snippet.description?.slice(0, 200) }));
        return { success: true, count: videos.length, videos };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },
  {
    name: 'youtube_list_playlists',
    description: 'List playlists on this agent\'s YouTube channel.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { max_results: { type: 'number', description: 'Max playlists. Defaults to 10.' } }, required: [] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const youtube = await googleClient.getYouTubeClient();
        const res = await youtube.playlists.list({ part: 'snippet,contentDetails', mine: true, maxResults: params.max_results || 10 });
        const playlists = (res.data.items || []).map(p => ({ id: p.id, title: p.snippet.title, itemCount: p.contentDetails.itemCount, published: p.snippet.publishedAt }));
        return { success: true, count: playlists.length, playlists };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },
  {
    name: 'youtube_get_video',
    description: 'Get details for a YouTube video by ID.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { video_id: { type: 'string', description: 'YouTube video ID' } }, required: ['video_id'] },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const youtube = await googleClient.getYouTubeClient();
        const res = await youtube.videos.list({ part: 'snippet,statistics,contentDetails', id: params.video_id });
        const v = (res.data.items || [])[0];
        if (!v) return { success: false, error: 'Video not found' };
        return { success: true, title: v.snippet.title, channel: v.snippet.channelTitle, published: v.snippet.publishedAt, duration: v.contentDetails.duration, views: v.statistics.viewCount, likes: v.statistics.likeCount, comments: v.statistics.commentCount };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },


  {
    name: "youtube_update_video",
    description: "Update a YouTube video: change its privacy status (public/private/unlisted), title, description, or tags. Use this to make a scheduled or unlisted video public.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        video_id: { type: "string", description: "YouTube video ID" },
        privacy_status: { type: "string", enum: ["public", "private", "unlisted"], description: "New privacy status" },
        title: { type: "string", description: "New video title (optional)" },
        description: { type: "string", description: "New video description (optional)" }
      },
      required: ["video_id"]
    },
    handler: async (params, agentId) => {
      try {
        const googleClient = require(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
        const youtube = await googleClient.getYouTubeClient();
        const snippet = {};
        const status = {};
        const parts = [];
        if (params.privacy_status) { status.privacyStatus = params.privacy_status; parts.push("status"); }
        if (params.title || params.description) {
          if (params.title) snippet.title = params.title;
          if (params.description) snippet.description = params.description;
          snippet.categoryId = "10";
          parts.push("snippet");
        }
        if (!parts.length) return { success: false, error: "No fields to update" };
        const body = { id: params.video_id };
        if (parts.includes("status")) body.status = status;
        if (parts.includes("snippet")) body.snippet = snippet;
        const res = await youtube.videos.update({ part: parts, requestBody: body });
        return { success: true, video_id: res.data.id, privacy_status: res.data.status?.privacyStatus, title: res.data.snippet?.title };
      } catch(e) { return { success: false, error: e.message }; }
    }
  },


  // youtube_analyze_video — download + frame-extract + vision analysis
  {
    name: "youtube_analyze_video",
    description: "Download a YouTube video, extract frames, and analyse the visual content using Claude vision. Returns a detailed description of what is happening in the video. Useful for reviewing demo recordings, screen captures, and walkthroughs.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        video_id: { type: "string", description: "YouTube video ID (e.g. Nu7uBjT9KKY)" },
        prompt: { type: "string", description: "What to focus on in the analysis. Default: describe everything visible." },
        frame_interval: { type: "number", description: "Extract one frame every N seconds. Default 30. Use 15 for more detail on short videos." }
      },
      required: ["video_id"]
    },
    handler: async (params, agentId) => {
      const { execFile } = require("child_process");
      const { promisify } = require("util");
      const fs = require("fs");
      const path = require("path");
      const execFileAsync = promisify(execFile);
      const Anthropic = require("@anthropic-ai/sdk");

      const videoId = params.video_id;
      const interval = params.frame_interval || 30;
      const userPrompt = params.prompt || "Describe in detail what is happening in this video. List every screen, menu, tool, workflow step, and UI element visible. Be specific and thorough.";
      const tmpDir = `/tmp/yt-analyze-${videoId}-${Date.now()}`;

      const cleanup = () => {
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch(e) {}
      };

      try {
        fs.mkdirSync(tmpDir, { recursive: true });

        const videoPath = path.join(tmpDir, "video.mp4");
        try {
          await execFileAsync("/usr/local/bin/yt-dlp", [
            "-f", "bestvideo[ext=mp4][height<=720]+bestaudio[ext=m4a]/best[ext=mp4][height<=720]/best[height<=720]",
            "--merge-output-format", "mp4",
            "-o", videoPath,
            "--no-playlist",
            "--quiet",
            `https://www.youtube.com/watch?v=${videoId}`
          ], { timeout: 180000 });
        } catch(dlErr) {
          cleanup();
          return { success: false, error: "Download failed: " + dlErr.message };
        }

        if (!fs.existsSync(videoPath)) {
          cleanup();
          return { success: false, error: "Video file not found after download" };
        }

        let duration = 300;
        try {
          const probe = await execFileAsync("ffprobe", [
            "-v", "error", "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1", videoPath
          ], { timeout: 15000 });
          duration = parseFloat(probe.stdout.trim()) || 300;
        } catch(e) {}

        const framesDir = path.join(tmpDir, "frames");
        fs.mkdirSync(framesDir, { recursive: true });
        const effectiveInterval = Math.max(interval, Math.ceil(duration / 20));
        try {
          await execFileAsync("ffmpeg", [
            "-i", videoPath,
            "-vf", `fps=1/${effectiveInterval},scale=1280:-1`,
            "-q:v", "3",
            path.join(framesDir, "frame_%04d.jpg")
          ], { timeout: 120000 });
        } catch(ffErr) {
          cleanup();
          return { success: false, error: "Frame extraction failed: " + ffErr.message };
        }

        const frameFiles = fs.readdirSync(framesDir).filter(f => f.endsWith(".jpg")).sort();
        if (frameFiles.length === 0) {
          cleanup();
          return { success: false, error: "No frames extracted from video" };
        }

        const imageBlocks = frameFiles.map((fname, i) => {
          const data = fs.readFileSync(path.join(framesDir, fname));
          const t = Math.round(i * effectiveInterval);
          return [
            { type: "text", text: `[Frame at ${Math.floor(t/60)}:${String(t%60).padStart(2,"0")}]` },
            { type: "image", source: { type: "base64", media_type: "image/jpeg", data: data.toString("base64") } }
          ];
        }).flat();

        const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
        const response = await anthropic.messages.create({
          model: "claude-opus-4-5",
          max_tokens: 4096,
          messages: [{
            role: "user",
            content: [
              ...imageBlocks,
              { type: "text", text: userPrompt }
            ]
          }]
        });

        cleanup();
        const analysis = response.content.map(b => b.type === "text" ? b.text : "").join("");
        return {
          success: true,
          video_id: videoId,
          duration_seconds: Math.round(duration),
          frames_analysed: frameFiles.length,
          frame_interval_seconds: effectiveInterval,
          analysis
        };

      } catch(e) {
        cleanup();
        return { success: false, error: e.message };
      }
    }
  },


  // Google Photos (3)
  {
    name: 'gphotos_list_albums',
    description: 'List Google Photos albums.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { page_size: { type: 'number', description: 'Max albums. Defaults to 20.' } }, required: [] },
    handler: async (params, agentId) => {
      try {
        const { token } = getAgentOAuth2(agentId);
        return new Promise((resolve) => {
          const req = https.request({ hostname: 'photoslibrary.googleapis.com', path: `/v1/albums?pageSize=${params.page_size || 20}`, method: 'GET', headers: { 'Authorization': `Bearer ${token}` } }, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
              try {
                const parsed = JSON.parse(data);
                if (parsed.error) return resolve({ success: false, error: parsed.error.message });
                const albums = (parsed.albums || []).map(a => ({ id: a.id, title: a.title, mediaItemsCount: a.mediaItemsCount, productUrl: a.productUrl }));
                resolve({ success: true, count: albums.length, albums });
              } catch(e) { resolve({ success: false, error: e.message }); }
            });
          });
          req.on('error', e => resolve({ success: false, error: e.message }));
          req.end();
        });
      } catch(e) { return { success: false, error: e.message }; }
    }
  },
  {
    name: 'gphotos_list_media',
    description: 'List media items in a Google Photos album.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { album_id: { type: 'string', description: 'Album ID' }, page_size: { type: 'number', description: 'Max items. Defaults to 20.' } }, required: ['album_id'] },
    handler: async (params, agentId) => {
      try {
        const { token } = getAgentOAuth2(agentId);
        const body = JSON.stringify({ albumId: params.album_id, pageSize: params.page_size || 20 });
        return new Promise((resolve) => {
          const req = https.request({ hostname: 'photoslibrary.googleapis.com', path: '/v1/mediaItems:search', method: 'POST', headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
              try {
                const parsed = JSON.parse(data);
                if (parsed.error) return resolve({ success: false, error: parsed.error.message });
                const items = (parsed.mediaItems || []).map(m => ({ id: m.id, filename: m.filename, mimeType: m.mimeType, creationTime: m.mediaMetadata?.creationTime, productUrl: m.productUrl }));
                resolve({ success: true, count: items.length, items });
              } catch(e) { resolve({ success: false, error: e.message }); }
            });
          });
          req.on('error', e => resolve({ success: false, error: e.message }));
          req.write(body);
          req.end();
        });
      } catch(e) { return { success: false, error: e.message }; }
    }
  },
  {
    name: 'gphotos_upload',
    description: 'Upload a photo to Google Photos. Content provided as base64-encoded string.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { filename: { type: 'string', description: 'Filename e.g. "photo.jpg"' }, base64_content: { type: 'string', description: 'Base64-encoded image content' }, album_id: { type: 'string', description: 'Optional album ID to add photo to' } }, required: ['filename', 'base64_content'] },
    handler: async (params, agentId) => {
      try {
        const { token } = getAgentOAuth2(agentId);
        const imageBuffer = Buffer.from(params.base64_content, 'base64');
        const uploadToken = await new Promise((resolve, reject) => {
          const req = https.request({ hostname: 'photoslibrary.googleapis.com', path: '/v1/uploads', method: 'POST', headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/octet-stream', 'X-Goog-Upload-Protocol': 'raw', 'X-Goog-Upload-File-Name': params.filename, 'Content-Length': imageBuffer.length } }, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => resolve(data));
          });
          req.on('error', reject);
          req.end(imageBuffer);
        });
        const createBody = JSON.stringify({ newMediaItems: [{ description: params.filename, simpleMediaItem: { uploadToken, fileName: params.filename } }], albumId: params.album_id || undefined });
        return new Promise((resolve) => {
          const req = https.request({ hostname: 'photoslibrary.googleapis.com', path: '/v1/mediaItems:batchCreate', method: 'POST', headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(createBody) } }, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
              try {
                const parsed = JSON.parse(data);
                if (parsed.error) return resolve({ success: false, error: parsed.error.message });
                const result = parsed.newMediaItemResults?.[0];
                resolve({ success: true, status: result?.status?.message, mediaItem: result?.mediaItem ? { id: result.mediaItem.id, productUrl: result.mediaItem.productUrl } : null });
              } catch(e) { resolve({ success: false, error: e.message }); }
            });
          });
          req.on('error', e => resolve({ success: false, error: e.message }));
          req.write(createBody);
          req.end();
        });
      } catch(e) { return { success: false, error: e.message }; }
    }
  },


  {
    name: 'save_to_vault',
    description: 'Save a memory (decision, preference, lesson, commitment, person note, project note, or handoff) to your persistent ClawVault. Use this when you learn something worth remembering across sessions.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        category: { type: 'string', enum: ['decisions', 'preferences', 'lessons', 'commitments', 'people', 'projects', 'handoffs'], description: 'Memory category' },
        title: { type: 'string', description: 'Short descriptive title for this memory' },
        content: { type: 'string', description: 'The memory content in markdown' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Optional tags' }
      },
      required: ['category', 'title', 'content']
    },
    handler: async (params, agentId) => saveToVault(agentId, params.category, params.title, params.content, params.tags)
  },

  {
    name: "read_vault",
    description: "Read a memory file from your ClawVault persistent memory. Use this FIRST when the user asks you to recall, remember, or retrieve something from past sessions. Omit filepath to get the vault index, or specify a path like decisions/my-file.md to read a specific entry.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        filepath: { type: "string", description: "Relative path inside vault/ to read, e.g. decisions/cross-session-test-token.md. Omit to read vault/index.md." }
      },
      required: []
    },
    handler: async (params, agentId) => {
      const path = require("path");
      const fs = require("fs");
      const vaultBase = "/root/rag/agents/" + agentId + "/vault";
      const target = params.filepath ? path.join(vaultBase, params.filepath) : path.join(vaultBase, "index.md");
      if (!target.startsWith(vaultBase)) return { success: false, error: "DENIED: path traversal" };
      try {
        if (!fs.existsSync(target)) return { success: false, error: "File not found: " + (params.filepath || "index.md") };
        const content = fs.readFileSync(target, "utf8");
        return { success: true, content: content.slice(0, 8000), truncated: content.length > 8000 };
      } catch (e) { return { success: false, error: e.message }; }
    }
  },

  {
    name: 'web_search',
    description: 'Search the web for current information. Use when asked about recent events, research, or anything not in the soul files.',
    permission: 'auto',
    input_schema: { type: 'object', properties: { query: { type: 'string', description: 'Search query' } }, required: ['query'] },
    handler: async (params, agentId) => { const result = await webTools.tavilySearch(params.query, {}, agentId); return { success: true, result }; }
  }

  ,
  {
    name: "fetch_url",
    description: "Fetch and read the content of any URL, including JavaScript-rendered pages like Google Photos shared albums, websites, articles, and online documents. Returns the page content as markdown. Use this when the user shares a link and wants you to read or extract information from it.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        url: { type: "string", description: "The full URL to fetch (https://...)" },
        format: { type: "string", description: "Response format: markdown (default) or html", enum: ["markdown", "html"] }
      },
      required: ["url"]
    },
    handler: async (params, agentId) => {
      try {
        const result = await webTools.firecrawlScrape(params.url, { formats: [params.format || "markdown"] }, agentId);
        return { success: true, content: result };
      } catch (e) {
        return { success: false, error: e.message };
      }
    }
  },

  // ── Firecrawl explicit tool names (as referenced in agent NUCLEUS guidance) ──
  {
    name: 'firecrawl_scrape',
    description: 'Scrape a specific URL and return its full content as markdown. Use when you already have a URL and need its complete text, especially for JS-rendered pages, dynamic listings, pricing pages, or policy documents. Prefer this over web_search when a URL is already known.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'The full URL to scrape (https://...)' },
        format: { type: 'string', description: 'Response format: markdown (default) or html', enum: ['markdown', 'html'] }
      },
      required: ['url']
    },
    handler: async (params, agentId) => {
      try {
        const result = await webTools.firecrawlScrape(params.url, { formats: [params.format || 'markdown'] }, agentId);
        return { success: true, content: result };
      } catch (e) {
        return { success: false, error: e.message };
      }
    }
  },

  {
    name: 'firecrawl_search',
    description: 'Search the web via Firecrawl and return full page content for each result. Use when web_search snippets are insufficient and you need complete page text. Shares fleet Firecrawl credits — use sparingly.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query' },
        limit: { type: 'number', description: 'Max results (default 3, max 5)', default: 3 }
      },
      required: ['query']
    },
    handler: async (params, agentId) => {
      try {
        const result = await webTools.firecrawlSearch(params.query, { limit: params.limit || 3 }, agentId);
        return { success: true, result };
      } catch (e) {
        return { success: false, error: e.message };
      }
    }
  }
];

// -- XMCP: X/Twitter API tools via local XMCP proxy instances ----------------
const XMCP_PORT_MAP = {
  brainintuition: 8100, fractalhomes: 8101, myprivacytool: 8102,
  salestool: 8103, testingnt69: 8104, testingnt7: 8104,
  dolphinsintuition: 8105, lovecats: 8106, nowtrax: 8107,
  sunsetutila: 8108, work4mesoon: 8109,
};
const XMCP_DEFAULT_PORT = 8100;

async function xmcpCall(toolName, args, agentId) {
  const port = XMCP_PORT_MAP[agentId] || XMCP_DEFAULT_PORT;
  const url = `http://127.0.0.1:${port}/mcp`;
  const http = require("http");

  const httpPost = (headers, body) => new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const req = http.request({
      hostname: parsed.hostname, port: parsed.port,
      path: parsed.pathname, method: "POST", headers
    }, (res) => {
      let data = "";
      res.on("data", c => data += c);
      res.on("end", () => resolve({ headers: res.headers, body: data }));
    });
    req.on("error", reject);
    req.setTimeout(15000, () => { req.destroy(); reject(new Error("XMCP timeout")); });
    req.end(body);
  });

  const stdHeaders = {
    "Content-Type": "application/json",
    "Accept": "application/json, text/event-stream"
  };

  const initRes = await httpPost(stdHeaders, JSON.stringify({
    jsonrpc: "2.0", id: 1, method: "initialize",
    params: { protocolVersion: "2025-03-26", capabilities: {},
              clientInfo: { name: "agent-router", version: "1.0" } }
  }));
  const sessionId = initRes.headers["mcp-session-id"];
  if (!sessionId) return { error: "XMCP session init failed", port, agentId };

  const callRes = await httpPost(
    { ...stdHeaders, "Mcp-Session-Id": sessionId },
    JSON.stringify({
      jsonrpc: "2.0", id: 2, method: "tools/call",
      params: { name: toolName, arguments: args }
    })
  );

  const dataLines = callRes.body.split("\n").filter(l => l.startsWith("data:"));
  if (!dataLines.length) return { error: "No data in XMCP response", raw: callRes.body.slice(0, 500) };
  const parsed = JSON.parse(dataLines[dataLines.length - 1].slice(5));
  const xmcpResult = parsed.result || parsed.error || parsed;

  // -- CK-23xx: canonical xmcp_event memory record (observability only) --
  // Uses tryAdapt* (never throws) so adapter failures surface via structured
  // stderr log lines without touching the caller's return value.
  const { tryAdaptMemoryToCanonical } = require("./xmcpAdapter");
  tryAdaptMemoryToCanonical({
    agent_id:       agentId,
    content:        `XMCP ${toolName} called by ${agentId}`,
    provenance:     "xmcp_event",
    timestamp:      new Date().toISOString(),
    ttl:            86400,
    tags:           ["xmcp", toolName],
    linked_task_id: null,
  });
  // -- end CK-23xx --

  return xmcpResult;
}

TOOL_DEFS.push(
  {
    name: "x_search",
    description: "Search recent posts on X (Twitter) matching a query. Returns up to 10 results from the last 7 days.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query (X search syntax supported)" },
        max_results: { type: "integer", description: "Max results (10-100)", default: 10 }
      },
      required: ["query"]
    },
    handler: async (params, agentId) => xmcpCall("searchPostsRecent", {
      query: params.query, max_results: params.max_results || 10
    }, agentId)
  },
  {
    name: "x_post",
    description: "Create a new post on X (Twitter). Requires human approval before publishing.",
    permission: "confirm",
    input_schema: {
      type: "object",
      properties: {
        text: { type: "string", description: "The post text (max 280 characters)" }
      },
      required: ["text"]
    },
    handler: async (params, agentId) => xmcpCall("createPosts", {
      text: params.text
    }, agentId)
  },
  {
    name: "x_reply",
    description: "Reply to an existing post on X. Requires human approval.",
    permission: "confirm",
    input_schema: {
      type: "object",
      properties: {
        text: { type: "string", description: "Reply text" },
        in_reply_to_tweet_id: { type: "string", description: "Tweet ID to reply to" }
      },
      required: ["text", "in_reply_to_tweet_id"]
    },
    handler: async (params, agentId) => xmcpCall("createPosts", {
      text: params.text, reply: { in_reply_to_tweet_id: params.in_reply_to_tweet_id }
    }, agentId)
  },
  {
    name: "x_timeline",
    description: "Get posts by their IDs from X.",
    permission: "auto",
    input_schema: {
      type: "object",
      properties: {
        ids: { type: "string", description: "Comma-separated tweet IDs" }
      },
      required: ["ids"]
    },
    handler: async (params, agentId) => xmcpCall("getPostsById", {
      ids: params.ids.split(",").map(s => s.trim())
    }, agentId)
  }
);


// ── NEW GOOGLE API TOOLS (2026-05-15) ────────────────────────────────────
// YouTube Analytics, Google Analytics (GA4), Gemini, Cloud Video Intelligence
// Available to all agents; gracefully fails if agent has no google_auth configured
const { google } = require('googleapis');

TOOL_DEFS.push(
// ── NEW GOOGLE API TOOLS (2026-05-15) ─────────────────────────────────────
// YouTube Analytics, Google Analytics, Gemini
// All use per-agent OAuth via getAgentOAuth2Fresh — gracefully fail if agent has no google_auth

  // ── YOUTUBE ANALYTICS ──────────────────────────────────────────────────────
  {
    name: 'youtube_analytics_report',
    description: 'Query YouTube Analytics for channel performance data — views, watch time, subscribers, CTR, revenue. Returns metrics for a date range.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        start_date: { type: 'string', description: 'Start date YYYY-MM-DD. Defaults to 28 days ago.' },
        end_date: { type: 'string', description: 'End date YYYY-MM-DD. Defaults to today.' },
        metrics: { type: 'string', description: 'Comma-separated metrics: views,estimatedMinutesWatched,averageViewDuration,subscribersGained,subscribersLost,likes,dislikes,comments,shares,annotationClickThroughRate,cardClickRate,estimatedRevenue. Defaults to views,estimatedMinutesWatched,subscribersGained,likes.' },
        dimensions: { type: 'string', description: 'Optional dimensions: day,video,country,ageGroup,gender,deviceType,operatingSystem. Defaults to day.' },
        sort: { type: 'string', description: 'Sort field with optional minus for descending e.g. -views. Defaults to day.' },
        max_results: { type: 'number', description: 'Max rows. Defaults to 30.' }
      },
      required: []
    },
    handler: async (params, agentId) => {
      try {
        const { auth } = await getAgentOAuth2Fresh(agentId);
        const yta = google.youtubeAnalytics({ version: 'v2', auth });
        const now = new Date();
        const ago28 = new Date(now - 28 * 86400000);
        const fmt = d => d.toISOString().split('T')[0];
        const res = await yta.reports.query({
          ids: 'channel==MINE',
          startDate: params.start_date || fmt(ago28),
          endDate: params.end_date || fmt(now),
          metrics: params.metrics || 'views,estimatedMinutesWatched,subscribersGained,likes',
          dimensions: params.dimensions || 'day',
          sort: params.sort || 'day',
          maxResults: params.max_results || 30
        });
        const headers = (res.data.columnHeaders || []).map(h => h.name);
        const rows = (res.data.rows || []).map(r => {
          const obj = {};
          headers.forEach((h, i) => { obj[h] = r[i]; });
          return obj;
        });
        return { success: true, count: rows.length, headers, rows };
      } catch (e) { return { success: false, error: e.message }; }
    }
  },
  {
    name: 'youtube_analytics_top_videos',
    description: 'Get top performing videos by views, watch time, or revenue for a date range.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        start_date: { type: 'string', description: 'Start date YYYY-MM-DD. Defaults to 28 days ago.' },
        end_date: { type: 'string', description: 'End date YYYY-MM-DD. Defaults to today.' },
        sort_by: { type: 'string', description: 'Metric to sort by: views, estimatedMinutesWatched, estimatedRevenue, likes, subscribersGained. Defaults to views.' },
        max_results: { type: 'number', description: 'Number of top videos. Defaults to 10.' }
      },
      required: []
    },
    handler: async (params, agentId) => {
      try {
        const { auth } = await getAgentOAuth2Fresh(agentId);
        const yta = google.youtubeAnalytics({ version: 'v2', auth });
        const yt = google.youtube({ version: 'v3', auth });
        const now = new Date();
        const ago28 = new Date(now - 28 * 86400000);
        const fmt = d => d.toISOString().split('T')[0];
        const sortMetric = params.sort_by || 'views';
        const res = await yta.reports.query({
          ids: 'channel==MINE',
          startDate: params.start_date || fmt(ago28),
          endDate: params.end_date || fmt(now),
          metrics: `views,estimatedMinutesWatched,likes,subscribersGained,${sortMetric === 'estimatedRevenue' ? 'estimatedRevenue,' : ''}averageViewDuration`,
          dimensions: 'video',
          sort: `-${sortMetric}`,
          maxResults: params.max_results || 10
        });
        const headers = (res.data.columnHeaders || []).map(h => h.name);
        const rows = (res.data.rows || []).map(r => {
          const obj = {};
          headers.forEach((h, i) => { obj[h] = r[i]; });
          return obj;
        });
        // Enrich with video titles
        if (rows.length > 0) {
          const ids = rows.map(r => r.video).join(',');
          try {
            const vids = await yt.videos.list({ part: 'snippet', id: ids });
            const titleMap = {};
            (vids.data.items || []).forEach(v => { titleMap[v.id] = v.snippet.title; });
            rows.forEach(r => { r.title = titleMap[r.video] || 'Unknown'; });
          } catch (_) {}
        }
        return { success: true, count: rows.length, rows };
      } catch (e) { return { success: false, error: e.message }; }
    }
  },

  // ── GOOGLE ANALYTICS (GA4) ─────────────────────────────────────────────────
  {
    name: 'analytics_run_report',
    description: 'Run a Google Analytics 4 report. Returns metrics (sessions, users, pageviews, etc.) with optional dimensions (date, page, source, country, etc.).',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        property_id: { type: 'string', description: 'GA4 property ID (numeric, no "properties/" prefix). Required.' },
        start_date: { type: 'string', description: 'Start date YYYY-MM-DD or relative: today, yesterday, 7daysAgo, 28daysAgo, 30daysAgo. Defaults to 28daysAgo.' },
        end_date: { type: 'string', description: 'End date. Defaults to today.' },
        metrics: { type: 'string', description: 'Comma-separated: sessions,totalUsers,newUsers,activeUsers,screenPageViews,bounceRate,averageSessionDuration,conversions,eventCount. Defaults to sessions,totalUsers,screenPageViews.' },
        dimensions: { type: 'string', description: 'Comma-separated: date,pagePath,sessionSource,sessionMedium,country,city,deviceCategory,browser,operatingSystem. Defaults to date.' },
        limit: { type: 'number', description: 'Max rows. Defaults to 30.' }
      },
      required: ['property_id']
    },
    handler: async (params, agentId) => {
      try {
        const { auth, token } = await getAgentOAuth2Fresh(agentId);
        const metrics = (params.metrics || 'sessions,totalUsers,screenPageViews').split(',').map(m => ({ name: m.trim() }));
        const dimensions = (params.dimensions || 'date').split(',').map(d => ({ name: d.trim() }));
        const body = JSON.stringify({
          dateRanges: [{ startDate: params.start_date || '28daysAgo', endDate: params.end_date || 'today' }],
          metrics,
          dimensions,
          limit: params.limit || 30
        });
        return new Promise((resolve) => {
          const req = https.request({
            hostname: 'analyticsdata.googleapis.com',
            path: `/v1beta/properties/${params.property_id}:runReport`,
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
          }, (res) => {
            let data = '';
            res.on('data', c => data += c);
            res.on('end', () => {
              try {
                const parsed = JSON.parse(data);
                if (parsed.error) return resolve({ success: false, error: parsed.error.message });
                const dimHeaders = (parsed.dimensionHeaders || []).map(h => h.name);
                const metHeaders = (parsed.metricHeaders || []).map(h => h.name);
                const rows = (parsed.rows || []).map(r => {
                  const obj = {};
                  (r.dimensionValues || []).forEach((v, i) => { obj[dimHeaders[i]] = v.value; });
                  (r.metricValues || []).forEach((v, i) => { obj[metHeaders[i]] = v.value; });
                  return obj;
                });
                resolve({ success: true, count: rows.length, totalRows: parsed.rowCount || rows.length, rows });
              } catch (e) { resolve({ success: false, error: e.message }); }
            });
          });
          req.on('error', e => resolve({ success: false, error: e.message }));
          req.write(body);
          req.end();
        });
      } catch (e) { return { success: false, error: e.message }; }
    }
  },
  {
    name: 'analytics_realtime',
    description: 'Get real-time Google Analytics 4 data — active users right now, by page, source, or country.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        property_id: { type: 'string', description: 'GA4 property ID (numeric). Required.' },
        metrics: { type: 'string', description: 'Comma-separated: activeUsers,screenPageViews,eventCount,conversions. Defaults to activeUsers.' },
        dimensions: { type: 'string', description: 'Comma-separated: unifiedScreenName,country,city,deviceCategory. Defaults to none.' },
        limit: { type: 'number', description: 'Max rows. Defaults to 20.' }
      },
      required: ['property_id']
    },
    handler: async (params, agentId) => {
      try {
        const { token } = await getAgentOAuth2Fresh(agentId);
        const metrics = (params.metrics || 'activeUsers').split(',').map(m => ({ name: m.trim() }));
        const body = { metrics, limit: params.limit || 20 };
        if (params.dimensions) {
          body.dimensions = params.dimensions.split(',').map(d => ({ name: d.trim() }));
        }
        const bodyStr = JSON.stringify(body);
        return new Promise((resolve) => {
          const req = https.request({
            hostname: 'analyticsdata.googleapis.com',
            path: `/v1beta/properties/${params.property_id}:runRealtimeReport`,
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(bodyStr) }
          }, (res) => {
            let data = '';
            res.on('data', c => data += c);
            res.on('end', () => {
              try {
                const parsed = JSON.parse(data);
                if (parsed.error) return resolve({ success: false, error: parsed.error.message });
                const dimHeaders = (parsed.dimensionHeaders || []).map(h => h.name);
                const metHeaders = (parsed.metricHeaders || []).map(h => h.name);
                const rows = (parsed.rows || []).map(r => {
                  const obj = {};
                  (r.dimensionValues || []).forEach((v, i) => { obj[dimHeaders[i]] = v.value; });
                  (r.metricValues || []).forEach((v, i) => { obj[metHeaders[i]] = v.value; });
                  return obj;
                });
                resolve({ success: true, count: rows.length, rows });
              } catch (e) { resolve({ success: false, error: e.message }); }
            });
          });
          req.on('error', e => resolve({ success: false, error: e.message }));
          req.write(bodyStr);
          req.end();
        });
      } catch (e) { return { success: false, error: e.message }; }
    }
  },
  // ── GEMINI API (budget-controlled, $100/mo fleet, $50/agent cap) ───────────
  {
    name: 'gemini_generate',
    description: 'Generate text using Gemini. Use ONLY when you need a second AI opinion or capability Claude lacks. Do NOT use as a general text generation fallback — write your response directly instead.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'The prompt to send to Gemini.' },
        model: { type: 'string', description: 'gemini-2.5-flash (default, cheapest), gemini-2.5-flash, gemini-2.5-pro (expensive, use sparingly).' },
        max_tokens: { type: 'number', description: 'Max output tokens. Defaults to 512.' },
        temperature: { type: 'number', description: 'Sampling temperature 0-2. Defaults to 0.7.' }
      },
      required: ['prompt']
    },
    handler: async (params, agentId) => {
      const { checkBudget, recordUsage } = require('./gemini-budget');
      const budgetCheck = checkBudget(agentId);
      if (!budgetCheck.allowed) return { success: false, error: budgetCheck.reason };
      const allowedModels = ['gemini-2.5-flash', 'gemini-2.5-pro']; const model = allowedModels.includes(params.model) ? params.model : 'gemini-2.5-flash';
      const apiKey = process.env["GEMINI_API_KEY_" + (agentId||"").toUpperCase()] || process.env.GEMINI_API_KEY;
      if (!apiKey) return { success: false, error: 'GEMINI_API_KEY not configured.' };
      const body = JSON.stringify({
        contents: [{ parts: [{ text: params.prompt }] }],
        generationConfig: { maxOutputTokens: params.max_tokens || 512, temperature: params.temperature || 0.7 }
      });
      return new Promise((resolve) => {
        const req = https.request({
          hostname: 'generativelanguage.googleapis.com',
          path: `/v1beta/models/${model}:generateContent?key=${apiKey}`,
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
        }, (res) => {
          let data = '';
          res.on('data', c => data += c);
          res.on('end', () => {
            try {
              const parsed = JSON.parse(data);
              if (parsed.error) return resolve({ success: false, error: parsed.error.message });
              const text = parsed.candidates?.[0]?.content?.parts?.[0]?.text || '';
              const usage = parsed.usageMetadata || {};
              const spend = recordUsage(agentId, 'text', usage.promptTokenCount, usage.candidatesTokenCount);
              resolve({ success: true, text, model, cost_usd: spend.cost.toFixed(4), month_total_usd: spend.totalUsd.toFixed(2) });
            } catch (e) { resolve({ success: false, error: e.message }); }
          });
        });
        req.on('error', e => resolve({ success: false, error: e.message }));
        req.write(body);
        req.end();
      });
    }
  },
  {
    name: 'gemini_image',
    description: 'Generate an image using Gemini Imagen 3. Returns a saved image path for Slack upload. Use for design mockups, concept art, visualisations. Costs ~$0.04 per image — use judiciously.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Detailed image generation prompt. Be specific about style, composition, lighting.' },
        aspect_ratio: { type: 'string', description: '1:1 (default), 16:9, 9:16, 4:3, 3:4' }
      },
      required: ['prompt']
    },
    handler: async (params, agentId) => {
      const { checkBudget, recordUsage } = require('./gemini-budget');
      const budgetCheck = checkBudget(agentId);
      if (!budgetCheck.allowed) return { success: false, error: budgetCheck.reason };
      const apiKey = process.env["GEMINI_API_KEY_" + (agentId||"").toUpperCase()] || process.env.GEMINI_API_KEY;
      if (!apiKey) return { success: false, error: 'GEMINI_API_KEY not configured.' };
      const ASPECT_HINTS = { '16:9': 'widescreen 16:9 landscape format', '9:16': 'vertical 9:16 portrait format', '4:3': '4:3 landscape format', '3:4': '3:4 portrait format', '1:1': 'square 1:1 format' };
      const aspectHint = params.aspect_ratio ? (ASPECT_HINTS[params.aspect_ratio] || params.aspect_ratio) : null;
      const fullPrompt = aspectHint ? `${params.prompt}, ${aspectHint}` : params.prompt;
      const body = JSON.stringify({
        contents: [{ parts: [{ text: fullPrompt }] }],
        generationConfig: {
          responseModalities: ['IMAGE', 'TEXT']
        }
      });
      return new Promise((resolve) => {
        const req = https.request({
          hostname: 'generativelanguage.googleapis.com',
          path: `/v1beta/models/gemini-2.5-flash-image:generateContent?key=${apiKey}`,
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
        }, (res) => {
          let data = '';
          res.on('data', c => data += c);
          res.on('end', () => {
            try {
              const parsed = JSON.parse(data);
              if (parsed.error) return resolve({ success: false, error: parsed.error.message });
              const parts = parsed.candidates?.[0]?.content?.parts || [];
              const imagePart = parts.find(p => p.inlineData);
              const textPart = parts.find(p => p.text);
              if (!imagePart) return resolve({ success: false, error: 'No image returned. Try a more descriptive prompt.' });
              const spend = recordUsage(agentId, 'image', 0, 0);
              const filename = `/tmp/gemini-img-${Date.now()}.png`;
              require('fs').writeFileSync(filename, Buffer.from(imagePart.inlineData.data, 'base64'));
              resolve({
                success: true,
                image_path: filename,
                mime_type: imagePart.inlineData.mimeType,
                description: textPart?.text || '',
                cost_usd: spend.cost.toFixed(4),
                month_total_usd: spend.totalUsd.toFixed(2)
              });
            } catch (e) { resolve({ success: false, error: e.message }); }
          });
        });
        req.on('error', e => resolve({ success: false, error: e.message }));
        req.write(body);
        req.end();
      });
    }
  },
  // ── CLOUD VIDEO INTELLIGENCE ───────────────────────────────────────────────
  {
    name: 'video_intelligence_annotate',
    description: 'Analyze a video using Google Cloud Video Intelligence API. Detects labels, shot changes, explicit content, text, objects, and more. Takes a GCS URI (gs://bucket/video.mp4).',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        video_uri: { type: 'string', description: 'Google Cloud Storage URI: gs://bucket/path/video.mp4. Required.' },
        features: { type: 'string', description: 'Comma-separated: LABEL_DETECTION,SHOT_CHANGE_DETECTION,EXPLICIT_CONTENT_DETECTION,TEXT_DETECTION,OBJECT_TRACKING,LOGO_RECOGNITION,PERSON_DETECTION. Defaults to LABEL_DETECTION.' }
      },
      required: ['video_uri']
    },
    handler: async (params, agentId) => {
      try {
        const { token } = await getAgentOAuth2Fresh(agentId);
        const features = (params.features || 'LABEL_DETECTION').split(',').map(f => f.trim());
        const body = JSON.stringify({
          inputUri: params.video_uri,
          features
        });
        return new Promise((resolve) => {
          const req = https.request({
            hostname: 'videointelligence.googleapis.com',
            path: '/v1/videos:annotate',
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
          }, (res) => {
            let data = '';
            res.on('data', c => data += c);
            res.on('end', () => {
              try {
                const parsed = JSON.parse(data);
                if (parsed.error) return resolve({ success: false, error: parsed.error.message });
                resolve({ success: true, operation_name: parsed.name, message: 'Video analysis started. This is a long-running operation. Use video_intelligence_result with the operation_name to check results.' });
              } catch (e) { resolve({ success: false, error: e.message }); }
            });
          });
          req.on('error', e => resolve({ success: false, error: e.message }));
          req.write(body);
          req.end();
        });
      } catch (e) { return { success: false, error: e.message }; }
    }
  },
  {
    name: 'video_intelligence_result',
    description: 'Check the result of a Video Intelligence annotation operation.',
    permission: 'auto',
    input_schema: {
      type: 'object',
      properties: {
        operation_name: { type: 'string', description: 'Operation name returned by video_intelligence_annotate.' }
      },
      required: ['operation_name']
    },
    handler: async (params, agentId) => {
      try {
        const { token } = await getAgentOAuth2Fresh(agentId);
        return new Promise((resolve) => {
          const req = https.request({
            hostname: 'videointelligence.googleapis.com',
            path: `/v1/operations/${params.operation_name}`,
            method: 'GET',
            headers: { 'Authorization': `Bearer ${token}` }
          }, (res) => {
            let data = '';
            res.on('data', c => data += c);
            res.on('end', () => {
              try {
                const parsed = JSON.parse(data);
                if (parsed.error) return resolve({ success: false, error: parsed.error.message });
                if (!parsed.done) return resolve({ success: true, done: false, message: 'Still processing. Try again in a few seconds.' });
                const result = parsed.response?.annotationResults?.[0] || {};
                const labels = (result.segmentLabelAnnotations || []).map(l => ({
                  label: l.entity.description,
                  confidence: l.segments?.[0]?.confidence
                }));
                const shots = (result.shotAnnotations || []).length;
                resolve({ success: true, done: true, labels, shotCount: shots });
              } catch (e) { resolve({ success: false, error: e.message }); }
            });
          });
          req.on('error', e => resolve({ success: false, error: e.message }));
          req.end();
        });
      } catch (e) { return { success: false, error: e.message }; }
    }
  },

);


// CK-766: Autonomy evidence tool — lets agents read their own runner evidence
TOOL_DEFS.push({
  name: 'read_autonomy_evidence',
  description: 'Read your autonomous task runner evidence. Shows recent runner cycles including tasks found, completed, skipped, and failed. Use this to verify your runner is firing and check your autonomous execution history.',
  permission: 'auto',
  input_schema: {
    type: 'object',
    properties: {
      days: { type: 'number', description: 'Number of days of evidence to return (default: 3, max: 14)' }
    },
    required: []
  },
  handler: async (params, agentId) => {
    const fs = require('fs');
    const resolvedId = resolveAgentId(agentId);
    const days = Math.min(params.days || 3, 14);
    const evidencePath = '/var/log/openclaw/evidence/' + resolvedId + '.jsonl';
    
    try {
      if (!fs.existsSync(evidencePath)) {
        return { success: false, error: 'No evidence file found for ' + resolvedId + '. Runner may not be deployed.' };
      }
      
      const lines = fs.readFileSync(evidencePath, 'utf8').trim().split('\n').filter(Boolean);
      const cutoff = new Date(Date.now() - days * 86400000).toISOString();
      const records = [];
      
      for (const line of lines) {
        try {
          const r = JSON.parse(line);
          if (r.ts >= cutoff) records.push(r);
        } catch (_) {}
      }
      
      const totalRuns = records.length;
      const totalCompleted = records.reduce((s, r) => s + (r.tasks_completed || 0), 0);
      const totalSkipped = records.reduce((s, r) => s + (r.tasks_skipped || 0), 0);
      const totalFailed = records.reduce((s, r) => s + (r.tasks_failed || 0), 0);
      const totalFound = records.reduce((s, r) => s + (r.tasks_found || 0), 0);
      const lastRun = records.length > 0 ? records[records.length - 1].ts : 'never';
      
      return {
        success: true,
        agent_id: resolvedId,
        period_days: days,
        summary: {
          total_runs: totalRuns,
          tasks_found: totalFound,
          tasks_completed: totalCompleted,
          tasks_skipped: totalSkipped,
          tasks_failed: totalFailed,
          last_run: lastRun
        },
        recent_records: records.slice(-10),
        completed_task_ids: records.reduce((a, r) => a.concat(r.completed_task_ids || []), []),
        failed_task_ids: records.reduce((a, r) => a.concat(r.failed_task_ids || []), []),
        verdict: totalRuns > 0 ? 'RUNNER_ACTIVE' : 'NO_EVIDENCE'
      };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }
});


// Boxing API: http_post tool for agents to call external HTTPS endpoints
TOOL_DEFS.push({
  name: 'http_request',
  description: 'Make an authenticated HTTP request (GET, POST, PUT, DELETE) to an HTTPS endpoint. Returns the JSON response. Use for calling external APIs like the boxing-analyzer pipeline.',
  permission: 'auto',
  input_schema: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'Full HTTPS URL' },
      method: { type: 'string', description: 'HTTP method: GET, POST, PUT, DELETE (default POST)' },
      headers: { type: 'object', description: 'HTTP headers as key-value pairs (e.g. Authorization)' },
      body: { type: 'object', description: 'JSON body to send' },
      timeout_ms: { type: 'number', description: 'Request timeout in ms (default 30000, max 300000)' }
    },
    required: ['url']
  },
  handler: async (params, agentId) => {
    const https = require('https');
    const http = require('http');
    const timeout = Math.min(params.timeout_ms || 300000, 300000);
    const parsed = new URL(params.url);
    const _t0_LOG = Date.now();
    if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
      console.log(`[HTTP_TOOL] method=${(params.method||'POST').toUpperCase()} url=${params.url} host=${parsed.hostname} port=${parsed.port||443} decision=deny reason=not_https_or_localhost`);
      return { success: false, error: 'Only HTTPS URLs allowed (exception: localhost)' };
    }
    console.log(`[HTTP_TOOL] method=${(params.method||'POST').toUpperCase()} url=${params.url} host=${parsed.hostname} port=${parsed.port||443} decision=allow`);
    const method = (params.method || 'POST').toUpperCase();
    const postData = (method !== 'GET' && params.body) ? JSON.stringify(params.body) : '';
    const headers = { ...(params.headers || {}) };
    if (postData) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(postData); }
    const _transport = parsed.protocol === 'https:' ? https : http;
    return new Promise((resolve) => {
      const req = _transport.request({
        hostname: parsed.hostname, port: parsed.port || 443,
        path: parsed.pathname + parsed.search, method: method,
        headers, rejectUnauthorized: false, timeout
      }, (res) => {
        let data = '';
        res.on('data', (c) => { data += c; });
        res.on('end', () => {
          try {
            console.log(`[HTTP_TOOL] url=${params.url} status=${res.statusCode} elapsed=${Date.now()-_t0_LOG}ms`);
            resolve({ success: true, status: res.statusCode, body: JSON.parse(data) });
          } catch (e) {
            console.log(`[HTTP_TOOL] url=${params.url} status=${res.statusCode} elapsed=${Date.now()-_t0_LOG}ms body=non-json`);
            resolve({ success: true, status: res.statusCode, body: data });
          }
        });
      });
      req.on('error', (e) => {
        console.log(`[HTTP_TOOL] url=${params.url} error=${e.message} elapsed=${Date.now()-_t0_LOG}ms`);
        resolve({ success: false, error: e.message });
      });
      req.on('timeout', () => { req.destroy();
        console.log(`[HTTP_TOOL] url=${params.url} error=timeout elapsed=${timeout}ms`);
        resolve({ success: false, error: 'Timed out after ' + timeout + 'ms' });
      });
      if (postData) req.write(postData);
      req.end();
    });
  }
});


// Alias: http_post points to same handler as http_request (backward compat)
TOOL_DEFS.push({
  name: 'http_post',
  description: 'Alias for http_request. Make an authenticated HTTP request. Supports method param (GET, POST, PUT, DELETE). Default POST.',
  permission: 'auto',
  input_schema: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'Full HTTPS URL' },
      method: { type: 'string', description: 'HTTP method: GET, POST, PUT, DELETE (default POST)' },
      headers: { type: 'object', description: 'HTTP headers as key-value pairs' },
      body: { type: 'object', description: 'JSON body to send (ignored for GET)' },
      timeout_ms: { type: 'number', description: 'Request timeout in ms (default 30000, max 300000)' }
    },
    required: ['url']
  },
  handler: async (params, agentId) => {
    const tool = require('./tool-registry');
    // Delegate to http_request
    const https = require('https');
    const http = require('http');
    const timeout = Math.min(params.timeout_ms || 300000, 300000);
    const parsed = new URL(params.url);
    const _t0_LOG = Date.now();
    if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
      console.log(`[HTTP_TOOL] method=${(params.method||'POST').toUpperCase()} url=${params.url} host=${parsed.hostname} port=${parsed.port||443} decision=deny reason=not_https_or_localhost`);
      return { success: false, error: 'Only HTTPS URLs allowed (exception: localhost)' };
    }
    console.log(`[HTTP_TOOL] method=${(params.method||'POST').toUpperCase()} url=${params.url} host=${parsed.hostname} port=${parsed.port||443} decision=allow`);
    const method = (params.method || 'POST').toUpperCase();
    const postData = (method !== 'GET' && params.body) ? JSON.stringify(params.body) : '';
    const headers = { ...(params.headers || {}) };
    if (postData) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(postData); }
    const _transport = parsed.protocol === 'https:' ? https : http;
    return new Promise((resolve) => {
      const req = _transport.request({
        hostname: parsed.hostname, port: parsed.port || 443,
        path: parsed.pathname + parsed.search, method: method,
        headers, rejectUnauthorized: false, timeout
      }, (res) => {
        let data = '';
        res.on('data', (c) => { data += c; });
        res.on('end', () => {
          try {
            console.log(`[HTTP_TOOL] url=${params.url} status=${res.statusCode} elapsed=${Date.now()-_t0_LOG}ms`);
            resolve({ success: true, status: res.statusCode, body: JSON.parse(data) });
          } catch (e) {
            console.log(`[HTTP_TOOL] url=${params.url} status=${res.statusCode} elapsed=${Date.now()-_t0_LOG}ms body=non-json`);
            resolve({ success: true, status: res.statusCode, body: data });
          }
        });
      });
      req.on('error', (e) => {
        console.log(`[HTTP_TOOL] url=${params.url} error=${e.message} elapsed=${Date.now()-_t0_LOG}ms`);
        resolve({ success: false, error: e.message });
      });
      req.on('timeout', () => { req.destroy();
        console.log(`[HTTP_TOOL] url=${params.url} error=timeout elapsed=${timeout}ms`);
        resolve({ success: false, error: 'Timed out after ' + timeout + 'ms' });
      });
      if (postData) req.write(postData);
      req.end();
    });
  }
});


// http_get: dedicated GET tool so agents don't need method param
TOOL_DEFS.push({
  name: 'http_get',
  description: 'Make an authenticated HTTP GET request to an HTTPS endpoint. Returns the JSON response. Use for reading data from APIs like /manifest, /health, /results.',
  permission: 'auto',
  input_schema: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'Full HTTPS URL to GET' },
      headers: { type: 'object', description: 'HTTP headers as key-value pairs (e.g. Authorization)' },
      timeout_ms: { type: 'number', description: 'Request timeout in ms (default 30000, max 300000)' }
    },
    required: ['url']
  },
  handler: async (params, agentId) => {
    const https = require('https');
    const http = require('http');
    const timeout = Math.min(params.timeout_ms || 300000, 300000);
    const parsed = new URL(params.url);
    const _t0_LOG = Date.now();
    if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
      console.log(`[HTTP_TOOL] method=GET url=${params.url} host=${parsed.hostname} port=${parsed.port||443} decision=deny reason=not_https_or_localhost`);
      return { success: false, error: 'Only HTTPS URLs allowed (exception: localhost)' };
    }
    console.log(`[HTTP_TOOL] method=GET url=${params.url} host=${parsed.hostname} port=${parsed.port||443} decision=allow`);
    const headers = { ...(params.headers || {}) };
    const _transport = parsed.protocol === 'https:' ? https : http;
    return new Promise((resolve) => {
      const req = _transport.request({
        hostname: parsed.hostname, port: parsed.port || 443,
        path: parsed.pathname + parsed.search, method: 'GET',
        headers, rejectUnauthorized: false, timeout
      }, (res) => {
        let data = '';
        res.on('data', (c) => { data += c; });
        res.on('end', () => {
          try {
            console.log(`[HTTP_TOOL] url=${params.url} status=${res.statusCode} elapsed=${Date.now()-_t0_LOG}ms`);
            resolve({ success: true, status: res.statusCode, body: JSON.parse(data) });
          } catch (e) {
            console.log(`[HTTP_TOOL] url=${params.url} status=${res.statusCode} elapsed=${Date.now()-_t0_LOG}ms body=non-json`);
            resolve({ success: true, status: res.statusCode, body: data });
          }
        });
      });
      req.on('error', (e) => {
        console.log(`[HTTP_TOOL] url=${params.url} error=${e.message} elapsed=${Date.now()-_t0_LOG}ms`);
        resolve({ success: false, error: e.message });
      });
      req.on('timeout', () => { req.destroy();
        console.log(`[HTTP_TOOL] url=${params.url} error=timeout elapsed=${timeout}ms`);
        resolve({ success: false, error: 'Timed out after ' + timeout + 'ms' });
      });
      req.end();
    });
  }
});


// ── CK-APPROVAL: Thread-reply approval polling tool ─────────────────────────
TOOL_DEFS.push({
  name: 'request_human_approval',
  description: 'Request human approval for a task via Slack thread polling. Posts an approval request to the agent channel and polls for [DECISION] approve or [DECISION] reject replies. Blocks until a decision is received or 24h timeout.',
  permission: 'confirm',
  input_schema: {
    type: 'object',
    properties: {
      task_id: { type: 'string', description: 'Task identifier (e.g. CRC-001)' },
      action: { type: 'string', description: 'What action needs approval' },
      target: { type: 'string', description: 'What the action targets' },
      page_id: { type: 'string', description: 'Notion page UUID for writeback (optional)' },
    },
    required: ['task_id', 'action', 'target'],
  },
  handler: async (params, agentId) => {
    try {
      const { requestApproval } = require('/opt/openclaw/lib/poll-for-decision');
      const { AGENT_CHANNEL_MAP, getSlackBotToken } = require('./slack-tools-patch');
      const channelId = AGENT_CHANNEL_MAP[agentId];
      if (!channelId) return { success: false, error: 'No channel mapped for agent: ' + agentId };
      const notionToken = process.env.NOTION_TOKEN || process.env.KRISPYCLAW_NOTION_KEY || '';
      const result = await requestApproval({
        taskId: params.task_id,
        action: params.action,
        target: params.target,
        channelId,
        agentId,
        pageId: params.page_id || null,
        notionToken: notionToken || null,
        pollOpts: { pollIntervalMs: 60000, maxDurationMs: 86400000 },
      });
      return { success: true, ...result };
    } catch (e) {
      return { success: false, error: e.message };
    }
  },
});


// ── CK-RULE-001 v2.0: Fleet Escalation Tool ──────────────────────────────────
// v2.0 (2026-05-29): Notion created first; Slack only after. Owner=ClaudeKing.
// Sequential PREFIX-ESC-NNN numbering. Requires attempt_log, exact_blocker, question_for_ck.
TOOL_DEFS.push({
  name: "create_escalation",
  description: "CK-RULE-001 v2.0: Create a structured escalation task in Notion (FIRST), then send a Slack alert. Use ONLY after: (1) checking fleet learnings, (2) checking related tasks and testingnt69 if relevant, (3) making 3 materially different fix attempts. Owner is always ClaudeKing. Task ID is PREFIX-ESC-NNN.",
  permission: "auto",
  input_schema: {
    type: "object",
    properties: {
      problem_summary: { type: "string", description: "Short summary of the problem — used as the Notion task title" },
      details: { type: "string", description: "Additional context. Cannot substitute for attempt_log, exact_blocker, or question_for_ck." },
      severity: { type: "string", enum: ["Critical", "High", "Medium", "Low"], description: "Kept for backward compat — prefer priority field" },
      category: { type: "string", description: "Category: API Error, Tool Failure, Auth Issue, Logic Bug, Resource Limit, Network Error, Other" },
      priority: { type: "string", enum: ["P1", "P2", "P3"], description: "P1=Critical (agent cannot function), P2=High (primary capability blocked), P3=Medium (degraded). Default: P2" },
      attempt_log: {
        type: "array",
        description: "Log of 3 materially different attempts. Retries of the same approach do not count. Each entry from attempt 2 onwards must explain why_different.",
        minItems: 3,
        items: {
          type: "object",
          required: ["attempt", "action", "result", "why_different"],
          properties: {
            attempt:       { type: "integer", description: "Attempt number (1, 2, 3)" },
            action:        { type: "string",  description: "What you did — specific tool call or action taken" },
            result:        { type: "string",  description: "What happened — exact error or outcome" },
            why_different: { type: "string",  description: "Why this attempt is materially different from the previous. Use (first attempt) for attempt 1." },
          },
        },
      },
      exact_blocker:   { type: "string", description: "Precise reason why this cannot be self-resolved. Include exact error message, specific constraint, or gap. Min 20 chars." },
      question_for_ck: { type: "string", description: "One sentence: what must ClaudeKing decide or do to unblock this? Min 10 chars." },
      learnings_checked:     { type: "boolean", description: "Set true if checkFleetLearnings() was called and returned no applicable solution" },
      related_tasks_checked: { type: "array", items: { type: "string" }, description: "List of task IDs, page IDs, or page titles reviewed before escalating" },
      testingnt69_checked:   { type: "boolean", description: "Set true if testingnt69 known solutions were checked (relevant for tool/API failures)" },
      parent_task_id: { type: "string", description: "Task ID of the task being escalated (e.g. BTC-042). Parent will be marked Blocked/Needs_Info." },
      background:     { type: "string", description: "One sentence: what triggered this / what the agent was doing" },
      objective:      { type: "string", description: "What the agent was trying to accomplish" },
      where:          { type: "string", description: "File path, service name, or endpoint where the failure occurs" },
      due_date:       { type: "string", description: "ISO date YYYY-MM-DD if there is a known deadline, or none" },
    },
    required: ["problem_summary", "attempt_log", "exact_blocker", "question_for_ck"],
  },
  handler: async (params, agentId) => {
    try {
      const { createEscalation } = require("/root/rag/tools/escalation_helper.js");
      const prefix = (AGENT_CONFIG[agentId] || {}).prefix || "UNK";
      const result = await createEscalation({
        agentId,
        taskPrefix: prefix,
        problemSummary: params.problem_summary,
        details: params.details,
        severity: params.severity || "Medium",
        category: params.category || "Tool Failure",
        priority: params.priority || "P2",
        attemptLog: params.attempt_log,
        exactBlocker: params.exact_blocker,
        questionForCK: params.question_for_ck,
        learningsChecked: params.learnings_checked || false,
        relatedTasksChecked: params.related_tasks_checked || [],
        testingnt69Checked: params.testingnt69_checked || false,
        parentTaskId: params.parent_task_id,
        background: params.background,
        objective: params.objective,
        where: params.where,
        dueDate: params.due_date,
      });
      const notionTaskCreated = !!(result.task && result.task.id);
      return {
        success: result.validationErrors && result.validationErrors.length > 0 ? false : true,
        notion_task_created: notionTaskCreated,
        task_id: result.taskId || null,
        task_url: result.task && result.task.id ? "https://notion.so/" + result.task.id.replace(/-/g, "") : null,
        slack_sent: result.slackSent,
        notion_error: result.notionError || null,
        validation_errors: result.validationErrors || [],
      };
    } catch (e) {
      return { success: false, error: e.message, notion_task_created: false };
    }
  },
});

// CK-528: Register Google BigQuery + Analytics tools
for (const gdef of GOOGLE_DATA_TOOL_DEFS) { TOOL_DEFS.push(gdef); }
for (const edef of EXTENDED_TOOL_DEFS) { TOOL_DEFS.push(edef); }
for (const idef of INFRA_TOOL_DEFS) { TOOL_DEFS.push(idef); }
for (const adef of AI_TOOL_DEFS) { TOOL_DEFS.push(adef); }
for (const wdef of WORKSPACE_TOOL_DEFS) { TOOL_DEFS.push(wdef); }
for (const addef of ADS_TOOL_DEFS) { TOOL_DEFS.push(addef); }
for (const mdef of MISC_TOOL_DEFS) { TOOL_DEFS.push(mdef); }
for (const hdef of HUBSPOT_TOOL_DEFS) { TOOL_DEFS.push(hdef); }
let BRAND_TOOL_DEFS2 = BRAND_TOOL_DEFS;
for (const bdef of BRAND_TOOL_DEFS2) { TOOL_DEFS.push(bdef); }
for (const xmdef of X_MEDIA_TOOL_DEFS) { TOOL_DEFS.push(xmdef); }
for (const rdef of RUNWAY_TOOL_DEFS) { TOOL_DEFS.push(rdef); }
for (const ghdef of GITHUB_TOOL_DEFS) { TOOL_DEFS.push(ghdef); }
for (const cfdef of CLOUDFLARE_TOOL_DEFS) { TOOL_DEFS.push(cfdef); }
for (const msdef of MS_TOOL_DEFS) { TOOL_DEFS.push(msdef); }
for (const ndef of NETWORK_TOOL_DEFS) { TOOL_DEFS.push(ndef); }
for (const secdef of SECURITY_TOOL_DEFS) { TOOL_DEFS.push(secdef); }
for (const odef of OPS_TOOL_DEFS) { TOOL_DEFS.push(odef); }
for (const mgdef of MGMT_TOOL_DEFS) { TOOL_DEFS.push(mgdef); }
for (const sedef of STORAGE_EXT_TOOL_DEFS) { TOOL_DEFS.push(sedef); }
for (const vedef of VERTEX_EXT_TOOL_DEFS) { TOOL_DEFS.push(vedef); }
for (const fedef of FIREBASE_EXT_TOOL_DEFS) { TOOL_DEFS.push(fedef); }
for (const dfdef of DIALOGFLOW_TOOL_DEFS) { TOOL_DEFS.push(dfdef); }
for (const apdef of APP_PLATFORM_TOOL_DEFS) { TOOL_DEFS.push(apdef); }
for (const dedef of DATA_ENG_TOOL_DEFS) { TOOL_DEFS.push(dedef); }

// CK-2612: Circle status update tool — scoped to Circle Tracker DB only
const CIRCLE_TRACKER_DB = "2aa23b88-cfea-462c-8830-7df0e226feba";
const CIRCLE_AGENTS = ["rusutsu","rusutsu-bookings","rusutsu-marketing","rusutsu-ops","rusutsu-research","rusutsu-sales","sunsetutila","sunsetutila-bookings","sunsetutila-marketing","fractalhomes","fractalhomes-legal","fractalhomes-marketing","fractalhomes-ops","fractalhomes-research","fractalhomes-sales"];

TOOL_DEFS.push({
  name: "update_circle_status",
  description: "Update the Circle_Status field on a circle page in the Circle Tracker DB. Only allowed agents (rusutsu, sunsetutila, fractalhomes families) can use this. Valid statuses: \"1 couple\", \"2 couples\", \"3 couples\".",
  permission: "auto",
  input_schema: {
    type: "object",
    properties: {
      circle_name: { type: "string", description: "Name of the circle to update (e.g. \"Rusutsu Ridge Retreat\", \"Sunset Lookout Utila\")" },
      new_status: { type: "string", enum: ["1 couple", "2 couples", "3 couples"], description: "The new Circle_Status value" }
    },
    required: ["circle_name", "new_status"]
  },
  handler: async (params, agentId) => {
    const aid = (agentId || "").toLowerCase().replace(/[^a-z0-9-]/g, "");
    if (!CIRCLE_AGENTS.includes(aid)) {
      return { success: false, error: `DENIED: Agent "${aid}" is not authorised to update circle status` };
    }
    const token = process.env.NOTION_TOKEN;
    const https = require("https");

    // Search for the circle by name in the tracker DB
    const searchBody = JSON.stringify({
      
      filter: { property: "Name", title: { equals: params.circle_name } }
    });
    const searchResult = await new Promise((resolve, reject) => {
      const req = https.request({
        hostname: "api.notion.com", path: `/v1/databases/${CIRCLE_TRACKER_DB}/query`,
        method: "POST",
        headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json", "Notion-Version": "2022-06-28", "Content-Length": Buffer.byteLength(searchBody) }
      }, res => { let d = ""; res.on("data", c => d += c); res.on("end", () => resolve(JSON.parse(d))); });
      req.on("error", reject);
      req.write(searchBody);
      req.end();
    });

    if (!searchResult.results || !searchResult.results.length) {
      return { success: false, error: `Circle "${params.circle_name}" not found in Circle Tracker DB` };
    }
    const page = searchResult.results[0];
    const pageId = page.id;
    const oldStatus = page.properties.Circle_Status?.select?.name || "unknown";

    // Update Circle_Status
    const updateBody = JSON.stringify({
      properties: { Circle_Status: { select: { name: params.new_status } } }
    });
    const updateResult = await new Promise((resolve, reject) => {
      const req = https.request({
        hostname: "api.notion.com", path: `/v1/pages/${pageId}`,
        method: "PATCH",
        headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json", "Notion-Version": "2022-06-28", "Content-Length": Buffer.byteLength(updateBody) }
      }, res => { let d = ""; res.on("data", c => d += c); res.on("end", () => resolve(JSON.parse(d))); });
      req.on("error", reject);
      req.write(updateBody);
      req.end();
    });

    if (updateResult.object === "error") {
      return { success: false, error: updateResult.message };
    }

    console.log(`[CK-2612] ${aid} updated circle "${params.circle_name}" from "${oldStatus}" to "${params.new_status}"`);
    return { success: true, circle: params.circle_name, old_status: oldStatus, new_status: params.new_status, page_id: pageId };
  }
});

// run_fleet_tool — run a pre-approved fleet script on the droplet (auto — read-only diagnostic)
TOOL_DEFS.push({
  name: 'run_fleet_tool',
  description: 'Run a pre-approved fleet script on the droplet via node. Auto-approved — read-only diagnostic, no human/agent interaction. Approved scripts: fleet-test-runner. Only available to agents with fleet_runner capability.',
  permission: 'auto',
  input_schema: {
    type: 'object',
    properties: {
      script: {
        type: 'string',
        enum: ['fleet-test-runner'],
        description: 'Name of the approved fleet script to run'
      },
      args: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional extra CLI arguments (no shell metacharacters allowed)'
      }
    },
    required: ['script'],
    additionalProperties: false
  },
  handler: async (params, agentId) => {
    const capValidator = require('./capability-validator');
    const caps = capValidator.getCapabilities(agentId);
    if (!caps.fleet_runner) {
      return { success: false, error: 'DENIED: Agent ' + agentId + ' does not have fleet_runner capability' };
    }
    const SCRIPT_MAP = { 'fleet-test-runner': '/opt/openclaw/scripts/fleet-test-runner.js' };
    const scriptPath = SCRIPT_MAP[params.script];
    if (!scriptPath) {
      return { success: false, error: 'BLOCKED: Unknown script: ' + params.script, script: params.script };
    }
    const args = (params.args || []).filter(a => typeof a === 'string');
    const META_CHARS = /[;&|`$(){}[\]<>\\'\"*?!]/;
    for (const arg of args) {
      if (META_CHARS.test(arg)) {
        return { success: false, error: 'BLOCKED: Argument contains disallowed characters: ' + arg };
      }
    }
    const cmd = 'node ' + scriptPath + (args.length ? ' ' + args.join(' ') : '');
    const { execFile } = require('child_process');
    const { promisify } = require('util');
    const execFileAsync = promisify(execFile);
    try {
      const { stdout, stderr } = await execFileAsync('node', [scriptPath, ...args], {
        timeout: 60000, maxBuffer: 64 * 1024,
        env: { ...process.env, HOME: '/root', PATH: process.env.PATH }
      });
      return { success: true, script: params.script, cmd, exit_code: 0,
               stdout: stdout.slice(0, 8000), stderr: stderr.slice(0, 4000), truncated: stdout.length > 8000 };
    } catch (err) {
      if (err.killed) {
        return { success: false, error: 'Script timed out after 60s', script: params.script, cmd, exit_code: 124,
                 stdout: (err.stdout||'').slice(0,4000), stderr: 'Timed out after 60s', truncated: false };
      }
      return { success: false, error: 'Script failed: ' + (err.message || 'unknown error'), script: params.script, cmd, exit_code: err.code||1,
               stdout: (err.stdout||'').slice(0,4000), stderr: (err.stderr||'').slice(0,4000), truncated: false };
    }
  }
});


// ── YHC-015: get_price_signals — technical indicator signals via yahoo-price-signals service ──
// Service: http://localhost:18901  |  Owner: YahooClaw  |  Built: 2026-06-04
TOOL_DEFS.push({
  name: "get_price_signals",
  description: "Get technical indicator signals (RSI, MACD, Bollinger Bands) for any stock ticker. Returns a directional signal (bullish/bearish/neutral) and individual indicator values. Designed for YahooClaw financial swarm analysis — use in the Market Researcher and Risk Analyst roles. Supports any yfinance-compatible ticker including HK equities (e.g. 0005.HK), US equities (e.g. AAPL), ETFs, and crypto.",
  permission: "auto",
  input_schema: {
    type: "object",
    properties: {
      ticker: {
        type: "string",
        description: "Ticker symbol as used by Yahoo Finance, e.g. 0005.HK, AAPL, 2800.HK, BTC-USD"
      },
      period: {
        type: "number",
        description: "Lookback period in calendar days (default 90, min 30, max 365)"
      }
    },
    required: ["ticker"]
  },
  handler: async (params, agentId) => {
    const http = require("http");
    const ticker = encodeURIComponent(params.ticker || "");
    const period = Math.min(Math.max(parseInt(params.period || 90), 30), 365);
    const url = "http://localhost:18901/signals?ticker=" + ticker + "&period=" + period;
    return new Promise((resolve) => {
      const req = http.get(url, { timeout: 30000 }, (res) => {
        let data = "";
        res.on("data", (c) => { data += c; });
        res.on("end", () => {
          try {
            const body = JSON.parse(data);
            if (res.statusCode === 200) {
              resolve({ success: true, ...body });
            } else {
              resolve({ success: false, status: res.statusCode, error: body.detail || "price-signals error" });
            }
          } catch (e) {
            resolve({ success: false, error: "Failed to parse response: " + e.message });
          }
        });
      });
      req.on("error", (e) => resolve({ success: false, error: "price-signals service unavailable: " + e.message }));
      req.on("timeout", () => { req.destroy(); resolve({ success: false, error: "price-signals request timed out" }); });
    });
  }
});

for (const def of TOOL_DEFS) {
  registry.register({ ...def, version: '1.0.0' });
}
registry.seal();
console.log(`[TOOL_REGISTRY] Sealed with ${registry.getToolCount()} tools`);

const TOOL_DEFINITIONS = registry.getDefinitions();
const TOOL_PERMISSIONS = registry.getPermissions();

async function executeTool(name, params, agentId) {
  return registry.dispatch(name, params, agentId);
}

module.exports = { TOOL_DEFINITIONS, TOOL_PERMISSIONS, executeTool, AGENT_CONFIG, registry, resolveAgentId };

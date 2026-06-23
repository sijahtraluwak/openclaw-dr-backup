
// ── SLACK TOOLS PATCH ────────────────────────────────────────────────────────
// Adds send_slack_message and read_slack_channel to agent toolset.
// Loads bots.json from slack-gateway to resolve per-agent bot tokens.
// Channel routing map duplicated from slack-gateway for agent→channel lookup.

const SLACK_BOTS_CONFIG = (() => {
  try { return require("/opt/agent-router/bots-slack.json"); }
  catch(e) { console.error("[SLACK-TOOLS] Cannot load bots.json:", e.message); return {}; }
})();

const AGENT_CHANNEL_MAP = {
  "theargame":"C0AR4U3S04D","ballsandbikes":"C0ARBTRBT44","boxingtool":"C0AR69K4ZE2",
  "brainintuition":"C0AS2J07Z6C","contrapreneurs":"C0AR67XC754","cransford":"C0ARM6XFWRX",
  "14thecube":"C0AR8B9EPHQ","dolphinsintuition":"C0AR8AYAUTC","elobabe":"C0AQST73F2T",
  "fractalhomes":"C0ARM5AK7Q9","holodive":"C0ARM8R3JE5","hotmail":"C0AR8AB3ZK4",
  "lifescan":"C0AS2HDNSJC","livingart":"C0AS2JTKE56","lovecats":"C0AS2J7JB32",
  "myprivacytool":"C0AR4TB6Y77","nowtrax":"C0AR8A43T0A","rusutsu":"C0ARBUMQ604",
  "sijahtra":"C0AR1U6GKEF","salestool":"C0AR4UP530V","sunsetutila":"C0ARBU7HSKE",
  "testingnt69":"C0AR8BJH9LJ","testingnt7":"C0AR8BFT6E6","work4mesoon":"C0AS2HGN85N",
  "yahoo":"C0AR68KM4R4","ybike":"C0AQSSRFSMD","12eblock5":"C0ARX4T7LR2",
  // New agents CK-2601 2026-06-10
  "legaltoolclaw":"C0B810JH3J7",
  "golftoolclaw":"C0B8VH4QPDL"
};

function getSlackBotToken(agentId) {
  const cfg = SLACK_BOTS_CONFIG[agentId];
  return cfg ? cfg.botToken : null;
}

async function slackApiCall(method, token, body) {
  const res = await fetch("https://slack.com/api/" + method, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
    body: JSON.stringify(body)
  });
  return res.json();
}

module.exports = { SLACK_BOTS_CONFIG, AGENT_CHANNEL_MAP, getSlackBotToken, slackApiCall };

require("dotenv").config({ path: "/opt/openclaw.env" });
const https = require("https");

const OPENROUTER_KEY = process.env.OPENROUTER_API_KEY;
if (!OPENROUTER_KEY || OPENROUTER_KEY === "PLACEHOLDER_REPLACE_ME") {
  console.error("ERROR: OPENROUTER_API_KEY not set in /opt/openclaw.env");
  process.exit(1);
}

const models = [
  { tier: 1, model: "anthropic/claude-3-haiku" },
  { tier: 2, model: "google/gemini-2.0-flash-001" },
  { tier: 3, model: "qwen/qwen3.6-plus:free" }
];

async function testModel(tier, model) {
  const body = JSON.stringify({
    model,
    max_tokens: 50,
    messages: [{ role: "user", content: "Reply with: OK tier " + tier }]
  });

  return new Promise((resolve) => {
    const req = https.request({
      hostname: "openrouter.ai",
      path: "/api/v1/chat/completions",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + OPENROUTER_KEY,
        "HTTP-Referer": "https://openclaw.io",
        "X-Title": "OpenClaw Fleet"
      }
    }, (res) => {
      let data = "";
      res.on("data", d => data += d);
      res.on("end", () => {
        try {
          const json = JSON.parse(data);
          const reply = json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content || JSON.stringify(json);
          console.log("[Tier " + tier + "] " + model + ": " + reply.trim());
          resolve(true);
        } catch (e) {
          console.error("[Tier " + tier + "] " + model + ": PARSE ERROR", data.slice(0, 200));
          resolve(false);
        }
      });
    });
    req.on("error", e => { console.error("[Tier " + tier + "] " + model + ": REQUEST ERROR", e.message); resolve(false); });
    req.write(body);
    req.end();
  });
}

(async () => {
  console.log("Testing OpenRouter connectivity from OpenClaw droplet...\n");
  for (const { tier, model } of models) {
    await testModel(tier, model);
  }
  console.log("\nDone. If all 3 tiers replied, integration is ready.");
})();

#!/usr/bin/env node
// ── Daily cost trace rollup cron ─────────────────────────────────────────────
// Runs once daily, aggregates yesterday cost log → one Notion row per agent.
// Usage: node cost-trace-rollup.js [YYYY-MM-DD]

require("dotenv").config({ path: "/root/.env" });
const { rollupToNotion } = require("./cost-trace-logger");

const COST_TRACE_DB = "36028547-eaa7-813c-8d26-d0fd29c9f575";
const token = process.env.NOTION_TOKEN;

// Default to yesterday
const arg = process.argv[2];
let dateStr;
if (arg) {
  dateStr = arg;
} else {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  dateStr = d.toISOString().slice(0, 10);
}

console.log("[COST-ROLLUP] Rolling up " + dateStr + "...");

rollupToNotion(dateStr, token, COST_TRACE_DB)
  .then((result) => {
    console.log("[COST-ROLLUP] Done:", JSON.stringify(result, null, 2));
  })
  .catch((err) => {
    console.error("[COST-ROLLUP] Error:", err.message);
    process.exit(1);
  });

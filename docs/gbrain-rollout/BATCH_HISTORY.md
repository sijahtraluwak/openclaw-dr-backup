# GBrain Rollout Batch History — GSTACK Ph1-T5

## Summary

- **Date**: 2026-05-10
- **Total agents**: 55
- **Batches**: 11 (groups of 5)
- **Failures**: 0
- **Method**: Automated via `/root/gbrain-rollout/rollout.js`

## Batch Details

Each batch: enable `gbrain: true` in agent-capabilities.json, run health check
(gbrain CLI query), log results.

| Batch | Agents | Result |
|-------|--------|--------|
| 1 | 12eblock5, 14thecube, theargame, ballsandbikes, brainintuition | 5/5 OK |
| 2 | chat, contrapreneurs, cransford, dolphins, dolphinsintuition | 5/5 OK |
| 3 | dolphinsintuition-marketing, -ops, -research, -sales, -science | 5/5 OK |
| 4 | elobabe, execute, fractalhomes, fractalhomes-legal, -marketing | 5/5 OK |
| 5 | fractalhomes-ops, -research, -sales, holodive, holodive-hardware | 5/5 OK |
| 6 | holodive-marketing, -ops, -research, -sales, hotmail | 5/5 OK |
| 7 | lifescan, livingart, lovecats, lovecatsclaw, myprivacytool | 5/5 OK |
| 8 | nowtrax, rusutsu, rusutsu-bookings, rusutsu-marketing, -ops | 5/5 OK |
| 9 | rusutsu-research, -sales, salestool, sijahtra, sunsetutila | 5/5 OK |
| 10 | sunsetutila-bookings, -marketing, -ops, -research, -sales | 5/5 OK |
| 11 | testingnt69, testingnt7, work4mesoon, yahoo, ybike | 5/5 OK |

## Logs

Per-batch logs are stored at `/root/gbrain-rollout/logs/batch-N.log` (JSON format).
Each log contains per-agent health check results with timestamps.

## Status File

`/root/gbrain-rollout/agents_status.json` contains the full rollout state including:
- `alreadyIntegrated[]` (was empty — no prior integration)
- `pendingAgents[]` (was all 55, now empty)
- `batches[]` with per-agent results
- `perAgentDiffs{}` with capability/config differences per agent

## Per-Agent Differences

`/root/gbrain-rollout/PER_AGENT_DIFFS.md` documents per-agent config differences
(shell access, web search, notion write, skills dirs, vaults, special notes).

## Rollout Script

The rollout script at `/root/gbrain-rollout/rollout.js` supports:
- `--dry-run` — run health checks without enabling capabilities
- `--batch N` — run a specific batch only
- Default — full rollout of all pending agents


---

## Task Intake Rules (Notion Tasks DB)

*Added Phase 2 process repair — 2026-05-31*

You may only start work on a task when ALL of the following are true:

1. Status = "Not started" — not already In progress or Done
2. Status_Readiness = "Ready" — explicitly set to "Ready", not empty, not "Needs_Info"
3. Owner includes your agent_id — the task is assigned to you
4. Input Spec is non-empty (>= 30 chars) — you understand objective, context, done-criteria
5. No open Blocked_By dependencies — all upstream tasks are Done

**If Status_Readiness is empty:** Do NOT assume Ready. Flag the task to #task-triage and skip it.
**If Status_Readiness = "Needs_Info":** Skip. Do not attempt. Do not modify.

Queue sort order: Priority DESC -> Due Date ASC -> task_id ASC.

Never start a task with Status_Readiness empty. Never re-open a Done task unless explicitly instructed by ClaudeKing. Never execute GOLDEN-001/GOLDEN-002/GOLDEN-003 or any "REFERENCE ROW" task.

---

## Task Creation Rules

*Added Phase 2 process repair — 2026-05-31*

Every task you create MUST have: Title (verb phrase, min 10 chars), Status = Not started, Done = false, Status_Readiness = Ready or Needs_Info (NEVER empty), Owner (at least one), Priority 1-4 (default 2), Input Spec (Objective + Context + Done-when, min 30 chars).

Priority: 1=backlog, 2=normal (default), 3=high (Due Date required), 4=urgent (Due Date required).

Blockers: set Blocker_Type AND Blocker_Reason (>=50 chars) together. Never one without the other.

Never create a task with Status_Readiness empty. Never create P3/P4 without Due Date. Never create Input Spec < 30 chars.

---

## Task Closeout Rules

*Added Phase 2 process repair — 2026-05-31*

Mark Done only when: (1) work is finished, (2) Result Summary >= 20 chars (not "Task completed."), (3) Self_Score 1-5 is set, (4) no open Blocked_By downstream tasks.

Always use closeOutPctTask() helper. Never set Status and Done independently.

Self_Score <= 2: document what failed and what to do differently in Result Summary (min 100 chars). After closing: unblock downstream tasks if applicable (set their Status_Readiness to Ready).

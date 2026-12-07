# ADR 0006 — Fixed task workflow for the MVP

- **Status:** Accepted (to be superseded in Phase 4)
- **Date:** 2026-12-07

## Context

Software/IT service teams expect Jira-like statuses. Configurable workflows (custom statuses,
transitions, per-project schemes) add significant complexity to the schema, board UI, reports,
automation and integrations mapping. The MVP needs a reliable board quickly.

## Decision

- Use a **fixed `TaskStatus` enum** for all projects in the MVP:
  `BACKLOG → TODO → IN_PROGRESS → CODE_REVIEW → TESTING → DONE`, plus `BLOCKED` reachable from any
  open status. Any transition between statuses is allowed (no transition rules) except that
  `DONE` sets `completed_at` and leaving `DONE` clears it.
- Task types: `TASK, BUG, STORY, EPIC, FEATURE, IMPROVEMENT, SUPPORT`; priorities
  `LOWEST…HIGHEST`; bug `severity`.
- Task key = `<PROJECT CODE>-<number>`, number allocated per project from `projects.task_sequence`
  (`UNIQUE(project_id, number)`).
- **Phase 4:** per-project configurable workflows (planned tables `workflows`, `workflow_statuses`
  with a `category` of TODO/IN_PROGRESS/DONE, `workflow_transitions`); existing enum values migrate
  into a default workflow; reports use status *categories* so they keep working.

## Consequences

- ✅ Simple board, reliable reports (open vs done via `OPEN_TASK_STATUSES`), easy integration mapping.
- ⚠️ Teams with different processes (e.g. design agencies) can't rename columns until P4.
- ⚠️ Migration to configurable workflows must map enum values; planned via status categories.

## Alternatives considered

| Alternative | Why not now |
|---|---|
| Configurable workflows in MVP | Too much scope; risk to quality. |
| Free-text status | No consistent reporting or automation. |

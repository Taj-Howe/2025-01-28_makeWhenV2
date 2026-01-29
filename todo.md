# MakeWhen — TODO (Spec Alignment & Shipping Checklist)

Status legend:  
- [ ] not started  
- [~] in progress / partial  
- [x] implemented (needs QA)

This checklist is derived from `spec.md` and the current codebase state.
Focus is on “behavior first, architecture second.” Anything missing here is either
not implemented or not verified against the spec.

---

## 0) Baseline Readiness
- [~] **Environment**: `.env` configured (`DATABASE_URL`, `DEV_USER_ID`).
- [~] **Migrations**: `pnpm db:migrate` succeeds on a clean DB.
- [x] **Seed**: add `pnpm seed` to create a demo project + items + blocks.
- Prompt: “Implement a seed script that inserts a demo project, milestones, tasks, blocks, dependencies, and blockers matching `spec.md`. Add `pnpm seed` script, document it in `README.md`, and confirm it doesn’t overwrite existing data. Include a small helper to avoid duplicate seed runs (idempotent).”
- [x] **Health check**: `/api/ops`, `/api/query`, `/api/sse` reachable in dev.
- Prompt: “Add a quick health-check doc section in `README.md` showing how to verify `/api/ops`, `/api/query`, `/api/sse` responses locally. Keep it minimal and accurate.”

## 1) Data Model & Invariants (Spec §§3–11)
- [x] **Schema**: tables + constraints match `spec.md` (migrations in place).
- [x] **DB constraints**: verify duration > 0, lag >= 0, estimate >= 0 (DB + ops).
- [x] **One block per item**: unique constraint + ops enforcement.
- [~] **Blocked-by / blocking are computed**: ensure no accidental storage.
- [ ] **Cascade archive/restore**: verify subtree behavior in ops and tests.
- [ ] **Rollups**: confirm project/milestone rollups for estimate/actual/schedule/blocked.

## 2) Ops (Writes) — Server Authoritative (Spec §22–§24)
### 2.1 Project + Membership
- [x] project.create/update/delete implemented.
- [x] project.delete cascade verification (items/blocks/deps/blockers/tags/timers).
- Prompt: “Verify and harden cascade behavior for `project.delete` and `item.delete` to ensure blocks, dependencies, blockers, tags, timers, and time entries are fully removed. Add tests that prove cascade cleanup.”
- [x] project.member.add/remove/updateRole implemented.
- [ ] Permissions: enforce role checks in all ops (audit for any bypass).
- Prompt: “Audit all ops in `src/server/ops/index.ts` and add missing validation per `spec.md` (estimate >= 0, duration > 0, lag >= 0, enum validation). Add tests for violations. Do not change behavior.”

### 2.2 Items
- [x] item.create/update/delete implemented.
- [~] item.create defaults (estimate_mode/status/sort_order) verified vs spec.
- [x] item.archive/restore subtree implemented.
- [x] item.status.set (blocked rule + auto-archive) implemented.
- [x] Item delete cascade verification (deps, blocks, blockers, tags, timers).
- Prompt: “Verify and harden cascade behavior for `project.delete` and `item.delete` to ensure blocks, dependencies, blockers, tags, timers, and time entries are fully removed. Add tests that prove cascade cleanup.”

### 2.3 Scheduling
- [x] scheduled_block.upsert/move/resize/delete implemented.
- [x] duration > 0 enforcement at ops layer (guard + error messaging).
- Prompt: “Audit all ops in `src/server/ops/index.ts` and add missing validation per `spec.md` (estimate >= 0, duration > 0, lag >= 0, enum validation). Add tests for violations. Do not change behavior.”
- [x] resize updates estimate_minutes (spec-default chosen).
- [ ] Sync of scheduled block “summary” fields into queries.

### 2.4 Dependencies / Blockers
- [x] dependency add/remove/update implemented.
- [x] dependency cycle detection implemented.
- [x] dependency cycle tests for multi-hop cycles.
- Prompt: “Extend dependency cycle detection tests to include multi-hop cycles (A→B→C→A) and verify failure with clear errors.”
- [x] blocker add/clear implemented.

### 2.5 Timers / Time Entries
- [x] timer.start/stop implemented.
- [x] validate no overlapping timers; enforce “one running per item/user.”
- Prompt: “Enforce ‘one running timer per item’ and add tests. Ensure time_entries durations compute correctly in queries.”
- [x] ensure time_entries actual minutes compute correctly in queries.
- Prompt: “Audit list/calendar queries to ensure computed fields exactly match `spec.md`: schedule_start_at, schedule_end_at, slack_minutes, blocked_by/blocking w/ status, actual_minutes, rollups for project/milestone/parent task. Add query contract tests.”

### 2.6 Import / Export / CLI
- [ ] export_data op (full dataset snapshot).
- [ ] import_data op (wipe + replace).
- [ ] CLI parser + mapping to ops/queries (Spec §19).
- Prompt: “Implement export_data and import_data ops per spec, with full dataset snapshot and wipe+replace semantics. Add docs.”
- Prompt: “Implement CLI parsing and mapping to ops/queries per spec §19.”

## 3) Queries (Read View Models)
- [x] list_view query implemented.
- [x] calendar_view query implemented.
- [x] execution_window / blocked_view / due_overdue / contributors_range implemented.
- [x] projects_list + users_list implemented (permission scoped).
- [x] computed fields coverage audit:
  - schedule_start_at / schedule_end_at
  - slack_minutes
  - blocked_by / blocking w/ status
  - actual minutes from time_entries
  - rollups (project/milestone)
- [x] gantt_view query (or list_view extended) with rollups + dependency lines.
- [x] kanban_view query (columns + optional swimlanes).
- Prompt: “Implement `gantt_view` and `kanban_view` queries (or extend list_view output) to include rollup bars, dependency lines metadata, and swimlane groupings. Document shape in code comments.”

## 4) UI Shell & Navigation (Spec §12 + §21)
- [x] Sidebar + scope selector.
- [x] “Create project” button wired to open editor (currently no action).
- Prompt: “Wire the Projects sidebar ‘+’ button to open the Edit panel in create-project mode. Ensure it creates a project and membership for the current user.”
- [~] “Edit panel” (drawer) partially implemented.
- Prompt: “Implement the Edit panel (right drawer) per `spec.md` §14 with full form fields and ops wiring. Make it open on double-click in list/calendar and via an explicit edit action.”
- [~] SSE invalidation hook exists, but add reconnect/backoff behavior.
- Prompt: “Add SSE client reconnect/backoff and missed-event handling.”

## 5) Edit Panel (Spec §14)
- [~] Build full Edit panel form:
  - title, type, parent
  - due, estimate, status, priority
  - health + health_mode
  - notes
  - tags
  - assignee
  - dependencies editor
  - blockers list
  - scheduled start (block creation)
  - archive/delete actions
- [x] Connect Edit panel to ops.
- [x] Open on double click + explicit “edit” actions.
- Prompt: “Implement the Edit panel (right drawer) per `spec.md` §14 with full form fields and ops wiring. Make it open on double-click in list/calendar and via an explicit edit action.”

## 6) List View (Spec §13)
**Implemented**: grouping by milestone/Ungrouped, collapse toggles, selection, inline edits, archive, deps, blockers, scheduled start.

Remaining gaps vs spec:
- [x] Columns not yet implemented: Completed On, Slack, Scheduled Blocks summary, Estimate Mode, Actual, Tags, Health, ID.
- Prompt: “Add missing List View columns per `spec.md`: Completed On, Slack, Scheduled Blocks summary, Estimate Mode, Actual, Tags, Health, ID. All computed fields should come from query outputs.”
- [x] Status checkbox in Title column (toggle done).
- [~] Drag & drop: reorder, move between groups, make subtask, multi-select drag.
- Prompt: “Implement list drag/drop behavior: reorder, move between groups, make subtask, multi-select drag. Ensure no cycles. Update sort_order as spec.”
- [x] Archived rows draggable (spec says yes).
- Prompt: “Enable archived rows to be draggable and support restore/move behavior.”

## 7) Calendar View (Spec §15)
**Implemented**: week + month modes, 6–20 grid, 15-min snap, drag create/move/resize, due badges, context menu.

Remaining gaps vs spec:
- [x] Drag create should use “New task” naming + ensure default fields.
- [x] Overdue styling distinct.
- [x] Right-click context menu (duplicate/delete/edit) verify behavior.
- Prompt: “Ensure Calendar drag-create uses ‘New task’ naming and default fields per spec; overdue styling distinct. Verify context menu actions (edit/duplicate/delete).”

## 8) Gantt View (Spec §16)
- [~] Build real Gantt layout (bars + rollups + due pins).
- [ ] Dependency mode: create/edit edges visually.
- [x] Zoom (week/month/quarter).
- [x] Sort order: start asc, due, title.
- Prompt: “Build actual Gantt UI per spec §16: rollup bars, due pins, dependency lines, zoom (week/month/quarter). Sorting rules: start asc, due, title.”

## 9) Kanban View (Spec §17)
- [x] Build kanban columns (backlog → done).
- [ ] Swimlanes (none/assignee/project/health).
- [x] Drag card updates status.
- [x] Add task in column.
- Prompt: “Build Kanban UI per spec §17 with columns, swimlanes, drag to change status, add task in column.”

## 10) Dashboard (Spec §18)
**Implemented**: execution window, blocked, due/overdue, heatmap.

Remaining gaps vs spec:
- [x] Verify sorting rules (scheduled first; then ready/unblocked by due/priority/slack/title).
- [x] Ensure “Show more” truncation behavior matches spec.
- [x] Style/visual clarity (distinct warning for scheduled-but-blocked).
- Prompt: “Verify sorting priority rules for Execution Window and truncation behavior. Add any missing fields or UI indicators for scheduled-but-blocked.”

## 11) Settings (Spec §20)
- [x] Settings UI for:
  - auto_archive_on_complete
  - capacity_minutes_per_day
  - theme tokens JSON
  - custom CSS snippets
- [x] Persist settings per user; wire to ops.
- Prompt: “Implement settings UI + ops per spec §20: auto_archive_on_complete, capacity_minutes_per_day, theme tokens JSON, custom CSS snippets.”

## 12) Tags (Spec §9)
- [x] Tag chips + suggestions UI.
- [x] Tag filtering in views.
- [x] Tag ops + query integration.
- Prompt: “Implement tags ops/queries and UI: tag chips, suggestions, filters.”

## 13) Collaboration & Auth (Spec §23)
- [x] Dev auth (DEV_USER_ID) in place.
- [ ] OAuth integration.
- [x] Project membership UI + role enforcement UX.
- Prompt: “Replace dev auth with real OAuth provider per spec, keep role enforcement intact.”
- Prompt: “Add membership management UI: add/remove/updateRole.”

## 14) Sync & SSE (Spec §22.4)
- [~] SSE server + client invalidation implemented.
- [x] Client: reconnect/backoff + missed event handling.
- [x] Event payload scoping (projectId/userId) verified.
- Prompt: “Add SSE client reconnect/backoff and missed-event handling.”

## 15) Tests & QA
- [~] Ops tests: cycle detection, one-block-per-item, archive subtree.
- [x] Add longer dependency-cycle tests.
- [x] Add query contract tests (computed fields/rollups).
- [ ] Add UI smoke tests (optional).
- Prompt: “Extend dependency cycle detection tests to include multi-hop cycles (A→B→C→A) and verify failure with clear errors.”
- Prompt: “Audit list/calendar queries to ensure computed fields exactly match `spec.md`: schedule_start_at, schedule_end_at, slack_minutes, blocked_by/blocking w/ status, actual_minutes, rollups for project/milestone/parent task. Add query contract tests.”

---

## Immediate Next Steps (recommended order)
1) Finish Edit panel (tags done; still missing type edit + project item editing).
2) Harden List View drag/drop behavior and add cycle checks in ops.
3) Add Gantt rollup bars + dependency mode UI.
4) Add Kanban swimlanes.
5) Implement Import/Export + CLI.
6) Decide OAuth provider and replace dev auth.

---

## Engineered Prompts — Core Functionality (Ready-to-Run)

### A) Ops 400s + Validation Clarity (unblocks everything)
- [ ] Prompt:
  “Review `src/server/http/ops.ts`, `src/server/ops/index.ts`, and `src/ui/serverApi.ts`.
  Steps:
  1) Add structured error responses with `{ ok:false, op, code, message, details }` for all ops failures. Ensure unknown errors are wrapped with a generic message and a logged stack server-side.
  2) In `serverApi.ts`, surface op errors in console and return them to callers; ensure `runOp` includes op name + args in error context.
  3) Add lightweight UI error display in List view for create/update failures (non-blocking toast or inline error at the add-task row).
  Checks:
  - Trigger an invalid op (e.g., duration_minutes <= 0) and verify client sees the field-level error.
  - Ensure existing ops still succeed with no regression.”

### B) List View CRUD Stabilization (title-only create)
- [ ] Prompt:
  “Review `src/ui/views/ListView.tsx`, `src/server/ops/items.ts`, and `src/server/queries/list_view.ts`.
  Steps:
  1) Ensure create task requires only `title` + `project_id` or `parent_id`. All other fields default per spec.
  2) Confirm inline edits (title/status/priority/due/estimate/assignee/health/notes) map to correct ops and do not require full item payloads.
  3) Ensure archive/restore subtree behaves correctly from list bulk actions.
  4) Add a tiny UI status indicator when a row is pending mutation (optional, minimal).
  Checks:
  - Create a task with only a title: no 400.
  - Inline edit a single field without touching others: no 400.
  - Archive a parent with children: children move to archive.”

### C) Server Invariants Audit + Tests
- [ ] Prompt:
  “Review ops + tests for invariants: `src/server/ops/*`, `src/server/__tests__/*`.
  Steps:
  1) Verify: one scheduled block per item; dependency cycles; blocked rule for status in_progress; auto-archive on complete (if setting enabled).
  2) Add/extend tests for each invariant; tests should fail before fix, pass after.
  3) If any invariant is missing, implement in ops layer with clear errors.
  Checks:
  - `pnpm test` passes.
  - Each invariant has at least one test.”

### D) Calendar MVP Wire-up
- [ ] Prompt:
  “Review `src/ui/views/CalendarView.tsx`, `src/server/ops/scheduled_blocks.ts`, and calendar query.
  Steps:
  1) Ensure drag-create makes a task (title default) + scheduled_block with min 15 minutes.
  2) Ensure move/resize update scheduled_block (resize updates estimate_minutes if spec default).
  3) Ensure due badges render correctly.
  Checks:
  - Create a block: task appears in list view.
  - Move/resize persists across reload.”

### E) Blocked/Blocking Projections (computed-only)
- [ ] Prompt:
  “Review `src/server/queries/*` to confirm blocked_by/blocking are computed and never stored.
  Steps:
  1) Audit query computation for blocked_by/blocking and satisfaction status.
  2) Add/extend tests to ensure blocked_by/blocking projections are correct for multi-hop dependencies + blockers.
  Checks:
  - Queries never write blocked_by/blocking fields to DB.
  - List view displays projections accurately.”

### F) Permissions Enforcement Sweep
- [ ] Prompt:
  “Review permission checks in `src/server/http/*` and `src/server/ops/*`.
  Steps:
  1) Ensure every op enforces editor/owner; viewer can read only.
  2) Ensure assignee must be project member.
  3) Add tests for permission failures.
  Checks:
  - Viewer cannot run write ops.
  - Non-member cannot access project.”

### G) SSE Invalidation Robustness
- [ ] Prompt:
  “Review `src/server/http/sse.ts` and client SSE hook.
  Steps:
  1) Ensure every op emits SSE invalidation with scope (projectId/userId, kind).
  2) Client reconnect/backoff + scope-aware invalidation works.
  Checks:
  - Run op, watch list view refresh without manual reload.”

### H) Seed/Demo Alignment
- [ ] Prompt:
  “Review `scripts/db/seed.js` and ensure it creates a spec-representative dataset:
  milestones, dependencies, blockers, scheduled blocks, time entries.
  Steps:
  1) Add at least one blocked task, one dependency chain, one scheduled block.
  2) Ensure no duplicate seed if DB already has data.
  Checks:
  - `pnpm db:seed` logs skip if already seeded.
  - Demo project shows all core features in list/calendar.”

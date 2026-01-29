# SPEC.md — MakeWhen
*A fast, collaborative, schedule-driven project management system*

---

## Change Log (Auto-generated)
- Added legacy-accurate behavior details for views, forms, CLI, settings, and import/export.
- Clarified scheduling, dependency, blocked/done semantics, and time units to match legacy behavior.
- Expanded architecture sections for ops/queries/sync/auth/theming without changing behavior.

---

## 0) Purpose of this document

This document defines the **canonical product behavior, data model, and system architecture** for MakeWhen.

It is intentionally opinionated.

If implementation details conflict with this spec, **the spec wins**, unless an explicit change is made and documented.

This spec describes:
- Exact user-visible behavior
- What data is stored vs computed
- Scheduling, dependencies, blockers, rollups, and health
- View behavior (List, Calendar, Gantt, Kanban, Dashboard)
- Collaboration and multi-device access
- Architectural constraints that preserve correctness and performance
- Explicit future plans (AI scheduling, real-time collaboration)

---

## 1) Core mental model

### 1.1 Everything is an Item

All work is represented as an **Item** with a `type`:

- `project`
- `milestone`
- `task`

A **subtask** is not a separate type.
A subtask is a `task` whose `parent_id` points to another task.

There are no other structural entities.

---

### 1.2 Hierarchy is defined by `parent_id`

- Projects are roots (`parent_id = null`)
- Milestones are children of projects
- Tasks may be children of:
  - projects
  - milestones
  - tasks (subtasks)

Hierarchy may be arbitrarily deep.

---

### 1.3 Scheduling is explicit and block-based

**Scheduling does not mean deadlines.**

The only scheduling primitive is a **Scheduled Block**:

- A block has:
  - `start_at`
  - `duration_minutes`
- End time is always derived:
  - `end_at = start_at + duration_minutes * 60000`

Deadlines (`due_at`) are **markers**, not schedules.

---

### 1.4 Dependencies are edges

Dependencies are modeled as **directed edges** between items.

---

### 1.5 Blockers are explicit

Blockers are user-entered reasons work cannot proceed, independent of dependencies.

Examples:
- “Waiting on client feedback”
- “Environment not ready”

---

### 1.6 Completion and archive are explicit

- Completing an item sets `completed_at` exactly once
- Archiving hides items from active views
- Archive does not delete data

---

## 2) Items and hierarchy

### Types and rules

#### Project
- Root container
- Can have milestones and tasks as children

#### Milestone
- Child of a project
- Can have tasks as children

#### Task
- Child of a project, milestone, or task
- If parent is a task, it is a **subtask**

---

### Ungrouped semantics

There is a special logical grouping called **Ungrouped**.

- **Global Ungrouped**
  - Shows tasks whose `parent_id IS NULL`
  - Includes their subtasks

- **Project-scoped Ungrouped**
  - In a project view:
    - Ungrouped tasks are tasks whose `parent_id = project_id`
    - Milestones are `type = milestone` with `parent_id = project_id`

Ungrouped is a **view concept**, not a stored entity.

---

## 3) Stored fields (Items)

Timestamps are **milliseconds since epoch** (integers).

### Required at creation
- `type`
- `title` (non-empty)
- `estimate_minutes` (integer >= 0)

### Stored fields

| Field | Notes |
|-----|------|
| id | UUID |
| type | project \| milestone \| task |
| title | non-empty |
| parent_id | nullable |
| status | backlog, ready, in_progress, blocked, review, done, (optional) canceled |
| priority | integer |
| due_at | nullable integer |
| estimate_mode | manual \| rollup |
| estimate_minutes | integer >= 0 |
| health | on_track \| at_risk \| behind \| ahead \| unknown |
| health_mode | auto \| manual |
| notes | nullable |
| sort_order | integer |
| assignee_user_id | nullable |
| completed_at | nullable integer |
| archived_at | nullable integer |
| created_at | integer |
| updated_at | integer |

### Defaults
- `estimate_mode`
  - task -> manual
  - project/milestone -> rollup
- `status` -> backlog
- `priority` -> 0
- `health` -> unknown
- `health_mode` -> auto
- `notes` -> null
- `completed_at` -> now if status = done, else null
- `archived_at` -> null
- `sort_order` -> append to end within parent (`max + 1`)

---

### Computed data (never stored)

The following are derived at read time:
- schedule_start_at
- schedule_end_at
- scheduled_minutes_total
- slack_minutes
- dependency satisfaction status
- rollup estimates
- rollup actuals
- rollup schedule envelopes
- rollup blocked counts
- rollup overdue counts

---

## 4) Scheduling (Scheduled Blocks)

### Storage

Each item may have **at most one scheduled block**.

| Field | Notes |
|------|------|
| block_id | UUID |
| item_id | unique |
| start_at | integer (ms since epoch) |
| duration_minutes | integer > 0 |
| locked | integer (0/1) |
| source | manual \| ai |

### Rules
- Defaults: `locked = 0`, `source = "manual"`.
- If an item has no block, it is unscheduled.
- End time is derived: `end_at = start_at + duration_minutes * 60000`.
- If `end_at` is supplied to an Op or import, duration is derived and must be > 0.
- End times are never stored.

---

### Schedule summary (computed)

- `schedule_start_at` = earliest block start
- `schedule_end_at` = latest block end
- `scheduled_minutes_total` = sum of durations

---

### Slack (computed)

If both `due_at` and `schedule_end_at` exist:

```
slack_minutes = round((due_at - schedule_end_at) / 60000)
```

Otherwise `slack_minutes = null`.

Slack is informational only.

---

### Calendar defaults

Dragging to create a block:
- Creates a new task titled `"New task"`
- Sets:
  - `estimate_mode = manual`
  - `estimate_minutes = max(15, selection_duration)`
  - `status = ready`
  - `priority = 0`
- Creates the scheduled block

### "Scheduled For" input (edit form)
- UI exposes a start time field.
- Duration is not entered separately; it uses current `estimate_minutes`.
- Changing start time updates or creates the single block.
- There is no separate `scheduled_for` field or schedule source of truth.

---

## 5) Dependencies

### Storage

| Field | Notes |
|------|------|
| item_id | successor |
| depends_on_id | predecessor |
| type | FS \| SS \| FF \| SF |
| lag_minutes | integer >= 0 |

Rules:
- No self-dependency
- No duplicate edges
- No cycles

Defaults:
- type = FS
- lag_minutes = 0

---

### Dependency satisfaction (computed)

Using schedule envelopes:

- FS: successor.start >= predecessor.end + lag
- SS: successor.start >= predecessor.start + lag
- FF: successor.end >= predecessor.end + lag
- SF: successor.end >= predecessor.start + lag

Missing times -> unknown.

---

### Projections (computed)

- **Blocked By** = incoming edges (predecessors)
- **Blocking** = outgoing edges (successors)

Each projection includes:
- title
- dependency type
- lag
- status

Blocked By / Blocking projections are **never stored**.

---

## 6) Blockers

### Storage

| Field | Notes |
|------|------|
| blocker_id | UUID |
| item_id | target |
| kind | string (default `"general"`) |
| text | string |
| created_at | integer |
| cleared_at | nullable integer |

### Behavior

An item is blocked if:
- status == blocked, or
- has uncleared blockers, or
- has unmet dependencies.

Unmet dependency definition for blocked status:
- depends_on item is missing, or
- depends_on item is not done.

---

## 7) Status, completion, and archive

### Status values

backlog, ready, in_progress, blocked, review, done, (optional) canceled

### Status transitions
- Setting `done`:
  - sets `completed_at = now` if not already set
  - if `ui.auto_archive_on_complete = true`, archive the item and all descendants
- Setting `in_progress`:
  - rejected if item is blocked (unless override = true)

Completed items can still have scheduled blocks or dependencies (though hidden by default filters).

### Archive
- Archive sets `archived_at = now`.
- Archive applies to entire subtree (item + descendants).
- Restore sets `archived_at = null` (also applied to subtree).
- Archived items are hidden from active lists by default.

---

## 8) Assignments and users

### Assignment
- Single assignee per item.
- If legacy/imported data contains multiple assignees, UI uses the first.

### User registry (display)
- Display name is resolved from the user registry (or user profile).
- Fallback display name: `User <idprefix>`.

### User scope
When scope = user:
- Lists and calendars show only items assigned to that user.
- No parent inference: parents do not appear unless assigned themselves.

---

## 9) Tags

- Tags are stored as strings.
- UI provides tag chips and suggestions from existing tags.
- Tags are usable for filtering.

---

## 10) Time tracking / Actuals

### Storage

**time_entries**
- entry_id
- item_id
- start_at
- end_at
- duration_minutes
- note
- source

**running_timers**
- item_id (unique)
- start_at
- note

### Behavior
- Start timer creates a running timer.
- Stop timer writes a time entry with computed duration.
- Actual minutes = sum of time_entries per item.

---

## 11) Rollups (computed)

Rollups apply to any item with children (projects, milestones, and parent tasks):

- Estimate rollup
  - If estimate_mode = rollup: sum children total estimates.
  - If estimate_mode = manual: parent estimate stays as-is.
- Actual rollup: always sums children actual minutes.
- Schedule rollup:
  - rollup_start_at = min descendant schedule start
  - rollup_end_at = max descendant schedule end
- Blocked rollup: count of blocked descendants.
- Overdue rollup: count of overdue descendants.

---

## 12) Health (auto/manual)

### Auto health calculation

Inputs:
- is_overdue
- remaining_minutes (estimate - actual)
- days_until_due
- capacity_minutes_per_day (setting)

Rules:
- Overdue -> behind
- No capacity OR remaining <= 0 -> on_track
- Required/day > capacity -> behind
- Required/day >= 0.8 * capacity -> at_risk
- Else -> on_track

### Manual health
If health_mode = manual, the stored health value is used.

---

## 13) List View (primary grid)

### Structure
- Grouped by milestone, with an Ungrouped section at top.
- Ungrouped can be collapsed.
- Milestones can be collapsed.
- Tasks with children show a chevron to expand subtasks.

### Sorting
- Base order is sort_order within a parent.
- Secondary: due date (nulls last).
- Tertiary: title.

### Columns (major ones)
- Title (with status checkbox)
- Assignee
- Status
- Priority
- Due
- Completed On
- Slack
- Start Time (scheduled start)
- Scheduled Blocks summary
- Estimate Mode
- Est. Duration
- Actual
- Dependencies (editable)
- Blocked By (read-only)
- Blocking (read-only)
- Blockers (count)
- Tags
- Notes
- Health
- ID

### Editing
- Inline editors for most fields.
- Clicking a row selects it (single or multi).
- Double click or explicit controls open the edit panel (depending on UI state).

### Selection and bulk actions
- Shift-click range, Cmd/Ctrl-click toggle.
- Bulk action bar appears when selection exists:
  - Archive selected
  - Delete permanently
  - Clear selection

### Drag and drop
- Tasks can be dragged within a group or between groups.
- Multiple selected tasks can be dragged together.
- Dragging a task onto another task makes it a subtask (if no cycle).
- Dragging to Ungrouped moves to project root (or global ungrouped in that view).
- Sort order recalculated based on drop position.

### Archive section
- Collapsible Archive (N) section at bottom of project list.
- Archived rows can be restored or deleted permanently.
- Archived items are still draggable (to restore/move).

---

## 14) Add / Edit Item Form

### Create mode
- Required: title, estimate_minutes.
- For tasks: must have a project selected (or Ungrouped).
- Parent selection:
  - For tasks: parent can be milestone or task.
  - For milestones: parent is the selected project.
- Fields exposed:
  - Title
  - Type
  - Parent
  - Due date
  - Estimate mode
  - Estimate minutes
  - Status
  - Priority
  - Health + Health mode
  - Notes
  - Tags
  - Assignee
  - Dependencies (autocomplete)
  - Scheduled For (start time) -> creates/updates block using estimate minutes

### Edit mode
All create fields plus:
- Blockers list (add/clear)
- Archive / Delete actions
- Status set (blocked checks apply)

---

## 15) Calendar View

### Modes
- Week (time grid)
  - Hours shown from 6:00 to 20:00.
  - 15-minute snap for dragging.
- Month (day grid)

### Display
- Scheduled blocks rendered as rectangles.
- Due dates rendered as flags/badges.
- Titles shown in blocks; overdue is visually distinct.

### Interactions
- Drag on empty grid -> create a task + scheduled block.
- Drag a block -> moves it (updates start_at).
- Resize block -> updates duration_minutes.
- Right-click on block:
  - Edit
  - Duplicate
  - Delete
- Left-click block opens the edit drawer.

### User scope behavior
If scope = user:
- Only assigned items appear.
- Drag-create assigns the new task to the selected user.

---

## 16) Gantt View

### Data model
- Task bar = earliest scheduled start -> latest scheduled end.
- Project/milestone rollup bars = min/max of descendants.
- Due markers shown as vertical pins.

### Ordering
- Primary: planned/rollup start ascending (nulls last)
- Secondary: due date
- Tertiary: title

### Modes and zoom
- View modes: Week / Month / Quarter.
- Zoom: Ctrl/Cmd + mouse wheel adjusts day width.

### Dependency mode
- Toggle Dependency Mode:
  - Click one bar, then another -> creates edge (default FS, lag 0).
  - Inline editor allows type/lag changes.
  - Lines are drawn according to edge type.

---

## 17) Kanban View

### Columns (order)

backlog -> ready -> in_progress -> blocked -> review -> done

Optional: canceled (toggleable).

### Swimlanes
Optional grouping by:
- None
- Assignee
- Project
- Health

### Cards
Tasks (and subtasks) only.
Cards show:
- Title
- Due date
- Priority
- Optional assignee/health badges

### Interactions
- Drag card between columns -> updates status.
- Clicking a card opens the edit drawer.
- Add task in column creates new task with that status.

---

## 18) Dashboard View

### Widgets
1) Execution Window
   - Scheduled (now/next)
   - Available now (ready and unblocked)
   - Back pocket (unscheduled ready)
2) Blocked
   - Blocked by dependencies
   - Blocked by blockers
   - Scheduled but blocked
3) Due / Overdue
   - Due soon
   - Overdue
   - Project deadlines
4) Contributions Heatmap
   - Completed items per day (uses completed_at)

### Behavior
- Clicking an item opens its edit drawer.
- Checkbox to mark done is available in lists.

---

## 19) Command Palette / CLI (legacy)

### Verbs

create, edit, delete, schedule, archive, restore, open

### Types

project, milestone, task, subtask

### Selection
- For edit/delete/schedule/archive/restore:
  - Use id:<value> or first bare token as target
  - Title can be quoted when supported

### Common fields
- title:"...", parent:<id>, in:"Project Name"
- due:"...", start:"...", duration:"..."
- priority:#, status:...
- tags:"a,b" or tags:[a,b]
- depends_on:"id1,id2"
- dep_type:FS|SS|FF|SF, dep_lag:#
- assignees:"u1,u2" (legacy UI enforces single)
- notes:"..."
- estimate_mode:manual|rollup, estimate_minutes:#
- health:..., health_mode:auto|manual
- blocker:"text" / blockers:"a,b", blocker_kind:"..."

### Special open command

open "Project Name"
open calendar
open "Project Name" calendar
open kanban | gantt | dashboard

### Scheduling from CLI
- schedule task <id> start:"..." duration:"..."
- Duration strings accept:
  - 30 min, 2 hours, 2:30

### Archive/Restore from CLI
- archive task <id>
- restore task <id>

---

## 20) Settings

Stored in settings (user or project scope):
- ui.auto_archive_on_complete (boolean)
- capacity_minutes_per_day (number)
- users (local registry list or server directory cache)
- current_user_id
- theme settings

---

## 21) Export / Import

The legacy worker supported:
- export_data -> full JSON dump of items, dependencies, blockers, blocks, time_entries, tags, assignees, settings.
- import_data -> wipes and replaces with provided dataset.

---

## 22) Architecture (current)

### 22.1 Authoritative server model
- The server is the source of truth.
- Clients never mutate state directly.
- All writes occur through Ops.
- All reads occur through Queries.

### 22.2 Ops (writes)
Ops are named, validated mutations (transactions).

Rules:
- Ops validate invariants.
- Ops enforce permissions.
- Ops emit change events.

### 22.3 Queries (reads)
Queries return **view models**, not tables.

Rules:
- Queries compute all derived fields.
- Queries enforce scope rules.
- Queries return stable shapes.
- UI renders query outputs and does not implement domain rules.

### 22.4 Sync and invalidation
- Server emits invalidation events per project/user.
- Clients refetch affected views.
- Optimistic UI is allowed for drag interactions.

Current transport:
- Server-Sent Events (SSE)

---

## 23) Users, auth, and collaboration

- Users authenticate via OAuth.
- Projects have members with roles:
  - owner
  - editor
  - viewer
- Permissions are enforced server-side in Ops/Queries.
- Items have **single assignees**.
- User scope shows only assigned items (no parent inference).

---

## 24) Theming and UI system

- UI is built using Radix UI primitives and themes.
- Styling is driven by CSS tokens.
- Themes are configurable per user.
- Theme configuration is stored as JSON.
- Users may provide custom CSS snippets.

Principle:
> Tokens define the system. Components consume tokens.

---

## 25) Explicit non-goals (for now)

- Offline-first editing
- Automatic AI rescheduling
- Real-time cursor-level collaboration
- Multi-assignee tasks

---

## 26) Future-ready (not implemented yet)

### AI scheduling
- AI proposes Ops.
- User reviews and accepts.
- AI never writes directly.

### WebSockets
- SSE is replaceable.
- Same event semantics.

### Native apps
- Web is canonical client.
- Native shells consume same APIs.

---

## 27) Canonical invariants

- Scheduled blocks are the only schedule source of truth.
- Dependencies are edges between items.
- Subtask = task with parent task.
- Archive hides by default but does not delete data.
- Estimate modes:
  - manual = user-entered
  - rollup = sum of children

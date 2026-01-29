# Canonical invariants

These invariants come from section 27 of `spec.md` and must always hold.

- Scheduled blocks are the only schedule source of truth.
- Dependencies are edges between items.
- Subtask = task with parent task.
- Archive hides by default but does not delete data.
- Estimate modes:
  - manual = user-entered
  - rollup = sum of children

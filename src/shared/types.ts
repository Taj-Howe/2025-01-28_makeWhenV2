export type ItemType = "project" | "milestone" | "task";

export type ItemStatus =
  | "backlog"
  | "ready"
  | "in_progress"
  | "blocked"
  | "review"
  | "done"
  | "canceled";

export type EstimateMode = "manual" | "rollup";

export type HealthStatus = "on_track" | "at_risk" | "behind" | "ahead" | "unknown";

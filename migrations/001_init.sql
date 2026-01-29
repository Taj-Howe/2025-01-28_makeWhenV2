BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  user_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name text,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL CHECK (type IN ('project', 'milestone', 'task')),
  title text NOT NULL,
  parent_id uuid REFERENCES items(id) ON DELETE SET NULL,
  status text NOT NULL CHECK (status IN ('backlog', 'ready', 'in_progress', 'blocked', 'review', 'done', 'canceled')),
  priority integer NOT NULL DEFAULT 0,
  due_at bigint,
  estimate_mode text NOT NULL CHECK (estimate_mode IN ('manual', 'rollup')),
  estimate_minutes integer NOT NULL CHECK (estimate_minutes >= 0),
  health text NOT NULL CHECK (health IN ('on_track', 'at_risk', 'behind', 'ahead', 'unknown')),
  health_mode text NOT NULL CHECK (health_mode IN ('auto', 'manual')),
  notes text,
  sort_order integer NOT NULL,
  assignee_user_id uuid REFERENCES users(user_id),
  completed_at bigint,
  archived_at bigint,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);

CREATE INDEX IF NOT EXISTS items_parent_id_idx ON items(parent_id);
CREATE INDEX IF NOT EXISTS items_assignee_idx ON items(assignee_user_id);
CREATE INDEX IF NOT EXISTS items_type_idx ON items(type);
CREATE INDEX IF NOT EXISTS items_status_idx ON items(status);

CREATE TABLE IF NOT EXISTS projects (
  project_id uuid PRIMARY KEY REFERENCES items(id),
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS project_members (
  project_id uuid NOT NULL REFERENCES projects(project_id),
  user_id uuid NOT NULL REFERENCES users(user_id),
  role text NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
  created_at bigint NOT NULL,
  PRIMARY KEY (project_id, user_id)
);

CREATE TABLE IF NOT EXISTS scheduled_blocks (
  block_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL UNIQUE REFERENCES items(id),
  start_at bigint NOT NULL,
  duration_minutes integer NOT NULL CHECK (duration_minutes > 0),
  locked boolean NOT NULL DEFAULT false,
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'ai'))
);

CREATE INDEX IF NOT EXISTS scheduled_blocks_start_idx ON scheduled_blocks(start_at);

CREATE TABLE IF NOT EXISTS dependencies (
  item_id uuid NOT NULL REFERENCES items(id),
  depends_on_id uuid NOT NULL REFERENCES items(id),
  type text NOT NULL CHECK (type IN ('FS', 'SS', 'FF', 'SF')),
  lag_minutes integer NOT NULL DEFAULT 0 CHECK (lag_minutes >= 0),
  CONSTRAINT dependencies_unique_edge UNIQUE (item_id, depends_on_id),
  CONSTRAINT dependencies_no_self CHECK (item_id <> depends_on_id)
);

CREATE INDEX IF NOT EXISTS dependencies_depends_on_idx ON dependencies(depends_on_id);

CREATE TABLE IF NOT EXISTS blockers (
  blocker_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL REFERENCES items(id),
  kind text NOT NULL DEFAULT 'general',
  text text NOT NULL,
  created_at bigint NOT NULL,
  cleared_at bigint
);

CREATE INDEX IF NOT EXISTS blockers_item_id_idx ON blockers(item_id);

CREATE TABLE IF NOT EXISTS tags (
  tag_id bigserial PRIMARY KEY,
  name text NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS item_tags (
  item_id uuid NOT NULL REFERENCES items(id),
  tag_id bigint NOT NULL REFERENCES tags(tag_id),
  PRIMARY KEY (item_id, tag_id)
);

CREATE TABLE IF NOT EXISTS time_entries (
  entry_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL REFERENCES items(id),
  start_at bigint NOT NULL,
  end_at bigint,
  duration_minutes integer,
  note text,
  source text
);

CREATE INDEX IF NOT EXISTS time_entries_item_id_idx ON time_entries(item_id);

CREATE TABLE IF NOT EXISTS running_timers (
  item_id uuid PRIMARY KEY REFERENCES items(id),
  start_at bigint NOT NULL,
  note text
);

CREATE TABLE IF NOT EXISTS settings (
  user_id uuid PRIMARY KEY REFERENCES users(user_id),
  auto_archive_on_complete boolean NOT NULL DEFAULT false,
  capacity_minutes_per_day integer,
  theme_json jsonb,
  css_snippets text,
  updated_at bigint
);

CREATE TABLE IF NOT EXISTS op_log (
  op_id bigserial PRIMARY KEY,
  op_name text NOT NULL,
  actor_user_id uuid REFERENCES users(user_id),
  project_id uuid REFERENCES projects(project_id),
  payload jsonb NOT NULL,
  result jsonb,
  created_at bigint NOT NULL
);

COMMIT;

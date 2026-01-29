import type { PoolClient } from "pg";
import { requireAuth } from "@/server/auth";
import { publishInvalidation } from "@/server/sse";
import { withTransaction } from "@/server/db";

export type OpName =
  | "project.create"
  | "project.update"
  | "project.delete"
  | "project.member.add"
  | "project.member.remove"
  | "project.member.updateRole"
  | "item.create"
  | "item.update"
  | "item.delete"
  | "item.archive"
  | "item.restore"
  | "item.status.set"
  | "scheduled_block.upsert"
  | "scheduled_block.move"
  | "scheduled_block.resize"
  | "scheduled_block.delete"
  | "dependency.add"
  | "dependency.remove"
  | "dependency.update"
  | "blocker.add"
  | "blocker.clear"
  | "tag.add"
  | "tag.remove"
  | "timer.start"
  | "timer.stop"
  | "settings.update";

export type OpRequest = {
  name: OpName;
  payload: unknown;
};

export type OpResult =
  | { ok: true; result: unknown }
  | { ok: false; error: string; op: OpName; code: string; message: string; details?: unknown };

type Role = "owner" | "editor" | "viewer";

type ProjectMember = { role: Role };

type ItemRecord = {
  id: string;
  status: string;
  type: string;
};

const STATUS_VALUES = new Set([
  "backlog",
  "ready",
  "in_progress",
  "blocked",
  "review",
  "done",
  "canceled",
]);
const HEALTH_VALUES = new Set(["on_track", "at_risk", "behind", "ahead", "unknown"]);
const HEALTH_MODE_VALUES = new Set(["auto", "manual"]);
const ESTIMATE_MODE_VALUES = new Set(["manual", "rollup"]);
const DEP_TYPES = new Set(["FS", "SS", "FF", "SF"]);
const ROLE_VALUES = new Set(["owner", "editor", "viewer"]);

function assertNonEmptyString(value: unknown, error: string) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(error);
  }
}

function assertNumber(value: unknown, error: string) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(error);
  }
}

function assertNonNegativeNumber(value: unknown, error: string) {
  assertNumber(value, error);
  if (value < 0) {
    throw new Error(error);
  }
}

function assertPositiveNumber(value: unknown, error: string) {
  assertNumber(value, error);
  if (value <= 0) {
    throw new Error(error);
  }
}

function assertEnum(value: unknown, allowed: Set<string>, error: string) {
  if (value == null) return;
  if (typeof value !== "string" || !allowed.has(value)) {
    throw new Error(error);
  }
}

function assertInteger(value: unknown, error: string) {
  assertNumber(value, error);
  if (!Number.isInteger(value)) {
    throw new Error(error);
  }
}

function assertBoolean(value: unknown, error: string) {
  if (typeof value !== "boolean") {
    throw new Error(error);
  }
}

function nowMs(): number {
  return Date.now();
}

async function getProjectMember(
  client: PoolClient,
  projectId: string,
  userId: string,
): Promise<ProjectMember | null> {
  const { rows } = await client.query<ProjectMember>(
    "SELECT role FROM project_members WHERE project_id = $1 AND user_id = $2",
    [projectId, userId],
  );
  return rows[0] ?? null;
}

async function ensureUser(client: PoolClient, userId: string) {
  const now = nowMs();
  await client.query(
    `INSERT INTO users (user_id, display_name, created_at, updated_at)
     VALUES ($1, NULL, $2, $2)
     ON CONFLICT (user_id) DO UPDATE SET updated_at = EXCLUDED.updated_at`,
    [userId, now],
  );
}

async function requireProjectMember(
  client: PoolClient,
  projectId: string,
  userId: string,
): Promise<ProjectMember> {
  const member = await getProjectMember(client, projectId, userId);
  if (!member) {
    throw new Error("NOT_A_PROJECT_MEMBER");
  }
  return member;
}

async function requireProjectEditor(
  client: PoolClient,
  projectId: string,
  userId: string,
): Promise<ProjectMember> {
  const member = await requireProjectMember(client, projectId, userId);
  if (member.role === "viewer") {
    throw new Error("INSUFFICIENT_ROLE");
  }
  return member;
}

async function requireProjectOwner(
  client: PoolClient,
  projectId: string,
  userId: string,
): Promise<ProjectMember> {
  const member = await requireProjectMember(client, projectId, userId);
  if (member.role !== "owner") {
    throw new Error("INSUFFICIENT_ROLE");
  }
  return member;
}

async function getProjectIdForItem(
  client: PoolClient,
  itemId: string,
): Promise<string | null> {
  const { rows } = await client.query<{ id: string }>(
    `WITH RECURSIVE ancestors AS (
      SELECT id, parent_id, type
      FROM items
      WHERE id = $1
      UNION ALL
      SELECT i.id, i.parent_id, i.type
      FROM items i
      JOIN ancestors a ON a.parent_id = i.id
    )
    SELECT id FROM ancestors WHERE type = 'project' LIMIT 1`,
    [itemId],
  );
  return rows[0]?.id ?? null;
}

async function ensureAssigneeInProject(
  client: PoolClient,
  projectId: string,
  assigneeUserId: string | null,
) {
  if (!assigneeUserId) {
    return;
  }
  const { rows } = await client.query<{ user_id: string }>(
    "SELECT user_id FROM project_members WHERE project_id = $1 AND user_id = $2",
    [projectId, assigneeUserId],
  );
  if (!rows[0]) {
    throw new Error("ASSIGNEE_NOT_PROJECT_MEMBER");
  }
}

async function getAssigneeUserId(client: PoolClient, itemId: string): Promise<string | null> {
  const { rows } = await client.query<{ assignee_user_id: string | null }>(
    "SELECT assignee_user_id FROM items WHERE id = $1",
    [itemId],
  );
  return rows[0]?.assignee_user_id ?? null;
}

function publishUserInvalidation(userId: string | null, kind: string) {
  if (!userId) return;
  publishInvalidation({ scope: "user", scopeId: userId, kind });
}

async function getSettings(
  client: PoolClient,
  userId: string,
): Promise<{ auto_archive_on_complete: boolean } | null> {
  const { rows } = await client.query<{ auto_archive_on_complete: boolean }>(
    "SELECT auto_archive_on_complete FROM settings WHERE user_id = $1",
    [userId],
  );
  return rows[0] ?? null;
}

async function isItemBlocked(client: PoolClient, itemId: string): Promise<boolean> {
  const { rows: statusRows } = await client.query<ItemRecord>(
    "SELECT status FROM items WHERE id = $1",
    [itemId],
  );
  if (!statusRows[0]) {
    throw new Error("ITEM_NOT_FOUND");
  }
  if (statusRows[0].status === "blocked") {
    return true;
  }
  const { rows: blockerRows } = await client.query(
    "SELECT 1 FROM blockers WHERE item_id = $1 AND cleared_at IS NULL LIMIT 1",
    [itemId],
  );
  if (blockerRows[0]) {
    return true;
  }
  const { rows: depRows } = await client.query(
    `SELECT 1
     FROM dependencies d
     LEFT JOIN items i ON i.id = d.depends_on_id
     WHERE d.item_id = $1
       AND (i.id IS NULL OR i.status <> 'done')
     LIMIT 1`,
    [itemId],
  );
  return Boolean(depRows[0]);
}

async function assertNoDependencyCycle(
  client: PoolClient,
  itemId: string,
  dependsOnId: string,
) {
  const { rows } = await client.query(
    `WITH RECURSIVE chain AS (
      SELECT depends_on_id
      FROM dependencies
      WHERE item_id = $1
      UNION
      SELECT d.depends_on_id
      FROM dependencies d
      JOIN chain c ON d.item_id = c.depends_on_id
    )
    SELECT 1 FROM chain WHERE depends_on_id = $2 LIMIT 1`,
    [dependsOnId, itemId],
  );
  if (rows[0]) {
    throw new Error("DEPENDENCY_CYCLE");
  }
}

async function getSubtreeIds(client: PoolClient, rootId: string): Promise<string[]> {
  const { rows } = await client.query<{ id: string }>(
    `WITH RECURSIVE tree AS (
      SELECT id FROM items WHERE id = $1
      UNION ALL
      SELECT i.id FROM items i
      JOIN tree t ON i.parent_id = t.id
    )
    SELECT id FROM tree`,
    [rootId],
  );
  return rows.map((row) => row.id);
}

async function archiveSubtree(
  client: PoolClient,
  rootId: string,
  archivedAt: number | null,
) {
  await client.query(
    `WITH RECURSIVE tree AS (
      SELECT id FROM items WHERE id = $1
      UNION ALL
      SELECT i.id FROM items i
      JOIN tree t ON i.parent_id = t.id
    )
    UPDATE items
    SET archived_at = $2, updated_at = $3
    WHERE id IN (SELECT id FROM tree)`,
    [rootId, archivedAt, nowMs()],
  );
}

async function deleteSubtree(client: PoolClient, rootId: string) {
  await client.query(
    `WITH RECURSIVE tree AS (
      SELECT id FROM items WHERE id = $1
      UNION ALL
      SELECT i.id FROM items i
      JOIN tree t ON i.parent_id = t.id
    )
    DELETE FROM item_tags WHERE item_id IN (SELECT id FROM tree)`,
    [rootId],
  );
  await client.query(
    `WITH RECURSIVE tree AS (
      SELECT id FROM items WHERE id = $1
      UNION ALL
      SELECT i.id FROM items i
      JOIN tree t ON i.parent_id = t.id
    )
    DELETE FROM blockers WHERE item_id IN (SELECT id FROM tree)`,
    [rootId],
  );
  await client.query(
    `WITH RECURSIVE tree AS (
      SELECT id FROM items WHERE id = $1
      UNION ALL
      SELECT i.id FROM items i
      JOIN tree t ON i.parent_id = t.id
    )
    DELETE FROM scheduled_blocks WHERE item_id IN (SELECT id FROM tree)`,
    [rootId],
  );
  await client.query(
    `WITH RECURSIVE tree AS (
      SELECT id FROM items WHERE id = $1
      UNION ALL
      SELECT i.id FROM items i
      JOIN tree t ON i.parent_id = t.id
    )
    DELETE FROM running_timers WHERE item_id IN (SELECT id FROM tree)`,
    [rootId],
  );
  await client.query(
    `WITH RECURSIVE tree AS (
      SELECT id FROM items WHERE id = $1
      UNION ALL
      SELECT i.id FROM items i
      JOIN tree t ON i.parent_id = t.id
    )
    DELETE FROM time_entries WHERE item_id IN (SELECT id FROM tree)`,
    [rootId],
  );
  await client.query(
    `WITH RECURSIVE tree AS (
      SELECT id FROM items WHERE id = $1
      UNION ALL
      SELECT i.id FROM items i
      JOIN tree t ON i.parent_id = t.id
    )
    DELETE FROM dependencies
    WHERE item_id IN (SELECT id FROM tree)
       OR depends_on_id IN (SELECT id FROM tree)`,
    [rootId],
  );
  await client.query(
    `WITH RECURSIVE tree AS (
      SELECT id FROM items WHERE id = $1
      UNION ALL
      SELECT i.id FROM items i
      JOIN tree t ON i.parent_id = t.id
    )
    DELETE FROM items WHERE id IN (SELECT id FROM tree)`,
    [rootId],
  );
}

async function recordOp(
  client: PoolClient,
  opName: string,
  actorUserId: string,
  projectId: string | null,
  payload: unknown,
  result: unknown,
) {
  await client.query(
    "INSERT INTO op_log (op_name, actor_user_id, project_id, payload, result, created_at) VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6)",
    [opName, actorUserId, projectId, JSON.stringify(payload), JSON.stringify(result), nowMs()],
  );
}

export async function runOp(request: OpRequest): Promise<OpResult> {
  try {
    const auth = requireAuth();
    const result = await withTransaction(async (client) => {
      await ensureUser(client, auth.userId);
      switch (request.name) {
        case "project.create": {
          const payload = request.payload as {
            title: string;
            notes?: string | null;
          };
          assertNonEmptyString(payload.title, "INVALID_TITLE");
          const now = nowMs();
          const itemId = (await client.query<{ id: string }>(
            `INSERT INTO items
             (type, title, parent_id, status, priority, due_at, estimate_mode, estimate_minutes, health, health_mode, notes, sort_order, assignee_user_id, completed_at, archived_at, created_at, updated_at)
             VALUES ('project', $1, NULL, 'backlog', 0, NULL, 'rollup', 0, 'unknown', 'auto', $2, 0, NULL, NULL, NULL, $3, $3)
             RETURNING id`,
            [payload.title, payload.notes ?? null, now],
          )).rows[0].id;

          await client.query(
            "INSERT INTO projects (project_id, created_at, updated_at) VALUES ($1, $2, $3)",
            [itemId, now, now],
          );

          await client.query(
            "INSERT INTO project_members (project_id, user_id, role, created_at) VALUES ($1, $2, 'owner', $3)",
            [itemId, auth.userId, now],
          );

          await recordOp(client, request.name, auth.userId, itemId, request.payload, {
            project_id: itemId,
          });

          publishInvalidation({ scope: "project", scopeId: itemId, kind: request.name });
          publishUserInvalidation(auth.userId, request.name);

          return { project_id: itemId };
        }
        case "project.update": {
          const payload = request.payload as {
            project_id: string;
            title?: string;
            notes?: string | null;
          };
          if (payload.title !== undefined) {
            assertNonEmptyString(payload.title, "INVALID_TITLE");
          }
          await requireProjectEditor(client, payload.project_id, auth.userId);
          const now = nowMs();
          await client.query(
            `UPDATE items
             SET title = COALESCE($2, title),
                 notes = COALESCE($3, notes),
                 updated_at = $4
             WHERE id = $1`,
            [payload.project_id, payload.title ?? null, payload.notes ?? null, now],
          );
          await client.query(
            "UPDATE projects SET updated_at = $2 WHERE project_id = $1",
            [payload.project_id, now],
          );
          await recordOp(client, request.name, auth.userId, payload.project_id, request.payload, {
            ok: true,
          });
          publishInvalidation({
            scope: "project",
            scopeId: payload.project_id,
            kind: request.name,
          });
          publishUserInvalidation(auth.userId, request.name);
          return { ok: true };
        }
        case "project.delete": {
          const payload = request.payload as { project_id: string };
          await requireProjectOwner(client, payload.project_id, auth.userId);
          const { rows: memberRows } = await client.query<{ user_id: string }>(
            "SELECT user_id FROM project_members WHERE project_id = $1",
            [payload.project_id],
          );
          await deleteSubtree(client, payload.project_id);
          await client.query("DELETE FROM project_members WHERE project_id = $1", [
            payload.project_id,
          ]);
          await client.query("DELETE FROM projects WHERE project_id = $1", [payload.project_id]);
          await recordOp(client, request.name, auth.userId, payload.project_id, request.payload, {
            ok: true,
          });
          publishInvalidation({
            scope: "project",
            scopeId: payload.project_id,
            kind: request.name,
          });
          for (const member of memberRows) {
            publishUserInvalidation(member.user_id, request.name);
          }
          return { ok: true };
        }
        case "project.member.add": {
          const payload = request.payload as {
            project_id: string;
            user_id: string;
            role: Role;
          };
          assertEnum(payload.role, ROLE_VALUES, "INVALID_ROLE");
          await requireProjectOwner(client, payload.project_id, auth.userId);
          await ensureUser(client, payload.user_id);
          await client.query(
            "INSERT INTO project_members (project_id, user_id, role, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT (project_id, user_id) DO NOTHING",
            [payload.project_id, payload.user_id, payload.role, nowMs()],
          );
          await recordOp(client, request.name, auth.userId, payload.project_id, request.payload, {
            ok: true,
          });
          publishInvalidation({
            scope: "project",
            scopeId: payload.project_id,
            kind: request.name,
          });
          publishUserInvalidation(payload.user_id, request.name);
          return { ok: true };
        }
        case "project.member.remove": {
          const payload = request.payload as { project_id: string; user_id: string };
          await requireProjectOwner(client, payload.project_id, auth.userId);
          await client.query(
            "DELETE FROM project_members WHERE project_id = $1 AND user_id = $2",
            [payload.project_id, payload.user_id],
          );
          await recordOp(client, request.name, auth.userId, payload.project_id, request.payload, {
            ok: true,
          });
          publishInvalidation({
            scope: "project",
            scopeId: payload.project_id,
            kind: request.name,
          });
          publishUserInvalidation(payload.user_id, request.name);
          return { ok: true };
        }
        case "project.member.updateRole": {
          const payload = request.payload as {
            project_id: string;
            user_id: string;
            role: Role;
          };
          assertEnum(payload.role, ROLE_VALUES, "INVALID_ROLE");
          await requireProjectOwner(client, payload.project_id, auth.userId);
          await ensureUser(client, payload.user_id);
          await client.query(
            "UPDATE project_members SET role = $3 WHERE project_id = $1 AND user_id = $2",
            [payload.project_id, payload.user_id, payload.role],
          );
          await recordOp(client, request.name, auth.userId, payload.project_id, request.payload, {
            ok: true,
          });
          publishInvalidation({
            scope: "project",
            scopeId: payload.project_id,
            kind: request.name,
          });
          publishUserInvalidation(payload.user_id, request.name);
          return { ok: true };
        }
        case "item.create": {
          const payload = request.payload as {
            project_id?: string | null;
            type: "task" | "milestone";
            title: string;
            parent_id: string | null;
            estimate_minutes?: number;
            status?: string;
            priority?: number;
            due_at?: number | null;
            estimate_mode?: "manual" | "rollup";
            health?: string;
            health_mode?: string;
            notes?: string | null;
            assignee_user_id?: string | null;
          };
          assertNonEmptyString(payload.title, "INVALID_TITLE");
          if (payload.estimate_minutes !== undefined) {
            assertNonNegativeNumber(payload.estimate_minutes, "INVALID_ESTIMATE");
          }
          if (payload.priority !== undefined) {
            assertInteger(payload.priority, "INVALID_PRIORITY");
          }
          if (payload.due_at !== undefined && payload.due_at !== null) {
            assertNumber(payload.due_at, "INVALID_DUE_AT");
          }
          assertEnum(payload.status, STATUS_VALUES, "INVALID_STATUS");
          assertEnum(payload.health, HEALTH_VALUES, "INVALID_HEALTH");
          assertEnum(payload.health_mode, HEALTH_MODE_VALUES, "INVALID_HEALTH_MODE");
          assertEnum(payload.estimate_mode, ESTIMATE_MODE_VALUES, "INVALID_ESTIMATE_MODE");
          const projectId = payload.project_id ?? null;
          if (projectId) {
            await requireProjectEditor(client, projectId, auth.userId);
            await ensureAssigneeInProject(client, projectId, payload.assignee_user_id ?? null);
            if (payload.parent_id) {
              const parentProjectId = await getProjectIdForItem(client, payload.parent_id);
              if (parentProjectId && parentProjectId !== projectId) {
                throw new Error("PARENT_NOT_IN_PROJECT");
              }
            }
          } else {
            if (payload.type !== "task" || payload.parent_id !== null) {
              throw new Error("PROJECT_ID_REQUIRED");
            }
          }

          const { rows } = await client.query<{ max: number | null }>(
            "SELECT MAX(sort_order) as max FROM items WHERE parent_id IS NOT DISTINCT FROM $1",
            [payload.parent_id],
          );
          const nextSort = (rows[0]?.max ?? 0) + 1;
          const estimateMode =
            payload.estimate_mode ?? (payload.type === "task" ? "manual" : "rollup");
          const estimateMinutes =
            payload.estimate_minutes ??
            (payload.type === "task" ? 15 : 0);
          const now = nowMs();
          const result = await client.query<{ id: string }>(
            `INSERT INTO items
             (type, title, parent_id, status, priority, due_at, estimate_mode, estimate_minutes, health, health_mode, notes, sort_order, assignee_user_id, completed_at, archived_at, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, NULL, NULL, $14, $14)
             RETURNING id`,
            [
              payload.type,
              payload.title,
              payload.parent_id,
              payload.status ?? "backlog",
              payload.priority ?? 0,
              payload.due_at ?? null,
              estimateMode,
              estimateMinutes,
              payload.health ?? "unknown",
              payload.health_mode ?? "auto",
              payload.notes ?? null,
              nextSort,
              payload.assignee_user_id ?? null,
              now,
            ],
          );

          await recordOp(client, request.name, auth.userId, payload.project_id, request.payload, {
            item_id: result.rows[0].id,
          });
          if (projectId) {
            publishInvalidation({
              scope: "project",
              scopeId: projectId,
              kind: request.name,
            });
          }
          publishUserInvalidation(auth.userId, request.name);
          if (payload.assignee_user_id && payload.assignee_user_id !== auth.userId) {
            publishUserInvalidation(payload.assignee_user_id, request.name);
          }
          return { item_id: result.rows[0].id };
        }
        case "item.update": {
          const payload = request.payload as {
            project_id: string;
            item_id: string;
            title?: string;
            parent_id?: string | null;
            priority?: number;
            due_at?: number | null;
            estimate_mode?: "manual" | "rollup";
            estimate_minutes?: number;
            health?: string;
            health_mode?: string;
            notes?: string | null;
            assignee_user_id?: string | null;
            sort_order?: number;
          };
          if (payload.title !== undefined) {
            assertNonEmptyString(payload.title, "INVALID_TITLE");
          }
          if (payload.priority !== undefined) {
            assertInteger(payload.priority, "INVALID_PRIORITY");
          }
          if (payload.due_at !== undefined && payload.due_at !== null) {
            assertNumber(payload.due_at, "INVALID_DUE_AT");
          }
          if (payload.estimate_minutes !== undefined) {
            assertNonNegativeNumber(payload.estimate_minutes, "INVALID_ESTIMATE");
          }
          if (payload.sort_order !== undefined) {
            assertInteger(payload.sort_order, "INVALID_SORT_ORDER");
          }
          assertEnum(payload.estimate_mode, ESTIMATE_MODE_VALUES, "INVALID_ESTIMATE_MODE");
          assertEnum(payload.health, HEALTH_VALUES, "INVALID_HEALTH");
          assertEnum(payload.health_mode, HEALTH_MODE_VALUES, "INVALID_HEALTH_MODE");
          await requireProjectEditor(client, payload.project_id, auth.userId);
          const hasParentId = Object.prototype.hasOwnProperty.call(payload, "parent_id");
          const hasAssignee = Object.prototype.hasOwnProperty.call(payload, "assignee_user_id");
          const previousAssignee = hasAssignee
            ? await getAssigneeUserId(client, payload.item_id)
            : null;
          if (hasAssignee) {
            await ensureAssigneeInProject(
              client,
              payload.project_id,
              payload.assignee_user_id ?? null,
            );
          }
          if (payload.parent_id) {
            const parentProjectId = await getProjectIdForItem(client, payload.parent_id);
            if (parentProjectId && parentProjectId !== payload.project_id) {
              throw new Error("PARENT_NOT_IN_PROJECT");
            }
          }
          const now = nowMs();
          await client.query(
            `UPDATE items
             SET title = COALESCE($2, title),
                 priority = COALESCE($3, priority),
                 due_at = COALESCE($4, due_at),
                 estimate_mode = COALESCE($5, estimate_mode),
                 estimate_minutes = COALESCE($6, estimate_minutes),
                 health = COALESCE($7, health),
                 health_mode = COALESCE($8, health_mode),
                 notes = COALESCE($9, notes),
                 sort_order = COALESCE($10, sort_order),
                 updated_at = $11
             WHERE id = $1`,
            [
              payload.item_id,
              payload.title ?? null,
              payload.priority ?? null,
              payload.due_at ?? null,
              payload.estimate_mode ?? null,
              payload.estimate_minutes ?? null,
              payload.health ?? null,
              payload.health_mode ?? null,
              payload.notes ?? null,
              payload.sort_order ?? null,
              now,
            ],
          );
          if (hasParentId) {
            await client.query("UPDATE items SET parent_id = $2, updated_at = $3 WHERE id = $1", [
              payload.item_id,
              payload.parent_id ?? null,
              now,
            ]);
          }
          if (hasAssignee) {
            await client.query(
              "UPDATE items SET assignee_user_id = $2, updated_at = $3 WHERE id = $1",
              [payload.item_id, payload.assignee_user_id ?? null, now],
            );
          }
          await recordOp(client, request.name, auth.userId, payload.project_id, request.payload, {
            ok: true,
          });
          publishInvalidation({
            scope: "project",
            scopeId: payload.project_id,
            kind: request.name,
          });
          publishUserInvalidation(auth.userId, request.name);
          if (hasAssignee) {
            const nextAssignee = payload.assignee_user_id ?? null;
            if (previousAssignee && previousAssignee !== auth.userId) {
              publishUserInvalidation(previousAssignee, request.name);
            }
            if (nextAssignee && nextAssignee !== auth.userId) {
              publishUserInvalidation(nextAssignee, request.name);
            }
          }
          return { ok: true };
        }
        case "item.delete": {
          const payload = request.payload as { project_id: string; item_id: string };
          await requireProjectEditor(client, payload.project_id, auth.userId);
          const assignee = await getAssigneeUserId(client, payload.item_id);
          await deleteSubtree(client, payload.item_id);
          await recordOp(client, request.name, auth.userId, payload.project_id, request.payload, {
            ok: true,
          });
          publishInvalidation({
            scope: "project",
            scopeId: payload.project_id,
            kind: request.name,
          });
          publishUserInvalidation(auth.userId, request.name);
          if (assignee && assignee !== auth.userId) {
            publishUserInvalidation(assignee, request.name);
          }
          return { ok: true };
        }
        case "item.archive": {
          const payload = request.payload as { project_id: string; item_id: string };
          await requireProjectEditor(client, payload.project_id, auth.userId);
          await archiveSubtree(client, payload.item_id, nowMs());
          await recordOp(client, request.name, auth.userId, payload.project_id, request.payload, {
            ok: true,
          });
          publishInvalidation({
            scope: "project",
            scopeId: payload.project_id,
            kind: request.name,
          });
          publishUserInvalidation(auth.userId, request.name);
          return { ok: true };
        }
        case "item.restore": {
          const payload = request.payload as { project_id: string; item_id: string };
          await requireProjectEditor(client, payload.project_id, auth.userId);
          await archiveSubtree(client, payload.item_id, null);
          await recordOp(client, request.name, auth.userId, payload.project_id, request.payload, {
            ok: true,
          });
          publishInvalidation({
            scope: "project",
            scopeId: payload.project_id,
            kind: request.name,
          });
          publishUserInvalidation(auth.userId, request.name);
          return { ok: true };
        }
        case "item.status.set": {
          const payload = request.payload as {
            project_id: string;
            item_id: string;
            status: string;
            override_blocked?: boolean;
          };
          assertEnum(payload.status, STATUS_VALUES, "INVALID_STATUS");
          await requireProjectEditor(client, payload.project_id, auth.userId);
          const assignee = await getAssigneeUserId(client, payload.item_id);
          if (payload.status === "in_progress") {
            const blocked = await isItemBlocked(client, payload.item_id);
            if (blocked && !payload.override_blocked) {
              throw new Error("ITEM_BLOCKED");
            }
          }
          const now = nowMs();
          const completedAt = payload.status === "done" ? now : null;
          await client.query(
            "UPDATE items SET status = $2, completed_at = COALESCE(completed_at, $3), updated_at = $4 WHERE id = $1",
            [payload.item_id, payload.status, completedAt, now],
          );
          const settings = await getSettings(client, auth.userId);
          if (payload.status === "done" && settings?.auto_archive_on_complete) {
            await archiveSubtree(client, payload.item_id, now);
          }
          await recordOp(client, request.name, auth.userId, payload.project_id, request.payload, {
            ok: true,
          });
          publishInvalidation({
            scope: "project",
            scopeId: payload.project_id,
            kind: request.name,
          });
          publishUserInvalidation(auth.userId, request.name);
          if (assignee && assignee !== auth.userId) {
            publishUserInvalidation(assignee, request.name);
          }
          return { ok: true };
        }
        case "scheduled_block.upsert": {
          const payload = request.payload as {
            project_id?: string | null;
            item_id: string;
            start_at: number;
            duration_minutes: number;
            locked?: boolean;
            source?: "manual" | "ai";
          };
          assertNumber(payload.start_at, "INVALID_START_AT");
          assertPositiveNumber(payload.duration_minutes, "INVALID_DURATION");
          const projectId =
            payload.project_id ?? (await getProjectIdForItem(client, payload.item_id));
          if (projectId) {
            await requireProjectEditor(client, projectId, auth.userId);
          }
          const assignee = await getAssigneeUserId(client, payload.item_id);
          await client.query(
            `INSERT INTO scheduled_blocks (item_id, start_at, duration_minutes, locked, source)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (item_id)
             DO UPDATE SET start_at = EXCLUDED.start_at,
                           duration_minutes = EXCLUDED.duration_minutes,
                           locked = EXCLUDED.locked,
                           source = EXCLUDED.source`,
            [
              payload.item_id,
              payload.start_at,
              payload.duration_minutes,
              payload.locked ?? false,
              payload.source ?? "manual",
            ],
          );
          await recordOp(client, request.name, auth.userId, projectId, request.payload, {
            ok: true,
          });
          if (projectId) {
            publishInvalidation({
              scope: "project",
              scopeId: projectId,
              kind: request.name,
            });
          }
          publishUserInvalidation(auth.userId, request.name);
          if (assignee && assignee !== auth.userId) {
            publishUserInvalidation(assignee, request.name);
          }
          return { ok: true };
        }
        case "scheduled_block.move": {
          const payload = request.payload as {
            project_id?: string | null;
            item_id: string;
            start_at: number;
          };
          assertNumber(payload.start_at, "INVALID_START_AT");
          const projectId =
            payload.project_id ?? (await getProjectIdForItem(client, payload.item_id));
          if (projectId) {
            await requireProjectEditor(client, projectId, auth.userId);
          }
          const assignee = await getAssigneeUserId(client, payload.item_id);
          await client.query(
            "UPDATE scheduled_blocks SET start_at = $2 WHERE item_id = $1",
            [payload.item_id, payload.start_at],
          );
          await recordOp(client, request.name, auth.userId, projectId, request.payload, {
            ok: true,
          });
          if (projectId) {
            publishInvalidation({
              scope: "project",
              scopeId: projectId,
              kind: request.name,
            });
          }
          publishUserInvalidation(auth.userId, request.name);
          if (assignee && assignee !== auth.userId) {
            publishUserInvalidation(assignee, request.name);
          }
          return { ok: true };
        }
        case "scheduled_block.resize": {
          const payload = request.payload as {
            project_id?: string | null;
            item_id: string;
            duration_minutes: number;
          };
          assertPositiveNumber(payload.duration_minutes, "INVALID_DURATION");
          const projectId =
            payload.project_id ?? (await getProjectIdForItem(client, payload.item_id));
          if (projectId) {
            await requireProjectEditor(client, projectId, auth.userId);
          }
          const assignee = await getAssigneeUserId(client, payload.item_id);
          await client.query(
            "UPDATE scheduled_blocks SET duration_minutes = $2 WHERE item_id = $1",
            [payload.item_id, payload.duration_minutes],
          );
          await client.query("UPDATE items SET estimate_minutes = $2, updated_at = $3 WHERE id = $1", [
            payload.item_id,
            payload.duration_minutes,
            nowMs(),
          ]);
          await recordOp(client, request.name, auth.userId, projectId, request.payload, {
            ok: true,
          });
          if (projectId) {
            publishInvalidation({
              scope: "project",
              scopeId: projectId,
              kind: request.name,
            });
          }
          publishUserInvalidation(auth.userId, request.name);
          if (assignee && assignee !== auth.userId) {
            publishUserInvalidation(assignee, request.name);
          }
          return { ok: true };
        }
        case "scheduled_block.delete": {
          const payload = request.payload as { project_id?: string | null; item_id: string };
          const projectId =
            payload.project_id ?? (await getProjectIdForItem(client, payload.item_id));
          if (projectId) {
            await requireProjectEditor(client, projectId, auth.userId);
          }
          const assignee = await getAssigneeUserId(client, payload.item_id);
          await client.query("DELETE FROM scheduled_blocks WHERE item_id = $1", [
            payload.item_id,
          ]);
          await recordOp(client, request.name, auth.userId, projectId, request.payload, {
            ok: true,
          });
          if (projectId) {
            publishInvalidation({
              scope: "project",
              scopeId: projectId,
              kind: request.name,
            });
          }
          publishUserInvalidation(auth.userId, request.name);
          if (assignee && assignee !== auth.userId) {
            publishUserInvalidation(assignee, request.name);
          }
          return { ok: true };
        }
        case "dependency.add": {
          const payload = request.payload as {
            project_id: string;
            item_id: string;
            depends_on_id: string;
            type?: "FS" | "SS" | "FF" | "SF";
            lag_minutes?: number;
          };
          assertEnum(payload.type, DEP_TYPES, "INVALID_DEP_TYPE");
          if (payload.lag_minutes !== undefined) {
            assertNonNegativeNumber(payload.lag_minutes, "INVALID_LAG");
          }
          await requireProjectEditor(client, payload.project_id, auth.userId);
          if (payload.item_id === payload.depends_on_id) {
            throw new Error("DEPENDENCY_SELF");
          }
          const itemProjectId = await getProjectIdForItem(client, payload.item_id);
          const dependsProjectId = await getProjectIdForItem(client, payload.depends_on_id);
          if (itemProjectId !== payload.project_id || dependsProjectId !== payload.project_id) {
            throw new Error("DEPENDENCY_PROJECT_MISMATCH");
          }
          await assertNoDependencyCycle(client, payload.item_id, payload.depends_on_id);
          await client.query(
            `INSERT INTO dependencies (item_id, depends_on_id, type, lag_minutes)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (item_id, depends_on_id)
             DO UPDATE SET type = EXCLUDED.type, lag_minutes = EXCLUDED.lag_minutes`,
            [
              payload.item_id,
              payload.depends_on_id,
              payload.type ?? "FS",
              payload.lag_minutes ?? 0,
            ],
          );
          await recordOp(client, request.name, auth.userId, payload.project_id, request.payload, {
            ok: true,
          });
          publishInvalidation({
            scope: "project",
            scopeId: payload.project_id,
            kind: request.name,
          });
          publishUserInvalidation(auth.userId, request.name);
          return { ok: true };
        }
        case "dependency.remove": {
          const payload = request.payload as {
            project_id: string;
            item_id: string;
            depends_on_id: string;
          };
          await requireProjectEditor(client, payload.project_id, auth.userId);
          await client.query(
            "DELETE FROM dependencies WHERE item_id = $1 AND depends_on_id = $2",
            [payload.item_id, payload.depends_on_id],
          );
          await recordOp(client, request.name, auth.userId, payload.project_id, request.payload, {
            ok: true,
          });
          publishInvalidation({
            scope: "project",
            scopeId: payload.project_id,
            kind: request.name,
          });
          publishUserInvalidation(auth.userId, request.name);
          return { ok: true };
        }
        case "dependency.update": {
          const payload = request.payload as {
            project_id: string;
            item_id: string;
            depends_on_id: string;
            type?: "FS" | "SS" | "FF" | "SF";
            lag_minutes?: number;
          };
          assertEnum(payload.type, DEP_TYPES, "INVALID_DEP_TYPE");
          if (payload.lag_minutes !== undefined) {
            assertNonNegativeNumber(payload.lag_minutes, "INVALID_LAG");
          }
          await requireProjectEditor(client, payload.project_id, auth.userId);
          await client.query(
            "UPDATE dependencies SET type = COALESCE($3, type), lag_minutes = COALESCE($4, lag_minutes) WHERE item_id = $1 AND depends_on_id = $2",
            [payload.item_id, payload.depends_on_id, payload.type ?? null, payload.lag_minutes ?? null],
          );
          await recordOp(client, request.name, auth.userId, payload.project_id, request.payload, {
            ok: true,
          });
          publishInvalidation({
            scope: "project",
            scopeId: payload.project_id,
            kind: request.name,
          });
          publishUserInvalidation(auth.userId, request.name);
          return { ok: true };
        }
        case "blocker.add": {
          const payload = request.payload as {
            project_id: string;
            item_id: string;
            text: string;
            kind?: string;
          };
          assertNonEmptyString(payload.text, "INVALID_BLOCKER_TEXT");
          await requireProjectEditor(client, payload.project_id, auth.userId);
          await client.query(
            "INSERT INTO blockers (item_id, kind, text, created_at) VALUES ($1, $2, $3, $4)",
            [payload.item_id, payload.kind ?? "general", payload.text, nowMs()],
          );
          await recordOp(client, request.name, auth.userId, payload.project_id, request.payload, {
            ok: true,
          });
          publishInvalidation({
            scope: "project",
            scopeId: payload.project_id,
            kind: request.name,
          });
          publishUserInvalidation(auth.userId, request.name);
          return { ok: true };
        }
        case "blocker.clear": {
          const payload = request.payload as { project_id: string; blocker_id: string };
          await requireProjectEditor(client, payload.project_id, auth.userId);
          await client.query("UPDATE blockers SET cleared_at = $2 WHERE blocker_id = $1", [
            payload.blocker_id,
            nowMs(),
          ]);
          await recordOp(client, request.name, auth.userId, payload.project_id, request.payload, {
            ok: true,
          });
          publishInvalidation({
            scope: "project",
            scopeId: payload.project_id,
            kind: request.name,
          });
          publishUserInvalidation(auth.userId, request.name);
          return { ok: true };
        }
        case "tag.add": {
          const payload = request.payload as {
            project_id: string;
            item_id: string;
            tag: string;
          };
          assertNonEmptyString(payload.tag, "INVALID_TAG");
          await requireProjectEditor(client, payload.project_id, auth.userId);
          const itemProjectId = await getProjectIdForItem(client, payload.item_id);
          if (itemProjectId !== payload.project_id) {
            throw new Error("TAG_PROJECT_MISMATCH");
          }
          const { rows } = await client.query<{ tag_id: number }>(
            `INSERT INTO tags (name)
             VALUES ($1)
             ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name
             RETURNING tag_id`,
            [payload.tag.trim()],
          );
          const tagId = rows[0]?.tag_id;
          if (tagId) {
            await client.query(
              "INSERT INTO item_tags (item_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
              [payload.item_id, tagId],
            );
          }
          await recordOp(client, request.name, auth.userId, payload.project_id, request.payload, {
            ok: true,
          });
          publishInvalidation({
            scope: "project",
            scopeId: payload.project_id,
            kind: request.name,
          });
          publishUserInvalidation(auth.userId, request.name);
          return { ok: true };
        }
        case "tag.remove": {
          const payload = request.payload as {
            project_id: string;
            item_id: string;
            tag: string;
          };
          assertNonEmptyString(payload.tag, "INVALID_TAG");
          await requireProjectEditor(client, payload.project_id, auth.userId);
          await client.query(
            `DELETE FROM item_tags
             WHERE item_id = $1
               AND tag_id = (SELECT tag_id FROM tags WHERE name = $2)`,
            [payload.item_id, payload.tag.trim()],
          );
          await recordOp(client, request.name, auth.userId, payload.project_id, request.payload, {
            ok: true,
          });
          publishInvalidation({
            scope: "project",
            scopeId: payload.project_id,
            kind: request.name,
          });
          publishUserInvalidation(auth.userId, request.name);
          return { ok: true };
        }
        case "timer.start": {
          const payload = request.payload as { project_id: string; item_id: string; note?: string };
          await requireProjectEditor(client, payload.project_id, auth.userId);
          const { rows: runningRows } = await client.query(
            "SELECT 1 FROM running_timers WHERE item_id = $1",
            [payload.item_id],
          );
          if (runningRows[0]) {
            throw new Error("TIMER_ALREADY_RUNNING");
          }
          await client.query(
            `INSERT INTO running_timers (item_id, start_at, note)
             VALUES ($1, $2, $3)`,
            [payload.item_id, nowMs(), payload.note ?? null],
          );
          await recordOp(client, request.name, auth.userId, payload.project_id, request.payload, {
            ok: true,
          });
          publishInvalidation({
            scope: "project",
            scopeId: payload.project_id,
            kind: request.name,
          });
          publishUserInvalidation(auth.userId, request.name);
          return { ok: true };
        }
        case "timer.stop": {
          const payload = request.payload as { project_id: string; item_id: string };
          await requireProjectEditor(client, payload.project_id, auth.userId);
          const { rows } = await client.query<{ start_at: number; note: string | null }>(
            "SELECT start_at, note FROM running_timers WHERE item_id = $1",
            [payload.item_id],
          );
          if (!rows[0]) {
            throw new Error("TIMER_NOT_RUNNING");
          }
          const startAt = rows[0].start_at;
          const endAt = nowMs();
          const durationMinutes = Math.max(0, Math.round((endAt - startAt) / 60000));
          await client.query(
            `INSERT INTO time_entries (item_id, start_at, end_at, duration_minutes, note, source)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [payload.item_id, startAt, endAt, durationMinutes, rows[0].note, "timer"],
          );
          await client.query("DELETE FROM running_timers WHERE item_id = $1", [payload.item_id]);
          await recordOp(client, request.name, auth.userId, payload.project_id, request.payload, {
            ok: true,
          });
          publishInvalidation({
            scope: "project",
            scopeId: payload.project_id,
            kind: request.name,
          });
          publishUserInvalidation(auth.userId, request.name);
          return { ok: true };
        }
        case "settings.update": {
          const payload = request.payload as {
            auto_archive_on_complete?: boolean;
            capacity_minutes_per_day?: number | null;
            theme_json?: unknown;
            css_snippets?: string | null;
          };
          if (payload.auto_archive_on_complete !== undefined) {
            assertBoolean(payload.auto_archive_on_complete, "INVALID_AUTO_ARCHIVE");
          }
          if (payload.capacity_minutes_per_day !== undefined && payload.capacity_minutes_per_day !== null) {
            assertNonNegativeNumber(payload.capacity_minutes_per_day, "INVALID_CAPACITY");
          }
          if (payload.css_snippets !== undefined && payload.css_snippets !== null && typeof payload.css_snippets !== "string") {
            throw new Error("INVALID_CSS_SNIPPETS");
          }

          const { rows } = await client.query<{
            auto_archive_on_complete: boolean;
            capacity_minutes_per_day: number | null;
            theme_json: unknown;
            css_snippets: string | null;
          }>(
            "SELECT auto_archive_on_complete, capacity_minutes_per_day, theme_json, css_snippets FROM settings WHERE user_id = $1",
            [auth.userId],
          );
          const current = rows[0] ?? {
            auto_archive_on_complete: false,
            capacity_minutes_per_day: null,
            theme_json: null,
            css_snippets: null,
          };

          const next = {
            auto_archive_on_complete:
              payload.auto_archive_on_complete ?? current.auto_archive_on_complete,
            capacity_minutes_per_day:
              payload.capacity_minutes_per_day ?? current.capacity_minutes_per_day,
            theme_json: payload.theme_json ?? current.theme_json,
            css_snippets: payload.css_snippets ?? current.css_snippets,
          };

          await client.query(
            `INSERT INTO settings (user_id, auto_archive_on_complete, capacity_minutes_per_day, theme_json, css_snippets, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (user_id)
             DO UPDATE SET auto_archive_on_complete = EXCLUDED.auto_archive_on_complete,
                           capacity_minutes_per_day = EXCLUDED.capacity_minutes_per_day,
                           theme_json = EXCLUDED.theme_json,
                           css_snippets = EXCLUDED.css_snippets,
                           updated_at = EXCLUDED.updated_at`,
            [
              auth.userId,
              next.auto_archive_on_complete,
              next.capacity_minutes_per_day,
              next.theme_json,
              next.css_snippets,
              nowMs(),
            ],
          );

          await recordOp(client, request.name, auth.userId, null, request.payload, { ok: true });
          publishUserInvalidation(auth.userId, request.name);
          return { ok: true };
        }
        default:
          throw new Error("UNKNOWN_OP");
      }
    });

    return { ok: true, result };
  } catch (error) {
    const code = error instanceof Error ? error.message : "UNKNOWN_ERROR";
    const details =
      error && typeof error === "object" && "details" in error ? (error as { details?: unknown }).details : undefined;
    return { ok: false, error: code, op: request.name, code, message: code, details };
  }
}

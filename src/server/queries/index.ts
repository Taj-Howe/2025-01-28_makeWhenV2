import { requireAuth } from "@/server/auth";
import { query } from "@/server/db";

export type QueryName =
  | "list_view"
  | "calendar_view"
  | "gantt_view"
  | "kanban_view"
  | "execution_window"
  | "blocked_view"
  | "due_overdue"
  | "contributors_range"
  | "projects_list"
  | "users_list"
  | "settings.get"
  | "tags.list"
  | "project.members";

export type QueryRequest = {
  name: QueryName;
  params: unknown;
};

export type QueryResult = { ok: true; data: unknown } | { ok: false; error: string };

type ItemRow = {
  id: string;
  type: "project" | "milestone" | "task";
  title: string;
  parent_id: string | null;
  status: string;
  priority: number;
  due_at: number | null;
  estimate_mode: "manual" | "rollup";
  estimate_minutes: number;
  health: string;
  health_mode: string;
  notes: string | null;
  sort_order: number;
  assignee_user_id: string | null;
  completed_at: number | null;
  archived_at: number | null;
  created_at: number;
  updated_at: number;
};

type BlockRow = {
  item_id: string;
  start_at: number;
  duration_minutes: number;
  locked: boolean;
  source: string;
};

type DependencyRow = {
  item_id: string;
  depends_on_id: string;
  type: "FS" | "SS" | "FF" | "SF";
  lag_minutes: number;
};

type BlockerRow = {
  blocker_id: string;
  item_id: string;
  kind: string;
  text: string;
  created_at: number;
  cleared_at: number | null;
};

type TimeEntryRow = {
  item_id: string;
  duration_minutes: number | null;
};

type TagRow = {
  item_id: string;
  name: string;
};

type ListScopeParams =
  | { scope: "project"; project_id: string }
  | { scope: "user"; user_id?: string };

function nowMs(): number {
  return Date.now();
}

function roundMinutes(value: number): number {
  return Math.round(value);
}

function computeDependencyStatus(
  dep: DependencyRow,
  successor: { start: number | null; end: number | null },
  predecessor: { start: number | null; end: number | null },
) {
  const lagMs = dep.lag_minutes * 60000;
  switch (dep.type) {
    case "FS":
      if (successor.start == null || predecessor.end == null) return "unknown";
      return successor.start >= predecessor.end + lagMs ? "met" : "unmet";
    case "SS":
      if (successor.start == null || predecessor.start == null) return "unknown";
      return successor.start >= predecessor.start + lagMs ? "met" : "unmet";
    case "FF":
      if (successor.end == null || predecessor.end == null) return "unknown";
      return successor.end >= predecessor.end + lagMs ? "met" : "unmet";
    case "SF":
      if (successor.end == null || predecessor.start == null) return "unknown";
      return successor.end >= predecessor.start + lagMs ? "met" : "unmet";
    default:
      return "unknown";
  }
}

async function requireProjectMember(projectId: string, userId: string) {
  const { rows } = await query<{ role: string }>(
    "SELECT role FROM project_members WHERE project_id = $1 AND user_id = $2",
    [projectId, userId],
  );
  if (!rows[0]) {
    throw new Error("NOT_A_PROJECT_MEMBER");
  }
}

async function fetchProjectItems(projectId: string): Promise<ItemRow[]> {
  const { rows } = await query<ItemRow>(
    `WITH RECURSIVE tree AS (
      SELECT * FROM items WHERE id = $1
      UNION ALL
      SELECT i.* FROM items i
      JOIN tree t ON i.parent_id = t.id
    )
    SELECT * FROM tree`,
    [projectId],
  );
  return rows;
}

async function fetchUserItems(userId: string): Promise<ItemRow[]> {
  const { rows } = await query<ItemRow>(
    "SELECT * FROM items WHERE assignee_user_id = $1",
    [userId],
  );
  return rows;
}

async function computeView(items: ItemRow[]) {
  const itemIds = items.map((item) => item.id);
  if (itemIds.length === 0) {
    return {
      items: [],
      blocked_by: {},
      blocking: {},
      rollups: {},
    };
  }

  const [blockRows, dependencyRows, blockerRows, timeEntryRows, tagRows] = await Promise.all([
    query<BlockRow>(
      "SELECT item_id, start_at, duration_minutes, locked, source FROM scheduled_blocks WHERE item_id = ANY($1)",
      [itemIds],
    ).then((res) => res.rows),
    query<DependencyRow>(
      "SELECT item_id, depends_on_id, type, lag_minutes FROM dependencies WHERE item_id = ANY($1) OR depends_on_id = ANY($1)",
      [itemIds],
    ).then((res) => res.rows),
    query<BlockerRow>(
      "SELECT blocker_id, item_id, kind, text, created_at, cleared_at FROM blockers WHERE item_id = ANY($1)",
      [itemIds],
    ).then((res) => res.rows),
    query<TimeEntryRow>(
      "SELECT item_id, duration_minutes FROM time_entries WHERE item_id = ANY($1)",
      [itemIds],
    ).then((res) => res.rows),
    query<TagRow>(
      `SELECT it.item_id, t.name
       FROM item_tags it
       JOIN tags t ON t.tag_id = it.tag_id
       WHERE it.item_id = ANY($1)`,
      [itemIds],
    ).then((res) => res.rows),
  ]);

  const blockMap = new Map<string, BlockRow>();
  for (const block of blockRows) {
    blockMap.set(block.item_id, block);
  }

  const blockersByItem = new Map<string, BlockerRow[]>();
  for (const blocker of blockerRows) {
    const list = blockersByItem.get(blocker.item_id) ?? [];
    list.push(blocker);
    blockersByItem.set(blocker.item_id, list);
  }

  const timeByItem = new Map<string, number>();
  for (const entry of timeEntryRows) {
    const current = timeByItem.get(entry.item_id) ?? 0;
    timeByItem.set(entry.item_id, current + (entry.duration_minutes ?? 0));
  }

  const tagsByItem = new Map<string, string[]>();
  for (const tag of tagRows) {
    const list = tagsByItem.get(tag.item_id) ?? [];
    list.push(tag.name);
    tagsByItem.set(tag.item_id, list);
  }

  const itemsById = new Map(items.map((item) => [item.id, item]));

  const scheduleMap = new Map<string, { start: number | null; end: number | null }>();
  for (const item of items) {
    const block = blockMap.get(item.id);
    if (!block) {
      scheduleMap.set(item.id, { start: null, end: null });
      continue;
    }
    const start = block.start_at;
    const end = block.start_at + block.duration_minutes * 60000;
    scheduleMap.set(item.id, { start, end });
  }

  const blockedBy: Record<string, unknown[]> = {};
  const blocking: Record<string, unknown[]> = {};

  for (const dep of dependencyRows) {
    const successor = scheduleMap.get(dep.item_id) ?? { start: null, end: null };
    const predecessor = scheduleMap.get(dep.depends_on_id) ?? { start: null, end: null };
    const status = computeDependencyStatus(dep, successor, predecessor);
    const predecessorItem = itemsById.get(dep.depends_on_id);
    const successorItem = itemsById.get(dep.item_id);

    if (successorItem) {
      blockedBy[dep.item_id] ??= [];
      blockedBy[dep.item_id].push({
        item_id: dep.depends_on_id,
        title: predecessorItem?.title ?? null,
        type: dep.type,
        lag_minutes: dep.lag_minutes,
        status,
      });
    }

    if (predecessorItem) {
      blocking[dep.depends_on_id] ??= [];
      blocking[dep.depends_on_id].push({
        item_id: dep.item_id,
        title: successorItem?.title ?? null,
        type: dep.type,
        lag_minutes: dep.lag_minutes,
        status,
      });
    }
  }

  const now = nowMs();
  const childrenMap = new Map<string, string[]>();
  for (const item of items) {
    if (!childrenMap.has(item.id)) {
      childrenMap.set(item.id, []);
    }
    if (item.parent_id) {
      const list = childrenMap.get(item.parent_id) ?? [];
      list.push(item.id);
      childrenMap.set(item.parent_id, list);
    }
  }

  const rollups = new Map<string, {
    estimate_minutes: number;
    actual_minutes: number;
    schedule_start_at: number | null;
    schedule_end_at: number | null;
    blocked_count: number;
    overdue_count: number;
  }>();

  function computeRollup(itemId: string): {
    estimate_minutes: number;
    actual_minutes: number;
    schedule_start_at: number | null;
    schedule_end_at: number | null;
    blocked_count: number;
    overdue_count: number;
  } {
    const item = itemsById.get(itemId);
    if (!item) {
      return {
        estimate_minutes: 0,
        actual_minutes: 0,
        schedule_start_at: null,
        schedule_end_at: null,
        blocked_count: 0,
        overdue_count: 0,
      };
    }
    const children = childrenMap.get(itemId) ?? [];
    if (children.length === 0) {
      return {
        estimate_minutes: item.estimate_mode === "manual" ? item.estimate_minutes : 0,
        actual_minutes: 0,
        schedule_start_at: null,
        schedule_end_at: null,
        blocked_count: 0,
        overdue_count: 0,
      };
    }
    let estimate = 0;
    let actual = 0;
    let scheduleStart: number | null = null;
    let scheduleEnd: number | null = null;
    let blockedCount = 0;
    let overdueCount = 0;

    for (const childId of children) {
      const child = itemsById.get(childId);
      if (!child) {
        continue;
      }
      const childRollup = rollups.get(childId) ?? computeRollup(childId);
      rollups.set(childId, childRollup);

      estimate += child.estimate_mode === "manual" ? child.estimate_minutes : childRollup.estimate_minutes;
      actual += (timeByItem.get(childId) ?? 0) + childRollup.actual_minutes;

      const childSchedule = scheduleMap.get(childId);
      const startCandidate = childSchedule?.start ?? childRollup.schedule_start_at;
      const endCandidate = childSchedule?.end ?? childRollup.schedule_end_at;
      if (startCandidate != null) {
        scheduleStart = scheduleStart == null ? startCandidate : Math.min(scheduleStart, startCandidate);
      }
      if (endCandidate != null) {
        scheduleEnd = scheduleEnd == null ? endCandidate : Math.max(scheduleEnd, endCandidate);
      }

      const childBlocked = isBlocked(childId);
      if (childBlocked) {
        blockedCount += 1;
      }
      blockedCount += childRollup.blocked_count;

      const childOverdue = isOverdue(childId);
      if (childOverdue) {
        overdueCount += 1;
      }
      overdueCount += childRollup.overdue_count;
    }

    if (item.estimate_mode === "manual") {
      estimate = item.estimate_minutes;
    }

    return {
      estimate_minutes: estimate,
      actual_minutes: actual,
      schedule_start_at: scheduleStart,
      schedule_end_at: scheduleEnd,
      blocked_count: blockedCount,
      overdue_count: overdueCount,
    };
  }

  function isBlocked(itemId: string): boolean {
    const item = itemsById.get(itemId);
    if (!item) return false;
    if (item.status === "blocked") return true;
    const blockers = blockersByItem.get(itemId) ?? [];
    if (blockers.some((blocker) => blocker.cleared_at == null)) return true;
    const deps = dependencyRows.filter((dep) => dep.item_id === itemId);
    for (const dep of deps) {
      const predecessor = itemsById.get(dep.depends_on_id);
      if (!predecessor || predecessor.status !== "done") {
        return true;
      }
    }
    return false;
  }

  function isOverdue(itemId: string): boolean {
    const item = itemsById.get(itemId);
    if (!item || item.due_at == null) return false;
    if (item.status === "done") return false;
    return item.due_at < now;
  }

  const computedItems = items.map((item) => {
    const schedule = scheduleMap.get(item.id) ?? { start: null, end: null };
    const scheduleEnd = schedule.end;
    const slackMinutes =
      item.due_at != null && scheduleEnd != null
        ? roundMinutes((item.due_at - scheduleEnd) / 60000)
        : null;

    const blocked = isBlocked(item.id);
    const actualMinutes = timeByItem.get(item.id) ?? 0;

    const rollup = computeRollup(item.id);
    rollups.set(item.id, rollup);

    return {
      ...item,
      schedule_start_at: schedule.start,
      schedule_end_at: schedule.end,
      scheduled_minutes_total: schedule.start != null ? blockMap.get(item.id)?.duration_minutes ?? 0 : 0,
      slack_minutes: slackMinutes,
      blocked,
      actual_minutes: actualMinutes,
      blockers_count: (blockersByItem.get(item.id) ?? []).filter(
        (blocker) => blocker.cleared_at == null,
      ).length,
      blockers: blockersByItem.get(item.id) ?? [],
      tags: tagsByItem.get(item.id) ?? [],
      blocked_by: blockedBy[item.id] ?? [],
      blocking: blocking[item.id] ?? [],
      rollup_estimate_minutes: rollup.estimate_minutes,
      rollup_actual_minutes: rollup.actual_minutes,
      rollup_schedule_start_at: rollup.schedule_start_at,
      rollup_schedule_end_at: rollup.schedule_end_at,
      rollup_blocked_count: rollup.blocked_count,
      rollup_overdue_count: rollup.overdue_count,
    };
  });

  return { items: computedItems, dependencies: dependencyRows };
}

export async function runQuery(request: QueryRequest): Promise<QueryResult> {
  try {
    const auth = requireAuth();
    switch (request.name) {
      case "list_view": {
        const params = request.params as ListScopeParams;
        if (params.scope === "project") {
          await requireProjectMember(params.project_id, auth.userId);
          const items = await fetchProjectItems(params.project_id);
          const view = await computeView(items);
          return { ok: true, data: view };
        }
        const userId = params.user_id ?? auth.userId;
        const items = await fetchUserItems(userId);
        const view = await computeView(items);
        return { ok: true, data: view };
      }
      case "calendar_view": {
        const params = request.params as ListScopeParams;
        let items: ItemRow[] = [];
        if (params.scope === "project") {
          await requireProjectMember(params.project_id, auth.userId);
          items = await fetchProjectItems(params.project_id);
        } else {
          const userId = params.user_id ?? auth.userId;
          items = await fetchUserItems(userId);
        }
        const view = await computeView(items);
        const blocks = (view.items as Array<Record<string, unknown>>).filter(
          (item) => item.schedule_start_at != null,
        );
        return { ok: true, data: { ...view, blocks } };
      }
      case "gantt_view": {
        const params = request.params as ListScopeParams;
        if (params.scope === "project") {
          await requireProjectMember(params.project_id, auth.userId);
          const items = await fetchProjectItems(params.project_id);
          const view = await computeView(items);
          return { ok: true, data: view };
        }
        const userId = params.user_id ?? auth.userId;
        const items = await fetchUserItems(userId);
        const view = await computeView(items);
        return { ok: true, data: view };
      }
      case "kanban_view": {
        const params = request.params as ListScopeParams;
        let items: ItemRow[] = [];
        if (params.scope === "project") {
          await requireProjectMember(params.project_id, auth.userId);
          items = await fetchProjectItems(params.project_id);
        } else {
          const userId = params.user_id ?? auth.userId;
          items = await fetchUserItems(userId);
        }
        const view = await computeView(items);
        const columns: Record<string, Array<Record<string, unknown>>> = {};
        (view.items as Array<Record<string, unknown>>).forEach((item) => {
          const status = String(item.status ?? "backlog");
          if (!columns[status]) {
            columns[status] = [];
          }
          columns[status].push(item);
        });
        return { ok: true, data: { ...view, columns } };
      }
      case "execution_window": {
        const params = request.params as ListScopeParams;
        let items: ItemRow[] = [];
        if (params.scope === "project") {
          await requireProjectMember(params.project_id, auth.userId);
          items = await fetchProjectItems(params.project_id);
        } else {
          const userId = params.user_id ?? auth.userId;
          items = await fetchUserItems(userId);
        }
        const view = await computeView(items);
        const computed = view.items as Array<Record<string, unknown>>;
        const now = nowMs();
        const scheduled = computed.filter((item) => item.schedule_start_at != null);
        const scheduledNow = scheduled.filter((item) =>
          item.schedule_end_at != null && item.schedule_start_at != null
            ? Number(item.schedule_start_at) <= now && Number(item.schedule_end_at) >= now
            : false,
        );
        const scheduledNext = scheduled.filter((item) =>
          item.schedule_start_at != null ? Number(item.schedule_start_at) > now : false,
        );
        const availableNow = computed.filter(
          (item) => item.status === "ready" && !item.blocked && item.schedule_start_at == null,
        );
        const backPocket = availableNow;
        return {
          ok: true,
          data: {
            scheduled_now: scheduledNow,
            scheduled_next: scheduledNext,
            available_now: availableNow,
            back_pocket: backPocket,
          },
        };
      }
      case "blocked_view": {
        const params = request.params as ListScopeParams;
        let items: ItemRow[] = [];
        if (params.scope === "project") {
          await requireProjectMember(params.project_id, auth.userId);
          items = await fetchProjectItems(params.project_id);
        } else {
          const userId = params.user_id ?? auth.userId;
          items = await fetchUserItems(userId);
        }
        const view = await computeView(items);
        const computed = view.items as Array<Record<string, unknown>>;
        const blocked = computed.filter((item) => item.blocked);
        const blockedByDependencies = blocked.filter(
          (item) =>
            Array.isArray(item.blocked_by) &&
            item.blocked_by.some(
              (dep: { status?: string }) => dep.status === "unmet" || dep.status === "unknown",
            ),
        );
        const blockedByBlockers = blocked.filter(
          (item) => Number(item.blockers_count ?? 0) > 0,
        );
        const scheduledButBlocked = blocked.filter(
          (item) => item.schedule_start_at != null,
        );
        return {
          ok: true,
          data: {
            blocked_by_dependencies: blockedByDependencies,
            blocked_by_blockers: blockedByBlockers,
            scheduled_but_blocked: scheduledButBlocked,
          },
        };
      }
      case "due_overdue": {
        const params = request.params as ListScopeParams;
        let items: ItemRow[] = [];
        if (params.scope === "project") {
          await requireProjectMember(params.project_id, auth.userId);
          items = await fetchProjectItems(params.project_id);
        } else {
          const userId = params.user_id ?? auth.userId;
          items = await fetchUserItems(userId);
        }
        const view = await computeView(items);
        const computed = view.items as Array<Record<string, unknown>>;
        const now = nowMs();
        const soonWindow = now + 7 * 24 * 60 * 60000;
        const overdue = computed.filter(
          (item) => item.due_at != null && Number(item.due_at) < now && item.status !== "done",
        );
        const dueSoon = computed.filter(
          (item) =>
            item.due_at != null &&
            Number(item.due_at) >= now &&
            Number(item.due_at) <= soonWindow &&
            item.status !== "done",
        );
        const projectDeadlines = computed.filter(
          (item) => item.type === "project" && item.due_at != null,
        );
        return { ok: true, data: { overdue, due_soon: dueSoon, project_deadlines: projectDeadlines } };
      }
      case "contributors_range": {
        const params = request.params as {
          scope: "project" | "user";
          project_id?: string;
          user_id?: string;
          start_at: number;
          end_at: number;
        };
        let rows: Array<{ completed_at: number }> = [];
        if (params.scope === "project") {
          if (!params.project_id) {
            throw new Error("PROJECT_ID_REQUIRED");
          }
          await requireProjectMember(params.project_id, auth.userId);
          const { rows: itemRows } = await query<ItemRow>(
            `WITH RECURSIVE tree AS (
              SELECT * FROM items WHERE id = $1
              UNION ALL
              SELECT i.* FROM items i
              JOIN tree t ON i.parent_id = t.id
            )
            SELECT completed_at FROM tree WHERE completed_at IS NOT NULL`,
            [params.project_id],
          );
          rows = itemRows.map((row) => ({ completed_at: row.completed_at as number }));
        } else {
          const userId = params.user_id ?? auth.userId;
          const { rows: itemRows } = await query<ItemRow>(
            "SELECT completed_at FROM items WHERE assignee_user_id = $1 AND completed_at IS NOT NULL",
            [userId],
          );
          rows = itemRows.map((row) => ({ completed_at: row.completed_at as number }));
        }
        const counts: Record<string, number> = {};
        for (const row of rows) {
          if (row.completed_at < params.start_at || row.completed_at > params.end_at) {
            continue;
          }
          const date = new Date(row.completed_at);
          const key = date.toISOString().slice(0, 10);
          counts[key] = (counts[key] ?? 0) + 1;
        }
        return { ok: true, data: { counts } };
      }
      case "projects_list": {
        const { rows } = await query<{ id: string; title: string }>(
          `SELECT i.id, i.title
           FROM items i
           JOIN project_members pm ON pm.project_id = i.id
           WHERE i.type = 'project' AND pm.user_id = $1
           ORDER BY i.created_at ASC`,
          [auth.userId],
        );
        return { ok: true, data: rows };
      }
      case "users_list": {
        const { rows } = await query<{ user_id: string; display_name: string | null }>(
          "SELECT user_id, display_name FROM users ORDER BY created_at ASC",
        );
        const users = rows.map((row) => ({
          user_id: row.user_id,
          display_name: row.display_name ?? `User ${row.user_id.slice(0, 6)}`,
        }));
        return { ok: true, data: users };
      }
      case "settings.get": {
        const { rows } = await query<{
          auto_archive_on_complete: boolean;
          capacity_minutes_per_day: number | null;
          theme_json: unknown;
          css_snippets: string | null;
        }>(
          "SELECT auto_archive_on_complete, capacity_minutes_per_day, theme_json, css_snippets FROM settings WHERE user_id = $1",
          [auth.userId],
        );
        const row = rows[0];
        return {
          ok: true,
          data: {
            auto_archive_on_complete: row?.auto_archive_on_complete ?? false,
            capacity_minutes_per_day: row?.capacity_minutes_per_day ?? null,
            theme_json: row?.theme_json ?? null,
            css_snippets: row?.css_snippets ?? null,
          },
        };
      }
      case "tags.list": {
        const { rows } = await query<{ name: string }>("SELECT name FROM tags ORDER BY name ASC");
        return { ok: true, data: rows.map((row) => row.name) };
      }
      case "project.members": {
        const params = request.params as { project_id: string };
        await requireProjectMember(params.project_id, auth.userId);
        const { rows } = await query<{
          user_id: string;
          display_name: string | null;
          role: string;
        }>(
          `SELECT pm.user_id, pm.role, u.display_name
           FROM project_members pm
           LEFT JOIN users u ON u.user_id = pm.user_id
           WHERE pm.project_id = $1
           ORDER BY pm.created_at ASC`,
          [params.project_id],
        );
        return {
          ok: true,
          data: rows.map((row) => ({
            user_id: row.user_id,
            role: row.role,
            display_name: row.display_name ?? `User ${row.user_id.slice(0, 6)}`,
          })),
        };
      }
      default:
        throw new Error("UNKNOWN_QUERY");
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "UNKNOWN_ERROR";
    return { ok: false, error: message };
  }
}

import { beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { runOp } from "@/server/ops";

const testDbUrl = process.env.DATABASE_URL_TEST;

async function resetDatabase(url: string) {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("TRUNCATE op_log, project_members, projects, scheduled_blocks, dependencies, blockers, item_tags, tags, time_entries, running_timers, settings, items, users RESTART IDENTITY CASCADE");
  } finally {
    await client.end();
  }
}

describe("ops invariants", () => {
  if (!testDbUrl) {
    it.skip("skips when DATABASE_URL_TEST is not configured", () => {});
    return;
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = testDbUrl;
    process.env.DEV_USER_ID = "00000000-0000-0000-0000-000000000001";
    const { runMigrations } = await import("../../../scripts/db/migrate-lib.js");
    await runMigrations(testDbUrl);
    await resetDatabase(testDbUrl);
  });

  it("rejects dependency cycles", async () => {
    const projectResult = await runOp({
      name: "project.create",
      payload: { title: "Cycle Test" },
    });
    if (!projectResult.ok) throw new Error(projectResult.error);
    const projectId = (projectResult.result as { project_id: string }).project_id;

    const itemA = await runOp({
      name: "item.create",
      payload: {
        project_id: projectId,
        type: "task",
        title: "A",
        parent_id: projectId,
        estimate_minutes: 30,
      },
    });
    if (!itemA.ok) throw new Error(itemA.error);
    const itemB = await runOp({
      name: "item.create",
      payload: {
        project_id: projectId,
        type: "task",
        title: "B",
        parent_id: projectId,
        estimate_minutes: 30,
      },
    });
    if (!itemB.ok) throw new Error(itemB.error);

    const itemAId = (itemA.result as { item_id: string }).item_id;
    const itemBId = (itemB.result as { item_id: string }).item_id;

    const dep1 = await runOp({
      name: "dependency.add",
      payload: {
        project_id: projectId,
        item_id: itemAId,
        depends_on_id: itemBId,
      },
    });
    expect(dep1.ok).toBe(true);

    const dep2 = await runOp({
      name: "dependency.add",
      payload: {
        project_id: projectId,
        item_id: itemBId,
        depends_on_id: itemAId,
      },
    });
    expect(dep2.ok).toBe(false);
    if (!dep2.ok) {
      expect(dep2.error).toBe("DEPENDENCY_CYCLE");
    }
  });

  it("rejects multi-hop dependency cycles", async () => {
    const projectResult = await runOp({
      name: "project.create",
      payload: { title: "Cycle Chain" },
    });
    if (!projectResult.ok) throw new Error(projectResult.error);
    const projectId = (projectResult.result as { project_id: string }).project_id;

    const itemA = await runOp({
      name: "item.create",
      payload: {
        project_id: projectId,
        type: "task",
        title: "A",
        parent_id: projectId,
        estimate_minutes: 30,
      },
    });
    if (!itemA.ok) throw new Error(itemA.error);
    const itemAId = (itemA.result as { item_id: string }).item_id;

    const itemB = await runOp({
      name: "item.create",
      payload: {
        project_id: projectId,
        type: "task",
        title: "B",
        parent_id: projectId,
        estimate_minutes: 30,
      },
    });
    if (!itemB.ok) throw new Error(itemB.error);
    const itemBId = (itemB.result as { item_id: string }).item_id;

    const itemC = await runOp({
      name: "item.create",
      payload: {
        project_id: projectId,
        type: "task",
        title: "C",
        parent_id: projectId,
        estimate_minutes: 30,
      },
    });
    if (!itemC.ok) throw new Error(itemC.error);
    const itemCId = (itemC.result as { item_id: string }).item_id;

    const dep1 = await runOp({
      name: "dependency.add",
      payload: { project_id: projectId, item_id: itemAId, depends_on_id: itemBId },
    });
    if (!dep1.ok) throw new Error(dep1.error);

    const dep2 = await runOp({
      name: "dependency.add",
      payload: { project_id: projectId, item_id: itemBId, depends_on_id: itemCId },
    });
    if (!dep2.ok) throw new Error(dep2.error);

    const dep3 = await runOp({
      name: "dependency.add",
      payload: { project_id: projectId, item_id: itemCId, depends_on_id: itemAId },
    });
    expect(dep3.ok).toBe(false);
    if (!dep3.ok) {
      expect(dep3.error).toBe("DEPENDENCY_CYCLE");
    }
  });

  it("enforces one scheduled block per item via upsert", async () => {
    const projectResult = await runOp({
      name: "project.create",
      payload: { title: "Blocks" },
    });
    if (!projectResult.ok) throw new Error(projectResult.error);
    const projectId = (projectResult.result as { project_id: string }).project_id;

    const item = await runOp({
      name: "item.create",
      payload: {
        project_id: projectId,
        type: "task",
        title: "Block Item",
        parent_id: projectId,
        estimate_minutes: 60,
      },
    });
    if (!item.ok) throw new Error(item.error);
    const itemId = (item.result as { item_id: string }).item_id;

    await runOp({
      name: "scheduled_block.upsert",
      payload: {
        project_id: projectId,
        item_id: itemId,
        start_at: 1000,
        duration_minutes: 30,
      },
    });
    await runOp({
      name: "scheduled_block.upsert",
      payload: {
        project_id: projectId,
        item_id: itemId,
        start_at: 2000,
        duration_minutes: 45,
      },
    });

    const client = new Client({ connectionString: testDbUrl });
    await client.connect();
    try {
      const { rows } = await client.query(
        "SELECT COUNT(*)::int as count FROM scheduled_blocks WHERE item_id = $1",
        [itemId],
      );
      expect(rows[0].count).toBe(1);
    } finally {
      await client.end();
    }
  });

  it("archives/restores an item subtree", async () => {
    const projectResult = await runOp({
      name: "project.create",
      payload: { title: "Archive" },
    });
    if (!projectResult.ok) throw new Error(projectResult.error);
    const projectId = (projectResult.result as { project_id: string }).project_id;

    const parent = await runOp({
      name: "item.create",
      payload: {
        project_id: projectId,
        type: "task",
        title: "Parent",
        parent_id: projectId,
        estimate_minutes: 10,
      },
    });
    if (!parent.ok) throw new Error(parent.error);
    const parentId = (parent.result as { item_id: string }).item_id;

    const child = await runOp({
      name: "item.create",
      payload: {
        project_id: projectId,
        type: "task",
        title: "Child",
        parent_id: parentId,
        estimate_minutes: 5,
      },
    });
    if (!child.ok) throw new Error(child.error);
    const childId = (child.result as { item_id: string }).item_id;

    await runOp({
      name: "item.archive",
      payload: { project_id: projectId, item_id: parentId },
    });

    const client = new Client({ connectionString: testDbUrl });
    await client.connect();
    try {
      const { rows } = await client.query(
        "SELECT id, archived_at FROM items WHERE id = ANY($1)",
        [[parentId, childId]],
      );
      const archivedMap = new Map(rows.map((row) => [row.id, row.archived_at]));
      expect(archivedMap.get(parentId)).toBeTruthy();
      expect(archivedMap.get(childId)).toBeTruthy();
    } finally {
      await client.end();
    }

    await runOp({
      name: "item.restore",
      payload: { project_id: projectId, item_id: parentId },
    });

    const client2 = new Client({ connectionString: testDbUrl });
    await client2.connect();
    try {
      const { rows } = await client2.query(
        "SELECT id, archived_at FROM items WHERE id = ANY($1)",
        [[parentId, childId]],
      );
      const restoredMap = new Map(rows.map((row) => [row.id, row.archived_at]));
      expect(restoredMap.get(parentId)).toBeNull();
      expect(restoredMap.get(childId)).toBeNull();
    } finally {
      await client2.end();
    }
  });

  it("validates enum and numeric inputs", async () => {
    const projectResult = await runOp({
      name: "project.create",
      payload: { title: "Validation" },
    });
    if (!projectResult.ok) throw new Error(projectResult.error);
    const projectId = (projectResult.result as { project_id: string }).project_id;

    const invalidTitle = await runOp({
      name: "item.create",
      payload: {
        project_id: projectId,
        type: "task",
        title: "   ",
        parent_id: projectId,
        estimate_minutes: 10,
      },
    });
    expect(invalidTitle.ok).toBe(false);
    if (!invalidTitle.ok) {
      expect(invalidTitle.error).toBe("INVALID_TITLE");
    }

    const invalidEstimate = await runOp({
      name: "item.create",
      payload: {
        project_id: projectId,
        type: "task",
        title: "Bad Estimate",
        parent_id: projectId,
        estimate_minutes: -5,
      },
    });
    expect(invalidEstimate.ok).toBe(false);
    if (!invalidEstimate.ok) {
      expect(invalidEstimate.error).toBe("INVALID_ESTIMATE");
    }

    const itemA = await runOp({
      name: "item.create",
      payload: {
        project_id: projectId,
        type: "task",
        title: "A",
        parent_id: projectId,
        estimate_minutes: 30,
      },
    });
    if (!itemA.ok) throw new Error(itemA.error);
    const itemAId = (itemA.result as { item_id: string }).item_id;

    const itemB = await runOp({
      name: "item.create",
      payload: {
        project_id: projectId,
        type: "task",
        title: "B",
        parent_id: projectId,
        estimate_minutes: 30,
      },
    });
    if (!itemB.ok) throw new Error(itemB.error);
    const itemBId = (itemB.result as { item_id: string }).item_id;

    const invalidDuration = await runOp({
      name: "scheduled_block.upsert",
      payload: {
        project_id: projectId,
        item_id: itemAId,
        start_at: Date.now(),
        duration_minutes: 0,
      },
    });
    expect(invalidDuration.ok).toBe(false);
    if (!invalidDuration.ok) {
      expect(invalidDuration.error).toBe("INVALID_DURATION");
    }

    const invalidLag = await runOp({
      name: "dependency.add",
      payload: {
        project_id: projectId,
        item_id: itemAId,
        depends_on_id: itemBId,
        lag_minutes: -10,
      },
    });
    expect(invalidLag.ok).toBe(false);
    if (!invalidLag.ok) {
      expect(invalidLag.error).toBe("INVALID_LAG");
    }

    const invalidStatus = await runOp({
      name: "item.status.set",
      payload: {
        project_id: projectId,
        item_id: itemAId,
        status: "not-a-status",
      },
    });
    expect(invalidStatus.ok).toBe(false);
    if (!invalidStatus.ok) {
      expect(invalidStatus.error).toBe("INVALID_STATUS");
    }

    const invalidRole = await runOp({
      name: "project.member.add",
      payload: {
        project_id: projectId,
        user_id: "00000000-0000-0000-0000-000000000002",
        role: "admin",
      },
    });
    expect(invalidRole.ok).toBe(false);
    if (!invalidRole.ok) {
      expect(invalidRole.error).toBe("INVALID_ROLE");
    }
  });

  it("enforces project membership and role permissions", async () => {
    const ownerId = process.env.DEV_USER_ID ?? "00000000-0000-0000-0000-000000000001";
    const viewerId = "00000000-0000-0000-0000-000000000002";
    const outsiderId = "00000000-0000-0000-0000-000000000003";

    const projectResult = await runOp({
      name: "project.create",
      payload: { title: "Permissions" },
    });
    if (!projectResult.ok) throw new Error(projectResult.error);
    const projectId = (projectResult.result as { project_id: string }).project_id;

    await runOp({
      name: "project.member.add",
      payload: { project_id: projectId, user_id: viewerId, role: "viewer" },
    });

    process.env.DEV_USER_ID = viewerId;
    const viewerWrite = await runOp({
      name: "item.create",
      payload: {
        project_id: projectId,
        type: "task",
        title: "Viewer Write",
        parent_id: projectId,
        estimate_minutes: 10,
      },
    });
    expect(viewerWrite.ok).toBe(false);
    if (!viewerWrite.ok) {
      expect(viewerWrite.error).toBe("INSUFFICIENT_ROLE");
    }

    process.env.DEV_USER_ID = outsiderId;
    const outsiderWrite = await runOp({
      name: "item.create",
      payload: {
        project_id: projectId,
        type: "task",
        title: "Outsider Write",
        parent_id: projectId,
        estimate_minutes: 10,
      },
    });
    expect(outsiderWrite.ok).toBe(false);
    if (!outsiderWrite.ok) {
      expect(outsiderWrite.error).toBe("NOT_A_PROJECT_MEMBER");
    }

    process.env.DEV_USER_ID = ownerId;
    const assigneeFail = await runOp({
      name: "item.create",
      payload: {
        project_id: projectId,
        type: "task",
        title: "Bad Assignee",
        parent_id: projectId,
        estimate_minutes: 10,
        assignee_user_id: outsiderId,
      },
    });
    expect(assigneeFail.ok).toBe(false);
    if (!assigneeFail.ok) {
      expect(assigneeFail.error).toBe("ASSIGNEE_NOT_PROJECT_MEMBER");
    }
  });

  it("prevents in_progress when blocked", async () => {
    const projectResult = await runOp({
      name: "project.create",
      payload: { title: "Blocked Status" },
    });
    if (!projectResult.ok) throw new Error(projectResult.error);
    const projectId = (projectResult.result as { project_id: string }).project_id;

    const itemA = await runOp({
      name: "item.create",
      payload: {
        project_id: projectId,
        type: "task",
        title: "Dependency",
        parent_id: projectId,
        estimate_minutes: 30,
      },
    });
    if (!itemA.ok) throw new Error(itemA.error);
    const itemAId = (itemA.result as { item_id: string }).item_id;

    const itemB = await runOp({
      name: "item.create",
      payload: {
        project_id: projectId,
        type: "task",
        title: "Blocked",
        parent_id: projectId,
        estimate_minutes: 30,
      },
    });
    if (!itemB.ok) throw new Error(itemB.error);
    const itemBId = (itemB.result as { item_id: string }).item_id;

    await runOp({
      name: "dependency.add",
      payload: { project_id: projectId, item_id: itemBId, depends_on_id: itemAId },
    });

    const blockedStatus = await runOp({
      name: "item.status.set",
      payload: { project_id: projectId, item_id: itemBId, status: "in_progress" },
    });
    expect(blockedStatus.ok).toBe(false);
    if (!blockedStatus.ok) {
      expect(blockedStatus.error).toBe("ITEM_BLOCKED");
    }

    await runOp({
      name: "item.status.set",
      payload: { project_id: projectId, item_id: itemAId, status: "done" },
    });

    const nowAllowed = await runOp({
      name: "item.status.set",
      payload: { project_id: projectId, item_id: itemBId, status: "in_progress" },
    });
    expect(nowAllowed.ok).toBe(true);
  });

  it("auto-archives on complete when setting is enabled", async () => {
    const enable = await runOp({
      name: "settings.update",
      payload: { auto_archive_on_complete: true },
    });
    expect(enable.ok).toBe(true);

    const projectResult = await runOp({
      name: "project.create",
      payload: { title: "Auto Archive" },
    });
    if (!projectResult.ok) throw new Error(projectResult.error);
    const projectId = (projectResult.result as { project_id: string }).project_id;

    const parent = await runOp({
      name: "item.create",
      payload: {
        project_id: projectId,
        type: "task",
        title: "Parent",
        parent_id: projectId,
        estimate_minutes: 10,
      },
    });
    if (!parent.ok) throw new Error(parent.error);
    const parentId = (parent.result as { item_id: string }).item_id;

    const child = await runOp({
      name: "item.create",
      payload: {
        project_id: projectId,
        type: "task",
        title: "Child",
        parent_id: parentId,
        estimate_minutes: 5,
      },
    });
    if (!child.ok) throw new Error(child.error);
    const childId = (child.result as { item_id: string }).item_id;

    const done = await runOp({
      name: "item.status.set",
      payload: { project_id: projectId, item_id: parentId, status: "done" },
    });
    expect(done.ok).toBe(true);

    const client = new Client({ connectionString: testDbUrl });
    await client.connect();
    try {
      const { rows } = await client.query(
        "SELECT id, archived_at, completed_at FROM items WHERE id = ANY($1::uuid[])",
        [[parentId, childId]],
      );
      const byId = new Map(rows.map((row) => [row.id, row]));
      expect(byId.get(parentId)?.completed_at).toBeTruthy();
      expect(byId.get(parentId)?.archived_at).toBeTruthy();
      expect(byId.get(childId)?.archived_at).toBeTruthy();
    } finally {
      await client.end();
    }

    await runOp({
      name: "settings.update",
      payload: { auto_archive_on_complete: false },
    });
  });

  it("cascades deletes for items", async () => {
    const projectResult = await runOp({
      name: "project.create",
      payload: { title: "Cascade Item" },
    });
    if (!projectResult.ok) throw new Error(projectResult.error);
    const projectId = (projectResult.result as { project_id: string }).project_id;

    const itemA = await runOp({
      name: "item.create",
      payload: {
        project_id: projectId,
        type: "task",
        title: "A",
        parent_id: projectId,
        estimate_minutes: 30,
      },
    });
    if (!itemA.ok) throw new Error(itemA.error);
    const itemAId = (itemA.result as { item_id: string }).item_id;

    const itemB = await runOp({
      name: "item.create",
      payload: {
        project_id: projectId,
        type: "task",
        title: "B",
        parent_id: projectId,
        estimate_minutes: 30,
      },
    });
    if (!itemB.ok) throw new Error(itemB.error);
    const itemBId = (itemB.result as { item_id: string }).item_id;

    await runOp({
      name: "scheduled_block.upsert",
      payload: {
        project_id: projectId,
        item_id: itemAId,
        start_at: Date.now(),
        duration_minutes: 30,
      },
    });

    await runOp({
      name: "dependency.add",
      payload: {
        project_id: projectId,
        item_id: itemBId,
        depends_on_id: itemAId,
      },
    });

    await runOp({
      name: "blocker.add",
      payload: {
        project_id: projectId,
        item_id: itemAId,
        text: "Blocked",
      },
    });

    await runOp({
      name: "timer.start",
      payload: { project_id: projectId, item_id: itemAId },
    });

    const client = new Client({ connectionString: testDbUrl });
    await client.connect();
    try {
      const { rows: tags } = await client.query(
        "INSERT INTO tags (name) VALUES ('cascade') RETURNING tag_id",
      );
      await client.query("INSERT INTO item_tags (item_id, tag_id) VALUES ($1, $2)", [
        itemAId,
        tags[0].tag_id,
      ]);
      await client.query(
        "INSERT INTO time_entries (item_id, start_at, end_at, duration_minutes, note, source) VALUES ($1, $2, $3, $4, $5, $6)",
        [itemAId, Date.now() - 60000, Date.now(), 1, "test", "timer"],
      );
    } finally {
      await client.end();
    }

    await runOp({
      name: "item.delete",
      payload: { project_id: projectId, item_id: itemAId },
    });

    const verify = new Client({ connectionString: testDbUrl });
    await verify.connect();
    try {
      const counts = await verify.query(
        `SELECT
          (SELECT COUNT(*) FROM scheduled_blocks WHERE item_id = $1) as blocks,
          (SELECT COUNT(*) FROM dependencies WHERE item_id = $1 OR depends_on_id = $1) as deps,
          (SELECT COUNT(*) FROM blockers WHERE item_id = $1) as blockers,
          (SELECT COUNT(*) FROM item_tags WHERE item_id = $1) as tags,
          (SELECT COUNT(*) FROM running_timers WHERE item_id = $1) as timers,
          (SELECT COUNT(*) FROM time_entries WHERE item_id = $1) as entries`,
        [itemAId],
      );
      const row = counts.rows[0];
      expect(Number(row.blocks)).toBe(0);
      expect(Number(row.deps)).toBe(0);
      expect(Number(row.blockers)).toBe(0);
      expect(Number(row.tags)).toBe(0);
      expect(Number(row.timers)).toBe(0);
      expect(Number(row.entries)).toBe(0);
    } finally {
      await verify.end();
    }
  });

  it("cascades deletes for projects", async () => {
    const projectResult = await runOp({
      name: "project.create",
      payload: { title: "Cascade Project" },
    });
    if (!projectResult.ok) throw new Error(projectResult.error);
    const projectId = (projectResult.result as { project_id: string }).project_id;

    const item = await runOp({
      name: "item.create",
      payload: {
        project_id: projectId,
        type: "task",
        title: "Project Task",
        parent_id: projectId,
        estimate_minutes: 10,
      },
    });
    if (!item.ok) throw new Error(item.error);
    const itemId = (item.result as { item_id: string }).item_id;

    await runOp({
      name: "scheduled_block.upsert",
      payload: {
        project_id: projectId,
        item_id: itemId,
        start_at: Date.now(),
        duration_minutes: 15,
      },
    });

    await runOp({
      name: "blocker.add",
      payload: {
        project_id: projectId,
        item_id: itemId,
        text: "Project blocker",
      },
    });

    await runOp({
      name: "project.delete",
      payload: { project_id: projectId },
    });

    const verify = new Client({ connectionString: testDbUrl });
    await verify.connect();
    try {
      const { rows } = await verify.query(
        `SELECT
          (SELECT COUNT(*) FROM projects WHERE project_id = $1) as projects,
          (SELECT COUNT(*) FROM project_members WHERE project_id = $1) as members,
          (SELECT COUNT(*) FROM items WHERE id = $1) as root_item`,
        [projectId],
      );
      const row = rows[0];
      expect(Number(row.projects)).toBe(0);
      expect(Number(row.members)).toBe(0);
      expect(Number(row.root_item)).toBe(0);
    } finally {
      await verify.end();
    }
  });

  it("prevents multiple running timers and records time entries", async () => {
    const projectResult = await runOp({
      name: "project.create",
      payload: { title: "Timers" },
    });
    if (!projectResult.ok) throw new Error(projectResult.error);
    const projectId = (projectResult.result as { project_id: string }).project_id;

    const item = await runOp({
      name: "item.create",
      payload: {
        project_id: projectId,
        type: "task",
        title: "Timer Task",
        parent_id: projectId,
        estimate_minutes: 10,
      },
    });
    if (!item.ok) throw new Error(item.error);
    const itemId = (item.result as { item_id: string }).item_id;

    const start1 = await runOp({
      name: "timer.start",
      payload: { project_id: projectId, item_id: itemId },
    });
    expect(start1.ok).toBe(true);

    const start2 = await runOp({
      name: "timer.start",
      payload: { project_id: projectId, item_id: itemId },
    });
    expect(start2.ok).toBe(false);
    if (!start2.ok) {
      expect(start2.error).toBe("TIMER_ALREADY_RUNNING");
    }

    const client = new Client({ connectionString: testDbUrl });
    await client.connect();
    try {
      const twoMinutesAgo = Date.now() - 2 * 60 * 60000;
      await client.query("UPDATE running_timers SET start_at = $2 WHERE item_id = $1", [
        itemId,
        twoMinutesAgo,
      ]);
    } finally {
      await client.end();
    }

    const stop = await runOp({
      name: "timer.stop",
      payload: { project_id: projectId, item_id: itemId },
    });
    expect(stop.ok).toBe(true);

    const verify = new Client({ connectionString: testDbUrl });
    await verify.connect();
    try {
      const { rows } = await verify.query(
        "SELECT duration_minutes FROM time_entries WHERE item_id = $1 ORDER BY start_at DESC LIMIT 1",
        [itemId],
      );
      expect(rows[0]?.duration_minutes).toBe(2);
    } finally {
      await verify.end();
    }
  });
});

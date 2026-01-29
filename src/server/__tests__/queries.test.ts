import { beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { runOp } from "@/server/ops";
import { runQuery } from "@/server/queries";

const testDbUrl = process.env.DATABASE_URL_TEST;

async function resetDatabase(url: string) {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(
      "TRUNCATE op_log, project_members, projects, scheduled_blocks, dependencies, blockers, item_tags, tags, time_entries, running_timers, settings, items, users RESTART IDENTITY CASCADE",
    );
  } finally {
    await client.end();
  }
}

describe("queries computed fields", () => {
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

  it("returns computed fields for list_view", async () => {
    const projectResult = await runOp({
      name: "project.create",
      payload: { title: "Query Project" },
    });
    if (!projectResult.ok) throw new Error(projectResult.error);
    const projectId = (projectResult.result as { project_id: string }).project_id;

    const milestone = await runOp({
      name: "item.create",
      payload: {
        project_id: projectId,
        type: "milestone",
        title: "Milestone",
        parent_id: projectId,
        estimate_minutes: 0,
      },
    });
    if (!milestone.ok) throw new Error(milestone.error);
    const milestoneId = (milestone.result as { item_id: string }).item_id;

    const taskA = await runOp({
      name: "item.create",
      payload: {
        project_id: projectId,
        type: "task",
        title: "Task A",
        parent_id: milestoneId,
        estimate_minutes: 60,
        due_at: Date.now() + 4 * 60 * 60000,
      },
    });
    if (!taskA.ok) throw new Error(taskA.error);
    const taskAId = (taskA.result as { item_id: string }).item_id;

    const taskB = await runOp({
      name: "item.create",
      payload: {
        project_id: projectId,
        type: "task",
        title: "Task B",
        parent_id: milestoneId,
        estimate_minutes: 30,
      },
    });
    if (!taskB.ok) throw new Error(taskB.error);
    const taskBId = (taskB.result as { item_id: string }).item_id;

    await runOp({
      name: "scheduled_block.upsert",
      payload: {
        project_id: projectId,
        item_id: taskAId,
        start_at: Date.now() + 60 * 60000,
        duration_minutes: 60,
      },
    });

    await runOp({
      name: "dependency.add",
      payload: {
        project_id: projectId,
        item_id: taskBId,
        depends_on_id: taskAId,
      },
    });

    const client = new Client({ connectionString: testDbUrl });
    await client.connect();
    try {
      await client.query(
        "INSERT INTO time_entries (item_id, start_at, end_at, duration_minutes, note, source) VALUES ($1, $2, $3, $4, $5, $6)",
        [taskAId, Date.now() - 3 * 60 * 60000, Date.now() - 2 * 60 * 60000, 60, "work", "timer"],
      );
    } finally {
      await client.end();
    }

    const result = await runQuery({
      name: "list_view",
      params: { scope: "project", project_id: projectId },
    });
    if (!result.ok) throw new Error(result.error);
    const items = (result.data as { items: Array<Record<string, unknown>> }).items;
    const itemA = items.find((item) => item.id === taskAId);
    const itemB = items.find((item) => item.id === taskBId);
    const milestoneRow = items.find((item) => item.id === milestoneId);

    expect(itemA?.schedule_start_at).toBeTypeOf("number");
    expect(itemA?.schedule_end_at).toBeTypeOf("number");
    expect(itemA?.slack_minutes).toBeTypeOf("number");
    expect(Array.isArray(itemA?.blocking)).toBe(true);
    expect(Array.isArray(itemA?.blocked_by)).toBe(true);
    expect(itemA?.actual_minutes).toBe(60);

    expect(Array.isArray(itemB?.blocked_by)).toBe(true);
    expect((itemB?.blocked_by as Array<unknown>).length).toBeGreaterThan(0);

    expect(milestoneRow?.rollup_estimate_minutes).toBe(90);
    expect(milestoneRow?.rollup_actual_minutes).toBeGreaterThanOrEqual(60);
  });

  it("computes blocked_by/blocking projections and blocker status", async () => {
    const projectResult = await runOp({
      name: "project.create",
      payload: { title: "Blocked Projections" },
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
        estimate_minutes: 60,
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
        estimate_minutes: 15,
      },
    });
    if (!itemC.ok) throw new Error(itemC.error);
    const itemCId = (itemC.result as { item_id: string }).item_id;

    await runOp({
      name: "dependency.add",
      payload: {
        project_id: projectId,
        item_id: itemBId,
        depends_on_id: itemAId,
        type: "FS",
        lag_minutes: 0,
      },
    });

    const base = Date.now();
    await runOp({
      name: "scheduled_block.upsert",
      payload: {
        project_id: projectId,
        item_id: itemAId,
        start_at: base + 60 * 60000,
        duration_minutes: 60,
      },
    });
    await runOp({
      name: "scheduled_block.upsert",
      payload: {
        project_id: projectId,
        item_id: itemBId,
        start_at: base + 75 * 60000,
        duration_minutes: 30,
      },
    });

    await runOp({
      name: "blocker.add",
      payload: { project_id: projectId, item_id: itemCId, text: "External blocker" },
    });

    const result = await runQuery({
      name: "list_view",
      params: { scope: "project", project_id: projectId },
    });
    if (!result.ok) throw new Error(result.error);
    const items = (result.data as { items: Array<Record<string, unknown>> }).items;
    const rowA = items.find((item) => item.id === itemAId) as Record<string, unknown>;
    const rowB = items.find((item) => item.id === itemBId) as Record<string, unknown>;
    const rowC = items.find((item) => item.id === itemCId) as Record<string, unknown>;

    const blockedByB = rowB?.blocked_by as Array<Record<string, unknown>>;
    const blockingA = rowA?.blocking as Array<Record<string, unknown>>;

    expect(Array.isArray(blockedByB)).toBe(true);
    expect(blockedByB.length).toBe(1);
    expect(blockedByB[0].item_id).toBe(itemAId);
    expect(blockedByB[0].status).toBe("unmet");

    expect(Array.isArray(blockingA)).toBe(true);
    expect(blockingA.length).toBe(1);
    expect(blockingA[0].item_id).toBe(itemBId);

    expect(rowC?.blocked_by).toEqual([]);
    expect(rowC?.blockers_count).toBe(1);
    expect(rowC?.blocked).toBe(true);
  });
});

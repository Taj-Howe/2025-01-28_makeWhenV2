require("dotenv").config();
const { Client } = require("pg");
const crypto = require("node:crypto");

function nowMs() {
  return Date.now();
}

function randomId() {
  return crypto.randomUUID();
}

function startOfDay(date) {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
}

function atHour(date, hour) {
  const next = new Date(date);
  next.setHours(hour, 0, 0, 0);
  return next;
}

async function runSeed() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not set");
  }

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();

  const force = process.env.SEED_FORCE === "true";
  const devUserId =
    process.env.DEV_USER_ID || "11111111-1111-1111-1111-111111111111";
  const demoUserId = process.env.DEMO_USER_ID || randomId();
  const now = nowMs();

  try {
    const { rows: existing } = await client.query("SELECT project_id FROM projects LIMIT 1");
    if (existing.length > 0 && !force) {
      console.log("Seed skipped: database already has projects. Set SEED_FORCE=true to override.");
      return;
    }

    await client.query("BEGIN");

    await client.query(
      `INSERT INTO users (user_id, display_name, created_at, updated_at)
       VALUES ($1, $2, $3, $3)
       ON CONFLICT (user_id) DO UPDATE SET display_name = EXCLUDED.display_name, updated_at = EXCLUDED.updated_at`,
      [devUserId, "Dev User", now],
    );
    await client.query(
      `INSERT INTO users (user_id, display_name, created_at, updated_at)
       VALUES ($1, $2, $3, $3)
       ON CONFLICT (user_id) DO UPDATE SET display_name = EXCLUDED.display_name, updated_at = EXCLUDED.updated_at`,
      [demoUserId, "Demo User", now],
    );

    const projectId = randomId();
    await client.query(
      `INSERT INTO items (id, type, title, parent_id, status, priority, due_at, estimate_mode, estimate_minutes, health, health_mode, notes, sort_order, assignee_user_id, completed_at, archived_at, created_at, updated_at)
       VALUES ($1, 'project', $2, NULL, 'backlog', 0, NULL, 'rollup', 0, 'unknown', 'auto', NULL, 0, NULL, NULL, NULL, $3, $3)`,
      [projectId, "Demo Project", now],
    );
    await client.query(
      `INSERT INTO projects (project_id, created_at, updated_at) VALUES ($1, $2, $2)`,
      [projectId, now],
    );
    await client.query(
      `INSERT INTO project_members (project_id, user_id, role, created_at)
       VALUES ($1, $2, 'owner', $3)
       ON CONFLICT (project_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
      [projectId, devUserId, now],
    );
    await client.query(
      `INSERT INTO project_members (project_id, user_id, role, created_at)
       VALUES ($1, $2, 'editor', $3)
       ON CONFLICT (project_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
      [projectId, demoUserId, now],
    );

    const milestone1Id = randomId();
    const milestone2Id = randomId();

    await client.query(
      `INSERT INTO items (id, type, title, parent_id, status, priority, due_at, estimate_mode, estimate_minutes, health, health_mode, notes, sort_order, assignee_user_id, completed_at, archived_at, created_at, updated_at)
       VALUES
        ($1, 'milestone', 'Milestone: Discovery', $3, 'ready', 0, NULL, 'rollup', 0, 'unknown', 'auto', NULL, 0, NULL, NULL, NULL, $2, $2),
        ($4, 'milestone', 'Milestone: Delivery', $3, 'backlog', 0, NULL, 'rollup', 0, 'unknown', 'auto', NULL, 1, NULL, NULL, NULL, $2, $2)`,
      [milestone1Id, now, projectId, milestone2Id],
    );

    const kickoffId = randomId();
    const designId = randomId();
    const buildId = randomId();
    const testId = randomId();
    const polishId = randomId();
    const doneId = randomId();

    const dueSoon = now + 3 * 24 * 60 * 60000;
    const dueLater = now + 10 * 24 * 60 * 60000;
    const duePast = now - 4 * 24 * 60 * 60000;
    const doneAt = now - 2 * 24 * 60 * 60000;

    await client.query(
      `INSERT INTO items (id, type, title, parent_id, status, priority, due_at, estimate_mode, estimate_minutes, health, health_mode, notes, sort_order, assignee_user_id, completed_at, archived_at, created_at, updated_at)
       VALUES
        ($1, 'task', 'Kickoff call', $2, 'ready', 1, $3, 'manual', 60, 'on_track', 'manual', 'Prep notes for kickoff.', 0, $4, NULL, NULL, $5, $5),
        ($6, 'task', 'Design flow', $7, 'in_progress', 2, $8, 'manual', 180, 'at_risk', 'manual', NULL, 0, $9, NULL, NULL, $5, $5),
        ($10, 'task', 'Build core UI', $7, 'ready', 1, $8, 'manual', 240, 'unknown', 'auto', NULL, 1, $4, NULL, NULL, $5, $5),
        ($11, 'task', 'QA pass', $12, 'backlog', 0, $8, 'manual', 120, 'unknown', 'auto', NULL, 0, $9, NULL, NULL, $5, $5),
        ($13, 'task', 'Polish edges', $2, 'backlog', 0, $14, 'manual', 90, 'unknown', 'auto', NULL, 1, $4, NULL, NULL, $5, $5),
        ($15, 'task', 'Post-launch follow-up', $2, 'done', 0, $16, 'manual', 45, 'on_track', 'manual', NULL, 2, $4, $17, NULL, $5, $5)`,
      [
        kickoffId,
        projectId,
        dueSoon,
        devUserId,
        now,
        designId,
        milestone1Id,
        dueLater,
        demoUserId,
        buildId,
        testId,
        milestone2Id,
        polishId,
        dueLater,
        doneId,
        duePast,
        doneAt,
      ],
    );

    const today = startOfDay(new Date());
    const startTomorrow = atHour(new Date(today.getTime() + 24 * 60 * 60000), 9).getTime();
    const startNext = atHour(new Date(today.getTime() + 2 * 24 * 60 * 60000), 10).getTime();

    await client.query(
      `INSERT INTO scheduled_blocks (item_id, start_at, duration_minutes, locked, source)
       VALUES
        ($1, $2, 180, false, 'manual'),
        ($3, $4, 120, false, 'manual')`,
      [designId, startTomorrow, kickoffId, startNext],
    );

    await client.query(
      `INSERT INTO dependencies (item_id, depends_on_id, type, lag_minutes)
       VALUES ($1, $2, 'FS', 0), ($3, $4, 'FS', 0)`,
      [buildId, designId, testId, buildId],
    );

    await client.query(
      `INSERT INTO blockers (item_id, kind, text, created_at, cleared_at)
       VALUES ($1, 'general', 'Waiting on test environment', $2, NULL)`,
      [testId, now],
    );

    const { rows: tagRows } = await client.query(
      `INSERT INTO tags (name) VALUES ('frontend'), ('backend'), ('ops')
       ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name
       RETURNING tag_id, name`,
    );
    const tagMap = new Map(tagRows.map((row) => [row.name, row.tag_id]));
    await client.query(
      `INSERT INTO item_tags (item_id, tag_id)
       VALUES ($1, $2), ($3, $4), ($5, $6)`,
      [
        designId,
        tagMap.get("frontend"),
        buildId,
        tagMap.get("frontend"),
        kickoffId,
        tagMap.get("ops"),
      ],
    );

    await client.query(
      `INSERT INTO time_entries (item_id, start_at, end_at, duration_minutes, note, source)
       VALUES ($1, $2, $3, $4, 'Initial build session', 'timer')`,
      [designId, now - 2 * 60 * 60000, now - 60 * 60000, 60],
    );

    await client.query("COMMIT");
    console.log("Seed complete");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}

runSeed().catch((error) => {
  console.error(error);
  process.exit(1);
});

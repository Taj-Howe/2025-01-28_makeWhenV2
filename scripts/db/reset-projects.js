require("dotenv").config();
const { Client } = require("pg");
const crypto = require("node:crypto");

function nowMs() {
  return Date.now();
}

async function run() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not set");
  }
  const devUserId =
    process.env.DEV_USER_ID || "11111111-1111-1111-1111-111111111111";
  const projectTitle = process.env.NEW_PROJECT_TITLE || "New Project";
  const now = nowMs();

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();

  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM op_log");
    await client.query("DELETE FROM project_members");
    await client.query("DELETE FROM projects");
    await client.query("DELETE FROM scheduled_blocks");
    await client.query("DELETE FROM dependencies");
    await client.query("DELETE FROM blockers");
    await client.query("DELETE FROM item_tags");
    await client.query("DELETE FROM time_entries");
    await client.query("DELETE FROM running_timers");
    await client.query("DELETE FROM items");

    const projectId = crypto.randomUUID();
    await client.query(
      `INSERT INTO items (id, type, title, parent_id, status, priority, due_at, estimate_mode, estimate_minutes, health, health_mode, notes, sort_order, assignee_user_id, completed_at, archived_at, created_at, updated_at)
       VALUES ($1, 'project', $2, NULL, 'backlog', 0, NULL, 'rollup', 0, 'unknown', 'auto', NULL, 0, NULL, NULL, NULL, $3, $3)`,
      [projectId, projectTitle, now],
    );
    await client.query(
      "INSERT INTO projects (project_id, created_at, updated_at) VALUES ($1, $2, $2)",
      [projectId, now],
    );
    await client.query(
      `INSERT INTO users (user_id, display_name, created_at, updated_at)
       VALUES ($1, $2, $3, $3)
       ON CONFLICT (user_id) DO UPDATE SET display_name = EXCLUDED.display_name, updated_at = EXCLUDED.updated_at`,
      [devUserId, "Dev User", now],
    );
    await client.query(
      `INSERT INTO project_members (project_id, user_id, role, created_at)
       VALUES ($1, $2, 'owner', $3)
       ON CONFLICT (project_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
      [projectId, devUserId, now],
    );

    await client.query("COMMIT");
    console.log(`Created project ${projectTitle} (${projectId}) with dev owner ${devUserId}`);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});

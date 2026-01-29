require("dotenv").config();
const { Client } = require("pg");

async function run() {
  const databaseUrl = process.env.DATABASE_URL;
  const keepUserId = process.argv[2];
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not set");
  }
  if (!keepUserId) {
    throw new Error("Usage: node scripts/db/delete-non-dev-users.js <KEEP_USER_ID>");
  }

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();

  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      "SELECT user_id FROM users WHERE user_id <> $1",
      [keepUserId],
    );
    const ids = rows.map((row) => row.user_id);
    if (ids.length === 0) {
      console.log("No users to delete.");
      await client.query("COMMIT");
      return;
    }

    await client.query("DELETE FROM op_log WHERE actor_user_id = ANY($1)", [ids]);
    await client.query("DELETE FROM project_members WHERE user_id = ANY($1)", [ids]);
    await client.query("DELETE FROM settings WHERE user_id = ANY($1)", [ids]);
    await client.query("UPDATE items SET assignee_user_id = NULL WHERE assignee_user_id = ANY($1)", [ids]);
    await client.query("DELETE FROM users WHERE user_id = ANY($1)", [ids]);
    await client.query("COMMIT");
    console.log(`Deleted ${ids.length} users (kept ${keepUserId}).`);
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

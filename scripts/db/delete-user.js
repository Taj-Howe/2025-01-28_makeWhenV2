require("dotenv").config();
const { Client } = require("pg");

async function run() {
  const databaseUrl = process.env.DATABASE_URL;
  const userId = process.argv[2];
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not set");
  }
  if (!userId) {
    throw new Error("Usage: node scripts/db/delete-user.js <USER_ID>");
  }

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();

  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM project_members WHERE user_id = $1", [userId]);
    await client.query("DELETE FROM settings WHERE user_id = $1", [userId]);
    await client.query("UPDATE items SET assignee_user_id = NULL WHERE assignee_user_id = $1", [
      userId,
    ]);
    await client.query("DELETE FROM users WHERE user_id = $1", [userId]);
    await client.query("COMMIT");
    console.log(`Deleted user ${userId}`);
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

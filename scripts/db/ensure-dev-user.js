require("dotenv").config();
const { Client } = require("pg");

async function run() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not set");
  }
  const devUserId =
    process.env.DEV_USER_ID || "11111111-1111-1111-1111-111111111111";
  const now = Date.now();

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();

  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO users (user_id, display_name, created_at, updated_at)
       VALUES ($1, $2, $3, $3)
       ON CONFLICT (user_id) DO UPDATE SET display_name = EXCLUDED.display_name, updated_at = EXCLUDED.updated_at`,
      [devUserId, "Dev User", now],
    );

    await client.query(
      `INSERT INTO project_members (project_id, user_id, role, created_at)
       SELECT project_id, $1, 'owner', $2
       FROM projects
       ON CONFLICT (project_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
      [devUserId, now],
    );

    await client.query("COMMIT");
    console.log(`Dev user ready: ${devUserId} (owner on all projects)`);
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

const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");

const MIGRATIONS_DIR = path.resolve(__dirname, "..", "..", "migrations");

async function ensureMigrationsTable(client) {
  await client.query(
    "CREATE TABLE IF NOT EXISTS schema_migrations (id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
  );
}

async function loadMigrationFiles() {
  const entries = await fs.promises.readdir(MIGRATIONS_DIR);
  return entries
    .filter((file) => file.endsWith(".sql"))
    .sort()
    .map((file) => ({ id: file, fullPath: path.join(MIGRATIONS_DIR, file) }));
}

async function runMigrations(databaseUrl) {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not set");
  }

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();

  try {
    await ensureMigrationsTable(client);
    const { rows } = await client.query("SELECT id FROM schema_migrations");
    const applied = new Set(rows.map((row) => row.id));
    const migrations = await loadMigrationFiles();

    for (const migration of migrations) {
      if (applied.has(migration.id)) {
        continue;
      }

      const sql = await fs.promises.readFile(migration.fullPath, "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (id) VALUES ($1)", [migration.id]);
        await client.query("COMMIT");
        console.log(`Applied ${migration.id}`);
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }
  } finally {
    await client.end();
  }
}

module.exports = { runMigrations };

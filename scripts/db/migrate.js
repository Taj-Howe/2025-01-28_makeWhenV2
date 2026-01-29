require("dotenv").config();
const { runMigrations } = require("./migrate-lib");

runMigrations(process.env.DATABASE_URL)
  .then(() => {
    console.log("Migrations complete");
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });

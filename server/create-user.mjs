import { readFileSync } from "node:fs";
import { createDatabase, databasePath } from "./index.mjs";
import { createUser } from "./auth.mjs";

async function main() {
  let input;
  try {
    input = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    throw new Error("Provide a JSON object with email and password on standard input.");
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Provide a JSON object with email and password on standard input.");
  }

  const db = createDatabase(databasePath);
  try {
    await createUser(db, input.email, input.password);
    console.log("Account created.");
  } finally {
    db.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

import { readFileSync } from "node:fs";
import { createDatabase, databasePath } from "./index.mjs";
import { createUser } from "./auth.mjs";

function parseArgs(argv) {
  let role;
  let name;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--role" && argv[i + 1]) {
      role = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--role=")) {
      role = arg.slice("--role=".length);
    } else if (arg === "--name" && argv[i + 1]) {
      name = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--name=")) {
      name = arg.slice("--name=".length);
    }
  }
  return { role, name };
}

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

  const args = parseArgs(process.argv.slice(2));
  const role = args.role ?? input.role ?? "operator";
  const name = args.name ?? input.name;

  const db = createDatabase(databasePath);
  try {
    const user = await createUser(db, input.email, input.password, { name, role });
    console.log(`Account created (${user.role}): ${user.email}`);
  } finally {
    db.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

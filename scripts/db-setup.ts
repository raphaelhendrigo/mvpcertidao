import { env, isPlaceholderSecret } from "../src/server/config/env";
import { setupLocalDb } from "../src/server/db/migrations";

async function main(): Promise<void> {
  const result = await setupLocalDb();
  console.log("SQLite local preparado:", env.SQLITE_PATH);
  console.log(result.adminCreated ? `Admin inicial criado: ${env.ADMIN_INITIAL_USER}` : "Admin inicial ja existia.");

  if (isPlaceholderSecret(env.ADMIN_INITIAL_PASSWORD)) {
    console.warn("ATENCAO: ADMIN_INITIAL_PASSWORD esta com valor placeholder. Troque antes de uso real.");
  }
  if (isPlaceholderSecret(env.AUDIT_HASH_SALT) || isPlaceholderSecret(env.SESSION_SECRET)) {
    console.warn("ATENCAO: AUDIT_HASH_SALT/SESSION_SECRET devem ser trocados antes de uso real.");
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

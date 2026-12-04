import { createClient } from "@libsql/client";
import { pathToFileURL } from "node:url";
import { hostedConfig, localConfig, type ReportConfig } from "../server/reportConfig.js";
import { createReports } from "../server/reports.js";
import { open, seal, equal } from "../server/reportSecurity.js";

// Only the registered manager is portable. Never export a session or log account material.
export async function migrateManager(source: ReportConfig, target: ReportConfig) {
  if (!source.url.startsWith("file:") || source.key.equals(target.key) || source.url === target.url)
    throw Error("Use separate storage and encryption keys");
  const local = createClient({ url: source.url });
  const remote = createClient({ url: target.url, authToken: target.authToken });
  const service = createReports({ ...target, setupCode: () => "" });
  try {
    const select = "SELECT user,pass,otp,last_step FROM manager WHERE id=1";
    const row = (await local.execute(select)).rows[0];
    if (!row) throw Error("Local manager is missing");
    const secret = open<string>(source.key, "otp", row.otp);
    await service.init();
    const [insert, check] = await remote.batch(
      [
        {
          sql: "INSERT OR IGNORE INTO manager(id,user,pass,otp,last_step) VALUES(1,?,?,?,?)",
          args: [row.user, row.pass, seal(target.key, "otp", secret), row.last_step],
        },
        select,
      ],
      "write",
    );
    const saved = check.rows[0];
    if (
      !saved ||
      saved.user !== row.user ||
      !equal(String(saved.pass), String(row.pass)) ||
      !equal(open<string>(target.key, "otp", saved.otp), secret)
    )
      throw Error("Different manager already registered. No account was replaced.");
    return insert.rowsAffected === 1 ? "created" : "unchanged";
  } finally {
    service.close();
    local.close();
    remote.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const target = hostedConfig();
    if (target.origin !== "https://www.seoulind.co.kr") throw Error("Unexpected target");
    const result = await migrateManager(localConfig(process.env.SEOULIND_LOCAL_REPORT_DIR), target);
    console.log("Production manager verified:", result);
  } catch {
    console.error(
      "Manager migration failed. Check the destination, storage keys and existing account. No account was overwritten.",
    );
    process.exitCode = 1;
  }
}

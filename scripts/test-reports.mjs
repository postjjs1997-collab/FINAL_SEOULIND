import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, basename } from "node:path";
import { spawnSync } from "node:child_process";

// Windows may keep native SQLite file handles until the test process exits.
const parent = realpathSync(tmpdir()),
  dir = mkdtempSync(join(parent, "seoulind-fixture-"));
try {
  const args = process.argv.includes("--browser")
    ? ["--import", "tsx", "tests/reports.browser.mjs"]
    : ["--import", "tsx", "--test", "tests/reports.test.ts"];
  const run = spawnSync(process.execPath, args, { stdio: "inherit", env: { ...process.env, SI_TEST_ROOT: dir } });
  if (run.error) throw run.error;
  process.exitCode = run.status ?? 1;
} finally {
  const path = realpathSync(dir);
  if (dirname(path) !== parent || !basename(path).startsWith("seoulind-fixture-"))
    throw Error("Unexpected fixture directory");
  rmSync(path, { recursive: true, force: true, maxRetries: 3 });
}

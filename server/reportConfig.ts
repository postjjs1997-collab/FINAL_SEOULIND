import { mkdirSync, readFileSync, writeFileSync, existsSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, relative, isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { randomBytes } from "node:crypto";

export type ReportConfig = {
  url: string;
  authToken?: string;
  key: Buffer;
  days: number;
  origin?: string;
  setupCode: () => string;
  finishSetup: () => void;
  notify?: { key: string; from: string; to: string };
};
function privateValue(path: string, generate: () => string) {
  if (!existsSync(path)) {
    try {
      writeFileSync(path, generate(), { flag: "wx", mode: 0o600 });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
  }
  return readFileSync(path, "utf8").trim();
}
export function localConfig(directory = join(homedir(), ".seoulind-private")) {
  const dir = resolve(directory);
  const rel = relative(process.cwd(), dir);
  if (!isAbsolute(rel) && !rel.startsWith("..")) throw Error("Keep private data outside the website");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const code = join(dir, "first-setup.txt");
  const key = Buffer.from(
    privateValue(join(dir, "storage.key"), () => randomBytes(32).toString("hex")),
    "hex",
  );
  if (key.length !== 32) throw Error("Invalid local storage key");
  return {
    url: pathToFileURL(join(dir, "reports.sqlite")).href,
    key,
    days: 30,
    setupCode: () => privateValue(code, () => randomBytes(18).toString("base64url")),
    finishSetup: () => {
      if (existsSync(code)) unlinkSync(code);
    },
  } satisfies ReportConfig;
}
// Hosted functions must use durable storage and explicit configuration. Never fall back to local files.
export function hostedConfig(): ReportConfig {
  const e = process.env;
  const url = (e.REPORT_DB_URL || e.TURSO_DATABASE_URL)?.trim(),
    authToken = (e.REPORT_DB_TOKEN || e.TURSO_AUTH_TOKEN || e.TURSO_DATABASE_AUTH_TOKEN)?.trim(),
    origin = e.REPORT_ORIGIN?.trim();
  const hex = e.REPORT_KEY_HEX?.trim() ?? "";
  const key = Buffer.from(hex, "hex"),
    days = Number(e.REPORT_RETENTION_DAYS);
  if (
    !url?.startsWith("libsql://") ||
    !authToken ||
    !origin?.startsWith("https://") ||
    new URL(origin).origin !== origin ||
    !/^[0-9a-f]{64}$/i.test(hex) ||
    !Number.isSafeInteger(days) ||
    days < 1 ||
    days > 3650
  )
    throw Error("Report service is not configured");
  const notify =
    e.REPORT_MAIL_KEY && e.REPORT_MAIL_FROM && e.REPORT_MAIL_TO
      ? { key: e.REPORT_MAIL_KEY, from: e.REPORT_MAIL_FROM, to: e.REPORT_MAIL_TO }
      : undefined;
  return {
    url,
    authToken,
    key,
    days,
    origin,
    notify,
    setupCode: () => e.REPORT_SETUP_CODE ?? "",
    finishSetup: () => {},
  };
}

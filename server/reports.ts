import { createClient, type Row, type InStatement } from "@libsql/client";
import { randomBytes } from "node:crypto";
import type { ReportConfig } from "./reportConfig.js";
import {
  check,
  digest,
  equal,
  field,
  hashPassword,
  keyed,
  matches,
  open,
  password,
  seal,
  uploads,
} from "./reportSecurity.js";
import {
  reportKinds,
  reportStates,
  maxText,
  type ReportKind,
  type ReportState,
  type Detail,
  type Result,
  type Summary,
  type Upload,
} from "../src/data/reportTypes.js";

const schema = [
  "CREATE TABLE IF NOT EXISTS manager_reset (id INTEGER PRIMARY KEY CHECK(id=1), digest TEXT NOT NULL, expires INTEGER NOT NULL)",
  // Keep legacy columns for existing databases. Password-only accounts leave them empty.
  "CREATE TABLE IF NOT EXISTS manager (id INTEGER PRIMARY KEY CHECK(id=1),user TEXT NOT NULL,pass TEXT NOT NULL,otp TEXT NOT NULL,last_step INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY,expires INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS reports (id TEXT PRIMARY KEY,created INTEGER NOT NULL,pass TEXT NOT NULL,summary TEXT NOT NULL,body TEXT NOT NULL,result TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1)",
  "CREATE INDEX IF NOT EXISTS report_date ON reports(created)",
  "CREATE TABLE IF NOT EXISTS evidence (id TEXT,idx INTEGER,part INTEGER,data TEXT NOT NULL,PRIMARY KEY(id,idx,part),FOREIGN KEY(id) REFERENCES reports(id) ON DELETE CASCADE)",
  "CREATE TABLE IF NOT EXISTS audit (id TEXT,at INTEGER,actor TEXT,event TEXT,FOREIGN KEY(id) REFERENCES reports(id) ON DELETE CASCADE)",
  "CREATE INDEX IF NOT EXISTS report_audit ON audit(id,at)",
  "CREATE TABLE IF NOT EXISTS limits (bucket TEXT PRIMARY KEY,expires INTEGER,hits INTEGER)",
  "CREATE TABLE IF NOT EXISTS metadata (id INTEGER PRIMARY KEY,value TEXT NOT NULL)",
];
type Body = Pick<Detail, "name" | "contact" | "message" | "files" | "note"> & {
  consentedAt: number;
  language: string;
  days: number;
};
type Header = Pick<Summary, "named" | "title" | "kind" | "fileCount" | "status">;
type Context = { client: string; token: string; cookie: (token: string, maxAge: number) => void };
const lifetime = 3600;
const audit = (id: string, actor: string, event: string): InStatement => ({
  sql: "INSERT INTO audit VALUES(?,?,?,?)",
  args: [id, Date.now(), actor, event],
});
const idOf = (value: unknown) => field(value, 40).toUpperCase().replace(/[-\s]/g, "");
const issueId = () => "SI" + randomBytes(12).toString("hex").toUpperCase();
export function createReports(config: ReportConfig) {
  const db = createClient({ url: config.url, authToken: config.authToken });
  const { key, days } = config;
  const run = async (sql: string, ...args: (string | number)[]) => db.execute({ sql, args });
  const first = async (sql: string, ...args: (string | number)[]) => (await run(sql, ...args)).rows[0];
  const admin = () => first("SELECT * FROM manager WHERE id=1");
  const initialize = async () => {
    await db.batch(schema, "write");
    const keyCheck = keyed(key, "seoulind-storage-v1");
    await run("INSERT OR IGNORE INTO metadata VALUES(1,?)", keyCheck);
    if ((await first("SELECT value FROM metadata WHERE id=1")).value !== keyCheck)
      throw Error("Storage key mismatch");
    if (!(await admin())) config.setupCode();
  };
  let ready: Promise<void> | undefined;
  const init = () =>
    (ready ??= initialize().catch((e) => {
      ready = undefined;
      throw e;
    }));
  const purge = async () => {
    const now = Date.now(),
      cutoff = now - days * 86400000;
    await db.batch(
      [
        { sql: "DELETE FROM evidence WHERE id IN (SELECT id FROM reports WHERE created<=?)", args: [cutoff] },
        { sql: "DELETE FROM audit WHERE id IN (SELECT id FROM reports WHERE created<=?)", args: [cutoff] },
        { sql: "DELETE FROM reports WHERE created<=?", args: [cutoff] },
        { sql: "DELETE FROM sessions WHERE expires<=?", args: [now] },
        { sql: "DELETE FROM limits WHERE expires<=?", args: [now] },
        { sql: "DELETE FROM manager_reset WHERE expires<=?", args: [now] },
      ],
      "write",
    );
  };
  let lastCleanup = 0;
  async function limit(scope: string, client: string, max: number) {
    const window = 600000,
      period = Math.floor(Date.now() / window);
    const bucket = keyed(key, [scope, client, period].join("|"));
    const row = await first(
      "INSERT INTO limits VALUES(?,?,1) ON CONFLICT(bucket) DO UPDATE SET hits=hits+1 RETURNING hits",
      bucket,
      (period + 1) * window,
    );
    check(Number(row.hits) <= max, 429, "limit");
  }
  async function session(ctx: Pick<Context, "token">) {
    if (!ctx.token) return null;
    const row = await first(
      "SELECT user FROM manager WHERE id=1 AND EXISTS(SELECT 1 FROM sessions WHERE token=? AND expires>?)",
      digest(ctx.token),
      Date.now(),
    );
    return row ? String(row.user) : null;
  }
  async function signIn(ctx: Context, user: string, verifier: string) {
    const token = randomBytes(32).toString("base64url");
    // A reset racing a login must not leave a session for the old password.
    const created = await run(
      "INSERT INTO sessions SELECT ?,? FROM manager WHERE id=1 AND user=? AND pass=? AND otp=''",
      digest(token),
      Date.now() + lifetime * 1000,
      user,
      verifier,
    );
    check(created.rowsAffected === 1, 401, "auth");
    ctx.cookie(token, lifetime);
    return { ok: true };
  }
  function summary(row: Row): Summary {
    const id = String(row.id);
    return { id, created: Number(row.created), ...open<Header>(key, id + "/summary", row.summary) };
  }
  const lookup = (id: string) =>
    first("SELECT * FROM reports WHERE id=? AND created>?", id, Date.now() - days * 86400000);
  async function notify(id: string) {
    if (!config.notify) return;
    const { key: mailKey, from, to } = config.notify;
    let event = "mail-failed";
    try {
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + mailKey,
          "Content-Type": "application/json",
          "Idempotency-Key": id,
        },
        body: JSON.stringify({
          from,
          to: [to],
          subject: "서울산업 신문고 신규 접수",
          text: "새 제보가 접수되었습니다. 신문고 관리 화면에서 확인해 주세요.",
        }),
        signal: AbortSignal.timeout(4000),
      });
      if (r.ok) event = "mail-sent";
    } catch {
      /* Do not put provider errors or report details in logs. */
    }
    await db.execute(audit(id, "system", event));
  }
  async function handle(b: Record<string, unknown>, ctx: Context) {
    await init();
    if (Date.now() - lastCleanup > 60000) {
      await purge();
      lastCleanup = Date.now();
    }
    const action = field(b.action, 32);
    if (action === "session")
      return { user: await session(ctx), setup: !(await admin()), local: !config.origin, days };
    if (action === "logout") {
      await run("DELETE FROM sessions WHERE token=?", digest(ctx.token));
      ctx.cookie("", 0);
      return { ok: true };
    }
    if (action === "setup") {
      await limit("setup", ctx.client, 15);
      check(!(await admin()), 409, "configured");
      const code = config.setupCode();
      check(code.length >= 20 && typeof b.code === "string" && equal(code, b.code.trim()), 401, "setup");
      const user = field(b.user, 60);
      check(/^[\p{L}\p{N}_.@-]{3,60}$/u.test(user));
      const verifier = await hashPassword(adminPassword(b.password));
      const created = await run(
        "INSERT OR IGNORE INTO manager(id,user,pass,otp,last_step) VALUES(1,?,?,'',0)",
        user,
        verifier,
      );
      check(created.rowsAffected === 1, 409, "configured");
      config.finishSetup();
      return signIn(ctx, user, verifier);
    }
    if (action === "resetPassword") {
      await limit("reset", ctx.client, 10);
      const token = digest(field(b.reset, 64));
      const valid = await first(
        "SELECT id FROM manager_reset WHERE id=1 AND digest=? AND expires>?",
        token,
        Date.now(),
      );
      check(valid, 401, "reset");
      const verifier = await hashPassword(adminPassword(b.password));
      // All writes are conditional so a replay cannot invalidate a newer session.
      const now = Date.now();
      const allowed = "EXISTS(SELECT 1 FROM manager_reset WHERE id=1 AND digest=? AND expires>?)";
      const [changed] = await db.batch(
        [
          {
            sql: "UPDATE manager SET user='admin',pass=?,otp='',last_step=0 WHERE id=1 AND " + allowed,
            args: [verifier, token, now],
          },
          { sql: "DELETE FROM sessions WHERE " + allowed, args: [token, now] },
          { sql: "DELETE FROM manager_reset WHERE id=1 AND digest=? AND expires>?", args: [token, now] },
        ],
        "write",
      );
      check(changed.rowsAffected === 1, 401, "reset");
      return signIn(ctx, "admin", verifier);
    }
    if (action === "login") {
      await limit("login", ctx.client, 10);
      const row = await admin();
      const valid = await matches(fieldPassword(b.password), String(row?.pass ?? ""));
      check(row && row.otp === "" && valid && b.user === row.user, 401, "auth");
      return signIn(ctx, String(row.user), String(row.pass));
    }
    if (action === "changePassword") {
      check(await session(ctx), 401, "session");
      await limit("change-password", ctx.client, 10);
      const row = await admin();
      check(row && (await matches(fieldPassword(b.current), String(row.pass))), 401, "currentPassword");
      const verifier = await hashPassword(adminPassword(b.password));
      const token = randomBytes(32).toString("base64url");
      const now = Date.now();
      // The freshly salted verifier only matches if this request won the update.
      const changed = "EXISTS(SELECT 1 FROM manager WHERE id=1 AND pass=?)";
      const [updated] = await db.batch(
        [
          {
            sql: "UPDATE manager SET pass=? WHERE id=1 AND pass=? AND EXISTS(SELECT 1 FROM sessions WHERE token=? AND expires>?)",
            args: [verifier, String(row.pass), digest(ctx.token), now],
          },
          { sql: "DELETE FROM manager_reset WHERE " + changed, args: [verifier] },
          { sql: "DELETE FROM sessions WHERE " + changed, args: [verifier] },
          {
            sql: "INSERT INTO sessions SELECT ?,? WHERE " + changed,
            args: [digest(token), now + lifetime * 1000, verifier],
          },
        ],
        "write",
      );
      check(updated.rowsAffected === 1, 401, "session");
      ctx.cookie(token, lifetime);
      return { ok: true };
    }
    if (action === "submit") {
      await limit("submit", ctx.client, 20);
      check(b.mode === "named" || b.mode === "anon");
      const named = b.mode === "named";
      check(b.ack === true && (!named || b.consent === true));
      check(reportKinds.includes(b.kind as ReportKind));
      const files = uploads(b.files);
      const id = issueId(),
        created = Date.now();
      const header: Header = {
        named,
        title: field(b.title, 160),
        kind: b.kind as ReportKind,
        fileCount: files.length,
        status: "received",
      };
      const body: Body = {
        name: named ? field(b.name, 80) : "",
        contact: named ? field(b.contact, 160, true) : "",
        message: field(b.message, maxText),
        files: files.map((f) => f.name),
        note: "",
        consentedAt: created,
        language: b.language === "ja" || b.language === "en" ? b.language : "ko",
        days,
      };
      const result: Result = { status: "received", reply: "" };
      const pass = await hashPassword(password(b.password));
      const writes: InStatement[] = [
        {
          sql: "INSERT INTO reports(id,created,pass,summary,body,result) VALUES(?,?,?,?,?,?)",
          args: [
            id,
            created,
            pass,
            seal(key, id + "/summary", header),
            seal(key, id + "/body", body),
            seal(key, id + "/result", result),
          ],
        },
        audit(id, "system", "received"),
      ];
      files.forEach((file, idx) => {
        for (let pos = 0, part = 0; pos < file.data.length; pos += 250000, part++) {
          writes.push({
            sql: "INSERT INTO evidence VALUES(?,?,?,?)",
            args: [id, idx, part, seal(key, id + "/" + idx + "/" + part, file.data.slice(pos, pos + 250000))],
          });
        }
      });
      await db.batch(writes, "write");
      await notify(id).catch(() => {});
      return { id };
    }
    if (action === "result") {
      await limit("result", ctx.client, 30);
      const id = idOf(b.id);
      const row = await first(
        "SELECT pass,result FROM reports WHERE id=? AND created>?",
        id,
        Date.now() - days * 86400000,
      );
      const valid = await matches(fieldPassword(b.password), String(row?.pass ?? ""));
      check(row && valid, 401, "lookup");
      const { status, reply } = open<Result>(key, id + "/result", row.result);
      return { status, reply };
    }
    const user = await session(ctx);
    check(user, 401, "session");
    if (action === "list") {
      const rows = (
        await run(
          "SELECT id,created,summary FROM reports WHERE created>? ORDER BY created DESC,id DESC",
          Date.now() - days * 86400000,
        )
      ).rows;
      return { items: rows.map(summary) };
    }
    const id = idOf(b.id),
      row = await lookup(id);
    check(row, 404, "missing");
    const body = open<Body>(key, id + "/body", row.body);
    if (action === "file") {
      const index = Number(b.index);
      check(Number.isInteger(index) && index >= 0 && index < body.files.length);
      const parts = (
        await run("SELECT part,data FROM evidence WHERE id=? AND idx=? ORDER BY part", id, index)
      ).rows;
      check(parts.length, 404, "missing");
      const data = parts.map((p) => open<string>(key, id + "/" + index + "/" + p.part, p.data)).join("");
      await db.execute(audit(id, user, "download"));
      return { name: body.files[index], data } satisfies Upload;
    }
    if (action === "update") {
      check(
        reportStates.includes(b.status as ReportState) &&
          typeof b.version === "number" &&
          typeof b.publish === "boolean",
      );
      const header = open<Header>(key, id + "/summary", row.summary),
        result = open<Result>(key, id + "/result", row.result);
      header.status = result.status = b.status as ReportState;
      body.note = field(b.note, maxText, true);
      if (b.publish) result.reply = field(b.reply, maxText);
      const tx = await db.transaction("write");
      try {
        const changed = await tx.execute({
          sql: "UPDATE reports SET summary=?,body=?,result=?,version=version+1 WHERE id=? AND version=?",
          args: [
            seal(key, id + "/summary", header),
            seal(key, id + "/body", body),
            seal(key, id + "/result", result),
            id,
            b.version,
          ],
        });
        check(changed.rowsAffected === 1, 409, "conflict");
        await tx.execute(audit(id, user, "status-" + header.status));
        if (b.publish) await tx.execute(audit(id, user, "reply"));
        await tx.commit();
      } finally {
        tx.close();
      }
      return { ok: true };
    }
    check(action === "detail", 404, "missing");
    await db.execute(audit(id, user, "view"));
    const history = (
      await run("SELECT at,actor,event FROM audit WHERE id=? ORDER BY at DESC,rowid DESC LIMIT 100", id)
    ).rows.map((r) => ({ at: Number(r.at), actor: String(r.actor), event: String(r.event) }));
    return {
      ...summary(row),
      ...body,
      reply: open<Result>(key, id + "/result", row.result).reply,
      version: Number(row.version),
      history,
    } satisfies Detail & Body;
  }
  return { init, handle, session, purge, close: () => db.close() };
}
function adminPassword(value: unknown) {
  const raw = fieldPassword(value);
  check(raw.trim().length > 0, 400, "emptyPassword");
  return raw;
}
function fieldPassword(value: unknown) {
  check(typeof value === "string" && value.length <= 128);
  return value;
}

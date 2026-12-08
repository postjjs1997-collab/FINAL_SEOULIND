import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync, readFileSync } from "node:fs";

import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { createClient } from "@libsql/client";
import { localConfig } from "../server/reportConfig";
import { createReports } from "../server/reports";
import { reportHttp } from "../server/reportHttp";
import { issueReset } from "../scripts/reset-manager";
import { migrateManager } from "../scripts/migrate-manager";
import type { Detail } from "../src/data/reportTypes";

test("private report lifecycle, persistence, access separation and expiry", async (t) => {
  const dir = mkdtempSync(join(process.env.SI_TEST_ROOT!, "si-reports-test-")),
    config = localConfig(dir);
  let service = createReports(config);
  const db = createClient({ url: config.url });
  t.after(() => {
    service.close();
    db.close();
  });
  const ctx = {
    client: "local-test",
    token: "",
    cookie(token: string) {
      this.token = token;
    },
  };
  const send = (action: string, data: object = {}) => service.handle({ action, ...data }, ctx);
  await service.init();
  assert.equal(existsSync(join(dir, "first-setup.txt")), true);
  const user = "test-manager",
    code = config.setupCode(),
    password = randomBytes(24).toString("hex");
  const reportPassword = randomBytes(20).toString("hex");
  const data = Buffer.concat([Buffer.from("%PDF-1.7"), randomBytes(480000)]).toString("base64");
  const base = {
    title: "private report title",
    message: "private original message",
    kind: "trade",
    password: reportPassword,
    mode: "anon",
    ack: true,
    name: "omit this name",
    contact: "omit contact",
    files: [{ name: "test.pdf", data }],
  };
  for (const invalid of [
    { ack: false },
    { kind: "unknown" },
    { mode: "named" },
    { password: "short" },
    { files: [{ name: "bad.pdf", data: "YWJj" }] },
  ])
    await assert.rejects(send("submit", { ...base, ...invalid }));
  const { id } = (await send("submit", base)) as { id: string };
  const named = (await send("submit", {
    ...base,
    files: [],
    mode: "named",
    consent: true,
    name: "Example",
    contact: "example@example.invalid",
  })) as { id: string };
  assert.deepEqual(await send("result", { id, password: reportPassword }), { status: "received", reply: "" });
  await assert.rejects(send("result", { id, password: "wrong" }), /lookup/);
  for (const action of ["detail", "list", "file", "update"])
    await assert.rejects(send(action, { id }), /session/);
  await assert.rejects(send("setup", { user, code: "invalid", password }), /setup/);
  await send("setup", { user, code, password });
  assert.equal(existsSync(join(dir, "first-setup.txt")), false);
  const destination = { ...localConfig(join(dir, "destination")), days: 365 };
  assert.equal(await migrateManager(config, destination), "created");
  assert.equal(await migrateManager(config, destination), "unchanged");
  const migrated = createReports(destination);
  try {
    const other = { ...ctx };
    assert.deepEqual(await migrated.handle({ action: "session" }, other), {
      user: null,
      setup: false,
      local: true,
      days: 365,
    });
    await migrated.handle({ action: "login", user, password }, other);
    const list = (await migrated.handle({ action: "list" }, other)) as { items: unknown[] };
    assert.equal(list.items.length, 0);
    const targetDb = createClient({ url: destination.url });
    try {
      await targetDb.execute("UPDATE manager SET user='different' WHERE id=1");
      await assert.rejects(migrateManager(config, destination), /already registered/);
      assert.equal((await targetDb.execute("SELECT user FROM manager")).rows[0].user, "different");
    } finally {
      targetDb.close();
    }
  } finally {
    migrated.close();
  }
  await assert.rejects(send("setup", { user, code, password }), /configured/);
  await send("logout");
  await assert.rejects(send("list"), /session/);
  await assert.rejects(send("login", { user, password: "incorrect" }), /auth/);
  await send("login", { user, password });
  assert.equal(((await send("list")) as { items: unknown[] }).items.length, 2);
  const detail = (await send("detail", { id })) as Detail;
  assert.equal(detail.name, "");
  assert.equal(detail.contact, "");
  assert.equal(detail.message, base.message);
  assert.equal(((await send("detail", named)) as Detail).name, "Example");
  assert.deepEqual(await send("file", { id, index: 0 }), base.files[0]);
  await send("update", {
    id,
    version: 1,
    status: "review",
    note: "private internal note",
    reply: "not published",
    publish: false,
  });
  assert.deepEqual(await send("result", { id, password: reportPassword }), { status: "review", reply: "" });
  await assert.rejects(
    send("update", { id, version: 1, status: "closed", note: "", publish: false }),
    /conflict/,
  );
  await send("update", {
    id,
    version: 2,
    status: "closed",
    note: "private internal note",
    publish: true,
    reply: "Reviewed",
  });
  service.close();
  service = createReports(config);
  assert.deepEqual(await send("result", { id, password: reportPassword }), {
    status: "closed",
    reply: "Reviewed",
  });
  const saved = (await send("detail", { id })) as Detail;
  assert.equal(saved.note, "private internal note");
  assert.ok(saved.history.some((h) => h.event === "download"));
  const raw = readFileSync(join(dir, "reports.sqlite"));
  for (const s of [
    password,
    reportPassword,
    base.message,
    base.title,
    "private internal note",
    "example@example.invalid",
  ])
    assert.ok(!raw.includes(s));
  let reset = "";
  const save = (link: string) => {
    reset = new URL(link).hash.slice(7);
  };
  await db.execute("UPDATE manager SET otp='legacy',last_step=123");
  await issueReset(config, save);
  await assert.rejects(send("list"), /session/);
  await assert.rejects(send("login", { user, password }), /auth/);
  await send("login", { user: "admin", password });
  const expired = reset;
  await db.execute("UPDATE manager_reset SET expires=0");
  await assert.rejects(send("resetPassword", { reset: expired, password }), /reset/);
  await issueReset(config, save);
  await assert.rejects(send("resetPassword", { reset: expired, password }), /reset/);
  await assert.rejects(send("resetPassword", { reset, password: "   " }), /emptyPassword/);
  await send("login", { user: "admin", password });
  const oldSession = ctx.token;
  const next = "x";
  await send("resetPassword", { reset, password: next });
  assert.equal(await service.session({ token: oldSession }), null);
  await assert.rejects(send("resetPassword", { reset, password }), /reset/);
  assert.equal(await service.session(ctx), "admin");
  await send("logout");
  await assert.rejects(send("login", { user: "admin", password }), /auth/);
  await send("login", { user: "admin", password: next });
  const second = { ...ctx, token: "" };
  await service.handle({ action: "login", user: "admin", password: next }, second);
  const previousToken = ctx.token;
  await assert.rejects(send("changePassword", { current: "wrong", password: "new" }), /currentPassword/);
  await assert.rejects(send("changePassword", { current: next, password: " " }), /emptyPassword/);
  assert.equal(await service.session(second), "admin");
  await send("changePassword", { current: next, password: "new" });
  assert.equal(await service.session(second), null);
  assert.equal(await service.session({ token: previousToken }), null);
  assert.equal(await service.session(ctx), "admin");
  await assert.rejects(send("login", { user: "admin", password: next }), /auth/);
  await send("logout");
  await assert.rejects(send("changePassword", { current: "new", password: next }), /session/);
  await send("login", { user: "admin", password: "new" });
  assert.equal(((await send("detail", { id })) as Detail).message, base.message);
  await send("logout");
  await assert.rejects(send("file", { id, index: 0 }), /session/);
  await db.execute({ sql: "UPDATE reports SET created=0 WHERE id=?", args: [id] });
  await service.purge();
  await assert.rejects(send("result", { id, password: reportPassword }), /lookup/);
  for (const table of ["evidence", "audit", "reports"])
    assert.equal(
      (await db.execute({ sql: "SELECT COUNT(*) AS n FROM " + table + " WHERE id=?", args: [id] })).rows[0].n,
      0,
    );
});
test("HTTP accepts only local same-origin requests and does not cache replies", async (t) => {
  const dir = mkdtempSync(join(process.env.SI_TEST_ROOT!, "si-http-test-")),
    service = reportHttp(localConfig(dir));
  const server = createServer(service.handle);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.close();
    service.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = "http://127.0.0.1:" + address.port;
  const send = (from: string, action: string) =>
    fetch(origin, {
      method: "POST",
      headers: { Origin: from, "X-SI-Report": "1", "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
  assert.equal((await fetch(origin)).status, 405);
  assert.equal((await send("https://example.invalid", "session")).status, 403);
  assert.equal((await send(origin, "list")).status, 401);
  const result = await send(origin, "session");
  assert.equal(result.status, 200);
  assert.match(result.headers.get("cache-control") ?? "", /no-store/);
  assert.deepEqual(await result.json(), { user: null, setup: true, local: true, days: 30 });
});

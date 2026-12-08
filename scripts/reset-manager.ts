import { createClient } from "@libsql/client";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { hostedConfig, localConfig, type ReportConfig } from "../server/reportConfig.js";
import { createReports } from "../server/reports.js";
import { digest } from "../server/reportSecurity.js";

// This tool runs on the operator's computer with database access. There is no public link issuer.
export async function issueReset(config: ReportConfig, save: (link: string, expires: number) => void) {
  const service = createReports(config);
  const db = createClient({ url: config.url, authToken: config.authToken });
  try {
    await service.init();
    if (!(await db.execute("SELECT id FROM manager WHERE id=1")).rows.length) throw Error("No manager");
    const token = randomBytes(32).toString("base64url"),
      expires = Date.now() + 86400000;
    save((config.origin ?? "http://127.0.0.1:4173") + "/ko/admin#reset=" + token, expires);
    // Keep the current password until its owner chooses a replacement.
    const [changed] = await db.batch(
      [
        "UPDATE manager SET user='admin',otp='',last_step=0 WHERE id=1",
        "DELETE FROM sessions",
        {
          sql: "INSERT OR REPLACE INTO manager_reset(id,digest,expires) VALUES(1,?,?)",
          args: [digest(token), expires],
        },
      ],
      "write",
    );
    if (changed.rowsAffected !== 1) throw Error("Manager missing");
  } finally {
    service.close();
    db.close();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const mode = process.argv[2];
    if (mode !== "production" && mode !== "local") throw Error("Specify production or local");
    const config: ReportConfig =
      mode === "production" ? hostedConfig() : localConfig(process.env.SEOULIND_LOCAL_REPORT_DIR);
    if (mode === "production" && config.origin !== "https://www.seoulind.co.kr") throw Error("Wrong site");
    const dir = join(homedir(), ".seoulind-private", "recovery");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const path = join(dir, "admin-reset-" + mode + "-" + Date.now() + ".html");
    await issueReset(config, (link, expires) => {
      const date = new Date(expires).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" });
      writeFileSync(
        path,
        `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1"><title>서울산업 관리자 비밀번호 설정</title><style>body{max-width:36rem;margin:12vh auto;padding:24px;font:17px/1.7 system-ui;color:#182230}a{display:inline-block;padding:12px 24px;background:#153967;color:white;border-radius:8px;text-decoration:none}</style><h1>서울산업 관리자 비밀번호 설정</h1><p>아이디는 <b>admin</b>입니다. 아래 버튼을 눌러 새 비밀번호를 정하세요. 기존 비밀번호나 인증 앱은 필요하지 않습니다.</p><a href="${link}" rel="noreferrer">새 비밀번호 설정하기</a><p>한국 시간 ${date}까지 한 번만 사용할 수 있습니다. 이 파일은 공유하지 마세요.</p></html>`,
        { flag: "wx", mode: 0o600 },
      );
    });
    console.log("Private reset file", path);
  } catch {
    console.error("Could not issue the administrator reset. Check the environment and database.");
    process.exitCode = 1;
  }
}

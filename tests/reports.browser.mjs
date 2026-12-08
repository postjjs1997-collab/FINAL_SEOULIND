import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { issueReset } from "../scripts/reset-manager.ts";
import { localConfig } from "../server/reportConfig.ts";

const fixture = process.env.SI_TEST_ROOT;
if (!fixture) throw Error("Use npm run test:reports:browser");
process.env.SEOULIND_LOCAL_REPORT_DIR = fixture;
const server = await createServer({
  server: { host: "127.0.0.1", port: 0, open: false },
  cacheDir: join(fixture, "vite"),
  logLevel: "error",
});
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ channel: process.env.SI_BROWSER || "chrome" });
try {
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => errors.push(e.message));
  const field = (name) => page.locator('[name="' + name + '"]:visible');
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const password = randomBytes(18).toString("hex"),
    adminPassword = randomBytes(4).toString("hex");
  await page.goto(base);
  await page.locator(".renewal-header__contact").click();
  await page.waitForURL("**/support/contact");
  await page.locator(".renewal-sub-contact form").waitFor();
  await page.locator(".renewal-sub-contact__report a").click();
  await page.waitForURL("**/support/report");
  await page.locator(".modes").waitFor();
  await page.locator(".sales a").click();
  await page.waitForURL("**/support/contact");
  await page.locator(".renewal-sub-contact form").waitFor();
  await page.goto(base + "support/report");
  let receipt;
  for (const named of [false, true]) {
    await page.locator(".modes button").last().click();
    await field("name").fill("테스트 담당자");
    await field("contact").fill("tester@example.invalid");
    if (!named) {
      await page.locator(".modes button").first().click();
      assert.equal(await field("name").count(), 0);
    } else await field("consent").check();
    await field("kind").selectOption("trade");
    await field("title").fill(named ? "실명 예시" : "익명 예시");
    await field("message").fill("테스트 전용 비공개 본문");
    if (!named)
      await page.locator("input[type=file]").setInputFiles({
        name: "example.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("%PDF-1.7 fixture"),
      });
    await field("password").fill(password);
    await field("confirm").fill(password);
    await field("ack").check();
    await page.locator("form .cta:visible").click();
    const id = await page.locator(".receipt").innerText();
    assert.match(id, /^SI-/);
    if (!named) {
      receipt = id;
      await btn("새 제보").click();
    }
  }
  console.log("Contact navigation and both report modes passed");
  await page.goto(base);
  await page.getByRole("link", { name: "관리자 로그인", exact: true }).click();
  await page.waitForURL("**/admin");
  await page.getByText("서울산업 관리자 최초 설정").waitFor();
  await page.goto(base + "support/report/admin");
  await page.waitForURL("**/admin");
  await field("code").fill(readFileSync(join(fixture, "first-setup.txt"), "utf8").trim());
  await field("user").fill("fixture-manager");
  await field("password").fill(adminPassword);
  await field("confirm").fill(adminPassword);
  assert.equal(await field("otp").count(), 0);
  await btn("등록하고 로그인").click();
  await page.locator(".list button").filter({ hasText: "실명 예시" }).click();
  await page.getByText(/tester@example.invalid/).waitFor();
  await page.locator(".list button").filter({ hasText: "익명 예시" }).click();
  await page.getByText("익명 제보 · 인적사항 없음").waitFor();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByText(/example.pdf/).click()]);
  assert.equal(file.suggestedFilename(), "example.pdf");
  await field("status").selectOption("review");
  await field("note").fill("내부 메모 예시");
  await btn("상태·내부 메모 저장").click();
  await page.getByText(/상태와 내부 메모를 저장했습니다/).waitFor();
  await page.getByLabel("답변", { exact: true }).fill("처리 결과 예시");
  page.once("dialog", (d) => d.accept());
  await btn("답변 등록").click();
  await page.getByText("답변을 등록했습니다.").waitFor();
  await page.locator('.admin-bar a[href="/admin/notices"]').click();
  await page.locator(".notice-icon-button").click();
  await page.getByLabel("제목", { exact: true }).fill("통합 관리자 테스트 공지");
  await page.getByLabel("요약", { exact: true }).fill("테스트 공지 요약");
  await page.locator(".notice-editor input[type=file]").setInputFiles({
    name: "test.png",
    mimeType: "image/png",
    buffer: readFileSync("assets/seoul-industry-symbol-mask.png"),
  });
  await page.getByText(/이미지가 업로드되었습니다/).waitFor();
  await page.locator(".notice-editor__submit button").click();
  await page.getByText("게시글이 저장되었습니다.").waitFor();
  const publicPosts = async () => (await (await page.request.get(base + "api/notices")).json()).posts;
  assert.ok(!(await publicPosts()).some((p) => p.translations.ko.title === "통합 관리자 테스트 공지"));
  await page.getByLabel("공개 게시", { exact: true }).check();
  await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/api/notices") && r.request().method() === "PUT"),
    page.locator(".notice-editor__submit button").click(),
  ]);
  const published = (await publicPosts()).find((p) => p.translations.ko.title === "통합 관리자 테스트 공지");
  assert.ok(published?.image.startsWith("/api/notice-images/"));
  assert.equal((await page.request.get(base + published.image.slice(1))).status(), 200);
  await page.goto(base + "company/notices/admin");
  await page.waitForURL("**/admin/notices");
  await page.locator(".notice-admin-post").filter({ hasText: "통합 관리자 테스트 공지" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(
    await page.locator(".site-admin").evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
    "mobile notice editor",
  );
  await page.setViewportSize({ width: 1440, height: 960 });
  page.once("dialog", (d) => d.accept());
  await page.locator(".notice-button--danger").click();
  await page.getByText("게시글이 저장되었습니다.").waitFor();
  assert.ok(!(await publicPosts()).some((p) => p.id === published.id));
  await page.locator('.admin-bar a[href="/admin"]').click();
  await page.locator(".list button").filter({ hasText: "익명 예시" }).waitFor();
  console.log(
    "Shared login, legacy addresses, local notice drafts, image upload, publication and deletion passed",
  );
  await btn("로그아웃").click();
  await field("user").waitFor();
  await page.goto(base + "company/notices/admin");
  await page.waitForURL("**/admin/notices");
  await page.getByText("서울산업 관리자 로그인").waitFor();
  await field("user").fill("fixture-manager");
  await field("password").fill(adminPassword);
  assert.equal(await page.locator(".login input:visible").count(), 2);
  await btn("로그인").click();
  await page.locator(".notice-admin__workspace").waitFor();
  await btn("로그아웃").waitFor();
  console.log("Setup, password login, private attachment, note and reply passed");
  let link;
  await issueReset(localConfig(fixture), (url) => {
    const { pathname, hash } = new URL(url);
    link = new URL(pathname + hash, base).href;
  });
  await page.goto(link);
  await page.getByText("관리자 비밀번호 재설정", { exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, "");
  assert.equal(await field("user").inputValue(), "admin");
  assert.equal(await field("password").getAttribute("minlength"), null);
  const replacement = randomBytes(3).toString("hex");
  await field("password").fill(replacement);
  await field("confirm").fill(replacement);
  await btn("저장하고 로그인").click();
  await btn("로그아웃").click();
  await field("user").fill("admin");
  await field("password").fill(replacement);
  await btn("로그인").click();
  await page.setViewportSize({ width: 360, height: 844 });
  await btn("비밀번호 변경").click();
  const modal = page.getByRole("dialog", { name: "비밀번호 변경" });
  assert.ok(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  const changed = randomBytes(4).toString("hex");
  await modal.locator('[name="current"]').fill(replacement);
  await modal.locator('[name="password"]').fill(changed);
  await modal.locator('[name="confirm"]').fill("different");
  await btn("변경하기").click();
  await modal.getByText("비밀번호가 서로 다릅니다.").waitFor();
  await modal.locator('[name="confirm"]').fill(changed);
  await btn("변경하기").click();
  await modal.getByText(/비밀번호가 변경되었습니다/).waitFor();
  await btn("확인").click();
  await btn("로그아웃").click();
  await field("user").fill("admin");
  await field("password").fill(changed);
  await btn("로그인").click();
  await page.locator('.admin-bar a[href="/admin/notices"]').click();
  await btn("비밀번호 변경").click();
  await btn("취소").click();
  await page.setViewportSize({ width: 1440, height: 960 });
  console.log("Password change, confirmation, sign-in and notice menu passed");
  await btn("로그아웃").click();
  console.log("One-time password reset and subsequent two-field login passed");
  await field("user").waitFor();
  await page.goto(base + "support/report");
  await btn("처리 결과 확인").click();
  await field("id").fill(receipt);
  await field("password").fill(password);
  await btn("결과 확인 →").click();
  await page.getByText("처리 결과 예시").waitFor();
  assert.doesNotMatch(
    await page.locator("body").innerText(),
    /테스트 전용 비공개 본문|내부 메모 예시|tester@example.invalid/,
  );
  assert.equal(await page.locator(".transfer-notice").count(), 0, "Local reports stay on this PC");
  // Exercise the hosted notice without connecting the test to a production database.
  await page.route("**/api/reports", async (route) => {
    if (route.request().postDataJSON()?.action !== "session") return route.continue();
    await route.fulfill({ json: { user: null, setup: false, local: false, days: 365 } });
  });
  const notices = {
    ko: ["제보자 보호 및 비밀보장", "개인정보 국외 이전 안내", "일본 도쿄"],
    en: [
      "Whistleblower protection and confidentiality",
      "International transfer of personal information",
      "Tokyo, Japan",
    ],
    ja: ["通報者の保護と秘密保持", "個人情報の国外移転について", "東京"],
  };
  for (const [language, width] of [
    ["ko", 1440],
    ["en", 768],
    ["ja", 390],
    ["ko", 320],
  ]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(base + language + "/support/report");
    await page.locator(".modes").waitFor();
    const [heading, label, city] = notices[language];
    for (const mode of [0, 1, "guide"]) {
      if (mode === "guide") await page.locator(".tabs button").first().click();
      else await page.locator(".modes button").nth(mode).click();
      const policy = page.locator(".policy:visible");
      assert.equal(await policy.locator("h3").innerText(), heading);
      assert.match(await policy.locator(".policy-intro").innerText(), /365/);
      const transfer = policy.locator(".transfer-notice");
      const summary = transfer.locator("summary");
      assert.equal(await summary.innerText(), label);
      assert.equal(await transfer.locator("p").isVisible(), false);
      assert.doesNotMatch(await page.locator("body").innerText(), /Turso|도쿄|Tokyo|東京/);
      await summary.press("Enter");
      const details = await transfer.locator("p").innerText();
      assert.ok(details.includes(city) && details.includes("Turso") && details.includes("365"));
      await summary.click();
      assert.equal(await transfer.locator("p").isVisible(), false);
    }
    assert.ok(
      await page.locator("#si-report").evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
      language + " " + width,
    );
  }
  assert.deepEqual(errors, []);
  console.log("Result privacy, three languages and desktop/mobile layouts passed");
} finally {
  await browser.close();
  await server.close();
}

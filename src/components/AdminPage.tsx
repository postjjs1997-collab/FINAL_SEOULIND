import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { Session } from "../data/reportTypes";
import { buildHref, type SiteLanguage } from "../utils/siteRouter";
import { request, translate, errorText, type Translate } from "../utils/reportClient";
import { RenewalSiteHeader, RenewalSiteFooter } from "./RenewalShell";
import { Login, Inbox } from "./ReportAdmin";
import "../styles/renewal.css";
import "../styles/reports.css";
import "../styles/admin.css";

const Notices = lazy(() => import("./RenewalNoticePage"));

function ChangePassword({ user, t, refresh }: { user: string; t: Translate; refresh: () => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const title = t("비밀번호 변경", "Change password", "パスワード変更");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setError("");
    setBusy(true);
    try {
      if (data.get("password") !== data.get("confirm")) throw Error("mismatch");
      await request("changePassword", { current: data.get("current"), password: data.get("password") });
      form.reset();
      setSaved(true);
    } catch (e) {
      if (e instanceof Error && e.message === "session") await refresh();
      setError(errorText(e, t));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
        {title}
      </button>
      <dialog
        ref={dialog}
        className="admin-password"
        aria-labelledby="password-title"
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        onClose={() => {
          dialog.current?.querySelector("form")?.reset();
          setError("");
          setSaved(false);
        }}
      >
        <h2 id="password-title">{title}</h2>
        {saved ? (
          <>
            <p role="status">
              {t(
                "비밀번호가 변경되었습니다. 다른 기기에서는 다시 로그인해 주세요.",
                "Password changed. Sign in again on other devices.",
                "パスワードを変更しました。他の端末では再度ログインしてください。",
              )}
            </p>
            <div className="password-actions">
              <button type="button" autoFocus onClick={() => dialog.current?.close()}>
                {t("확인", "Done", "閉じる")}
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={submit}>
            <p>
              {t(
                "변경하면 이 브라우저만 로그인 상태로 유지됩니다.",
                "Only this browser will stay signed in.",
                "変更後はこのブラウザのみログイン状態が維持されます。",
              )}
            </p>
            <input type="hidden" name="username" autoComplete="username" value={user} />
            <label>
              {t("현재 비밀번호", "Current password", "現在のパスワード")}
              <input
                type="password"
                name="current"
                autoComplete="current-password"
                required
                maxLength={128}
              />
            </label>
            <label>
              {t("새 비밀번호", "New password", "新しいパスワード")}
              <input type="password" name="password" autoComplete="new-password" required maxLength={128} />
            </label>
            <label>
              {t("새 비밀번호 확인", "Confirm new password", "新しいパスワードの確認")}
              <input type="password" name="confirm" autoComplete="new-password" required maxLength={128} />
            </label>
            {error && (
              <p className="password-error" role="alert">
                {error}
              </p>
            )}
            <div className="password-actions">
              <button type="button" disabled={busy} onClick={() => dialog.current?.close()}>
                {t("취소", "Cancel", "キャンセル")}
              </button>
              <button type="submit" disabled={busy}>
                {t("변경하기", "Save password", "変更する")}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </>
  );
}

export default function AdminPage({ language, notices }: { language: SiteLanguage; notices: boolean }) {
  const t = useMemo(() => translate(language), [language]);
  const [session, setSession] = useState<Session | null>(null);
  const [failed, setFailed] = useState(false),
    [logoutError, setLogoutError] = useState("");
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const seq = ++generation.current;
    try {
      const next = await request<Session>("session");
      if (seq === generation.current) {
        setSession(next);
        setFailed(false);
      }
    } catch {
      if (seq === generation.current) {
        setSession(null);
        setFailed(true);
      }
    }
  }, []);
  useEffect(() => {
    document.body.classList.add("renewal-active");
    void refresh();
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) void refresh();
    };
    const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("si-admin-change");
    if (channel) channel.onmessage = () => void refresh();
    const timer = setInterval(() => void refresh(), 30000);
    window.addEventListener("pageshow", onShow);
    window.addEventListener("focus", refresh);
    return () => {
      generation.current++;
      clearInterval(timer);
      channel?.close();
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("focus", refresh);
      document.body.classList.remove("renewal-active");
    };
  }, [refresh]);
  async function logout() {
    setLogoutError("");
    try {
      await request("logout");
      generation.current++;
      setSession(null);
      if (typeof BroadcastChannel !== "undefined") {
        const channel = new BroadcastChannel("si-admin-change");
        channel.postMessage("logout");
        channel.close();
      }
      await refresh();
    } catch (e) {
      setLogoutError(errorText(e, t));
    }
  }
  const props = session ? { session, refresh, t } : null;
  return (
    <div className="renewal-page report-shell">
      <RenewalSiteHeader language={language} onLanguageChange={() => {}} currentRoute="admin" />
      <main id="main-content" className="site-admin">
        {session?.local && (
          <p className="admin-local">
            {t(
              "로컬 관리 화면입니다. 변경 사항은 이 PC에만 저장됩니다.",
              "Local administration. Changes stay on this computer.",
              "ローカル管理画面です。変更はこの端末にのみ保存されます。",
            )}
          </p>
        )}
        {!props ? (
          <div className="admin-wait" role="status">
            {failed ? (
              <>
                {errorText(null, t)} <button onClick={refresh}>{t("다시 시도", "Retry", "再試行")}</button>
              </>
            ) : (
              "…"
            )}
          </div>
        ) : !props.session.user ? (
          <div id="si-report">
            <div className="admin">
              <Login {...props} />
            </div>
          </div>
        ) : (
          <>
            <div className="admin-bar">
              <nav aria-label={t("관리 메뉴", "Administration", "管理メニュー")}>
                <a href={buildHref("admin", language)} aria-current={!notices ? "page" : undefined}>
                  {t("사이버신문고", "Reports", "通報管理")}
                </a>
                <a href={buildHref("admin/notices", language)} aria-current={notices ? "page" : undefined}>
                  {t("공지사항 관리", "Notices", "お知らせ管理")}
                </a>
              </nav>
              <div className="admin-account">
                <strong>{props.session.user}</strong>
                <ChangePassword user={props.session.user} t={t} refresh={refresh} />
                <button onClick={logout}>{t("로그아웃", "Sign out", "ログアウト")}</button>
              </div>
            </div>
            {logoutError && (
              <p role="alert" className="admin-local">
                {logoutError}
              </p>
            )}
            {notices ? (
              <Suspense fallback={<p className="admin-wait">…</p>}>
                <Notices route="company/notices/admin" admin={{ local: props.session.local }} />
              </Suspense>
            ) : (
              <div id="si-report">
                <div className="admin">
                  <Inbox {...props} />
                </div>
              </div>
            )}
          </>
        )}
      </main>
      <RenewalSiteFooter language={language} />
    </div>
  );
}

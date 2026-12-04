import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Session } from "../data/reportTypes";
import { buildHref, type SiteLanguage } from "../utils/siteRouter";
import { request, translate, errorText } from "../utils/reportClient";
import { RenewalSiteHeader, RenewalSiteFooter } from "./RenewalShell";
import { Login, Inbox } from "./ReportAdmin";
import "../styles/renewal.css";
import "../styles/reports.css";
import "../styles/admin.css";

const Notices = lazy(() => import("./RenewalNoticePage"));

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

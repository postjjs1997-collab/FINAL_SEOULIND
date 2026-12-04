import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  maxText,
  minPassword,
  reportStates,
  type Detail,
  type ReportState,
  type Session,
  type Summary,
  type Upload,
} from "../data/reportTypes";
import { errorText, kinds, prettyId, request, states, type Translate } from "../utils/reportClient";

type Props = { session: Session; refresh: () => Promise<void>; t: Translate };
type Enrollment = { qr: string; secret: string; challenge: string };
const date = (n: number) => new Date(n).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", hour12: false });
export function Login({ session, refresh, t }: Props) {
  const [entry, setEntry] = useState<Enrollment | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const setup = session.setup;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const fd = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      if (setup && !entry) {
        setEntry(await request<Enrollment>("enroll", { code: fd.get("code"), user: fd.get("user") }));
        return;
      }
      if (setup && fd.get("password") !== fd.get("confirm")) throw Error("mismatch");
      await request(setup ? "setup" : "login", {
        user: fd.get("user"),
        password: fd.get("password"),
        otp: fd.get("otp"),
        ...(entry ? { challenge: entry.challenge, code: fd.get("code") } : {}),
      });
      setEntry(null);
      await refresh();
    } catch (e) {
      setError(errorText(e, t));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="login">
      <div className="tag">PRIVATE · ADMIN</div>
      <h1>
        {setup
          ? t("서울산업 관리자 최초 설정", "Set up site administration", "管理者の初期設定")
          : t("서울산업 관리자 로그인", "Seoul Industry admin sign-in", "管理者ログイン")}
      </h1>
      <p className="sub">
        {t(
          "한 번 로그인하면 사이버신문고와 공지사항을 모두 관리할 수 있습니다.",
          "Sign in once to manage both reports and notices.",
          "一度のログインで通報とお知らせを管理できます。",
        )}
      </p>
      {setup && (
        <div className="box">
          {session.local ? (
            <>
              {t(
                "이 PC의 아래 파일에서 일회용 설정 코드를 복사해 입력하세요. 등록이 끝나면 파일은 자동으로 삭제됩니다.",
                "Paste the one-time code from this file in your home folder. It is removed after setup.",
                "ホームフォルダの下記ファイルから初期設定コードを入力してください。設定後にファイルは削除されます。",
              )}
              <br />
              <code>%USERPROFILE%/.seoulind-private/first-setup.txt</code>
            </>
          ) : (
            t(
              "운영 담당자가 발급한 최초 설정 코드를 입력하세요.",
              "Enter the setup code provided by the operator.",
              "初期設定コードを入力してください。",
            )
          )}
        </div>
      )}
      <form onSubmit={submit}>
        <fieldset disabled={busy}>
          {setup && (
            <label className="field">
              {t("최초 설정 코드", "Setup code", "初期設定コード")}
              <input type="password" name="code" required autoComplete="off" readOnly={!!entry} />
            </label>
          )}
          <label className="field">
            {t("관리자 아이디", "Administrator ID", "管理者ID")}
            <input
              name="user"
              required
              minLength={3}
              maxLength={60}
              autoComplete="username"
              readOnly={!!entry}
              placeholder={
                setup
                  ? t(
                      "사용할 아이디를 입력하세요 (3자 이상)",
                      "Choose an ID (3+ characters)",
                      "IDを設定（3文字以上）",
                    )
                  : ""
              }
            />
          </label>
          {entry && (
            <div className="enroll">
              <h3>{t("인증 앱 등록", "Connect an authenticator", "認証アプリの登録")}</h3>
              <p>
                {t(
                  "휴대폰의 Google 또는 Microsoft Authenticator에서 QR을 스캔한 뒤 10분 안에 등록해 주세요. QR과 등록 키는 공유하지 마세요.",
                  "Scan with your authenticator app and finish within 10 minutes. Keep the QR and key private.",
                  "認証アプリでQRを読み取り、10分以内に登録してください。QRとキーは共有しないでください。",
                )}
              </p>
              <img src={entry.qr} alt={t("인증 앱 등록 QR", "Authenticator QR", "認証用QR")} />
              <details>
                <summary>{t("수동 등록 키 보기", "Show manual key", "手動登録キー")}</summary>
                <code>{entry.secret}</code>
              </details>
            </div>
          )}
          {(!setup || entry) && (
            <>
              <label className="field">
                {t("비밀번호", "Password", "パスワード")}
                <input
                  type="password"
                  name="password"
                  required
                  minLength={minPassword}
                  maxLength={128}
                  autoComplete={setup ? "new-password" : "current-password"}
                  placeholder={setup ? t("12자 이상", "At least 12 characters", "12文字以上") : ""}
                />
              </label>
              {setup && (
                <label className="field">
                  {t("비밀번호 확인", "Confirm password", "再入力")}
                  <input type="password" name="confirm" autoComplete="new-password" required maxLength={128} />
                </label>
              )}
              <label className="field">
                {t("인증 앱 번호 6자리", "6-digit authenticator code", "認証コード（6桁）")}
                <input
                  name="otp"
                  required
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  autoComplete="one-time-code"
                />
              </label>
            </>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="actions">
            {entry && (
              <button
                type="button"
                className="minor"
                onClick={() => {
                  setEntry(null);
                  setError("");
                }}
              >
                {t("처음부터", "Start over", "やり直す")}
              </button>
            )}
            <button className="cta">
              {setup
                ? entry
                  ? t("등록하고 로그인", "Finish setup", "登録してログイン")
                  : t("인증 앱 연결", "Connect authenticator", "認証アプリを連携")
                : t("로그인", "Sign in", "ログイン")}
            </button>
          </div>
        </fieldset>
      </form>
    </div>
  );
}
function download(file: Upload) {
  const binary = atob(file.data),
    bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function auditLabel(event: string, t: Translate) {
  if (event.startsWith("status-"))
    return t("처리 정보 저장 · ", "Saved · ", "保存 · ") + states(t)[event.slice(7) as ReportState];
  const labels: Record<string, string> = {
    received: t("제보 접수", "Received", "受付"),
    view: t("원문 열람", "Viewed", "閲覧"),
    download: t("첨부파일 열람", "Attachment accessed", "添付閲覧"),
    reply: t("답변 등록", "Reply published", "回答登録"),
    "mail-sent": t("접수 알림 발송", "Notification sent", "通知送信"),
    "mail-failed": t("접수 알림 실패", "Notification failed", "通知失敗"),
  };
  return labels[event] ?? event;
}
function RecordView({
  item,
  t,
  refresh,
  onExpired,
}: {
  item: Detail;
  t: Translate;
  refresh: () => Promise<void>;
  onExpired: () => void;
}) {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [error, setError] = useState("");
  const [reply, setReply] = useState(item.reply);
  const handleError = (e: unknown) => {
    if (e instanceof Error && e.message === "session") onExpired();
    else setError(errorText(e, t));
  };
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const data = new FormData(e.currentTarget);
    const publish = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "publish";
    if (
      publish &&
      !window.confirm(
        t(
          "이 답변을 제보자에게 공개할까요? 원문이나 신원 정보가 포함되지 않았는지 확인해 주세요.",
          "Share this reply with the reporter? Check for private details.",
          "この回答を通報者に公開しますか。個人情報がないか確認してください。",
        ),
      )
    )
      return;
    setError("");
    setMessage("");
    setBusy(true);
    try {
      await request("update", {
        id: item.id,
        version: item.version,
        note: data.get("note"),
        status: data.get("status"),
        publish,
        ...(publish ? { reply } : {}),
      });
      await refresh();
      setMessage(
        publish
          ? t("답변을 등록했습니다.", "Reply published.", "回答を登録しました。")
          : t(
              "상태와 내부 메모를 저장했습니다. 답변은 변경하지 않았습니다.",
              "Status and note saved. The published reply is unchanged.",
              "状態とメモを保存しました。回答は変更していません。",
            ),
      );
    } catch (e) {
      handleError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="detail">
      <div className="line">
        <span className="tag">{prettyId(item.id)}</span>
        <span className="small">{date(item.created)} KST</span>
      </div>
      <h2>{item.title}</h2>
      <p className="small">{kinds(t)[item.kind]}</p>
      <div className="box">
        <b>
          {item.named
            ? t("실명 제보", "Named", "実名")
            : t("익명 제보 · 인적사항 없음", "Anonymous · no contact details", "匿名・個人情報なし")}
        </b>
        {item.named && (
          <p>
            {item.name} · {item.contact || t("연락처 미입력", "No contact provided", "連絡先なし")}
          </p>
        )}
      </div>
      <p className="preserve">{item.message}</p>
      {item.files.map((name, index) => (
        <p key={index}>
          <button
            className="link"
            onClick={async () => {
              try {
                download(await request<Upload>("file", { id: item.id, index }));
                await refresh();
              } catch (e) {
                handleError(e);
              }
            }}
          >
            ↓ {name}
          </button>
        </p>
      ))}
      <div className="rule" />
      <form onSubmit={submit}>
        <fieldset disabled={busy}>
          <label className="field">
            {t("처리 상태 · 제보자에게 표시", "Status visible to reporter", "処理状況・通報者に表示")}
            <select name="status" defaultValue={item.status}>
              {reportStates.map((k) => (
                <option key={k} value={k}>
                  {states(t)[k]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            {t("내부 메모 · 관리자만 열람", "Private administrator notes", "内部メモ・管理者のみ")}
            <textarea name="note" maxLength={maxText} defaultValue={item.note} />
          </label>
          <div className="actions">
            <button className="minor" value="save">
              {t("상태·내부 메모 저장", "Save status and notes", "状態・メモを保存")}
            </button>
          </div>
          <div className="rule" />
          <h3>{t("제보자에게 전달할 답변", "Reply to reporter", "通報者への回答")}</h3>
          {item.reply && (
            <div className="box">
              <b>{t("현재 공개한 답변", "Current reply", "公開中の回答")}</b>
              <p className="preserve">{item.reply}</p>
            </div>
          )}
          <textarea
            aria-label={t("답변", "Reply", "回答")}
            value={reply}
            maxLength={maxText}
            onChange={(e) => setReply(e.target.value)}
          />
          <p className="sub">
            {t(
              "답변 등록 시 상태와 메모도 저장됩니다. 제보자는 상태와 등록된 답변만 확인합니다.",
              "Publishing also saves status and notes. Only status and the published reply are visible to the reporter.",
              "回答登録時に状態とメモも保存します。通報者には状態と回答のみ表示されます。",
            )}
          </p>
          <div className="actions">
            <button className="cta" value="publish" disabled={!reply.trim()}>
              {t("답변 등록", "Publish reply", "回答を登録")}
            </button>
          </div>
        </fieldset>
      </form>
      {message && (
        <p className="box" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <details className="policy">
        <summary>
          {t("열람 및 처리 이력 (최근 100건)", "Recent activity (last 100)", "閲覧・処理履歴（直近100件）")}
        </summary>
        {item.history.map((h, i) => (
          <p className="small" key={i}>
            {date(h.at)} · {h.actor} · {auditLabel(h.event, t)}
          </p>
        ))}
      </details>
    </section>
  );
}
export function Inbox({ refresh, t }: Props) {
  const [items, setItems] = useState<Summary[]>([]),
    [item, setItem] = useState<Detail | null>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [loaded, setLoaded] = useState(false);
  const last = useRef<string | null>(null),
    selection = useRef(0);
  const expired = useCallback(() => {
    setItem(null);
    setItems([]);
    void refresh();
  }, [refresh]);
  const fail = useCallback(
    (e: unknown) => {
      if (e instanceof Error && e.message === "session") expired();
      else setError(errorText(e, t));
    },
    [expired, t],
  );
  const list = useCallback(async () => {
    try {
      const { items: rows } = await request<{ items: Summary[] }>("list");
      if (last.current !== null && rows[0] && rows[0].id !== last.current)
        setNotice(t("새 제보가 접수되었습니다.", "New report received.", "新しい通報があります。"));
      last.current = rows[0]?.id ?? "";
      setItems(rows);
      setLoaded(true);
      setError("");
      setItem((current) => (current && rows.some((row) => row.id === current.id) ? current : null));
    } catch (e) {
      fail(e);
    }
  }, [fail, t]);
  useEffect(() => {
    void list();
    const timer = setInterval(() => void list(), 20000);
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) location.reload();
    };
    window.addEventListener("pageshow", onShow);
    return () => {
      clearInterval(timer);
      window.removeEventListener("pageshow", onShow);
    };
  }, [list]);
  async function open(id: string, keep = false) {
    const seq = ++selection.current;
    if (!keep) setItem(null);
    setNotice("");
    setError("");
    try {
      const detail = await request<Detail>("detail", { id });
      if (seq === selection.current) setItem(detail);
    } catch (e) {
      fail(e);
    }
  }
  return (
    <div className="wrap">
      <div className="line">
        <div>
          <div className="tag">PRIVATE · ADMIN</div>
          <h1>{t("제보 관리", "Report management", "通報管理")}</h1>
        </div>
      </div>
      <p>
        {t(
          "지정된 신문고 관리자만 열람합니다. 열람과 처리 이력이 기록되며 신규 접수는 20초마다 확인합니다.",
          "Access and changes are logged. New reports are checked every 20 seconds.",
          "閲覧と処理の履歴を記録し、20秒ごとに新規通報を確認します。",
        )}
      </p>
      {notice && (
        <p role="status" className="box">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="adminGrid">
        <div className="list">
          {!items.length && (
            <p className="box">
              {loaded ? t("접수된 제보가 없습니다.", "No reports yet.", "通報はありません。") : "…"}
            </p>
          )}
          {items.map((r) => (
            <button key={r.id} aria-pressed={r.id === item?.id} onClick={() => void open(r.id)}>
              <span className="line">
                <span className="badge">{states(t)[r.status]}</span>
                <span className="small">{date(r.created)}</span>
              </span>
              <strong>{r.title}</strong>
              <span className="small">
                {r.named ? t("실명 제보", "Named", "実名") : t("익명 제보", "Anonymous", "匿名")} ·{" "}
                {t("첨부", "Files", "添付")} {r.fileCount}
              </span>
            </button>
          ))}
        </div>
        {item ? (
          <RecordView
            key={item.id}
            item={item}
            t={t}
            onExpired={expired}
            refresh={async () => {
              await open(item.id, true);
              await list();
            }}
          />
        ) : (
          <div className="detail">
            {t(
              "목록에서 열람할 제보를 선택해 주세요.",
              "Select a report to view it.",
              "一覧から通報を選択してください。",
            )}
          </div>
        )}
      </div>
    </div>
  );
}

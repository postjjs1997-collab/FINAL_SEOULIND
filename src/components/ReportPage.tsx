import { useEffect, useState, type FormEvent } from "react";
import { RenewalSiteHeader, RenewalSiteFooter } from "./RenewalShell";
import { buildHref, type SiteLanguage } from "../utils/siteRouter";
import {
  encodeFile,
  errorText,
  kinds,
  prettyId,
  request,
  states,
  translate,
  type Translate,
} from "../utils/reportClient";
import {
  maxBytes,
  maxFiles,
  maxText,
  minPassword,
  reportKinds,
  type Result,
  type Session,
} from "../data/reportTypes";
import "../styles/renewal.css";
import "../styles/reports.css";

type Tab = "guide" | "write" | "result";
type Props = { language: SiteLanguage; t: Translate; days: number; local: boolean };
function Policy({ t, days, local }: Pick<Props, "t" | "days" | "local">) {
  return (
    <section className="policy">
      <h3>
        {t(
          "제보자 보호 및 비밀보장",
          "Whistleblower protection and confidentiality",
          "通報者の保護と秘密保持",
        )}
      </h3>
      <div className="policy-intro">
        <p>
          {t(
            "서울산업은 제보자의 신원과 제보 내용을 엄격히 보호합니다.",
            "Seoul Industry keeps your identity and the contents of your report strictly confidential.",
            "ソウル産業は、通報者の身元と通報内容に関する秘密を厳守します。",
          )}
        </p>
        <p>
          {t(
            "접수된 제보 및 첨부자료는 암호화하여 보관하며, 지정된 관리자만 열람할 수 있습니다.",
            "We encrypt reports and attachments before storing them. Only designated administrators can view them.",
            "通報内容と添付資料は暗号化して保管し、指定された管理者のみが閲覧できます。",
          )}
        </p>
        <p>
          {t(
            `제보 자료는 접수일로부터 ${days}일간 보관 후 안전하게 삭제됩니다.`,
            `We retain your report and attachments for ${days} days from the date of submission, then securely delete them.`,
            `通報内容と添付資料は、受付日から${days}日間保管した後、安全に削除します。`,
          )}
        </p>
      </div>
      <details>
        <summary>
          {t(
            "개인정보 수집 및 이용 안내",
            "How we collect and use personal information",
            "個人情報の取得と利用について",
          )}
        </summary>
        <p>
          {t(
            "서울산업은 사실 확인, 조치 및 회신을 위해 제보 내용과 첨부자료를 처리합니다. 실명 제보 시 이름과 선택한 연락처를 함께 수집합니다. 동의를 거부할 수 있으며, 이 경우 익명으로 제보할 수 있습니다.",
            "Seoul Industry uses the report and evidence for review, action and follow-up. Named reports include your name and optional contact details. You may decline and report anonymously.",
            "調査・対応・回答のため、通報内容と添付資料を取り扱います。実名の場合は氏名と任意の連絡先を取得します。同意しない場合は匿名で通報できます。",
          )}
        </p>
        <p>
          {t(
            "관리자의 열람 이력을 기록합니다. 보관 기간이 지나면 조회를 중단하고 정기 정리 시 삭제합니다. 본인이나 타인의 불필요한 개인정보는 입력하지 마세요.",
            "We log administrator access. When the retention period ends, records become unavailable and are deleted during scheduled cleanup. Please omit unnecessary personal details.",
            "管理者の閲覧履歴を記録します。保管期間が過ぎると閲覧できなくなり、定期処理で削除されます。不要な個人情報は記載しないでください。",
          )}
        </p>
        <p>
          {t(
            "익명 제보에는 이름과 연락처를 저장하지 않습니다. 요청량 제한에는 일시적인 가명 식별자를 사용하며, 접속 환경의 기록과 첨부자료로 신원이 드러날 수 있습니다.",
            "Anonymous reports omit name and contact fields. Temporary pseudonymous identifiers limit requests. Network logs or attachments may reveal identity.",
            "匿名の場合、氏名と連絡先は保存しません。送信制限に一時的な仮名識別子を使います。通信記録や添付資料から特定される可能性があります。",
          )}
        </p>
      </details>
      {!local && (
        <details className="transfer-notice">
          <summary>
            {t(
              "개인정보 국외 이전 안내",
              "International transfer of personal information",
              "個人情報の国外移転について",
            )}
          </summary>
          <p>
            {t(
              `제보를 제출하면 제보 내용과 첨부자료, 입력한 이름과 연락처가 제보 처리를 위해 일본으로 전송됩니다. 해당 자료는 일본 도쿄의 Turso 데이터베이스에 암호화하여 접수일부터 ${days}일간 보관합니다.`,
              `When you submit a report, we transfer the report, attachments and any name or contact details you provide to Japan to process your report. We store this information in encrypted form in a Turso database in Tokyo, Japan, for ${days} days from submission.`,
              `通報を送信すると、通報への対応に必要な通報内容、添付資料、入力した氏名や連絡先が日本に送信されます。これらの情報は、日本の東京にあるTursoのデータベースに暗号化して受付日から${days}日間保管します。`,
            )}
          </p>
        </details>
      )}
    </section>
  );
}
function Write({ language, t, days, local, onResult }: { onResult: (id: string) => void } & Props) {
  const [named, setNamed] = useState(false),
    [files, setFiles] = useState<File[]>([]),
    [receipt, setReceipt] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [copied, setCopied] = useState(false);
  const categories = kinds(t);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget,
      fd = new FormData(form);
    setBusy(true);
    setError("");
    try {
      if (fd.get("password") !== fd.get("confirm")) throw Error("mismatch");
      const result = await request<{ id: string }>("submit", {
        language,
        mode: named ? "named" : "anon",
        ...(named ? { name: fd.get("name"), contact: fd.get("contact"), consent: fd.has("consent") } : {}),
        title: fd.get("title"),
        message: fd.get("message"),
        kind: fd.get("kind"),
        ack: fd.has("ack"),
        password: fd.get("password"),
        files: await Promise.all(files.map(encodeFile)),
      });
      form.reset();
      setFiles([]);
      setReceipt(result.id);
      window.scrollTo(0, 0);
    } catch (err) {
      setError(errorText(err, t));
    } finally {
      setBusy(false);
    }
  };
  if (receipt)
    return (
      <section role="status">
        <div className="tag">RECEIVED</div>
        <h2>{t("제보가 접수되었습니다.", "Report received", "通報を受け付けました")}</h2>
        <div className="box">
          <b>{t("접수번호", "Receipt number", "受付番号")}</b>
          <strong className="receipt">{prettyId(receipt)}</strong>
          <button
            className="minor"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(prettyId(receipt));
                setCopied(true);
              } catch {
                setCopied(false);
              }
            }}
          >
            {copied ? t("복사 완료", "Copied", "コピー済み") : t("번호 복사", "Copy number", "番号をコピー")}
          </button>
        </div>
        <p>
          {t(
            "화면을 닫기 전에 접수번호를 안전한 곳에 보관해 주세요. 번호와 비밀번호를 잃으면 결과를 확인할 수 없습니다.",
            "Save this number before leaving. Both the number and password are required to check progress.",
            "画面を閉じる前に番号を控えてください。照会には番号とパスワードが必要です。",
          )}
        </p>
        <div className="actions">
          <button
            className="minor"
            onClick={() => {
              setReceipt("");
              setCopied(false);
              setNamed(false);
            }}
          >
            {t("새 제보", "New report", "新規通報")}
          </button>
          <button className="cta" onClick={() => onResult(receipt)}>
            {t("처리 결과 확인", "Check status", "結果確認")} →
          </button>
        </div>
      </section>
    );
  return (
    <form onSubmit={submit} autoComplete="off">
      <fieldset disabled={busy}>
        <div className="line">
          <h2>{t("제보 방식 선택", "How would you like to report?", "通報方法の選択")}</h2>
          <span className="small">
            <em>*</em> {t("필수 입력 항목", "Required", "必須項目")}
          </span>
        </div>
        <div className="pair modes">
          {[false, true].map((n) => (
            <button key={String(n)} type="button" aria-pressed={named === n} onClick={() => setNamed(n)}>
              <span className="dot" />
              <span>
                <strong>
                  {n
                    ? t("실명 제보", "Named report", "実名通報")
                    : t("익명 제보", "Anonymous report", "匿名通報")}
                </strong>
                <small>
                  {n
                    ? t(
                        "이름을 밝히고 연락처를 남길 수 있습니다.",
                        "Provide your name and optional contact details.",
                        "氏名と任意の連絡先を入力します。",
                      )
                    : t(
                        "이름과 연락처를 입력하지 않습니다.",
                        "No name or contact details required.",
                        "氏名と連絡先は入力しません。",
                      )}
                </small>
              </span>
            </button>
          ))}
        </div>
        {named && (
          <section className="named">
            <div className="pair">
              <label className="field">
                {t("이름", "Name", "氏名")} <em>*</em>
                <input name="name" required maxLength={80} />
              </label>
              <label className="field">
                {t("회신 연락처 (선택)", "Contact (optional)", "連絡先（任意）")}
                <input
                  name="contact"
                  maxLength={160}
                  placeholder={t("이메일 또는 전화번호", "Email or phone", "メールまたは電話番号")}
                />
              </label>
            </div>
          </section>
        )}
        <label className="field">
          {t("제보 유형", "Category", "通報区分")} <em>*</em>
          <select required name="kind" defaultValue="">
            <option value="" disabled>
              {t("제보 유형을 선택해 주세요", "Choose a category", "区分を選択してください")}
            </option>
            {reportKinds.map((k) => (
              <option key={k} value={k}>
                {categories[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          {t("제목", "Subject", "件名")} <em>*</em>
          <input
            name="title"
            required
            maxLength={160}
            placeholder={t(
              "제보 내용을 한 줄로 요약해 주세요",
              "Summarize your concern",
              "内容を簡潔に記入してください",
            )}
          />
        </label>
        <label className="field">
          {t("제보 내용", "Details", "通報内容")} <em>*</em>
          <textarea
            name="message"
            required
            maxLength={maxText}
            placeholder={t(
              "언제, 어디서, 어떤 일이 있었는지 아는 범위에서 구체적으로 작성해 주세요.",
              "Please describe what happened, when and where, to the best of your knowledge.",
              "いつ、どこで、何が起きたか、分かる範囲で具体的にご記入ください。",
            )}
          />
        </label>
        <div className="line">
          <b>{t("증빙자료 첨부 (선택)", "Evidence (optional)", "添付資料（任意）")}</b>
          <label className="minor file">
            ＋ {t("파일 선택", "Choose files", "ファイルを選択")}
            <input
              type="file"
              accept=".pdf,.png,.jpg,.jpeg"
              multiple
              onChange={(e) => {
                const next = [...files, ...Array.from(e.target.files ?? [])];
                e.target.value = "";
                if (
                  next.length > maxFiles ||
                  next.reduce((n, f) => n + f.size, 0) > maxBytes ||
                  next.some((f) => !f.size || !/[.](pdf|png|jpe?g)$/i.test(f.name))
                ) {
                  setError(errorText(Error("files"), t));
                  return;
                }
                setFiles(next);
                setError("");
              }}
            />
          </label>
        </div>
        {files.map((f, i) => (
          <div className="line box" key={i}>
            <span>{f.name}</span>
            <button type="button" className="link" onClick={() => setFiles(files.filter((_, j) => i !== j))}>
              {t("삭제", "Remove", "削除")}
            </button>
          </div>
        ))}
        <p className="sub">
          PDF · JPG · PNG / {t("최대 3개, 합계 3MB", "Up to 3 files, 3 MB total", "最大3件、合計3MB")}
          <br />
          {t(
            "익명 제보 시 본문, 파일명, 사진 및 문서 속성에 신원을 알 수 있는 정보가 있는지 확인해 주세요.",
            "Check the text, filenames and file metadata for identifying information.",
            "匿名通報では本文、ファイル名、写真や文書の属性に個人情報がないか確認してください。",
          )}
        </p>
        <div className="rule" />
        <h3>{t("처리 결과 확인용 비밀번호", "Password for checking results", "結果照会用パスワード")}</h3>
        <p className="sub">
          {t(
            "12자 이상으로 설정하고, 접수 후 발급되는 접수번호와 함께 보관해 주세요. 분실 시 복구할 수 없습니다.",
            "Use at least 12 characters. Keep it with the receipt number. Lost credentials cannot be recovered.",
            "12文字以上で設定し、受付番号と一緒に保管してください。紛失時は復元できません。",
          )}
        </p>
        <div className="pair">
          {["password", "confirm"].map((n, i) => (
            <label className="field" key={n}>
              {i ? t("비밀번호 확인", "Confirm password", "再入力") : t("비밀번호", "Password", "パスワード")}{" "}
              <em>*</em>
              <input
                type="password"
                name={n}
                autoComplete="new-password"
                required
                minLength={minPassword}
                maxLength={128}
              />
            </label>
          ))}
        </div>
        <Policy t={t} days={days} local={local} />
        {named && (
          <label className="check">
            <input type="checkbox" name="consent" required />
            {t(
              "개인정보 수집·이용에 동의합니다. (필수)",
              "I consent to the collection and use of my details. (Required)",
              "個人情報の収集・利用に同意します。（必須）",
            )}
          </label>
        )}
        <label className="check">
          <input type="checkbox" name="ack" required />
          {t(
            "제보자 보호 및 개인정보 처리 안내를 확인했습니다. (필수)",
            "I have read the privacy and handling notice. (Required)",
            "通報者保護と情報の取扱いを確認しました。（必須）",
          )}
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <button className="cta">
            {busy
              ? t("접수 중…", "Submitting…", "送信中…")
              : t("비공개로 제보하기", "Submit confidentially", "非公開で通報する")}{" "}
            →
          </button>
        </div>
      </fieldset>
    </form>
  );
}
function Lookup({ t, id }: { t: Translate; id: string }) {
  const [result, setResult] = useState<Result | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setError("");
    setResult(null);
    setBusy(true);
    try {
      setResult(await request<Result>("result", { id: fd.get("id"), password: fd.get("password") }));
    } catch (err) {
      setError(errorText(err, t));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      onSubmit={submit}
      onChange={() => {
        setResult(null);
        setError("");
      }}
      autoComplete="off"
    >
      <h2>{t("처리 결과 확인", "Check status", "処理結果の確認")}</h2>
      <p className="sub">
        {t(
          "본인 제보의 진행 상태와 관리자 답변만 표시됩니다. 원문과 첨부파일은 표시되지 않습니다.",
          "Only progress and the administrator’s reply are shown. Originals and attachments remain private.",
          "進捗と管理者の回答のみ表示します。原文と添付資料は表示しません。",
        )}
      </p>
      <fieldset disabled={busy}>
        <label className="field">
          {t("접수번호", "Receipt number", "受付番号")}
          <input name="id" defaultValue={id ? prettyId(id) : ""} required maxLength={40} />
        </label>
        <label className="field">
          {t("비밀번호", "Password", "パスワード")}
          <input name="password" type="password" required maxLength={128} autoComplete="off" />
        </label>
        <div className="actions">
          <button className="cta">{t("결과 확인", "Check status", "照会")} →</button>
        </div>
      </fieldset>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {result && (
        <div className="box" role="status">
          <h3>{states(t)[result.status]}</h3>
          <p className="preserve">
            {result.reply || t("아직 등록된 답변이 없습니다.", "No reply yet.", "回答はまだありません。")}
          </p>
        </div>
      )}
    </form>
  );
}
export default function ReportPage({ language }: { language: SiteLanguage }) {
  const t = translate(language);
  const [tab, setTab] = useState<Tab>("write"),
    [id, setId] = useState(""),
    [session, setSession] = useState<Session | null>(null),
    [failed, setFailed] = useState(false);
  const refresh = async () => {
    try {
      setSession(await request<Session>("session"));
      setFailed(false);
    } catch {
      setSession(null);
      setFailed(true);
    }
  };
  useEffect(() => {
    void refresh();
    document.body.classList.add("renewal-active");
    return () => document.body.classList.remove("renewal-active");
  }, []);
  const tabs = {
    guide: t("제보 안내", "Guide", "通報案内"),
    write: t("제보하기", "Submit a report", "通報する"),
    result: t("처리 결과 확인", "Check status", "結果確認"),
  };
  const steps = [
    t("제보 접수", "Receipt", "受付"),
    t("내용 검토 및 사실 확인", "Review and fact finding", "内容確認・調査"),
    t("필요한 조치 진행", "Follow-up action", "必要な措置"),
    t("처리 결과 안내", "Response", "結果通知"),
  ];
  const title = t("사이버신문고", "Ethics reporting", "倫理通報窓口");
  const lead = t(
    "서울산업과 관련된 부당한 일을 누구나 실명 또는 익명으로 제보할 수 있습니다.",
    "Anyone can report misconduct involving Seoul Industry, with or without their name.",
    "ソウル産業に関する不正行為を、どなたでも実名または匿名で通報できます。",
  );
  return (
    <div className="renewal-page report-shell">
      <RenewalSiteHeader language={language} onLanguageChange={() => {}} currentRoute="support/report" />
      <main id="main-content">
        <div id="si-report">
          {failed ? (
            <div className="wrap box" role="alert">
              {errorText(null, t)}{" "}
              <button className="minor" onClick={refresh}>
                {t("다시 시도", "Retry", "再試行")}
              </button>
            </div>
          ) : !session ? (
            <p className="wrap box" role="status">
              …
            </p>
          ) : (
            <>
              {session.local && (
                <div className="local">
                  {t(
                    "로컬 테스트 전용 · 실제 개인정보나 민감한 제보는 입력하지 마세요. 자료는 이 PC에 저장됩니다.",
                    "Local testing only. Use fictional data. Records stay on this computer.",
                    "ローカルテスト専用です。実際の個人情報は入力しないでください。データはこの端末に保存されます。",
                  )}
                </div>
              )}
              <div className="hero">
                <div className="wrap">
                  <div className="eyebrow">ETHICS REPORTING</div>
                  <h1>{title}</h1>
                  <p>{lead}</p>
                </div>
              </div>
              <nav className="tabs" aria-label={title}>
                <div className="wrap">
                  {(Object.keys(tabs) as Tab[]).map((k) => (
                    <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>
                      {tabs[k]}
                    </button>
                  ))}
                </div>
              </nav>
              <div className="wrap layout">
                <aside className="side">
                  <div>
                    <div className="tag">CONFIDENTIAL</div>
                    <h2>{t("제보자 보호", "Confidentiality", "通報者保護")}</h2>
                    <p>
                      {t(
                        "제보 내용과 첨부파일은 지정된 신문고 관리자만 열람합니다. 제보 목록은 공개하지 않습니다.",
                        "Only the designated reporting administrator can read reports and attachments. There is no public list.",
                        "通報内容と添付資料は指定管理者のみ閲覧できます。一覧は公開しません。",
                      )}
                    </p>
                  </div>
                  <div className="process">
                    <div className="rule" />
                    <h3>{t("처리 절차", "Process", "処理手順")}</h3>
                    <ol className="steps">
                      {steps.map((s, i) => (
                        <li key={s}>
                          <b>0{i + 1}</b>
                          {s}
                        </li>
                      ))}
                    </ol>
                  </div>
                  <div className="sales">
                    <div className="rule" />
                    <p>
                      {t(
                        "견적이나 제품에 관한 문의인가요?",
                        "Questions about products or quotations?",
                        "製品や見積りに関するご相談ですか？",
                      )}
                    </p>
                    <a className="link" href={buildHref("support/contact", language)}>
                      {t("일반 문의하기", "General inquiries", "一般のお問い合わせ")} ↗
                    </a>
                  </div>
                </aside>
                <div className="body">
                  <div hidden={tab !== "write"}>
                    <Write
                      language={language}
                      t={t}
                      days={session.days}
                      local={session.local}
                      onResult={(v) => {
                        setId(v);
                        setTab("result");
                      }}
                    />
                  </div>
                  {tab === "result" && <Lookup t={t} id={id} />}
                  {tab === "guide" && (
                    <section>
                      <h2>{tabs.guide}</h2>
                      <div className="sect">
                        <h3>{t("제보 대상", "What to report", "通報対象")}</h3>
                        <ul>
                          {Object.values(kinds(t)).map((k) => (
                            <li key={k}>{k}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="sect">
                        <h3>{t("접수 후 처리 절차", "After submission", "受付後の流れ")}</h3>
                        <p>{steps.join(" → ")}</p>
                        <p className="sub">
                          {t(
                            "접수번호와 비밀번호로 처리 상태와 답변을 확인할 수 있습니다.",
                            "Use your receipt number and password to check progress and replies.",
                            "受付番号とパスワードで進捗と回答を確認できます。",
                          )}
                        </p>
                      </div>
                      <Policy t={t} days={session.days} local={session.local} />
                      <div className="actions">
                        <button
                          className="cta"
                          onClick={() => {
                            setTab("write");
                            window.scrollTo(0, 0);
                          }}
                        >
                          {tabs.write} →
                        </button>
                      </div>
                    </section>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </main>
      <RenewalSiteFooter language={language} />
    </div>
  );
}

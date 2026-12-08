import type { SiteLanguage } from "./siteRouter";
import type { ReportKind, ReportState } from "../data/reportTypes";

export type Translate = (ko: string, en: string, ja: string) => string;
export const translate =
  (language: SiteLanguage): Translate =>
  (ko, en, ja) =>
    ({ ko, en, ja })[language];
export const kinds = (t: Translate): Record<ReportKind, string> => ({
  integrity: t("부정·비리 및 금품 수수", "Corruption and bribery", "不正・贈収賄"),
  trade: t("불공정 거래 및 협력사 고충", "Unfair trade and supplier concerns", "不公正取引・取引先の苦情"),
  workplace: t("직장 내 괴롭힘·성희롱·차별", "Harassment and discrimination", "職場でのハラスメント・差別"),
  hr: t("인사·채용 비리", "Unfair hiring or personnel practices", "人事・採用の不正"),
  safety: t("안전·환경·품질 위반", "Safety, environment or quality violations", "安全・環境・品質違反"),
  information: t("정보 유출", "Information disclosure", "情報漏えい"),
  other: t("기타", "Other", "その他"),
});
export const states = (t: Translate): Record<ReportState, string> => ({
  received: t("접수", "Received", "受付済み"),
  review: t("사실 확인 중", "Under review", "事実確認中"),
  action: t("조치 중", "Action in progress", "対応中"),
  closed: t("처리 완료", "Closed", "対応完了"),
});
export function errorText(e: unknown, t: Translate) {
  const errors: Record<string, string> = {
    auth: t(
      "아이디와 비밀번호를 확인해 주세요.",
      "Check your ID and password.",
      "IDとパスワードをご確認ください。",
    ),
    reset: t(
      "사용했거나 만료된 재설정 링크입니다. 새 링크를 발급해 주세요.",
      "This reset link is invalid or expired. Request a new link.",
      "再設定リンクは無効か期限切れです。新しいリンクを発行してください。",
    ),
    setup: t(
      "최초 설정 코드가 틀렸거나 등록 시간이 만료되었습니다. 처음부터 다시 진행해 주세요.",
      "Check your setup code and restart enrollment.",
      "初期設定コードを確認し、登録をやり直してください。",
    ),
    configured: t(
      "이미 등록된 관리자입니다. 새로고침 후 로그인해 주세요.",
      "Already configured. Refresh to sign in.",
      "設定済みです。再読み込みしてログインしてください。",
    ),
    session: t("관리자 로그인이 필요합니다.", "Please sign in again.", "再度ログインしてください。"),
    lookup: t(
      "접수번호와 비밀번호를 확인해 주세요. 보관 기간이 지난 건은 조회할 수 없습니다.",
      "Check the receipt number and password. Expired reports are unavailable.",
      "受付番号とパスワードをご確認ください。保存期間後は照会できません。",
    ),
    limit: t(
      "요청이 많습니다. 10분 후 다시 시도해 주세요.",
      "Too many requests. Try again in 10 minutes.",
      "10分後にもう一度お試しください。",
    ),
    files: t(
      "PDF, JPG, PNG 파일을 최대 3개, 합계 3MB까지 첨부할 수 있습니다. 파일 형식과 이름을 확인해 주세요.",
      "Use up to three valid PDF, JPG or PNG files totaling 3 MB. Check the file names.",
      "PDF・JPG・PNGを3件、合計3MBまで添付できます。ファイル名も確認してください。",
    ),
    mismatch: t("비밀번호가 서로 다릅니다.", "Passwords do not match.", "パスワードが一致しません。"),
    currentPassword: t(
      "현재 비밀번호가 맞지 않습니다.",
      "The current password is incorrect.",
      "現在のパスワードが正しくありません。",
    ),
    invalid: t("입력 항목을 확인해 주세요.", "Check the fields.", "入力内容をご確認ください。"),
    emptyPassword: t("비밀번호를 입력해 주세요.", "Enter a password.", "パスワードを入力してください。"),
    reportPassword: t(
      "제보 조회 비밀번호는 앞뒤 공백을 제외하고 12자 이상이어야 합니다.",
      "Use at least 12 characters for the report password, excluding leading and trailing spaces.",
      "通報照会用のパスワードは前後の空白を除き12文字以上で設定してください。",
    ),
    conflict: t(
      "다른 화면에서 수정되었습니다. 입력 내용을 따로 보관하고 제보를 다시 열어 주세요.",
      "This report changed. Preserve your draft and reopen the report.",
      "内容が更新されました。下書きを控え、開き直してください。",
    ),
    missing: t("해당 제보를 찾을 수 없습니다.", "Report unavailable.", "通報が見つかりません。"),
  };
  return (
    errors[e instanceof Error ? e.message : ""] ??
    t(
      "신문고 서버와 연결되지 않았습니다. 잠시 후 다시 시도해 주세요.",
      "The reporting service is unavailable. Please try again.",
      "通報サービスに接続できません。しばらくしてから再度お試しください。",
    )
  );
}
export async function request<T>(action: string, data: object = {}): Promise<T> {
  const r = await fetch("/api/reports", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    headers: { "Content-Type": "application/json", "X-SI-Report": "1" },
    body: JSON.stringify({ action, ...data }),
  });
  const result = await r.json();
  if (!r.ok) throw new Error(result.error ?? "unavailable");
  return result;
}
export const prettyId = (id: string) => id.slice(0, 2) + "-" + (id.slice(2).match(/.{1,4}/g) ?? []).join("-");
export function encodeFile(file: File): Promise<{ name: string; data: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("files"));
    reader.onload = () => resolve({ name: file.name, data: String(reader.result).split(",")[1] });
    reader.readAsDataURL(file);
  });
}

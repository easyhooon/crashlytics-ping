// 메일 내용을 Discord 메시지로 바꾼다. Workers API를 쓰지 않아 Node 테스트에서 그대로 돌린다.

export interface CrashMail {
  subject: string;
  from: string;
  text?: string;
  html?: string;
}

/** 패키지명이 메일 제목이나 본문에 있으면 제목에 [앱 · 플랫폼]을 붙인다. */
const apps: ReadonlyArray<readonly [string, string, string]> = [
  ["io.github.teamentry.kiku", "키꾸", "Android"],
  ["com.sharing.screen.android", "RemoteScreen", "Android"],
];

/** Discord는 2000자를 넘는 메시지를 400으로 거절한다. */
export const DISCORD_MAX_LENGTH = 2000;
const BODY_MAX_LENGTH = 1200;

export function formatCrashMessage(mail: CrashMail): string {
  const body = mail.text?.trim() ? mail.text : htmlToText(mail.html ?? "");
  const haystack = `${mail.subject}\n${body}`;
  const app = apps.find(([packageName]) => haystack.includes(packageName));
  const title = app ? `[${app[1]} · ${app[2]}] 💥 Crashlytics 알림` : "[Crashlytics] 💥 알림 메일";
  // HTML 메일은 링크가 href에만 있으므로 태그를 걷기 전 원문에서도 찾는다.
  const consoleUrl = `${haystack}\n${mail.html ?? ""}`.match(/https:\/\/console\.firebase\.google\.com\/[^\s"'<>)\]]+/)?.[0]?.replaceAll("&amp;", "&");

  const lines = [title, mail.subject.trim() || "(제목 없음)", ""];
  lines.push(truncate(summarize(body), BODY_MAX_LENGTH) || "(본문 없음)");
  if (consoleUrl) lines.push("", `콘솔: ${consoleUrl}`);
  lines.push(`보낸 사람: ${mail.from || "알 수 없음"}`);
  return truncate(lines.join("\n"), DISCORD_MAX_LENGTH);
}

/** Crashlytics 메일 아래쪽 안내문. 이 줄부터는 알림과 상관없어 버린다. */
const FOOTER_MARKERS = [
  "Firebase 프로젝트와 관련하여",
  "You received this",
  "This email was sent",
];

/** 링크만 있는 줄, [image: …] 줄, 꼬리말, 빈 줄 연속을 걷어 내 읽을 부분만 남긴다. */
function summarize(text: string): string {
  const lines = text.replaceAll("\r\n", "\n").split("\n");
  const footer = lines.findIndex((line) => FOOTER_MARKERS.some((marker) => line.includes(marker)));
  return (footer === -1 ? lines : lines.slice(0, footer))
    .map((line) => line.replace(/\[image: [^\]]*\]/g, "").trimEnd())
    .filter((line) => !/^\s*<?https?:\/\/\S+>?\s*$/.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ");
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const marker = "… (이하 생략)";
  let cut = max - marker.length;
  // 서로게이트 쌍 중간에서 자르지 않는다.
  const code = text.charCodeAt(cut - 1);
  if (code >= 0xd800 && code <= 0xdbff) cut -= 1;
  return `${text.slice(0, cut)}${marker}`;
}

/**
 * 보낸 사람(From 헤더) 허용 목록. 쉼표로 구분하고 "@도메인"은 그 도메인 전체를 뜻한다.
 * Crashlytics 메일은 firebase-noreply@google.com, Gmail 전달 확인 메일은 forwarding-noreply@google.com에서 온다.
 */
export const DEFAULT_ALLOWED_SENDERS = "@google.com";

export function isAllowedSender(from: string, allowed = DEFAULT_ALLOWED_SENDERS): boolean {
  const address = from.trim().toLowerCase();
  if (!address) return false;
  return allowed
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
    .some((entry) => (entry.startsWith("@") ? address.endsWith(entry) : address === entry));
}

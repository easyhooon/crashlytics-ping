import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

// Apps Script에 붙여 넣는 Code.gs를 그대로 읽어 메시지 포맷 함수를 검증한다.
interface CrashMail {
  subject: string;
  from: string;
  text?: string;
  html?: string;
  receivedAt?: string;
}
interface Card {
  author?: { name: string };
  title: string;
  description: string;
  color: number;
  footer?: { text: string };
  url?: string;
}
interface CodeGs {
  formatCrashMessage(mail: CrashMail): Card;
  buildDiscordPayload(content: Card | string): { embeds: Card[]; allowed_mentions: { parse: string[] } };
  isTargetMail(mail: CrashMail): boolean;
  findMailApp(mail: CrashMail): [string, string, string, string] | null;
  webhookKeys(): string[];
  readWebhooks(props: { getProperty(key: string): string | null }): Record<string, string>;
  extractAddress(from: string): string;
  postToDiscord(webhook: string, content: Card | string): void;
  SEARCH_QUERY: string;
  EMBED_TITLE_MAX_LENGTH: number;
  EMBED_DESCRIPTION_MAX_LENGTH: number;
}
const gs = vm.createContext({}) as unknown as CodeGs;
vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), gs as unknown as vm.Context);
const { formatCrashMessage, EMBED_TITLE_MAX_LENGTH, EMBED_DESCRIPTION_MAX_LENGTH } = gs;

test("키꾸 Android 메일에 앱 제목과 콘솔 링크를 붙인다", () => {
  const message = formatCrashMessage({
    subject: "New fatal issue in Kiku (io.github.teamentry.kiku)",
    from: "firebase-noreply@google.com",
    text: [
      "A new fatal issue was detected.",
      "",
      "https://www.google.com/url?q=tracking",
      "",
      "",
      "",
      "Issue: java.lang.IllegalStateException",
      "View issue: https://console.firebase.google.com/project/kiku/crashlytics/app/android:io.github.teamentry.kiku/issues/abc",
    ].join("\n"),
  });
  assert.equal(message.author?.name, "키꾸 · Android — Crashlytics");
  assert.equal(message.title, "New fatal issue in Kiku (io.github.teamentry.kiku)");
  assert.equal(message.color, 0xdc2626);
  assert.doesNotMatch(message.description, /tracking|\n{3,}/);
  assert.equal(message.url, "https://console.firebase.google.com/project/kiku/crashlytics/app/android:io.github.teamentry.kiku/issues/abc");
  assert.equal(message.footer?.text, "firebase-noreply@google.com");
});

test("실제 Crashlytics 급증 메일 형식에서 이미지 줄과 꼬리말을 걷어 낸다", () => {
  const message = formatCrashMessage({
    subject: "2026-12-05 동안 발생 빈도가 높아진 안정성 문제 - Android io.github.teamentry.kiku",
    from: "firebase-noreply@google.com",
    text: [
      "2026-12-05 동안 발생 빈도가 높아진 안정성 문제",
      "[image: Firebase logo]",
      "Firebase",
      "키꾸•[image: Android]io.github.teamentry.kiku",
      "발생 빈도가 높아진 문제급속도로 증가하고 있는 문제",
      "io.github.teamentry.kiku.MainActivity.onCreate",
      "<https://console.firebase.google.com/project/kiku/crashlytics/app/android:io.github.teamentry.kiku/issues/abc?time=7d>",
      "java.lang.IllegalStateException - a.b",
      "1.0.0 (3)장애 18건사용자 5명",
      "Crashlytics 대시보드 보기",
      "<https://console.firebase.google.com/project/kiku/crashlytics/app/android:io.github.teamentry.kiku/issues?time=7d>",
      "",
      "Firebase 프로젝트와 관련하여 중요한 서비스 정보를 알려드리기 위해 발송된",
      "이메일입니다.",
      "",
      "알림 설정",
      "<https://console.firebase.google.com/project/kiku/settings/alerts>",
    ].join("\n"),
  });
  assert.equal(message.author?.name, "키꾸 · Android — Crashlytics");
  assert.match(message.description, /키꾸•io\.github\.teamentry\.kiku/);
  assert.match(message.description, /장애 18건사용자 5명/);
  assert.doesNotMatch(message.description, /\[image:|발송된|알림 설정/);
  assert.equal(message.url, "https://console.firebase.google.com/project/kiku/crashlytics/app/android:io.github.teamentry.kiku/issues/abc?time=7d");
  assert.equal(message.color, 0xf59e0b);
});

test("모르는 앱 메일은 일반 제목으로 본문을 그대로 올린다", () => {
  const message = formatCrashMessage({
    subject: "(#123456789) Gmail 전달 확인",
    from: "forwarding-noreply@google.com",
    text: "확인 코드: 123456789",
  });
  assert.equal(message.author?.name, "Crashlytics");
  assert.match(message.description, /확인 코드: 123456789/);
});

test("텍스트 본문이 없으면 HTML에서 글자만 뽑는다", () => {
  const message = formatCrashMessage({
    subject: "Velocity alert",
    from: "firebase-noreply@google.com",
    html: "<style>p{}</style><p>Crash &amp; burn</p><a href=\"https://console.firebase.google.com/x\">open</a>",
  });
  assert.match(message.description, /Crash & burn/);
  assert.doesNotMatch(message.description, /<p>|p\{\}/);
  assert.equal(message.url, "https://console.firebase.google.com/x");
});

test("긴 본문은 Discord 길이 제한 안으로 자른다", () => {
  const message = formatCrashMessage({ subject: "가".repeat(500), from: "a@google.com", text: "가".repeat(5000) });
  assert.ok(message.title.length <= EMBED_TITLE_MAX_LENGTH);
  assert.ok(message.description.length <= EMBED_DESCRIPTION_MAX_LENGTH);
  assert.match(message.description, /… \(이하 생략\)/);
});

test("Discord 페이로드는 아무도 멘션하지 않는다", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(gs.buildDiscordPayload("@everyone"))), {
    embeds: [{ title: "Crashlytics 연결 테스트", description: "@everyone", color: 0x64748b }],
    allowed_mentions: { parse: [] },
  });
});

test("APPS의 ID가 있는 메일만 보낼 대상으로 본다", () => {
  const from = "firebase-noreply@google.com";
  assert.equal(gs.isTargetMail({ subject: "문제 - Android io.github.teamentry.kiku", from }), true);
  assert.equal(gs.isTargetMail({ subject: "문제 - Android io.github.teamentry.musicstatics", from }), true);
  assert.equal(gs.isTargetMail({ subject: "문제 - iOS com.sharing.screen.app", from }), true);
  assert.equal(gs.isTargetMail({ subject: "x", from, text: "com.sharing.screen.android" }), true);
  assert.equal(gs.isTargetMail({ subject: "x", from, html: "<a>io.github.teamentry.kiku</a>" }), true);
  assert.equal(gs.isTargetMail({ subject: "문제 - Android com.mediplussolution.app", from, text: "..." }), false);
});

test("From 헤더에서 주소만 뽑는다", () => {
  assert.equal(gs.extractAddress("Firebase <firebase-noreply@google.com>"), "firebase-noreply@google.com");
  assert.equal(gs.extractAddress("firebase-noreply@google.com"), "firebase-noreply@google.com");
});

test("검색어는 APPS의 앱 메일만 7일치 찾고, 라벨로 스레드를 빼지 않는다", () => {
  assert.equal(
    gs.SEARCH_QUERY,
    'from:firebase-noreply@google.com ("io.github.teamentry.kiku" OR "io.github.teamentry.musicstatics" OR ' +
      '"com.sharing.screen.android" OR "com.sharing.screen.app" OR "com.sharing.screen.mac" OR ' +
      '"io.github.teamentry.letterbox" OR "com.booth.home.lgvv") ' +
      "newer_than:7d",
  );
});

test("받은 시각이 있으면 보낸 사람 위에 붙인다", () => {
  const message = formatCrashMessage({
    subject: "New fatal issue (io.github.teamentry.kiku)",
    from: "firebase-noreply@google.com",
    text: "crash",
    receivedAt: "2026-12-11 07:30",
  });
  assert.equal(message.footer?.text, "2026-12-11 07:30 (KST) · firebase-noreply@google.com");
});

test("Discord가 429를 주면 retry_after만큼 기다렸다 다시 보내고, 404는 바로 실패한다", () => {
  const sleeps: number[] = [];
  const codes = [429, 200];
  const ctx = gs as unknown as Record<string, unknown>;
  ctx.Utilities = { sleep: (ms: number) => sleeps.push(ms) };
  ctx.UrlFetchApp = {
    fetch: () => {
      const code = codes.shift() ?? 404;
      return { getResponseCode: () => code, getContentText: () => (code === 429 ? '{"retry_after":1.5}' : "err") };
    },
  };
  gs.postToDiscord("https://example.invalid/a", "hi");
  assert.deepEqual(sleeps, [1500]);
  assert.throws(() => gs.postToDiscord("https://example.invalid/a", "hi"), /404/);
});

test("같은 ID를 쓰는 앱은 메일 제목에서 플랫폼을 읽는다", () => {
  const from = "firebase-noreply@google.com";
  const android = formatCrashMessage({
    subject: "2026-12-08 동안 발생 빈도가 높아진 안정성 문제 - Android io.github.teamentry.musicstatics",
    from,
    text: "x",
  });
  assert.equal(android.author?.name, "ILoveMyTaste · Android — Crashlytics");
  const ios = formatCrashMessage({ subject: "새로운 치명적 문제 - iOS io.github.teamentry.musicstatics", from, text: "x" });
  assert.equal(ios.author?.name, "ILoveMyTaste · iOS — Crashlytics");
  const unknown = formatCrashMessage({ subject: "알림", from, text: "io.github.teamentry.musicstatics" });
  assert.equal(unknown.author?.name, "ILoveMyTaste — Crashlytics");
});

test("플랫폼이 제목에 없으면 앱의 기본 플랫폼을 쓴다", () => {
  const message = formatCrashMessage({
    subject: "알림",
    from: "firebase-noreply@google.com",
    text: "com.sharing.screen.mac",
  });
  assert.equal(message.author?.name, "RemoteScreen · macOS — Crashlytics");
});

test("앱마다 자기 웹훅 키로 보낸다", () => {
  const from = "firebase-noreply@google.com";
  const key = (mail: CrashMail) => gs.findMailApp(mail)?.[3];
  assert.equal(key({ subject: "문제 - Android io.github.teamentry.kiku", from }), "DISCORD_WEBHOOK_URL_KIKU");
  assert.equal(key({ subject: "x", from, html: "io.github.teamentry.musicstatics" }), "DISCORD_WEBHOOK_URL_ILOVEMYTASTE");
  assert.equal(key({ subject: "문제 - macOS com.sharing.screen.mac", from }), "DISCORD_WEBHOOK_URL_REMOTESCREEN");
  assert.equal(key({ subject: "x", from, text: "com.sharing.screen.app" }), "DISCORD_WEBHOOK_URL_REMOTESCREEN");
  assert.deepEqual([...gs.webhookKeys()], [
    "DISCORD_WEBHOOK_URL_KIKU",
    "DISCORD_WEBHOOK_URL_ILOVEMYTASTE",
    "DISCORD_WEBHOOK_URL_REMOTESCREEN",
    "DISCORD_WEBHOOK_URL_LETTERBOX",
    "DISCORD_WEBHOOK_URL_YEPPI",
  ]);
});

test("웹훅 키가 빠지면 빠진 키를 모두 알리고 멈춘다", () => {
  const props = (values: Record<string, string>) => ({ getProperty: (k: string) => values[k] ?? null });
  assert.throws(
    () => gs.readWebhooks(props({ DISCORD_WEBHOOK_URL_KIKU: "https://example.invalid/a", DISCORD_WEBHOOK_URL_ILOVEMYTASTE: "  " })),
    /DISCORD_WEBHOOK_URL_ILOVEMYTASTE, DISCORD_WEBHOOK_URL_REMOTESCREEN, DISCORD_WEBHOOK_URL_LETTERBOX, DISCORD_WEBHOOK_URL_YEPPI/,
  );
  const webhooks = gs.readWebhooks(
    props({
      DISCORD_WEBHOOK_URL_KIKU: " https://example.invalid/a ",
      DISCORD_WEBHOOK_URL_ILOVEMYTASTE: "https://example.invalid/b",
      DISCORD_WEBHOOK_URL_REMOTESCREEN: "https://example.invalid/c",
      DISCORD_WEBHOOK_URL_LETTERBOX: "https://example.invalid/d",
      DISCORD_WEBHOOK_URL_YEPPI: "https://example.invalid/e",
    }),
  );
  assert.equal(webhooks.DISCORD_WEBHOOK_URL_KIKU, "https://example.invalid/a");
  assert.equal(webhooks.DISCORD_WEBHOOK_URL_REMOTESCREEN, "https://example.invalid/c");
});

test("LetterBox·Yeppi 메일은 자기 웹훅으로, 플랫폼은 제목에서 읽는다", () => {
  const from = "firebase-noreply@google.com";
  const letterbox = { subject: "새로운 치명적 문제 - Android io.github.teamentry.letterbox", from, text: "x" };
  assert.equal(gs.findMailApp(letterbox)?.[3], "DISCORD_WEBHOOK_URL_LETTERBOX");
  assert.equal(formatCrashMessage(letterbox).author?.name, "LetterBox · Android — Crashlytics");
  const yeppi = { subject: "2026-12-19 동안 발생 빈도가 높아진 안정성 문제 - iOS com.booth.home.lgvv", from, text: "x" };
  assert.equal(gs.findMailApp(yeppi)?.[3], "DISCORD_WEBHOOK_URL_YEPPI");
  assert.equal(formatCrashMessage(yeppi).author?.name, "Yeppi · iOS — Crashlytics");
});


test("새로운 ANR 이메일은 단일 빨간 카드로 보내고 기존 웹훅 아이콘을 변경하지 않는다", () => {
  const card = formatCrashMessage({
    subject: "새로운 ANR 문제 - Native method - android.os... - Android io.github.teamentry.kiku 1.3.0",
    from: "firebase-noreply@google.com",
    text: "새로운 ANR 문제\nFirebase\nNative method - android.os.MessageQueue.nativePollOnce\nRoot cause for this ANR is unknown",
    receivedAt: "2026-12-26 14:30",
  });
  const payload = JSON.parse(JSON.stringify(gs.buildDiscordPayload(card)));
  assert.equal(payload.embeds.length, 1);
  assert.equal(card.color, 0xdc2626);
  assert.match(card.description, /Root cause for this ANR is unknown/);
  assert.deepEqual(Object.keys(payload).sort(), ["allowed_mentions", "embeds"]);
  assert.deepEqual(payload.allowed_mentions, { parse: [] });
});

test("HTML에서만 앱 ID를 찾은 알림도 앱 제목이 맞고 임의 링크는 제목 링크가 되지 않는다", () => {
  const card = formatCrashMessage({ subject: "New non-fatal issue - iOS", from: "firebase-noreply@google.com", html: '<a href="https://example.invalid/io.github.teamentry.letterbox">open</a>' });
  assert.equal(card.author?.name, "LetterBox · iOS — Crashlytics");
  assert.equal(card.color, 0x64748b);
  assert.equal(card.url, undefined);
});

test("실제 전송 함수는 Crashlytics embed를 JSON 한 장으로 보내고 상태 변경 없이 재시도한다", () => {
  const actual: unknown[] = [];
  const codes = [429, 204];
  const ctx = gs as unknown as Record<string, unknown>;
  ctx.Utilities = { sleep: () => {} };
  ctx.UrlFetchApp = { fetch: (_url: string, options: { payload: string }) => {
    actual.push(JSON.parse(options.payload));
    const code = codes.shift() ?? 500;
    return { getResponseCode: () => code, getContentText: () => '{"retry_after":0.1}' };
  } };
  const card = formatCrashMessage({ subject: "New ANR - Android io.github.teamentry.kiku", from: "firebase-noreply@google.com", text: "synthetic" });
  gs.postToDiscord("https://example.invalid/webhook", card);
  assert.equal(actual.length, 2);
  assert.deepEqual(actual[0], actual[1]);
  assert.deepEqual(actual[0], JSON.parse(JSON.stringify({ embeds: [card], allowed_mentions: { parse: [] } })));
});

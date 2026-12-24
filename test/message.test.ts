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
interface CodeGs {
  formatCrashMessage(mail: CrashMail): string;
  buildDiscordPayload(content: string): unknown;
  isTargetMail(mail: CrashMail): boolean;
  findMailApp(mail: CrashMail): [string, string, string, string] | null;
  webhookKeys(): string[];
  readWebhooks(props: { getProperty(key: string): string | null }): Record<string, string>;
  extractAddress(from: string): string;
  postToDiscord(webhook: string, content: string): void;
  SEARCH_QUERY: string;
  DISCORD_MAX_LENGTH: number;
}
const gs = vm.createContext({}) as unknown as CodeGs;
vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), gs as unknown as vm.Context);
const { formatCrashMessage, DISCORD_MAX_LENGTH } = gs;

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
  const lines = message.split("\n");
  assert.equal(lines[0], "[키꾸 · Android] 💥 Crashlytics 알림");
  assert.equal(lines[1], "New fatal issue in Kiku (io.github.teamentry.kiku)");
  assert.doesNotMatch(message, /tracking/);
  assert.doesNotMatch(message, /\n{3,}/);
  assert.match(message, /\n콘솔: https:\/\/console\.firebase\.google\.com\/project\/kiku\/crashlytics\/app\/android:io\.github\.teamentry\.kiku\/issues\/abc\n/);
  assert.match(message, /보낸 사람: firebase-noreply@google\.com$/);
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
  assert.match(message, /^\[키꾸 · Android\] 💥 Crashlytics 알림\n/);
  assert.match(message, /\n키꾸•io\.github\.teamentry\.kiku\n/);
  assert.match(message, /장애 18건사용자 5명/);
  assert.doesNotMatch(message, /\[image:|발송된|알림 설정/);
  assert.match(message, /\n콘솔: https:\/\/console\.firebase\.google\.com\/project\/kiku\/crashlytics\/app\/android:io\.github\.teamentry\.kiku\/issues\/abc\?time=7d\n/);
});

test("모르는 앱 메일은 일반 제목으로 본문을 그대로 올린다", () => {
  const message = formatCrashMessage({
    subject: "(#123456789) Gmail 전달 확인",
    from: "forwarding-noreply@google.com",
    text: "확인 코드: 123456789",
  });
  assert.match(message, /^\[Crashlytics\] 💥 알림 메일\n/);
  assert.match(message, /확인 코드: 123456789/);
});

test("텍스트 본문이 없으면 HTML에서 글자만 뽑는다", () => {
  const message = formatCrashMessage({
    subject: "Velocity alert",
    from: "firebase-noreply@google.com",
    html: "<style>p{}</style><p>Crash &amp; burn</p><a href=\"https://console.firebase.google.com/x\">open</a>",
  });
  assert.match(message, /Crash & burn/);
  assert.doesNotMatch(message, /<p>|p\{\}/);
  assert.match(message, /콘솔: https:\/\/console\.firebase\.google\.com\/x/);
});

test("긴 본문은 Discord 길이 제한 안으로 자른다", () => {
  const message = formatCrashMessage({ subject: "s", from: "a@google.com", text: "가".repeat(5000) });
  assert.ok(message.length <= DISCORD_MAX_LENGTH);
  assert.match(message, /… \(이하 생략\)/);
});

test("Discord 페이로드는 아무도 멘션하지 않는다", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(gs.buildDiscordPayload("@everyone"))), {
    embeds: [{ title: "@everyone", color: 0x95a5a6 }],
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
  assert.match(message, /\n받은 시각: 2026-12-11 07:30 \(KST\)\n보낸 사람: firebase-noreply@google\.com$/);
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
  assert.match(android, /^\[ILoveMyTaste · Android\] 💥 Crashlytics 알림\n/);
  const ios = formatCrashMessage({ subject: "새로운 치명적 문제 - iOS io.github.teamentry.musicstatics", from, text: "x" });
  assert.match(ios, /^\[ILoveMyTaste · iOS\] 💥 Crashlytics 알림\n/);
  const unknown = formatCrashMessage({ subject: "알림", from, text: "io.github.teamentry.musicstatics" });
  assert.match(unknown, /^\[ILoveMyTaste\] 💥 Crashlytics 알림\n/);
});

test("플랫폼이 제목에 없으면 앱의 기본 플랫폼을 쓴다", () => {
  const message = formatCrashMessage({
    subject: "알림",
    from: "firebase-noreply@google.com",
    text: "com.sharing.screen.mac",
  });
  assert.match(message, /^\[RemoteScreen · macOS\] 💥 Crashlytics 알림\n/);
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
  assert.match(formatCrashMessage(letterbox), /^\[LetterBox · Android\] 💥 Crashlytics 알림\n/);
  const yeppi = { subject: "2026-12-19 동안 발생 빈도가 높아진 안정성 문제 - iOS com.booth.home.lgvv", from, text: "x" };
  assert.equal(gs.findMailApp(yeppi)?.[3], "DISCORD_WEBHOOK_URL_YEPPI");
  assert.match(formatCrashMessage(yeppi), /^\[Yeppi · iOS\] 💥 Crashlytics 알림\n/);
});


test("Crashlytics Embed retains every existing detail and links exact console URL", () => {
  const mail = {
    subject: "새로운 치명적 문제 - Android io.github.teamentry.kiku",
    from: "firebase-noreply@google.com",
    text: "MainActivity.onCreate\njava.lang.IllegalStateException\n1.0.0 (4) 장애 7건\nhttps://console.firebase.google.com/project/test/crashlytics/issues/abc",
    receivedAt: "2026-12-24 08:00",
  };
  const original = gs.formatCrashMessage(mail);
  const payload = JSON.parse(JSON.stringify(gs.buildDiscordPayload(original)));
  assert.equal(payload.embeds.length, 1);
  const card = payload.embeds[0];
  assert.equal(card.color, 0xe74c3c);
  assert.equal(card.url, "https://console.firebase.google.com/project/test/crashlytics/issues/abc");
  assert.equal(card.title + "\n" + card.description, original);
  assert.deepEqual(payload.allowed_mentions, { parse: [] });
});

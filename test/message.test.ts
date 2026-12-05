import assert from "node:assert/strict";
import test from "node:test";
import { DISCORD_MAX_LENGTH, formatCrashMessage, isAllowedSender } from "../src/message.js";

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

test("모르는 앱이나 Gmail 전달 확인 메일은 일반 제목으로 본문을 그대로 올린다", () => {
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

test("허용 목록에 있는 보낸 사람만 받는다", () => {
  assert.equal(isAllowedSender("firebase-noreply@google.com"), true);
  assert.equal(isAllowedSender("Firebase-NoReply@Google.com"), true);
  assert.equal(isAllowedSender("evil@notgoogle.com"), false);
  assert.equal(isAllowedSender(""), false);
  assert.equal(isAllowedSender("me@example.com", "me@example.com, @google.com"), true);
  assert.equal(isAllowedSender("you@example.com", "me@example.com"), false);
});

// Firebase Crashlytics 알림 메일 → Discord (Google Apps Script).
// Gmail에서 APPS 표에 있는 앱(키꾸, ILoveMyTaste, RemoteScreen, LetterBox, Yeppi)의 Crashlytics 메일을 찾아
// Discord 웹훅으로 보낸다. 15분 시간 트리거로 돈다.
// Script Properties: 앱별 웹훅 DISCORD_WEBHOOK_URL_KIKU, DISCORD_WEBHOOK_URL_ILOVEMYTASTE,
// DISCORD_WEBHOOK_URL_REMOTESCREEN, DISCORD_WEBHOOK_URL_LETTERBOX, DISCORD_WEBHOOK_URL_YEPPI(사용자가 직접 넣음). 나머지 키는 스크립트가 관리한다.
//
// 이 파일은 그대로 Apps Script 편집기에 붙여 넣는다. 아래 "메시지 포맷" 부분은 Node 테스트
// (test/message.test.ts)가 이 파일을 vm으로 읽어 검증하므로 Apps Script API를 쓰지 않는다.

/**
 * 보낼 앱: [패키지명 또는 번들 ID, 앱 이름, 기본 플랫폼, 웹훅 Script Properties 키].
 * 메일 제목·본문에 ID가 있으면 보내고 제목에 [앱 · 플랫폼]을 붙인다. 플랫폼은 메일 제목에서
 * 먼저 찾고(Android와 iOS가 같은 ID를 쓰는 앱이 있어서), 없으면 기본 플랫폼을 쓴다.
 * 한 ID가 다른 ID를 포함하면 긴 쪽을 먼저 둔다. 같은 앱의 ID들은 같은 웹훅 키를 쓴다.
 */
var APPS = [
  ["io.github.teamentry.kiku", "키꾸", "Android", "DISCORD_WEBHOOK_URL_KIKU"],
  ["io.github.teamentry.musicstatics", "ILoveMyTaste", "", "DISCORD_WEBHOOK_URL_ILOVEMYTASTE"],
  ["com.sharing.screen.android", "RemoteScreen", "Android", "DISCORD_WEBHOOK_URL_REMOTESCREEN"],
  ["com.sharing.screen.app", "RemoteScreen", "iOS", "DISCORD_WEBHOOK_URL_REMOTESCREEN"],
  ["com.sharing.screen.mac", "RemoteScreen", "macOS", "DISCORD_WEBHOOK_URL_REMOTESCREEN"],
  ["io.github.teamentry.letterbox", "LetterBox", "", "DISCORD_WEBHOOK_URL_LETTERBOX"],
  ["com.booth.home.lgvv", "Yeppi", "", "DISCORD_WEBHOOK_URL_YEPPI"],
];
/** Gmail 라벨 이름. 이제 눈으로 보는 용도로만 쓰고 검색에서 빼지 않는다. */
var SENT_LABEL = "crashlytics-ping/sent";
var SENDER = "firebase-noreply@google.com";
/**
 * -label:로 스레드를 빼지 않는다. 같은 제목 알림이 한 스레드로 묶이면 새 메일이 검색에서 빠질 수 있어서.
 * 중복은 SENT_IDS + 시간 워터마크로 막는다. 기간은 장애가 며칠 이어져도 메일을 잃지 않게 7일.
 */
var SEARCH_QUERY =
  "from:" + SENDER + " (" +
  APPS.map(function (app) {
    return '"' + app[0] + '"';
  }).join(" OR ") +
  ") newer_than:7d";
var SEARCH_PAGE = 50;
var TRIGGER_HANDLER = "checkCrashlyticsMail";
var TRIGGER_MINUTES = 15;

// Script Properties 키 (앱별 웹훅 키는 APPS 표에 있다)
var PROP_BASELINE = "BASELINE_DONE_AT";
var PROP_SENT_IDS = "SENT_MESSAGE_IDS";
var PROP_WATERMARK = "WATERMARK_MS";
var PROP_LAST_ALERT = "LAST_FAILURE_ALERT_MS";
/** 보낸 메시지 ID를 이만큼만 기억한다(Script Properties 값 9KB 제한). */
var MAX_SENT_IDS = 300;
/** 메일 도착 순서가 뒤섞여도 놓치지 않게 워터마크보다 이만큼 이전 메일까지 다시 본다(ID로 중복 제거). */
var WATERMARK_SLACK_MS = 60 * 60 * 1000;
/** 실패 메일 알림은 이 간격에 한 번만. */
var ALERT_INTERVAL_MS = 60 * 60 * 1000;

// ───────────────────────── 트리거 / Gmail ─────────────────────────

/**
 * 처음 한 번 편집기에서 실행한다. 권한을 승인받고, 15분 트리거를 (다시) 설치하고,
 * 지금 있는 메일은 라벨만 붙여 baseline으로 삼는다.
 */
function setup() {
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() === TRIGGER_HANDLER) ScriptApp.deleteTrigger(trigger);
  });
  ScriptApp.newTrigger(TRIGGER_HANDLER).timeBased().everyMinutes(TRIGGER_MINUTES).create();
  console.log(TRIGGER_MINUTES + "분 트리거를 설치했습니다: " + TRIGGER_HANDLER);
  checkCrashlyticsMail();
}

/** 시간 트리거가 부르는 함수. 실패하면 메일로 알리고 다시 던져 실행 기록에도 남긴다. */
function checkCrashlyticsMail() {
  try {
    runCheck();
  } catch (e) {
    notifyFailure(e);
    throw e;
  }
}

function runCheck() {
  var props = PropertiesService.getScriptProperties();
  // 웹훅이 하나라도 빠졌으면 아무것도 하지 않는다. 메일에 라벨만 붙고 알림이 사라지지 않게.
  var webhooks = readWebhooks(props);

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30 * 1000)) {
    console.warn("다른 실행이 진행 중이라 건너뜁니다.");
    return;
  }
  try {
    var label = GmailApp.getUserLabelByName(SENT_LABEL) || GmailApp.createLabel(SENT_LABEL);
    var baseline = !props.getProperty(PROP_BASELINE);
    var sentIds = parseIds(props.getProperty(PROP_SENT_IDS));
    var watermark = Number(props.getProperty(PROP_WATERMARK) || 0);
    // 워터마크가 없으면(이전 버전에서 올라온 첫 실행) baseline 시각 이전 메일은 보지 않는다.
    // 검색 기간이 2일에서 7일로 늘어 예전 알림이 한꺼번에 올라가지 않게.
    var baselineAt = Date.parse(props.getProperty(PROP_BASELINE) || "") || 0;
    var since = watermark ? watermark - WATERMARK_SLACK_MS : baselineAt;
    var threads = GmailApp.search(SEARCH_QUERY, 0, SEARCH_PAGE);
    if (threads.length === SEARCH_PAGE) console.warn("검색 결과가 " + SEARCH_PAGE + "개로 꽉 찼습니다. 오래된 스레드는 다음 실행에서 봅니다.");

    // 오래된 메일부터 보낸다.
    var messages = [];
    threads.forEach(function (thread) {
      thread.getMessages().forEach(function (message) {
        if (message.getDate().getTime() < since) return;
        if (sentIds.indexOf(message.getId()) !== -1) return;
        messages.push({ thread: thread, message: message });
      });
    });
    messages.sort(function (a, b) {
      return a.message.getDate().getTime() - b.message.getDate().getTime();
    });

    var sent = 0;
    var failures = [];
    var failedThreadIds = {};
    var maxDone = watermark;
    for (var i = 0; i < messages.length; i++) {
      var message = messages[i].message;
      var thread = messages[i].thread;
      var time = message.getDate().getTime();
      // 한 메일이 실패해도(웹훅 404 등) 뒤 메일·다른 앱 알림까지 막히지 않게 메일 단위로 잡는다.
      try {
        var mail = {
          subject: message.getSubject() || "",
          from: extractAddress(message.getFrom() || ""),
          text: message.getPlainBody(),
          html: message.getBody(),
          receivedAt: Utilities.formatDate(message.getDate(), "Asia/Seoul", "yyyy-MM-dd HH:mm"),
        };
        // 스레드 안의 답장·전달 메일은 건너뛴다. Firebase가 보낸 메일만.
        var fromFirebase = mail.from.toLowerCase() === SENDER;
        if (!baseline && fromFirebase && isTargetMail(mail)) {
          postToDiscord(webhooks[findMailApp(mail)[3]], formatCrashMessage(mail));
          sent++;
          Utilities.sleep(500);
        }
        sentIds = rememberId(sentIds, message.getId());
        props.setProperty(PROP_SENT_IDS, sentIds.join(","));
        if (!failures.length) maxDone = Math.max(maxDone, time); // 실패 전까지만 워터마크를 민다
      } catch (e) {
        failures.push(message.getSubject() + ": " + e.message);
        failedThreadIds[thread.getId()] = true;
      }
    }
    props.setProperty(PROP_WATERMARK, String(maxDone));

    threads.forEach(function (thread) {
      if (!failedThreadIds[thread.getId()]) thread.addLabel(label);
    });

    if (baseline) {
      props.setProperty(PROP_BASELINE, new Date().toISOString());
      console.log("첫 실행(baseline): 메일 " + messages.length + "통에 라벨만 붙이고 보내지 않았습니다.");
    } else {
      console.log("Discord로 " + sent + "통 보냈습니다. (확인한 메일 " + messages.length + "통, 실패 " + failures.length + "통)");
    }
    if (failures.length) {
      throw new Error("Discord 전송 실패 " + failures.length + "통 (다음 실행에서 다시 시도):\n" + failures.join("\n"));
    }
  } finally {
    lock.releaseLock();
  }
}

/** 실패를 본인 메일로 알린다. 같은 장애로 15분마다 메일이 쌓이지 않게 1시간에 한 번만. */
function notifyFailure(error) {
  try {
    var props = PropertiesService.getScriptProperties();
    var last = Number(props.getProperty(PROP_LAST_ALERT) || 0);
    if (Date.now() - last < ALERT_INTERVAL_MS) return;
    props.setProperty(PROP_LAST_ALERT, String(Date.now()));
    MailApp.sendEmail(
      Session.getEffectiveUser().getEmail(),
      "[crashlytics-ping] 실행 실패",
      String((error && error.stack) || error)
    );
  } catch (e) {
    console.error("실패 알림 메일도 보내지 못했습니다: " + e);
  }
}

/** 웹훅이 잘 들어갔는지 확인할 때 편집기에서 실행한다. 앱마다 자기 웹훅으로 한 통씩 보낸다. */
function sendTestMessage() {
  var webhooks = readWebhooks(PropertiesService.getScriptProperties());
  webhookKeys().forEach(function (key) {
    var names = APPS.filter(function (app) {
      return app[3] === key;
    }).map(function (app) {
      return app[1];
    });
    postToDiscord(webhooks[key], "[crashlytics-ping] 테스트 메시지입니다. 이 채널로 오는 앱: " + unique(names).join(", "));
  });
}

/** APPS의 웹훅 키마다 Script Properties 값을 읽는다. 빠진 키가 있으면 모두 알려 주고 멈춘다. */
function readWebhooks(props) {
  var webhooks = {};
  var missing = [];
  webhookKeys().forEach(function (key) {
    var value = (props.getProperty(key) || "").trim();
    if (value) webhooks[key] = value;
    else missing.push(key);
  });
  if (missing.length) {
    throw new Error("Script Properties에 " + missing.join(", ") + "를 넣어 주세요.");
  }
  return webhooks;
}

/** 처음부터 다시 baseline을 잡고 싶을 때 실행한다. 라벨은 Gmail에서 직접 지운다. */
function resetState() {
  var props = PropertiesService.getScriptProperties();
  props.deleteProperty(PROP_BASELINE);
  props.deleteProperty(PROP_SENT_IDS);
  props.deleteProperty(PROP_WATERMARK);
  props.deleteProperty(PROP_LAST_ALERT);
}

/** 429면 Discord가 준 retry_after만큼 기다렸다 다시, 5xx는 잠깐 쉬고 다시. 최대 3번. */
function postToDiscord(webhook, content) {
  for (var attempt = 1; ; attempt++) {
    var response = UrlFetchApp.fetch(webhook, {
      method: "post",
      contentType: "application/json",
      // 메일 본문에 @everyone 같은 글자가 있어도 아무도 멘션하지 않는다.
      payload: JSON.stringify(buildDiscordPayload(content)),
      muteHttpExceptions: true,
    });
    var code = response.getResponseCode();
    if (code >= 200 && code < 300) return;
    var retryable = code === 429 || code >= 500;
    if (!retryable || attempt >= 3) {
      // 웹훅 URL은 메시지에 넣지 않는다(실패 메일·로그에 토큰이 남지 않게).
      throw new Error("Discord 웹훅 전송 실패: " + code + " " + response.getContentText().slice(0, 300));
    }
    var waitMs = 2000 * attempt;
    if (code === 429) {
      try {
        waitMs = Math.ceil(Number(JSON.parse(response.getContentText()).retry_after) * 1000) || waitMs;
      } catch (e) {}
    }
    Utilities.sleep(Math.min(waitMs, 15000));
  }
}

function parseIds(value) {
  return value ? value.split(",").filter(Boolean) : [];
}

function rememberId(ids, id) {
  var next = ids.concat([id]);
  return next.length > MAX_SENT_IDS ? next.slice(next.length - MAX_SENT_IDS) : next;
}

// ───────────────────────── 메시지 포맷 (Node 테스트 대상) ─────────────────────────

/** Discord embed의 각 필드를 제한하여 긴 알림에서도 카드 전송이 실패하지 않도록 한다. */
var EMBED_TITLE_MAX_LENGTH = 256;
var EMBED_DESCRIPTION_MAX_LENGTH = 1200;
var EMBED_FOOTER_MAX_LENGTH = 256;

/** Crashlytics 메일 아래쪽 안내문. 이 줄부터는 알림과 상관없어 버린다. */
var FOOTER_MARKERS = ["Firebase 프로젝트와 관련하여", "You received this", "This email was sent"];

/** 색상은 알림 제목에서 실제로 확인되는 유형에만 부여한다. */
function crashColor(subject) {
  if (/\bANR\b|응답하지 않/i.test(subject)) return 0xdc2626;
  if (/non[- ]?fatal|치명적이지 않|비치명적/i.test(subject)) return 0x64748b;
  if (/fatal|치명적/i.test(subject)) return 0xdc2626;
  if (/velocity|발생 빈도|급증|regression|회귀/i.test(subject)) return 0xf59e0b;
  return 0x64748b;
}

/** mail: { subject, from, text?, html?, receivedAt? }; 카드 하나만 반환한다. */
function formatCrashMessage(mail) {
  var body = mail.text && mail.text.trim() ? mail.text : htmlToText(mail.html || "");
  var subject = (mail.subject || "").trim() || "(제목 없음)";
  var haystack = subject + "\n" + body;
  var app = findMailApp(mail);
  var platform = app ? detectPlatform(subject) || app[2] : "";
  var heading = app
    ? app[1] + (platform ? " · " + platform : "") + " — Crashlytics"
    : "Crashlytics";
  // HTML 메일은 링크가 href에만 있으므로 태그를 걷기 전 원문에서도 찾는다.
  var urlMatch = (haystack + "\n" + (mail.html || "")).match(
    /https:\/\/console\.firebase\.google\.com\/[^\s"'<>)\]]+/
  );
  var consoleUrl = urlMatch ? urlMatch[0].replace(/&amp;/g, "&") : "";
  var description = summarize(body).split("\n").filter(function (line) {
    return line.trim() !== "Firebase" && line.trim() !== subject;
  }).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  var footer = (mail.receivedAt ? mail.receivedAt + " (KST) · " : "") + (mail.from || "알 수 없음");
  var embed = {
    author: { name: truncate(heading, EMBED_TITLE_MAX_LENGTH) },
    title: truncate(subject, EMBED_TITLE_MAX_LENGTH),
    description: truncate(description || "(본문 없음)", EMBED_DESCRIPTION_MAX_LENGTH),
    color: crashColor(subject),
    footer: { text: truncate(footer, EMBED_FOOTER_MAX_LENGTH) },
  };
  // 알림 제목을 눌러 Firebase 원문으로 바로 이동한다. 임의 외부 URL은 카드 URL로 사용하지 않는다.
  if (consoleUrl && consoleUrl.length <= 2048) embed.url = consoleUrl;
  return embed;
}

function buildDiscordPayload(embed) {
  // 명시적으로 실행하는 테스트 알림 역시 카드로 보이지만 실제 장애로 표시하지 않는다.
  if (typeof embed === "string") {
    embed = { title: "Crashlytics 연결 테스트", description: truncate(embed, EMBED_DESCRIPTION_MAX_LENGTH), color: 0x64748b };
  }
  return { embeds: [embed], allowed_mentions: { parse: [] } };
}

/** APPS의 ID가 제목·본문·HTML 중 한 곳에라도 있는 메일만 보낸다. */
function isTargetMail(mail) {
  return !!findMailApp(mail);
}

/** APPS에 나오는 웹훅 키 목록(중복 없음). */
function webhookKeys() {
  return unique(
    APPS.map(function (app) {
      return app[3];
    })
  );
}

function unique(values) {
  return values.filter(function (value, i, all) {
    return all.indexOf(value) === i;
  });
}

/** 메일이 어느 앱의 것인지. isTargetMail과 같은 범위(제목·본문·HTML)에서 찾는다. */
function findMailApp(mail) {
  return findApp(mail.subject + "\n" + (mail.text || "") + "\n" + (mail.html || ""));
}

function findApp(text) {
  return (
    APPS.find(function (entry) {
      return text.indexOf(entry[0]) !== -1;
    }) || null
  );
}

/** Crashlytics 메일 제목은 "... - Android io.github..."나 "... - iOS ..." 꼴이다. */
function detectPlatform(subject) {
  var match = (subject || "").match(/\b(Android|iOS|iPadOS|macOS|tvOS|watchOS)\b/);
  return match ? match[1] : "";
}

/** "Firebase <firebase-noreply@google.com>" → "firebase-noreply@google.com" */
function extractAddress(from) {
  var match = from.match(/<([^>]+)>/);
  return (match ? match[1] : from).trim();
}

/** 링크만 있는 줄, [image: …] 줄, 꼬리말, 빈 줄 연속을 걷어 내 읽을 부분만 남긴다. */
function summarize(text) {
  var lines = text.replace(/\r\n/g, "\n").split("\n");
  var footer = lines.findIndex(function (line) {
    return FOOTER_MARKERS.some(function (marker) {
      return line.indexOf(marker) !== -1;
    });
  });
  return (footer === -1 ? lines : lines.slice(0, footer))
    .map(function (line) {
      return line.replace(/\[image: [^\]]*\]/g, "").replace(/\s+$/, "");
    })
    .filter(function (line) {
      return !/^\s*<?https?:\/\/\S+>?\s*$/.test(line);
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function htmlToText(html) {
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

function truncate(text, max) {
  if (text.length <= max) return text;
  var marker = "… (이하 생략)";
  var cut = max - marker.length;
  // 서로게이트 쌍 중간에서 자르지 않는다.
  var code = text.charCodeAt(cut - 1);
  if (code >= 0xd800 && code <= 0xdbff) cut -= 1;
  return text.slice(0, cut) + marker;
}

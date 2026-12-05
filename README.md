# Crashlytics Ping

Firebase Crashlytics 알림 메일을 받아 Discord 채널에 올리는 Cloudflare Email Worker입니다.

Firebase 콘솔의 Slack 연동은 `https://hooks.slack.com/` 주소만 받아서 Discord 웹훅을 넣을 수 없고, Cloud Functions로 알림을 받으려면 Blaze 요금제가 필요합니다. 이 Worker는 Crashlytics가 원래 보내는 **알림 메일**을 쓰므로 Spark(무료) 요금제 그대로 Discord로 받을 수 있습니다.

```text
Crashlytics ──메일──> Gmail ──필터 전달──> crash@도메인 (Cloudflare Email Routing)
                                                  └──> crashlytics-ping Worker ──> Discord
```

스토어 사용자 리뷰 알림은 [App User Review Ping](https://github.com/easyhooon/app-user-review-ping)이 담당합니다.

## 알림 모양

```text
[키꾸 · Android] 💥 Crashlytics 알림
<메일 제목>

<메일 본문 요약: 링크만 있는 줄은 걷어 냄, 1200자까지>

콘솔: https://console.firebase.google.com/...
보낸 사람: ...@google.com
```

메일 제목이나 본문에 `src/message.ts`의 `apps` 표에 있는 패키지명이 보이면 `[앱 · 플랫폼]`을 붙이고, 없으면 `[Crashlytics]` 제목을 씁니다.

## 설정

Node.js 22 이상과 pnpm이 필요합니다. DNS를 Cloudflare가 관리하는 도메인이 있어야 Email Routing을 켤 수 있습니다.

1. 배포하고 웹훅을 비밀값으로 넣습니다.

   ```bash
   pnpm install
   pnpm check
   npx wrangler deploy
   npx wrangler secret put DISCORD_WEBHOOK_URL
   ```

2. Cloudflare 대시보드 → 도메인 → **Email** → **Email Routing**을 켜고, **Routing rules**에서 사용자 지정 주소(예: `crash@도메인`)의 동작을 **Send to a Worker** → `crashlytics-ping`으로 정합니다.
3. Firebase 콘솔 → 프로젝트 설정 → **알림**(또는 Crashlytics → 알림 설정)에서 받을 Crashlytics 메일 알림을 켭니다.
4. Gmail → 설정 → **전달 및 POP/IMAP** → **전달 주소 추가**에 `crash@도메인`을 넣습니다. Gmail이 보내는 확인 메일도 이 Worker를 거쳐 Discord에 올라오므로 거기서 확인 코드를 보고 입력합니다.
5. Gmail 필터를 만들어 이 앱의 Crashlytics 메일만 그 주소로 전달합니다. `firebase-noreply@google.com`은 App Distribution 메일과 다른 Firebase 프로젝트의 알림도 보내므로 패키지명으로 좁힙니다.
   - 보낸사람: `firebase-noreply@google.com`
   - 포함하는 단어: `io.github.teamentry.kiku`
   - 동작: **다음 주소로 전달** → `crash@도메인`

## 보안

- `ALLOWED_SENDERS`(기본 `@google.com`)에 맞지 않는 From 주소의 메일은 거절합니다. 쉼표로 여러 개를 적고, `@도메인`은 그 도메인 전체를 뜻합니다.
- From 헤더는 위조할 수 있으므로 주소가 알려지면 Discord에 스팸이 올 수 있습니다. 그럴 때는 Email Routing 주소를 바꾸면 됩니다.
- 메시지는 `allowed_mentions: { parse: [] }`로 보내 본문에 `@everyone`이 있어도 아무도 멘션하지 않습니다.

## 문제가 생기면

```bash
npx wrangler tail
```

로 받은 메일과 전송 결과를 봅니다. Discord 전송이 실패하면 Worker가 오류를 던져 Email Routing 활동 로그에도 실패로 남습니다.

# Crashlytics Ping

Firebase Crashlytics 알림 메일을 Gmail에서 찾아 Discord 채널에 올리는 Google Apps Script입니다.

Firebase 콘솔의 Slack 연동은 `https://hooks.slack.com/` 주소만 받아서 Discord 웹훅을 넣을 수 없고, Cloud Functions로 알림을 받으려면 Blaze 요금제가 필요합니다. 이 스크립트는 Crashlytics가 원래 보내는 **알림 메일**을 쓰므로 Spark(무료) 요금제 그대로, 도메인이나 서버 없이 Discord로 받을 수 있습니다.

```text
Crashlytics ──메일──> Gmail <──15분마다 검색── Apps Script ──웹훅──> Discord
```

스토어 사용자 리뷰 알림은 [App User Review Ping](https://github.com/easyhooon/app-user-review-ping)이 담당합니다.

## 동작

- 대상 앱은 `Code.gs`의 `APPS` 표에 있습니다.

  | 앱 | 패키지명 / 번들 ID | 플랫폼 |
  |---|---|---|
  | 키꾸 | `io.github.teamentry.kiku` | Android |
  | ILoveMyTaste | `io.github.teamentry.musicstatics` | Android, iOS (메일 제목에서 읽음) |
  | RemoteScreen | `com.sharing.screen.android` / `com.sharing.screen.app` / `com.sharing.screen.mac` | Android / iOS / macOS |
  | LetterBox | `io.github.teamentry.letterbox` | Android, iOS (메일 제목에서 읽음) |
  | Yeppi | `com.booth.home.lgvv` | Android, iOS (메일 제목에서 읽음) |

- 15분마다 Gmail을 다음 검색어로 찾습니다. `firebase-noreply@google.com`은 다른 앱 알림과 App Distribution 메일도 보내므로 `APPS`의 ID로 좁히고, 본문에 ID가 실제로 있는 메일만 보냅니다.

  ```text
  from:firebase-noreply@google.com ("io.github.teamentry.kiku" OR "io.github.teamentry.musicstatics" OR "com.sharing.screen.android" OR "com.sharing.screen.app" OR "com.sharing.screen.mac" OR "io.github.teamentry.letterbox" OR "com.booth.home.lgvv") newer_than:7d
  ```

- 중복은 Script Properties의 메시지 ID 목록과 시간 워터마크로 막습니다. 라벨로 스레드를 검색에서 빼지 않으므로, 같은 제목 알림이 이미 처리한 스레드에 묶여도 놓치지 않습니다. 기간은 장애가 며칠 이어져도 메일을 잃지 않게 7일입니다.
- 스레드 안의 답장·전달 메일은 건너뛰고 `firebase-noreply@google.com`이 보낸 메일만 올립니다.
- 처리를 마친 스레드에는 Gmail 라벨 `crashlytics-ping/sent`를 붙입니다(눈으로 보는 용도).
- **첫 실행은 baseline**입니다. 그때 찾은 메일은 라벨만 붙이고 보내지 않으므로 예전 메일이 한꺼번에 올라오지 않습니다.

## 알림 모양

Discord의 앱별 기존 웹훅 이름·아이콘은 그대로 유지하고, 알림은 한 장의 embed 카드로 보냅니다.

- 상단: 앱 · 플랫폼 — Crashlytics
- 제목: Crashlytics 메일 제목 (Firebase 콘솔 링크가 있으면 제목에서 바로 열기)
- 본문: 핵심 메일 요약 (이미지 줄·단독 링크·꼬리말·반복 헤더 제거, 최대 1200자)
- 하단: 받은 시각(KST) · 보낸 사람
- 치명적 문제와 ANR은 빨간색, 급증/회귀는 주황색, 그 외는 중립색입니다.

`allowed_mentions: { parse: [] }`로 보내며 테스트 알림도 실제 장애와 구분된 카드입니다. 앱별 라우팅·트리거·기존 baseline과 중복 방지 상태는 바꾸지 않습니다.

## 설정

1. **Firebase 콘솔**에서 각 앱 프로젝트의 Crashlytics 메일 알림이 켜져 있는지 확인합니다(프로젝트 설정 → **알림**, 또는 Crashlytics → 알림 설정). 메일이 Gmail로 와야 이 스크립트가 찾을 수 있습니다.
2. Crashlytics 메일을 받는 Google 계정으로 [script.google.com](https://script.google.com)에서 **새 프로젝트**를 만들고, 기본 `Code.gs` 내용을 지운 뒤 이 레포의 [`apps-script/Code.gs`](apps-script/Code.gs)를 통째로 붙여 넣고 저장합니다.
   - 프로젝트 설정(⚙️) → **"appsscript.json" 매니페스트 파일을 편집기에 표시**를 켜고 [`apps-script/appsscript.json`](apps-script/appsscript.json) 내용으로 바꾸면 시간대가 `Asia/Seoul`로 맞춰집니다(선택).
   - [clasp](https://github.com/google/clasp)를 쓴다면 `apps-script/` 폴더에서 `clasp create --type standalone --rootDir .` 후 `clasp push`로 올려도 됩니다. `.clasp.json`은 커밋하지 않습니다.
3. 프로젝트 설정(⚙️) → **스크립트 속성** → **속성 추가**에서 앱별 웹훅 주소를 직접 넣고 저장합니다. 웹훅 주소는 코드나 레포에 넣지 않습니다. 하나라도 비어 있으면 스크립트는 아무것도 보내지 않고 빠진 키를 알리며 멈춥니다.

   | 속성 이름 | 보내는 앱 |
   |---|---|
   | `DISCORD_WEBHOOK_URL_KIKU` | 키꾸 |
   | `DISCORD_WEBHOOK_URL_ILOVEMYTASTE` | ILoveMyTaste |
   | `DISCORD_WEBHOOK_URL_REMOTESCREEN` | RemoteScreen(Android·iOS·macOS) |
   | `DISCORD_WEBHOOK_URL_LETTERBOX` | LetterBox |
   | `DISCORD_WEBHOOK_URL_YEPPI` | Yeppi |
4. 편집기 위쪽 함수 목록에서 `setup`을 고르고 **실행**합니다.
   - 처음 실행하면 권한 승인 창이 뜹니다. Gmail 읽기·라벨, 외부 요청(Discord), 트리거 관리, 실패 알림 메일 보내기 권한을 허용합니다. 예전 버전을 쓰다 이 버전으로 바꿨다면 메일 보내기 권한이 새로 생겨서 `setup`을 한 번 다시 실행해 승인해야 합니다. "Google에서 확인하지 않은 앱" 경고가 나오면 **고급** → **(안전하지 않음)으로 이동**을 누릅니다. 내가 만든 스크립트라 괜찮습니다.
   - `setup`은 `checkCrashlyticsMail`을 15분마다 부르는 시간 트리거를 설치하고, 곧바로 한 번 실행해 baseline을 잡습니다. 실행 로그에 "첫 실행(baseline)"이 보이면 끝입니다.
   - 트리거는 왼쪽 **트리거**(⏰) 메뉴에서 확인할 수 있습니다. `setup`을 다시 실행해도 트리거는 하나만 남습니다.
5. (선택) `sendTestMessage`를 실행해 앱별 채널마다 테스트 메시지가 한 통씩 오는지 확인합니다.

## 문제가 생기면

- 왼쪽 **실행**(☰) 메뉴에서 트리거 실행 기록과 로그를 봅니다.
- Discord가 429(rate limit)를 주면 `retry_after`만큼, 5xx면 잠깐 기다렸다가 최대 3번 보냅니다. 그래도 실패한 메일은 다음 실행에서 다시 시도하고, 한 메일이 실패해도 나머지 메일과 다른 앱 알림은 그대로 보냅니다.
- 실행이 실패하면 스크립트 소유자에게 `[crashlytics-ping] 실행 실패` 메일을 보냅니다. 같은 장애로 메일이 쌓이지 않게 1시간에 한 번만 보냅니다.
- 처음부터 다시 baseline을 잡으려면 `resetState`를 실행하고, Gmail에서 `crashlytics-ping/sent` 라벨을 지운 뒤 `checkCrashlyticsMail`을 실행합니다.
- 다른 앱도 받으려면 `Code.gs`의 `APPS` 표에 한 줄 더하고, 넷째 칸의 웹훅 키를 스크립트 속성에 넣습니다. 검색어는 표에서 만들어집니다.

## 개발

메시지 포맷은 Node 테스트로 검증합니다. 테스트는 `apps-script/Code.gs`를 그대로 읽어 돌리므로 붙여 넣는 파일과 테스트하는 코드가 같습니다. Node.js 22 이상과 pnpm이 필요합니다.

```bash
pnpm install
pnpm check
```

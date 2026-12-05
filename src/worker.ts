// Firebase Crashlytics 알림 메일을 Discord로 보내는 Cloudflare Email Worker.
// Email Routing 규칙이 이 Worker로 메일을 넘기면 제목·요약·콘솔 링크를 웹훅에 올린다.
import PostalMime from "postal-mime";
import { formatCrashMessage, isAllowedSender } from "./message.js";

export interface Env {
  /** 비밀값. wrangler secret put DISCORD_WEBHOOK_URL로 넣는다. */
  DISCORD_WEBHOOK_URL: string;
  /** 쉼표로 구분한 허용 보낸 사람. 비우면 @google.com만 받는다. */
  ALLOWED_SENDERS?: string;
}

export default {
  async email(message: ForwardableEmailMessage, env: Env): Promise<void> {
    const parsed = await PostalMime.parse(message.raw);
    const from = parsed.from?.address ?? "";
    if (!isAllowedSender(from, env.ALLOWED_SENDERS || undefined)) {
      console.warn(`허용하지 않은 보낸 사람이라 거절: ${from || "(없음)"}`);
      message.setReject("허용하지 않은 보낸 사람입니다");
      return;
    }

    const content = formatCrashMessage({
      subject: parsed.subject ?? "",
      from,
      text: parsed.text,
      html: parsed.html,
    });
    const response = await fetch(env.DISCORD_WEBHOOK_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      // 메일 본문에 @everyone 같은 글자가 있어도 아무도 멘션하지 않는다.
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
    });
    if (!response.ok) {
      // 던지면 Email Routing 활동 로그에 실패로 남는다.
      throw new Error(`Discord 웹훅 전송 실패: ${response.status} ${await response.text()}`);
    }
    console.log(`Discord로 보냄: ${parsed.subject ?? "(제목 없음)"}`);
  },
} satisfies ExportedHandler<Env>;

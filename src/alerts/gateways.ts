import {
  sendBarkPush,
  type BarkSendPayload,
  type BarkSendResult,
} from "@/push/bark-client";

export interface AlertSendRequest {
  message: string;
  idempotencyKey: string;
  /** 标题（缺省「QuantSift 提醒」）。 */
  title?: string;
  /** 点击通知后打开的链接。 */
  url?: string;
  /** 提示音。 */
  sound?: string;
  /** Bark 优先级。 */
  level?: string;
  /** Bark 分组。 */
  group?: string;
}

export interface AlertSendResult {
  messageId: string;
}

export interface AlertGateway {
  readonly id: string;
  send(request: AlertSendRequest): Promise<AlertSendResult>;
}

type BarkSender = (payload: BarkSendPayload) => Promise<BarkSendResult>;

export class BarkAlertGateway implements AlertGateway {
  readonly id = "bark";

  constructor(
    private readonly config: {
      server: string;
      deviceKey: string;
    },
    private readonly sender: BarkSender = (payload) => sendBarkPush(payload),
  ) {}

  async send(request: AlertSendRequest): Promise<AlertSendResult> {
    const result = await this.sender({
      deviceKey: this.config.deviceKey,
      server: this.config.server,
      title: request.title ?? "QuantSift 提醒",
      body: request.message,
      group: request.group ?? "QuantSift",
      level: request.level ?? "active",
      isCritical: false,
      url: request.url,
      sound: request.sound,
      idempotencyKey: request.idempotencyKey,
    });
    if (!result.ok) {
      throw new Error(
        `Bark 拒绝了提醒（code ${result.code}）：${result.message}`,
      );
    }
    return { messageId: `bark-${result.code}` };
  }
}

import {
  sendBarkPush,
  type BarkSendPayload,
  type BarkSendResult,
} from "@/push/bark-client";

export interface AlertSendRequest {
  message: string;
  idempotencyKey: string;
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
      title: "QuantSift 提醒",
      body: request.message,
      group: "QuantSift",
      level: "active",
      isCritical: false,
    });
    if (!result.ok) {
      throw new Error(
        `Bark 拒绝了提醒（code ${result.code}）：${result.message}`,
      );
    }
    return { messageId: `bark-${result.code}` };
  }
}

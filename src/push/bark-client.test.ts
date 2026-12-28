import { describe, expect, it, vi } from "vitest";
import {
  buildBarkCommandRequest,
  sendBarkPush,
} from "./bark-client";

describe("bark client", () => {
  it("builds the Tauri command payload with trimmed defaults", () => {
    const request = buildBarkCommandRequest({
      deviceKey: "  test-device-key  ",
      title: "标题",
      body: "正文",
    });
    expect(request.deviceKey).toBe("test-device-key");
    expect(request.server).toBe("https://api.day.app");
    expect(request.group).toBeNull();
    expect(request.level).toBeNull();
    expect(request.isCritical).toBeNull();
  });

  it("keeps a custom Bark server address", () => {
    const request = buildBarkCommandRequest({
      deviceKey: "test-device-key",
      server: "https://bark.example.com",
      title: "标题",
      body: "正文",
      group: " QuantSift ",
      level: "active",
      isCritical: true,
    });
    expect(request.server).toBe("https://bark.example.com");
    expect(request.group).toBe("QuantSift");
    expect(request.level).toBe("active");
    expect(request.isCritical).toBe(true);
  });

  it("sends the push through the bark_push command", async () => {
    const invoke = vi.fn(async () => ({
      ok: true,
      code: 200,
      message: "success",
    }));
    const result = await sendBarkPush(
      {
        deviceKey: "test-device-key",
        title: "标题",
        body: "正文",
      },
      invoke,
    );

    expect(invoke).toHaveBeenCalledTimes(1);
    const [command, args] = invoke.mock.calls[0] as unknown as [
      string,
      { request: { title: string; body: string } },
    ];
    expect(command).toBe("bark_push");
    expect(args.request.title).toBe("标题");
    expect(args.request.body).toBe("正文");
    expect(result.ok).toBe(true);
    expect(result.code).toBe(200);
  });

  it("rejects a missing device key before calling the backend", async () => {
    const invoke = vi.fn(async () => ({ ok: true, code: 200, message: "" }));
    await expect(
      sendBarkPush({ deviceKey: "   ", title: "标题", body: "正文" }, invoke),
    ).rejects.toThrow("设备密钥");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("surfaces backend failures as readable errors", async () => {
    const invoke = vi.fn(async () => {
      throw new Error("Bark 返回 HTTP 401：设备密钥无效");
    });
    await expect(
      sendBarkPush(
        { deviceKey: "test-device-key", title: "标题", body: "正文" },
        invoke,
      ),
    ).rejects.toThrow("设备密钥无效");
  });
});

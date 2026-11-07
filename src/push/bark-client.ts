import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import type { InvokeFn } from "@/data/eastmoney-provider";
import { DEFAULT_BARK_SERVER } from "./types";

export interface BarkSendPayload {
  deviceKey: string;
  server?: string;
  title: string;
  body: string;
  group?: string;
  level?: string;
  isCritical?: boolean;
}

export interface BarkSendResult {
  ok: boolean;
  code: number;
  message: string;
}

/** 与 Rust `BarkPushRequest` 对齐的 camelCase 命令参数。 */
export interface BarkCommandRequest {
  deviceKey: string;
  server: string;
  title: string;
  body: string;
  group: string | null;
  level: string | null;
  isCritical: boolean | null;
}

export function buildBarkCommandRequest(
  payload: BarkSendPayload,
): BarkCommandRequest {
  return {
    deviceKey: payload.deviceKey.trim(),
    server: payload.server?.trim() || DEFAULT_BARK_SERVER,
    title: payload.title,
    body: payload.body,
    group: payload.group?.trim() || null,
    level: payload.level?.trim() || null,
    isCritical: payload.isCritical ?? null,
  };
}

function normalizeError(cause: unknown): Error {
  if (cause instanceof Error) return cause;
  return new Error(typeof cause === "string" ? cause : String(cause));
}

/**
 * 发送一条 Bark 推送。设备密钥只随这一次调用传给 Rust 命令，
 * 不落盘、不写日志、不进任何仓库文件。
 */
export async function sendBarkPush(
  payload: BarkSendPayload,
  invoke: InvokeFn = tauriInvoke as unknown as InvokeFn,
): Promise<BarkSendResult> {
  if (payload.deviceKey.trim().length === 0) {
    throw new Error("缺少 Bark 设备密钥");
  }
  const request = buildBarkCommandRequest(payload);
  try {
    const result = await invoke("bark_push", { request });
    const parsed = result as Partial<BarkSendResult> | null;
    return {
      ok: parsed?.ok === true,
      code: typeof parsed?.code === "number" ? parsed.code : 0,
      message:
        typeof parsed?.message === "string" && parsed.message.length > 0
          ? parsed.message
          : "Bark 已接受推送",
    };
  } catch (cause) {
    throw normalizeError(cause);
  }
}

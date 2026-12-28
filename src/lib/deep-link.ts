/**
 * 自定义 scheme 深链（R33）。
 *
 * Bark 的 `url` 参数点击后会打开这个链接：`quantsift://fund/CN:012734`。
 * 应用收到后跳到该标的的分析页。
 *
 * 只依赖 `@tauri-apps/api` 的 webview 事件，不引入额外的 npm 包 ——
 * Rust 侧的 `tauri-plugin-deep-link` 会以 `tauri://deep-link` 事件广播链接。
 */

import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";

export const DEEP_LINK_SCHEME = "quantsift";

/** 深链事件名（Rust 插件广播）。 */
const DEEP_LINK_EVENT = "tauri://deep-link";

/**
 * 从深链里解析标的 id。
 *
 * 支持 `quantsift://fund/CN:012734` 与 `quantsift://fund/CN%3A012734`。
 * 解析不出来返回 null（调用方不该跳转）。
 */
export function instrumentFromDeepLink(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed.toLowerCase().startsWith(`${DEEP_LINK_SCHEME}://`)) return null;
  const withoutScheme = trimmed.slice(`${DEEP_LINK_SCHEME}://`.length);
  const [path] = withoutScheme.split(/[?#]/);
  const segments = path.split("/").filter(Boolean);
  if (segments.length === 0) return null;
  if (segments[0] !== "fund") return null;
  const id = decodeURIComponent(segments[1] ?? "").trim();
  return id.length > 0 ? id : null;
}

/**
 * Tauri 桥是否存在。
 *
 * 浏览器里跑（开发服务器、Playwright e2e）没有桥，此时 `getCurrentWebview()`
 * 会抛错并把整个应用带崩 —— 所以订阅与读取都必须先问一句。
 */
export function hasTauriBridge(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ ===
      "object"
  );
}

/**
 * 读取「本次启动是被深链拉起来的」那个链接。
 *
 * 取不到就返回 null —— 不是所有运行方式都有启动深链（浏览器 e2e、
 * 手动启动都没有）。
 */
export async function readLaunchDeepLink(): Promise<string | null> {
  if (!hasTauriBridge()) return null;
  try {
    const value = await invoke("plugin:deep_link|get_current");
    return typeof value === "string" && value.trim() !== "" ? value : null;
  } catch {
    return null;
  }
}

/**
 * 订阅深链事件。返回一个取消订阅的函数。
 */
export function subscribeDeepLinks(
  handler: (url: string) => void,
): () => void {
  if (!hasTauriBridge()) return () => {};
  // 桥可能只有 invoke（e2e 的 mock 就是这样），没有 webview 通道 —— 那就
  // 不订阅，绝不能让深链把整个应用带崩。
  let webview: ReturnType<typeof getCurrentWebview>;
  try {
    webview = getCurrentWebview();
  } catch {
    return () => {};
  }
  let disposed = false;
  let unlisten: (() => void) | null = null;

  void webview
    .listen<string>(DEEP_LINK_EVENT, (event) => {
      if (disposed) return;
      if (typeof event.payload === "string") handler(event.payload);
    })
    .then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    })
    .catch(() => {});

  return () => {
    disposed = true;
    unlisten?.();
    unlisten = null;
  };
}

import { invoke } from "@tauri-apps/api/core";

/**
 * 开机自启（托盘常驻的前提）。
 *
 * 直接走 Rust 命令，不引入额外 npm 包；浏览器 / e2e 环境返回 false，
 * 调用方据此隐藏开关。
 */
export async function getAutostartStatus(): Promise<boolean> {
  try {
    return (await invoke<boolean>("autostart_status")) === true;
  } catch {
    return false;
  }
}

export async function setAutostartEnabled(enabled: boolean): Promise<void> {
  await invoke(enabled ? "autostart_enable" : "autostart_disable");
}

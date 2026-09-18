import { useEffect, useState } from "react";
import { useAppStore } from "./app-store";

/**
 * `quantsift.app-state.v1` 是否已经完成 hydration。
 *
 * 为什么需要：首次启动向导的守卫（`AppShell`）会根据持久化状态决定是否跳转，
 * 必须等 localStorage 里的偏好读完再判断，否则先按初始态渲染一次就会误判。
 * zustand persist 的 storage 是同步的 localStorage，正常浏览器里 hydration 在
 * 模块初始化时就已结束（`hasHydrated()` 立即为 true）；这里仍保留订阅兜底，
 * 以防将来换成异步 storage（例如 Tauri store）。
 */
export function usePersistHydrated(): boolean {
  const [hydrated, setHydrated] = useState(
    () => useAppStore.persist?.hasHydrated() ?? false,
  );

  useEffect(() => {
    // 没有可用 storage 时（无 localStorage 的运行环境）persist 中间件不会挂载，
    // 此时永远返回 false：守卫宁可不跳转，也不要在 hydration 前误判。
    if (!useAppStore.persist) return;
    if (useAppStore.persist.hasHydrated()) {
      setHydrated(true);
      return;
    }
    return useAppStore.persist.onFinishHydration(() => setHydrated(true));
  }, []);

  return hydrated;
}

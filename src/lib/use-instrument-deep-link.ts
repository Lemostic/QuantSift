import { useEffect, useRef } from "react";

/**
 * 跨页面承载 R22/R23/R24 的「深链选中标的」语义：
 *
 * - 纯函数 `instrumentFromSearchParams` 从 `URLSearchParams` 解析 `instrument`
 *   并返回已经解码的 id（或 `null`）。可在测试与 SSR 中独立调用。
 * - Hook `useInstrumentDeepLink(params, onSelect, isReady)` 拿到 id 后**仅触发一次**
 *   `onSelect`，避免在路由/状态变化时把用户的二次选择覆盖掉。`isReady` 由调用方控制，
 *   让选择发生在「页面已经把目标数据加载好」之后（比如 portfolio.positions /
 *   center.sessions 已经就位），跳过加载窗口。
 *
 * 与 home-page 原来手写的 ref-guarded effect 等价（合并到共享 hook），并由
 * portfolio-page / intelligence-page 共用以确保点击首屏收件箱的「跳转并选中」
 * 跨页面行为一致。
 */

const PARAM_NAME = "instrument";

export function instrumentFromSearchParams(
  params: URLSearchParams,
): string | null {
  const raw = params.get(PARAM_NAME);
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  try {
    return decodeURIComponent(trimmed);
  } catch {
    // 编码损坏的 raw 仍按原样返回：调用方可以决定是否接受。
    return trimmed;
  }
}

export function useInstrumentDeepLink(
  params: URLSearchParams,
  onSelect: (instrumentId: string) => void,
  isReady: boolean = true,
): void {
  const instrumentId = instrumentFromSearchParams(params);
  const lastHandledRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isReady) return;
    if (!instrumentId) return;
    if (lastHandledRef.current === instrumentId) return;
    lastHandledRef.current = instrumentId;
    onSelect(instrumentId);
    // onSelect 的身份变化由调用方负责；params 的引用变化由 React 自身稳定。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instrumentId, isReady]);
}

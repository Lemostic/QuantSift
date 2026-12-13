import { Suspense, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { motion, MotionConfig } from "framer-motion";
import { NavRail } from "@/components/nav/nav-rail";
import { TopBar } from "@/components/layout/top-bar";
import { CommandPalette } from "@/components/palette/command-palette";
import { useAppStore } from "@/store/app-store";
import { usePersistHydrated } from "@/store/use-persist-hydrated";
import { findNavRoute, normalizeNavPath } from "@/nav/nav-registry";
import { shouldShowOnboarding } from "@/onboarding/state";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useWatchlist } from "@/watchlist/use-watchlist";
import {
  refreshScanTradingCalendar,
  useAutomaticScan,
} from "@/scans/use-scan-center";
import {
  instrumentFromDeepLink,
  readLaunchDeepLink,
  subscribeDeepLinks,
} from "@/lib/deep-link";
import { runStartupImport } from "@/data/startup-import";
import { useAutomaticAlertDispatch } from "@/alerts/use-alert-center";
import { useIntelligentAutoScan } from "@/ai/use-analysis-center";
import { usePushCenter } from "@/push/use-push-center";
import { useFontScale } from "@/hooks/use-font-scale";

interface BackendAppInfo {
  name: string;
  version: string;
  tauriVersion: string;
  modules: { id: string; name: string; category: string; enabled: boolean }[];
}

/** 首次启动向导的路由（不在导航注册表里，只能由守卫或偏好页入口进入）。 */
export const WELCOME_ROUTE = "/welcome";

export function AppShell() {
  const watchlist = useWatchlist();
  // 字号缩放只写 CSS 变量，组件树保持不变。
  useFontScale();
  const [appInfo, setAppInfo] = useState<BackendAppInfo | null>(null);
  const [backendError, setBackendError] = useState<string | null>(null);
  const trackRecent = useAppStore((s) => s.trackRecent);
  const trackRecentRoute = useAppStore((s) => s.trackRecentRoute);
  const onboarding = useAppStore((s) => s.onboarding);
  const hydrated = usePersistHydrated();
  const navigate = useNavigate();
  const location = useLocation();
  const activeInstrumentIds = watchlist.entries
    .filter((entry) => entry.enabled)
    .map((entry) => entry.instrumentId);
  const autoAnalyzeIds = watchlist.entries
    .filter((entry) => entry.enabled && entry.autoAnalyze)
    .map((entry) => entry.instrumentId);
  useAutomaticScan(activeInstrumentIds);
  useAutomaticAlertDispatch();
  useIntelligentAutoScan(autoAnalyzeIds);
  usePushCenter(autoAnalyzeIds);

  useEffect(() => {
    invoke<BackendAppInfo>("app_info")
      .then(setAppInfo)
      .catch((err) => setBackendError(String(err)));
  }, []);

  /**
   * 自定义 scheme 深链（R33）：Bark 通知里带 `quantsift://fund/<id>`，
   * 点击后跳到该标的的分析页。冷启动（应用就是被深链拉起来的）也会处理。
   */
  useEffect(() => {
    const openInstrument = (url: string) => {
      const instrumentId = instrumentFromDeepLink(url);
      if (!instrumentId) return;
      navigate(`/intelligence?instrument=${encodeURIComponent(instrumentId)}`);
    };
    const unsubscribe = subscribeDeepLinks(openInstrument);
    void readLaunchDeepLink().then((url) => {
      if (url) openInstrument(url);
    });
    return unsubscribe;
  }, [navigate]);

  /**
   * 启动时把 localStorage 里的历史导入本地数据库（R35）。导入失败不影响
   * 应用启动 —— 数据库只是更耐久的落点。
   */
  useEffect(() => {
    void runStartupImport().catch(() => undefined);
  }, []);

  /**
   * 启动时刷新交易所交易日历（R32）。
   *
   * 日历决定「今天是不是交易日」。取不到就沿用上一次缓存的版本 ——
   * 绝不能因为网络失败就把日历清空，那会让节假日被当成交易日。
   */
  useEffect(() => {
    void refreshScanTradingCalendar();
  }, []);

  /**
   * 首次启动引导守卫（R23）：新装用户（未完成且未跳过）进入任何页面都被拉到
   * `/welcome`。必须等持久化 hydration 结束再判断，否则会用初始态
   * （`completedAt === null`）误把老用户判成新装。
   */
  useEffect(() => {
    if (!hydrated) return;
    if (normalizeNavPath(location.pathname) === WELCOME_ROUTE) return;
    if (!shouldShowOnboarding(onboarding)) return;
    navigate(WELCOME_ROUTE, { replace: true });
  }, [hydrated, location.pathname, navigate, onboarding]);

  // 每一次路由变化都记入 recentRoutes（Cmd+K 最近使用排序）。
  // 只记录注册表里真实存在的路径，避免未知/404 路径挤掉有效记录。
  useEffect(() => {
    const path = normalizeNavPath(location.pathname);
    if (findNavRoute(path)) trackRecentRoute(path);
  }, [location.pathname, trackRecentRoute]);

  useEffect(() => {
    const handler = (e: Event) => {
      const path = (e as CustomEvent<string>).detail;
      if (typeof path !== "string" || path.length === 0) return;
      const m = path.match(/^\/modules\/([^/]+)/);
      if (m) trackRecent(m[1]);
      const normalized = normalizeNavPath(path);
      if (findNavRoute(normalized)) trackRecentRoute(normalized);
    };
    window.addEventListener("quantsift:nav", handler);
    return () => window.removeEventListener("quantsift:nav", handler);
  }, [trackRecent, trackRecentRoute]);

  return (
    // reducedMotion="user"：系统开启「减弱动态效果」时，framer-motion 的
    // 位移 / 缩放类动画降级为淡入（与 index.css 的 CSS 分支同口径）。
    <MotionConfig reducedMotion="user">
      <TooltipProvider delayDuration={200}>
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
          className="relative flex h-[100dvh] min-h-[100dvh] w-screen overflow-hidden bg-background text-foreground"
        >
          <NavRail />
          <div className="flex flex-1 flex-col overflow-hidden">
            <TopBar appInfo={appInfo} error={backendError} />
            <main
              // 全局滚动规范（R29）：窗口框架不滚动。页面自己声明滚动区，
              // 表格 / 列表在面板内滚，长文档在正文区滚。
              className="relative min-h-0 flex-1 overflow-hidden"
              style={{ overscrollBehavior: "contain" }}
            >
              <Suspense fallback={<RouteLoadingState />}>
                <Outlet />
              </Suspense>
            </main>
          </div>
        </motion.div>

        {/* Global Cmd/Ctrl+K palette. Listens for the shortcut inside. */}
        <CommandPalette />
      </TooltipProvider>
    </MotionConfig>
  );
}

function RouteLoadingState() {
  return (
    <div className="space-y-4 px-5 py-5 lg:px-7" aria-label="正在加载页面">
      <div className="h-16 border-b border-border/70">
        <div className="h-3 w-20 rounded bg-muted shimmer" />
        <div className="mt-3 h-6 w-40 rounded bg-muted shimmer" />
      </div>
      <div className="h-24 border-y border-border bg-muted/40 shimmer" />
      <div className="h-80 rounded-lg border border-border bg-muted/40 shimmer" />
    </div>
  );
}

import { lazy } from "react";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import { AppShell } from "@/components/layout/app-shell";
import { useTheme } from "@/hooks/use-theme";

const HomePage = lazy(() =>
  import("@/routes/home-page").then((module) => ({ default: module.HomePage })),
);
const WatchlistPage = lazy(() =>
  import("@/routes/watchlist-page").then((module) => ({
    default: module.WatchlistPage,
  })),
);
const ScansPage = lazy(() =>
  import("@/routes/scans-page").then((module) => ({ default: module.ScansPage })),
);
const MonitorPage = lazy(() =>
  import("@/routes/monitor-page").then((module) => ({ default: module.MonitorPage })),
);
const ScreenerPage = lazy(() =>
  import("@/routes/screener-page").then((module) => ({
    default: module.ScreenerPage,
  })),
);
const AlertsPage = lazy(() =>
  import("@/routes/alerts-page").then((module) => ({ default: module.AlertsPage })),
);
const PortfolioPage = lazy(() =>
  import("@/routes/portfolio-page").then((module) => ({
    default: module.PortfolioPage,
  })),
);
const BacktestPage = lazy(() =>
  import("@/routes/backtest-page").then((module) => ({
    default: module.BacktestPage,
  })),
);
const IntelligencePage = lazy(() =>
  import("@/routes/intelligence-page").then((module) => ({
    default: module.IntelligencePage,
  })),
);
const SmartStocksPage = lazy(() =>
  import("@/routes/smart-stocks-page").then((module) => ({
    default: module.SmartStocksPage,
  })),
);
const SmartFundsPage = lazy(() =>
  import("@/routes/smart-funds-page").then((module) => ({
    default: module.SmartFundsPage,
  })),
);
const IndicesPage = lazy(() =>
  import("@/routes/indices-page").then((module) => ({
    default: module.IndicesPage,
  })),
);
const ReplayPage = lazy(() => import("@/routes/replay-page").then((module) => ({ default: module.ReplayPage })));
const ExperimentsPage = lazy(() => import("@/routes/experiments-page").then((module) => ({ default: module.ExperimentsPage })));
const MissionPage = lazy(() => import("@/routes/mission-page").then((module) => ({ default: module.MissionPage })));
const ScenarioPage = lazy(() => import("@/routes/scenario-page").then((module) => ({ default: module.ScenarioPage })));
const GlossaryPage = lazy(() =>
  import("@/routes/glossary-page").then((module) => ({
    default: module.GlossaryPage,
  })),
);
const PreferencesPage = lazy(() =>
  import("@/routes/preferences-page").then((module) => ({
    default: module.PreferencesPage,
  })),
);
const WelcomePage = lazy(() =>
  import("@/routes/welcome-page").then((module) => ({
    default: module.WelcomePage,
  })),
);
const NotFoundPage = lazy(() =>
  import("@/routes/not-found-page").then((module) => ({
    default: module.NotFoundPage,
  })),
);

const router = createBrowserRouter([
  {
    path: "/",
    element: <AppShell />,
    children: [
      { index: true, element: <HomePage /> },
      { path: "watchlist", element: <WatchlistPage /> },
      { path: "portfolio", element: <PortfolioPage /> },
      { path: "backtest", element: <BacktestPage /> },
      { path: "intelligence", element: <IntelligencePage /> },
      { path: "smart-stocks", element: <SmartStocksPage /> },
      { path: "smart-funds", element: <SmartFundsPage /> },
      { path: "indices", element: <IndicesPage /> },
      { path: "replay", element: <ReplayPage /> },
      { path: "experiments", element: <ExperimentsPage /> },
      { path: "mission", element: <MissionPage /> },
      { path: "scenario", element: <ScenarioPage /> },
      { path: "glossary", element: <GlossaryPage /> },
      { path: "scans", element: <ScansPage /> },
      { path: "monitor", element: <MonitorPage /> },
      { path: "screener", element: <ScreenerPage /> },
      { path: "alerts", element: <AlertsPage /> },
      { path: "modules/preferences", element: <PreferencesPage /> },
      // 首次启动引导（R23）：不在导航注册表里，由 AppShell 守卫或偏好页入口进入。
      { path: "welcome", element: <WelcomePage /> },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
]);

export function App() {
  useTheme();
  return <RouterProvider router={router} />;
}

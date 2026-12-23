import {
  BellSimpleRinging,
  Binoculars,
  BookOpenText,
  Brain,
  Briefcase,
  CalendarDots,
  ChartLine,
  ChartLineUp,
  ClockCounterClockwise,
  Flask,
  FunnelSimple,
  GearSix,
  ListChecks,
  PresentationChart,
  Crosshair,
  Sparkle,
  type Icon,
} from "@phosphor-icons/react";

/**
 * 导航单一真源（R21 / design.md §2.9）。
 *
 * NavRail、TopBar、CommandPalette 三处一律从这里派生，禁止再维护重复清单。
 * 新增页面时只改本文件 + `src/App.tsx` 路由表。
 */
export type NavGroup = "research" | "decision" | "tools";

export interface NavRoute {
  /** 路由路径，必须与 `src/App.tsx` 的路由表一一对应。 */
  path: string;
  /** 导航项与顶栏标题使用的正式名称。 */
  label: string;
  /** 命令面板的一句话说明。 */
  description: string;
  /** 导航轨上的两字短标签。 */
  shortLabel: string;
  /** 顶栏分区 token（大写英文），沿用既有分区名。 */
  section: string;
  group: NavGroup;
  icon: Icon;
  /** 中英文检索别名（Cmd+K）。 */
  keywords: string[];
  /** 是否出现在一级导航轨上（偏好设置走页脚独立入口）。 */
  primary: boolean;
}

/** 一级导航分组的渲染顺序（研究 → 决策 → 工具）。 */
export const NAV_GROUP_ORDER: NavGroup[] = ["research", "decision", "tools"];

export const NAV_GROUP_LABELS: Record<NavGroup, string> = {
  research: "研究",
  decision: "决策",
  tools: "工具",
};

export const NAV_ROUTES: NavRoute[] = [
  // ---- 研究（research）----
  {
    path: "/",
    label: "研究工作台",
    description: "查看推荐排名、K 线和动态买点",
    shortLabel: "研究",
    section: "研究工作台",
    group: "research",
    icon: ChartLineUp,
    keywords: [
      "home",
      "dashboard",
      "workspace",
      "research",
      "首页",
      "工作台",
      "市场",
      "行情",
      "推荐",
      "排名",
      "信号",
    ],
    primary: true,
  },
  {
    path: "/watchlist",
    label: "我的观察列表",
    description: "管理观察列表、备注和标签",
    shortLabel: "自选",
    section: "自选监控",
    group: "research",
    icon: ListChecks,
    keywords: [
      "watchlist",
      "monitor",
      "list",
      "自选",
      "观察",
      "监控",
      "列表",
      "股票",
      "基金",
      "备注",
      "标签",
    ],
    primary: true,
  },
  {
    path: "/intelligence",
    label: "智能分析",
    description: "查看智能分析结论与共识会话",
    shortLabel: "智能",
    section: "智能分析",
    group: "research",
    icon: Brain,
    keywords: [
      "intelligence",
      "analysis",
      "ai",
      "consensus",
      "智能",
      "分析",
      "结论",
      "共识",
      "模型",
    ],
    primary: true,
  },
  {
    path: "/smart-stocks",
    label: "智能选股",
    description: "全市场粗筛短名单并做多模型共识精选",
    shortLabel: "选股",
    section: "智能筛选",
    group: "research",
    icon: Binoculars,
    keywords: [
      "smart-stocks",
      "screening",
      "screener",
      "discover",
      "universe",
      "智能选股",
      "选股",
      "筛选",
      "发现",
      "短名单",
      "共识",
    ],
    primary: true,
  },
  {
    path: "/smart-funds",
    label: "智能选基",
    description: "基金粗筛短名单并做多模型共识精选（净值口径 T+1）",
    shortLabel: "选基",
    section: "智能筛选",
    group: "research",
    icon: FunnelSimple,
    keywords: [
      "smart-funds",
      "fund",
      "funds",
      "screening",
      "screener",
      "discover",
      "智能选基",
      "选基",
      "基金",
      "筛选",
      "发现",
      "净值",
    ],
    primary: true,
  },
  {
    path: "/indices",
    label: "指数看板",
    description: "比较指数涨跌广度、趋势与波动率",
    shortLabel: "指数",
    section: "市场广度",
    group: "research",
    icon: ChartLineUp,
    keywords: [
      "indices",
      "index",
      "market breadth",
      "board",
      "指数",
      "看板",
      "广度",
      "涨跌",
      "沪深300",
      "上证",
      "恒生",
      "标普",
    ],
    primary: true,
  },
  {
    path: "/replay",
    label: "研究回放",
    description: "逐日回放研究信号与买点轨迹",
    shortLabel: "回放",
    section: "研究回放",
    group: "research",
    icon: ClockCounterClockwise,
    keywords: [
      "replay",
      "timeline",
      "history",
      "回放",
      "复盘",
      "时间轴",
      "历史",
      "轨迹",
    ],
    primary: true,
  },
  {
    path: "/experiments",
    label: "因子实验室",
    description: "对因子权重做变异与对比实验",
    shortLabel: "实验",
    section: "因子实验",
    group: "research",
    icon: Flask,
    keywords: [
      "experiments",
      "experiment",
      "factor",
      "lab",
      "因子",
      "实验",
      "实验室",
      "变异",
      "对比",
    ],
    primary: true,
  },

  // ---- 决策（decision）----
  {
    path: "/portfolio",
    label: "持仓研究",
    description: "复核成本、盈亏与退出风险",
    shortLabel: "持仓",
    section: "持仓研究",
    group: "decision",
    icon: Briefcase,
    keywords: [
      "portfolio",
      "position",
      "holding",
      "持仓",
      "仓位",
      "成本",
      "盈亏",
      "止损",
      "止盈",
      "风险",
    ],
    primary: true,
  },
  {
    path: "/backtest",
    label: "回测研究",
    description: "验证研究信号、退出边界和历史成本",
    shortLabel: "回测",
    section: "回测研究",
    group: "decision",
    icon: ChartLine,
    keywords: [
      "backtest",
      "strategy",
      "simulation",
      "回测",
      "策略",
      "模拟",
      "回撤",
      "收益",
    ],
    primary: true,
  },
  {
    path: "/mission",
    label: "研究任务包",
    description: "把研究流程拆成可执行的任务包",
    shortLabel: "任务",
    section: "研究任务",
    group: "decision",
    icon: Sparkle,
    keywords: [
      "mission",
      "task",
      "checklist",
      "任务",
      "任务包",
      "清单",
      "待办",
      "流程",
    ],
    primary: true,
  },
  {
    path: "/scenario",
    label: "情景剧场",
    description: "在假设情景下推演持仓压力",
    shortLabel: "剧场",
    section: "情景推演",
    group: "decision",
    icon: PresentationChart,
    keywords: [
      "scenario",
      "theater",
      "stress",
      "情景",
      "剧场",
      "压力",
      "推演",
      "假设",
    ],
    primary: true,
  },

  // ---- 工具（tools）----
  {
    path: "/screener",
    label: "选股筛选",
    description: "全市场 F10 条件筛选 A 股",
    shortLabel: "筛选",
    section: "智能筛选",
    group: "tools",
    icon: FunnelSimple,
    keywords: [
      "screener",
      "screening",
      "filter",
      "f10",
      "筛选",
      "选股",
      "条件",
      "过滤",
    ],
    primary: true,
  },
  {
    path: "/monitor",
    label: "主动监控",
    description: "查看买入候选信号、扫描记录与监控设置",
    shortLabel: "监控",
    section: "自动化",
    group: "tools",
    icon: Crosshair,
    primary: true,
    keywords: [
      "monitor",
      "monitoring",
      "proactive",
      "buy signal",
      "监控",
      "买入候选",
      "信号",
    ],
  },
  {
    path: "/scans",
    label: "自动扫描",
    description: "配置工作日扫描并查看运行历史",
    shortLabel: "扫描",
    section: "自动化",
    group: "tools",
    icon: CalendarDots,
    keywords: [
      "scans",
      "scan",
      "scheduler",
      "schedule",
      "扫描",
      "自动",
      "定时",
      "调度",
      "运行历史",
    ],
    primary: true,
  },
  {
    path: "/alerts",
    label: "提醒中心",
    description: "配置 Bark 提醒策略和本地发件箱",
    shortLabel: "提醒",
    section: "推送提醒",
    group: "tools",
    icon: BellSimpleRinging,
    keywords: [
      "alerts",
      "alert",
      "notification",
      "bark",
      "提醒",
      "通知",
      "手机推送",
      "发件箱",
      "推送",
    ],
    primary: true,
  },
  {
    path: "/glossary",
    label: "术语手册",
    description: "查询投资术语与指标解释",
    shortLabel: "手册",
    section: "术语参考",
    group: "tools",
    icon: BookOpenText,
    keywords: [
      "glossary",
      "reference",
      "docs",
      "术语",
      "手册",
      "词典",
      "解释",
      "名词",
    ],
    primary: true,
  },
  {
    path: "/modules/preferences",
    label: "偏好设置",
    description: "调整数据源、扫描、AI 与外观",
    shortLabel: "设置",
    section: "系统设置",
    group: "tools",
    icon: GearSix,
    keywords: [
      "preferences",
      "settings",
      "preference",
      "偏好",
      "设置",
      "主题",
      "外观",
      "密度",
      "边距",
      "缓存",
    ],
    primary: false,
  },
];

/** 未知路径（含 404）的顶栏回落值，保持 v1.0 的既有文案。 */
const FALLBACK_TITLE = { section: "研究工作台", title: "研究工具" } as const;

/**
 * 归一化路径：去掉查询串、哈希与末尾斜杠（根路径除外）。
 * 供顶栏标题、最近访问记录与检索排序共用，避免多处各写一份。
 */
export function normalizeNavPath(pathname: string): string {
  if (!pathname) return "";
  const withoutQuery = pathname.split("?")[0].split("#")[0];
  if (!withoutQuery.startsWith("/")) return withoutQuery;
  if (withoutQuery === "/") return "/";
  const trimmed = withoutQuery.replace(/\/+$/, "");
  return trimmed === "" ? "/" : trimmed;
}

export function findNavRoute(pathname: string): NavRoute | undefined {
  const normalized = normalizeNavPath(pathname);
  return NAV_ROUTES.find((route) => route.path === normalized);
}

/**
 * 顶栏分区 + 标题。每条注册路由都返回唯一的标题；未知路径回落到
 * v1.0 的「QUANTSIFT / 研究工具」。
 */
export function navTitleFor(pathname: string): { section: string; title: string } {
  const route = findNavRoute(pathname);
  if (!route) return { ...FALLBACK_TITLE };
  return { section: route.section, title: route.label };
}

/** 匹配层级：0 = 完全相等，1 = 前缀，2 = 子串。 */
const MATCH_EXACT = 0;
const MATCH_PREFIX = 1;
const MATCH_SUBSTRING = 2;
const NO_MATCH = 3;

function searchableTokens(route: NavRoute): string[] {
  const path = route.path;
  const pathWithoutSlash = path.replace(/^\//, "");
  return [
    route.label,
    route.shortLabel,
    path,
    pathWithoutSlash,
    ...route.keywords,
  ]
    .map((token) => token.trim().toLowerCase())
    .filter((token) => token.length > 0);
}

function matchRank(route: NavRoute, query: string): number {
  const tokens = searchableTokens(route);
  let rank = NO_MATCH;
  for (const token of tokens) {
    if (token === query) return MATCH_EXACT;
    if (token.startsWith(query)) rank = Math.min(rank, MATCH_PREFIX);
    else if (token.includes(query)) rank = Math.min(rank, MATCH_SUBSTRING);
  }
  return rank;
}

/**
 * 检索导航路由。
 *
 * 排序键（全序、确定性）：匹配层级（完全相等 → 前缀 → 子串）→
 * 最近使用（`recentPaths` 中越靠前越优先）→ 注册表顺序。
 * 空查询返回全部路由（同样按「最近使用 → 注册表顺序」排列）。
 */
export function searchNavRoutes(
  query: string,
  recentPaths: string[] = [],
): NavRoute[] {
  const recentRank = new Map<string, number>();
  recentPaths.forEach((path, index) => {
    const normalized = normalizeNavPath(path);
    if (!recentRank.has(normalized)) recentRank.set(normalized, index);
  });

  const normalizedQuery = query.trim().toLowerCase();
  const ranked: { route: NavRoute; rank: number; index: number }[] = [];

  NAV_ROUTES.forEach((route, index) => {
    const rank = normalizedQuery === "" ? MATCH_SUBSTRING : matchRank(route, normalizedQuery);
    if (rank === NO_MATCH) return;
    ranked.push({ route, rank, index });
  });

  ranked.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    const aRecent = recentRank.get(a.route.path) ?? Number.POSITIVE_INFINITY;
    const bRecent = recentRank.get(b.route.path) ?? Number.POSITIVE_INFINITY;
    if (aRecent !== bRecent) return aRecent - bRecent;
    return a.index - b.index;
  });

  return ranked.map((entry) => entry.route);
}

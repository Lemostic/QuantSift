import type { DataSourceId } from "@/data/provider-registry";

/**
 * 首次启动引导（R23 / design.md §2.10）的纯状态机。
 *
 * 本模块**没有任何 IO 与 React 依赖**（连 `provider-registry` 都只取类型，
 * 以免把 store / Tauri provider 拖进这个纯模块）：步骤推进、是否该弹向导、
 * 推荐哪个数据源都是确定性纯函数，便于单测；真正的网络请求
 * （`market_source_status`）、写自选、写扫描计划发生在页面组件与既有仓储里。
 *
 * 安全约束（Secrets Guard）：本模块与向导页面一律不读取 `aiProviders`，
 * 更不触碰 `apiKey`；向导只处理「数据源 / 自选 / 扫描」三件事。
 */

/** 引导步骤。顺序即推进方向，`done` 为终止态。 */
export type OnboardingStepId =
  | "source_check"
  | "pick_source"
  | "add_instruments"
  | "enable_scans"
  | "done";

/** 步骤顺序（UI 进度显示与本模块的推进都以此为准）。 */
export const ONBOARDING_STEPS: readonly OnboardingStepId[] = [
  "source_check",
  "pick_source",
  "add_instruments",
  "enable_scans",
  "done",
];

/** 界面态的引导进度：包含当前步骤。 */
export interface OnboardingProgress {
  step: OnboardingStepId;
  completedAt: string | null;
  skipped: boolean;
}

/**
 * 持久化到 `app-store` 的引导标记。刻意**不含 `step`**：步骤是界面态，
 * 中途关掉应用再打开时从第一步重新走一遍即可，不需要跨会话恢复半途状态。
 */
export interface OnboardingPersistedState {
  completedAt: string | null;
  skipped: boolean;
  /** 标记结构版本（与 app-store 的 persist version 解耦）。 */
  version: number;
}

/** `shouldShowOnboarding` 只关心完成/跳过标记，故接受结构子集。 */
export type OnboardingMarker = Pick<
  OnboardingProgress,
  "completedAt" | "skipped"
>;

/** 持久化标记的初始结构版本。 */
export const ONBOARDING_STATE_VERSION = 1;

/** 全新安装（无持久化文档）时的初始标记：`completedAt === null` ⇒ 弹向导。 */
export function initialOnboardingState(): OnboardingPersistedState {
  return {
    completedAt: null,
    skipped: false,
    version: ONBOARDING_STATE_VERSION,
  };
}

/** 当前步骤在 {@link ONBOARDING_STEPS} 中的下标（未知值按 0 处理）。 */
export function onboardingStepIndex(current: OnboardingStepId): number {
  const index = ONBOARDING_STEPS.indexOf(current);
  return index === -1 ? 0 : index;
}

/** 下一步；已在最后一步（`done`）时夹紧不再前进。 */
export function nextStep(current: OnboardingStepId): OnboardingStepId {
  const index = onboardingStepIndex(current);
  return ONBOARDING_STEPS[Math.min(index + 1, ONBOARDING_STEPS.length - 1)];
}

/** 上一步；已在第一步时夹紧不动（不返回 undefined，便于直接渲染）。 */
export function previousStep(current: OnboardingStepId): OnboardingStepId {
  const index = onboardingStepIndex(current);
  return ONBOARDING_STEPS[Math.max(index - 1, 0)];
}

/**
 * 是否应该强制展示向导：
 * - `completedAt === null` 且未跳过 ⇒ 展示（新装用户）；
 * - 缺记录（`null` / `undefined` 进度）⇒ **不**展示：迁移已把老用户标成
 *   已完成，读到未知状态时宁可不动用户，也不要突然弹出向导。
 */
export function shouldShowOnboarding(
  progress: OnboardingMarker | null | undefined,
): boolean {
  if (!progress) return false;
  return progress.completedAt === null && !progress.skipped;
}

/** 体检结果的最小形状（与 `src/data/source-check.ts` 的 `SourceCheck` 兼容）。 */
export interface SourceCheckLike {
  id: string;
  kind: string;
  ok: boolean;
  /** 体检详情，仅用于把失败原因展示给用户（可选）。 */
  detail?: string;
}

export interface SourceAvailability {
  /** 是否可一键选中该源。 */
  available: boolean;
  /** 不可用时的原因文案（直接来自体检 detail）。 */
  detail: string | null;
}

const KLINE_KIND = "kline";

/**
 * 实时源的推荐顺序（智能回退优先）。
 *
 * 刻意不在此处 import `LIVE_SOURCE_IDS` 的值：那会把
 * `provider-registry → app-store → …` 的运行时依赖图拖进纯状态机。
 * 一致性由 `state.test.ts` 的「顺序与 LIVE_SOURCE_IDS 完全一致」断言锁定。
 */
const LIVE_SOURCE_ORDER: readonly Exclude<DataSourceId, "recorded">[] = [
  "auto",
  "eastmoney",
  "sina",
  "tencent",
  "netease",
];

function klineChecks(checks: readonly SourceCheckLike[]): SourceCheckLike[] {
  return checks.filter((check) => check.kind === KLINE_KIND);
}

/**
 * 推荐一个数据源（向导第 ② 步的一键选源）。
 *
 * 判定顺序是确定性的：
 * 1. 只要还有任一 K 线源体检通过 → `"auto"`（智能回退，运行期自动挑可用源，
 *    这正是 `LIVE_SOURCE_META` 标注「推荐」的原因）；
 * 2. 否则按 {@link LIVE_SOURCE_ORDER} 顺序取第一个「有通过记录」的实时源；
 * 3. 全源不可用（含空数组）→ `"recorded"`，让用户用离线样本继续，不卡死流程。
 */
export function pickRecommendedSource(
  checks: readonly SourceCheckLike[],
): DataSourceId {
  const list = Array.isArray(checks) ? checks : [];
  if (klineChecks(list).some((check) => check.ok)) return "auto";

  for (const source of LIVE_SOURCE_ORDER) {
    if (source === "auto") continue;
    if (list.some((check) => check.id === source && check.ok)) return source;
  }
  return "recorded";
}

/**
 * 逐个实时源的可用性（向导第 ② 步用它禁用失败的源并给出原因）。
 *
 * - 有独立探针的源：全部探针通过才可用，否则给出失败探针的 detail；
 * - 无独立探针的源：按整体 K 线结论推断 —— 全部 K 线源都失败则视为不可用，
 *   否则保持可用（没有证据就不要拦用户）；
 * - `"auto"`：只要还有任一 K 线源可用就可用。
 */
export function evaluateSourceAvailability(
  checks: readonly SourceCheckLike[],
): Record<Exclude<DataSourceId, "recorded">, SourceAvailability> {
  const list = Array.isArray(checks) ? checks : [];
  const klines = klineChecks(list);
  const failingKline = klines.find((check) => !check.ok) ?? null;
  const allKlineDown = klines.length > 0 && klines.every((check) => !check.ok);
  const klineDownDetail = failingKline
    ? `全部 K 线源不可用：${failingKline.id}`
    : "全部 K 线源不可用";

  const result = {} as Record<
    Exclude<DataSourceId, "recorded">,
    SourceAvailability
  >;

  for (const source of LIVE_SOURCE_ORDER) {
    if (source === "auto") continue;
    result[source] = (() => {
      const matching = list.filter((check) => check.id === source);
      if (matching.length === 0) {
        return allKlineDown
          ? { available: false, detail: klineDownDetail }
          : { available: true, detail: null };
      }
      const failing = matching.find((check) => !check.ok);
      if (!failing) return { available: true, detail: null };
      return {
        available: false,
        detail: failing.detail?.trim() ? failing.detail : `${failing.id} 探针失败`,
      };
    })();
  }

  if (klines.length === 0) {
    result.auto = { available: true, detail: null };
  } else if (klines.some((check) => check.ok)) {
    result.auto = { available: true, detail: null };
  } else {
    result.auto = { available: false, detail: klineDownDetail };
  }

  return result;
}

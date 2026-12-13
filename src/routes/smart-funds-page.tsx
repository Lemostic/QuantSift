import { SmartScreenPage, type SmartScreenProfile } from "@/components/screen/smart-screen-page";
import { resolvePriceBasis } from "@/quant/trading-header";
import type { SelectionVerdict } from "@/screen/types";

/**
 * 智能选基（R27-4）：共享筛选骨架的基金侧薄页。
 *
 * 与选股的关键差异（任务 implement.md「关键差异」）：
 * - 场外基金（exchange=OTC）按净值口径研判，结果行与详情抽屉显式披露
 *   「净值口径 · T+1」与数据时点（复用 trading-header 的 NAV 口径文案约定）；
 * - 短名单富集的净值因子（区间收益/波动率/回撤/距前高）作为证据链进抽屉；
 * - ETF 行走 K 线口径，不做净值披露。
 * 研究口径：全部文案描述研究信号，不含交易指令。
 */

/** 场外基金的净值口径披露（T+1 + 数据日期），场内 ETF 无此披露。 */
function navBasisCaption(verdict: SelectionVerdict): string | null {
  if (verdict.instrument.exchange !== "OTC") return null;
  return resolvePriceBasis({
    priceBasis: "nav",
    asOfDate: verdict.session.asOfDate,
  }).caption;
}

function formatSignedPct(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(2)}%`;
}

function formatPct(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return `${value.toFixed(2)}%`;
}

/** 净值因子证据（R27-2）：区间收益 + 波动/回撤，全部为 T+1 净值口径。 */
function FundFactorsEvidence({ verdict }: { verdict: SelectionVerdict }) {
  const factors = verdict.fundFactors;
  if (!factors) return null;
  const entries: Array<{ label: string; value: string }> = [
    { label: "近 1 月收益", value: formatSignedPct(factors.return1m) },
    { label: "近 3 月收益", value: formatSignedPct(factors.return3m) },
    { label: "近 6 月收益", value: formatSignedPct(factors.return6m) },
    { label: "年化波动率", value: formatPct(factors.annualVolatilityPct) },
    { label: "最大回撤", value: formatSignedPct(factors.maxDrawdownPct) },
    { label: "距前高", value: formatSignedPct(factors.drawdownFromHighPct) },
  ];
  return (
    <div>
      <div
        className="text-caption font-semibold"
        title="由短名单研判拉取的净值/日线序列计算的确定性因子，仅作研究证据"
      >
        净值因子证据（T+1 口径）
      </div>
      <dl className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
        {entries.map((entry) => (
          <div key={entry.label} className="min-w-0">
            <dt className="text-caption text-foreground-subtle">{entry.label}</dt>
            <dd className="font-mono text-caption text-foreground">{entry.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const FUND_PROFILE: SmartScreenProfile = {
  kind: "fund",
  eyebrow: "AI / SMART FUND SCREENING",
  heading: "智能选基",
  tagline: "场外与 ETF 基金粗筛 · 多模型共识 · 净值口径 T+1 披露",
  boundarySummary: "货币型默认剔除 · 近 1/3/6 月收益打分 · 数据不足行剔除",
  boundaryHint:
    "粗筛边界为研究默认值（代码常量）：货币型剔除 → 数据完整性（区间收益字段）→ 打分排序，逐条计入排除明细",
  noModelBody:
    "智能选基把基金粗筛短名单逐只交给已启用的模型做共识研判。到偏好设置的「AI 分析模型」里启用至少一个模型（密钥只保存在本机），再回到这里发起筛选。",
  emptyReady: (rowCount) =>
    `基金快照已就绪（${rowCount} 行）。设置短名单上限后点击「开始筛选」，粗筛短名单会逐只交给启用模型做共识研判。`,
  emptyPending: "等待基金快照就绪后，点击「开始筛选」发起一次研究筛选。",
  rowBasisCaption: navBasisCaption,
  drawerBasisCaption: navBasisCaption,
  drawerEvidence: (verdict) => <FundFactorsEvidence verdict={verdict} />,
};

export function SmartFundsPage() {
  return <SmartScreenPage profile={FUND_PROFILE} />;
}

import type { AnalysisSession } from "@/ai/types";
import type { Quote } from "@/data/quotes";
import type { SignalLedgerSignal } from "@/signals/ledger";
import type { AdviceSignal } from "@/ai/types";
import type { Instrument, Recommendation } from "@/quant/types";
import {
  buildDailyBriefing,
  verdictFromRecommendation,
  verdictFromSession,
  type BriefingVerdict,
  type DailyBriefing,
} from "./briefing";
import type { PushTemplateSettings } from "./types";

export interface WindowBriefingInput {
  instrumentIds: string[];
  instruments: Instrument[];
  /** 多模型共识会话（无模型或缺标的时为空）。 */
  sessions: AnalysisSession[];
  /** 确定性因子结论（无模型时的回退来源）。 */
  recommendations: Recommendation[];
  quotes: Quote[];
  /** 上一轮结论（来自信号台账），用于提示「较上次变化」。 */
  previousSignals: Record<string, string>;
  /** 结论只来自量化因子（没有可用模型）。 */
  factorOnly: boolean;
  windowLabel?: string;
  dateLabel?: string;
  template?: PushTemplateSettings;
}

/** 台账信号 → 简报信号。 */
export function mapLedgerSignal(signal: SignalLedgerSignal): AdviceSignal {
  if (signal === "buy_watch") return "buy";
  if (signal === "avoid") return "sell";
  return "hold";
}

/**
 * 组装某个推送窗口的简报。
 *
 * 有共识会话的标的用多模型结论；没有会话的标的回退到量化因子结论，
 * 保证「监控了但模型没跑成功」的标的不会在摘要里消失。
 */
export function buildWindowBriefing(
  input: WindowBriefingInput,
): DailyBriefing {
  const sessionById = new Map(
    input.sessions.map((session) => [session.instrumentId, session]),
  );
  const instrumentById = new Map(
    input.instruments.map((instrument) => [instrument.id, instrument]),
  );
  const recommendationById = new Map(
    input.recommendations.map((item) => [item.instrument.id, item]),
  );

  const verdicts: BriefingVerdict[] = [];
  for (const instrumentId of input.instrumentIds) {
    const session = sessionById.get(instrumentId);
    if (session) {
      verdicts.push(
        verdictFromSession(
          session,
          instrumentById.get(instrumentId),
          input.quotes,
          input.previousSignals,
        ),
      );
      continue;
    }
    const recommendation = recommendationById.get(instrumentId);
    if (recommendation) {
      verdicts.push(
        verdictFromRecommendation(
          recommendation,
          input.quotes,
          input.previousSignals,
        ),
      );
    }
  }

  return buildDailyBriefing({
    verdicts,
    factorOnly: input.factorOnly,
    windowLabel: input.windowLabel,
    dateLabel: input.dateLabel,
    template: input.template,
  });
}

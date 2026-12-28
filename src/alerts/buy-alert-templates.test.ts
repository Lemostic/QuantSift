import { describe, expect, it } from "vitest";
import {
  buildBuyAlertMessage,
  buildDeepLink,
  type BuyAlertTemplateInput,
} from "./buy-alert-templates";

/**
 * 买入提醒消息模板的契约（R33）。
 *
 * 锁死：字段齐全、标题按信号分、风险警告不与买入提醒混用、深链指向对应标的。
 */

const INPUT: BuyAlertTemplateInput = {
  signal: "STRONG_BUY_CANDIDATE",
  instrumentId: "CN:012734",
  fundName: "易方达中证人工智能主题ETF联接C",
  fundCode: "012734",
  score: 83,
  trendLabel: "上升趋势",
  momentumLabel: "20 日 +6.2%",
  positionLabel: "20 日区间 42%",
  indexLabel: "沪深300：站上 MA20",
  risks: ["近期波动较高，建议缩小单笔仓位"],
  marketDate: "2026-03-27",
  provider: "eastmoney",
  referencePrice: 1.6769,
  suggestedAction: "可纳入买入研究清单（研究参考，非交易指令）",
};

describe("buildBuyAlertMessage", () => {
  it("includes every disclosed field in the body", () => {
    const message = buildBuyAlertMessage(INPUT);

    expect(message.body).toContain("易方达中证人工智能主题ETF联接C");
    expect(message.body).toContain("012734");
    expect(message.body).toContain("83 分");
    expect(message.body).toContain("强买入候选");
    expect(message.body).toContain("上升趋势");
    expect(message.body).toContain("20 日 +6.2%");
    expect(message.body).toContain("20 日区间 42%");
    expect(message.body).toContain("沪深300：站上 MA20");
    expect(message.body).toContain("近期波动较高");
    expect(message.body).toContain("2026-03-27");
    expect(message.body).toContain("eastmoney");
    expect(message.body).toContain("研究参考");
  });

  it("uses a dedicated title for a strong buy candidate", () => {
    expect(buildBuyAlertMessage(INPUT).title).toBe("QuantSift - 强买入候选提醒");
  });

  it("uses a different title for an ordinary buy candidate", () => {
    const message = buildBuyAlertMessage({ ...INPUT, signal: "BUY_CANDIDATE" });
    expect(message.title).toBe("QuantSift - 买入候选提醒");
    expect(message.title).not.toBe(
      buildBuyAlertMessage(INPUT).title,
    );
  });

  it("keeps the risk warning clearly apart from the buy alerts", () => {
    const warning = buildBuyAlertMessage({ ...INPUT, signal: "RISK_WARNING" });
    expect(warning.title).toBe("QuantSift - 风险警告");
    expect(warning.title).not.toContain("买入候选");
    expect(warning.sound).toBe("alarm");
    expect(warning.level).toBe("timeSensitive");
  });

  it("points the notification at the instrument's deep link", () => {
    const message = buildBuyAlertMessage(INPUT);
    expect(message.url).toBe("quantsift://fund/CN%3A012734");
    expect(buildDeepLink("CN:012734")).toBe("quantsift://fund/CN%3A012734");
  });

  it("falls back to a risk note when there is no risk", () => {
    const message = buildBuyAlertMessage({ ...INPUT, risks: [] });
    expect(message.body).toContain("历史信号不代表未来收益");
  });

  it("keeps at most three risks in the body", () => {
    const message = buildBuyAlertMessage({
      ...INPUT,
      risks: ["风险一", "风险二", "风险三", "风险四"],
    });
    expect(message.body).toContain("风险一");
    expect(message.body).not.toContain("风险四");
  });
});

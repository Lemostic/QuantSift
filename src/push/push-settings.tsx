import { useState } from "react";
import {
  Check,
  Info,
  PaperPlaneTilt,
  SlidersHorizontal,
} from "@phosphor-icons/react";
import { Link } from "react-router-dom";
import { useAppStore } from "@/store/app-store";
import {
  BarkConnectionFields,
  BarkSetupHelp,
} from "./bark-connection-fields";
import { PushTemplateSettingsPanel } from "./push-template-settings";
import { sendTestPush } from "./use-push-center";

function SectionHeading({
  icon,
  title,
  description,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="mb-3 flex items-start gap-2.5">
      <div className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-md border border-border/60 bg-background/55 text-primary">
        {icon}
      </div>
      <div>
        <h3 className="text-xs font-semibold">{title}</h3>
        <p className="mt-0.5 text-caption leading-4 text-foreground-subtle">
          {description}
        </p>
      </div>
    </div>
  );
}

/**
 * 每日推送（Bark）设置面板。
 *
 * 设备密钥只写进 zustand persist（浏览器 localStorage），不进仓库、
 * 不经 Rust 落盘；手动与自动推送共用模板和 Bark 连接。
 */
export function PushSettingsPanel() {
  const settings = useAppStore((s) => s.pushSettings);
  const setPushSettings = useAppStore((s) => s.setPushSettings);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const patch = (next: Partial<typeof settings>) => {
    setPushSettings({ ...settings, ...next });
    setNotice(null);
    setError(null);
  };

  const testPush = async () => {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      await sendTestPush();
      setNotice("测试推送已发送，请检查手机。");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <section>
        <SectionHeading
          icon={<PaperPlaneTilt className="h-3.5 w-3.5" />}
          title="Bark 连接"
          description="手机与自建 Bark Server 共用这一份配置；密钥只保存在本机。"
        />
        <BarkConnectionFields
          server={settings.server}
          deviceKey={settings.deviceKey}
          onServerChange={(server) => patch({ server })}
          onDeviceKeyChange={(deviceKey) => patch({ deviceKey })}
        />
        <div className="mt-2.5">
          <BarkSetupHelp />
        </div>
      </section>

      <section className="border-t border-border/60 pt-4">
        <SectionHeading
          icon={<SlidersHorizontal className="h-3.5 w-3.5" />}
          title="推送模板与预览"
          description="自由勾选要推送的指标；预览与手机收到的最终标题、正文完全一致。"
        />
        <PushTemplateSettingsPanel
          template={settings.template}
          onChange={(template) => patch({ template })}
        />
      </section>

      <section className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-4">
        <div className="flex items-start gap-2">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
          <p className="text-caption leading-4 text-foreground-muted">
            自动推送调度、开机自启和立即推送已移至提醒中心，统一查看发件箱与执行结果。
          </p>
        </div>
        <Link
          to="/alerts"
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border/60 bg-background px-3 text-caption font-medium transition-colors hover:border-primary/50 hover:text-primary"
        >
          <PaperPlaneTilt className="h-3.5 w-3.5" />
          前往提醒中心
        </Link>
      </section>

      <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-4">
        <button
          type="button"
          onClick={() => void testPush()}
          disabled={busy || settings.deviceKey.trim().length === 0}
          className="inline-flex items-center gap-1.5 rounded-md border border-border/60 bg-card/40 px-3 py-1.5 text-footnote font-medium text-foreground transition-colors hover:border-primary/50 disabled:opacity-50"
        >
          <PaperPlaneTilt className="h-3.5 w-3.5" />
          发送测试推送
        </button>
        {notice ? (
          <span className="inline-flex items-center gap-1 text-caption text-accent-emerald">
            <Check className="h-3.5 w-3.5" />
            {notice}
          </span>
        ) : null}
        {error ? (
          <span className="text-caption text-destructive">{error}</span>
        ) : null}
      </div>

      <div className="flex items-start gap-2 rounded-md border border-border/50 bg-muted/35 px-3 py-2.5">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-foreground-subtle" />
        <p className="text-caption leading-4 text-foreground-subtle">
          推送标的来自「我的观察列表」中开启「参与定时分析」的条目。Cron
          按 Asia/Shanghai 执行，应用退出期间错过的触发不会补发；未配置 AI
          模型时会明确标注为纯量化因子结论。
        </p>
      </div>
    </div>
  );
}

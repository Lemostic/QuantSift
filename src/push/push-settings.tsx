import { useEffect, useState } from "react";
import {
  Check,
  Eye,
  EyeSlash,
  PaperPlaneTilt,
} from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/store/app-store";
import { getAutostartStatus, setAutostartEnabled } from "./autostart";
import { PushWindowEditor } from "./push-window-editor";
import { sendTestPush } from "./use-push-center";
import {
  DEFAULT_BARK_SERVER,
  isValidBarkServer,
  type PushWindow,
} from "./types";

function newWindow(index: number): PushWindow {
  return {
    id: `window-${Date.now()}-${index}`,
    time: "15:30",
    label: `窗口 ${index + 1}`,
    weekdaysOnly: true,
  };
}

/**
 * 每日推送（Bark）设置面板。
 *
 * 设备密钥只写进 zustand persist（浏览器 localStorage），不进仓库、
 * 不经 Rust 落盘；这里读取的是本机状态。
 */
export function PushSettingsPanel() {
  const settings = useAppStore((s) => s.pushSettings);
  const setPushSettings = useAppStore((s) => s.setPushSettings);
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [autostart, setAutostart] = useState(false);

  useEffect(() => {
    void getAutostartStatus().then(setAutostart);
  }, []);

  const patch = (next: Partial<typeof settings>) => {
    setPushSettings({ ...settings, ...next });
    setNotice(null);
    setError(null);
  };

  const updateWindow = (id: string, next: Partial<PushWindow>) => {
    patch({
      windows: settings.windows.map((window) =>
        window.id === id ? { ...window, ...next } : window,
      ),
    });
  };

  const addWindow = () => {
    patch({
      windows: [...settings.windows, newWindow(settings.windows.length)],
    });
  };

  const removeWindow = (id: string) => {
    patch({ windows: settings.windows.filter((window) => window.id !== id) });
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

  const toggleAutostart = async (next: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await setAutostartEnabled(next);
      setAutostart(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const serverInvalid =
    settings.server.trim().length > 0 && !isValidBarkServer(settings.server);

  return (
    <div className="flex flex-col gap-3">
      <label className="flex items-center justify-between gap-4 border-y border-border/60 py-3">
        <span>
          <span className="block text-xs font-medium">启用每日推送</span>
          <span className="mt-0.5 block text-[10px] text-muted-foreground">
            到点自动生成多模型共识简报并推送到手机；关闭后不再自动推送。
          </span>
        </span>
        <input
          type="checkbox"
          checked={settings.enabled}
          onChange={(event) => patch({ enabled: event.target.checked })}
          className="h-4 w-4 shrink-0 accent-primary"
        />
      </label>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="text-[10px] text-foreground-subtle">Bark 服务器地址</span>
          <input
            value={settings.server}
            placeholder={DEFAULT_BARK_SERVER}
            onChange={(event) => patch({ server: event.target.value })}
            className={cn(
              "mt-1 w-full rounded-md border border-border/60 bg-background px-2 py-1.5 text-xs focus:border-primary/50 focus:outline-none",
              serverInvalid && "border-destructive/60",
            )}
          />
          {serverInvalid ? (
            <span className="mt-1 block text-[10px] text-destructive">
              服务器地址必须以 http:// 或 https:// 开头
            </span>
          ) : (
            <span className="mt-1 block text-[10px] text-foreground-subtle">
              官方服务器或自建地址均可
            </span>
          )}
        </label>

        <label className="block">
          <span className="text-[10px] text-foreground-subtle">设备密钥</span>
          <div className="mt-1 flex items-center gap-1.5">
            <input
              type={showKey ? "text" : "password"}
              value={settings.deviceKey}
              placeholder="Bark 设备密钥"
              onChange={(event) => patch({ deviceKey: event.target.value })}
              className="w-full rounded-md border border-border/60 bg-background px-2 py-1.5 font-mono text-xs focus:border-primary/50 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setShowKey((value) => !value)}
              title={showKey ? "隐藏密钥" : "显示密钥"}
              aria-label={showKey ? "隐藏密钥" : "显示密钥"}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-md border border-border/60 text-muted-foreground transition-colors hover:text-foreground"
            >
              {showKey ? (
                <EyeSlash className="h-3.5 w-3.5" />
              ) : (
                <Eye className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
          <span className="mt-1 block text-[10px] text-foreground-subtle">
            密钥只保存在本机，不会进入仓库或上传
          </span>
        </label>
      </div>

      <PushWindowEditor
        windows={settings.windows}
        onAdd={addWindow}
        onRemove={removeWindow}
        onUpdate={updateWindow}
      />

      <label className="flex items-center justify-between gap-4 border-t border-border/60 pt-3">
        <span>
          <span className="block text-xs font-medium">开机自启（托盘常驻）</span>
          <span className="mt-0.5 block text-[10px] text-muted-foreground">
            开机后自动启动并驻留托盘，到点才能按时推送；关闭窗口不会退出。
          </span>
        </span>
        <input
          type="checkbox"
          checked={autostart}
          disabled={busy}
          onChange={(event) => void toggleAutostart(event.target.checked)}
          className="h-4 w-4 shrink-0 accent-primary"
        />
      </label>

      <label className="flex items-center justify-between gap-4 border-t border-border/60 pt-3">
        <span>
          <span className="block text-xs font-medium">盘中优先使用实时价格</span>
          <span className="mt-0.5 block text-[10px] text-muted-foreground">
            关闭则一律使用日线收盘口径。
          </span>
        </span>
        <input
          type="checkbox"
          checked={settings.useLiveQuotes}
          onChange={(event) => patch({ useLiveQuotes: event.target.checked })}
          className="h-4 w-4 shrink-0 accent-primary"
        />
      </label>

      <fieldset className="border-t border-border/60 pt-3">
        <legend className="text-xs font-medium">模型共识刷新频率</legend>
        <div className="mt-2 flex flex-col gap-1.5">
          <label className="flex items-start gap-2 text-[11px] text-muted-foreground">
            <input
              type="radio"
              name="push-model-refresh"
              checked={settings.modelRefresh === "per-day"}
              onChange={() => patch({ modelRefresh: "per-day" })}
              className="mt-0.5 h-3.5 w-3.5 accent-primary"
            />
            <span>
              每个交易日一次（推荐）：多个推送时间共用同一份多模型共识，
              每个时间点刷新行情/净值，省调用成本。
            </span>
          </label>
          <label className="flex items-start gap-2 text-[11px] text-muted-foreground">
            <input
              type="radio"
              name="push-model-refresh"
              checked={settings.modelRefresh === "per-window"}
              onChange={() => patch({ modelRefresh: "per-window" })}
              className="mt-0.5 h-3.5 w-3.5 accent-primary"
            />
            <span>每个推送时间都重新调用模型：结论最新，但调用量成倍增加。</span>
          </label>
        </div>
      </fieldset>

      <div className="flex items-center gap-2 border-t border-border/60 pt-3">
        <button
          type="button"
          onClick={() => void testPush()}
          disabled={busy || settings.deviceKey.trim().length === 0}
          className="inline-flex items-center gap-1.5 rounded-md border border-border/60 bg-card/40 px-3 py-1.5 text-[12px] font-medium text-foreground transition-colors hover:border-primary/50 disabled:opacity-50"
        >
          <PaperPlaneTilt className="h-3.5 w-3.5" />
          发送测试推送
        </button>
        {notice ? (
          <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400">
            <Check className="h-3.5 w-3.5" />
            {notice}
          </span>
        ) : null}
        {error ? (
          <span className="text-[11px] text-destructive">{error}</span>
        ) : null}
      </div>

      <p className="text-[10px] leading-relaxed text-foreground-subtle">
        监控标的来自「我的观察列表」中开启「参与定时分析」的条目。错过时间不会补发；
        未配置可用 AI 模型时，推送会退化为纯量化因子结论并明确标注。
      </p>
    </div>
  );
}

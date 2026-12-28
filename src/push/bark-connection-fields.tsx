import { useState } from "react";
import { Eye, EyeSlash, Info } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { DEFAULT_BARK_SERVER, isValidBarkServer } from "./types";

export interface BarkConnectionFieldsProps {
  server: string;
  deviceKey: string;
  onServerChange: (value: string) => void;
  onDeviceKeyChange: (value: string) => void;
}

/**
 * Bark 连接配置。提醒中心和偏好设置共用这组字段，避免同一设备密钥
 * 在两处重复填写。密钥只写入本机 localStorage。
 */
export function BarkConnectionFields({
  server,
  deviceKey,
  onServerChange,
  onDeviceKeyChange,
}: BarkConnectionFieldsProps) {
  const [showKey, setShowKey] = useState(false);
  const serverInvalid = server.trim().length > 0 && !isValidBarkServer(server);

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block">
        <span className="text-caption text-foreground-subtle">
          Bark 服务器地址
        </span>
        <input
          aria-label="Bark 服务器地址"
          value={server}
          placeholder={DEFAULT_BARK_SERVER}
          onChange={(event) => onServerChange(event.target.value)}
          className={cn(
            "mt-1.5 h-9 w-full rounded-md border border-border/60 bg-background px-2.5 font-mono text-xs outline-none focus:border-primary/60 focus:ring-2 focus:ring-primary/15",
            serverInvalid && "border-destructive/60",
          )}
        />
        {serverInvalid ? (
          <span className="mt-1 block text-caption text-destructive">
            服务器地址必须以 http:// 或 https:// 开头
          </span>
        ) : (
          <span className="mt-1 block text-caption text-foreground-subtle">
            官方服务填 {DEFAULT_BARK_SERVER}
          </span>
        )}
      </label>

      <label className="block">
        <span className="text-caption text-foreground-subtle">设备密钥</span>
        <div className="mt-1.5 flex items-center gap-1.5">
          <input
            aria-label="设备密钥"
            type={showKey ? "text" : "password"}
            value={deviceKey}
            placeholder="Bark 设备密钥"
            autoComplete="off"
            onChange={(event) => onDeviceKeyChange(event.target.value)}
            className="h-9 w-full rounded-md border border-border/60 bg-background px-2.5 font-mono text-xs outline-none focus:border-primary/60 focus:ring-2 focus:ring-primary/15"
          />
          <button
            type="button"
            onClick={() => setShowKey((value) => !value)}
            title={showKey ? "隐藏密钥" : "显示密钥"}
            aria-label={showKey ? "隐藏密钥" : "显示密钥"}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-md border border-border/60 text-foreground-subtle transition-colors hover:text-foreground"
          >
            {showKey ? (
              <EyeSlash className="h-3.5 w-3.5" />
            ) : (
              <Eye className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
        <span className="mt-1 block text-caption text-foreground-subtle">
          从 Bark 推送地址的最后一段复制
        </span>
      </label>
    </div>
  );
}

/** 直接显示在配置区内的 Bark 新手说明，不依赖外部文档。 */
export function BarkSetupHelp() {
  return (
    <div className="border-l-2 border-primary/60 bg-primary/[0.035] px-3 py-3">
      <div className="flex items-center gap-1.5 text-caption font-semibold">
        <Info className="h-3.5 w-3.5 text-primary" weight="fill" />
        Bark 配置帮助
      </div>
      <ol className="mt-2 list-decimal space-y-1 pl-4 text-caption leading-4 text-foreground-muted">
        <li>在手机安装并打开 Bark，允许通知权限。</li>
        <li>
          Bark 首页会显示推送地址，例如{" "}
          <code className="font-mono text-foreground">
            https://api.day.app/AbCd1234
          </code>
          。
        </li>
        <li>
          服务器地址填前面的{" "}
          <code className="font-mono text-foreground">
            https://api.day.app
          </code>
          ，设备密钥填最后一段{" "}
          <code className="font-mono text-foreground">AbCd1234</code>。
        </li>
        <li>
          自建 Bark Server 时，服务器地址填你的服务根地址，不要带{" "}
          <code className="font-mono text-foreground">/push</code> 或设备密钥。
        </li>
      </ol>
      <p className="mt-2 text-caption leading-4 text-foreground-subtle">
        密钥只保存在本机 localStorage，不会上传到 AI 模型，也不会进入仓库。
      </p>
    </div>
  );
}

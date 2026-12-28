import { Link } from "react-router-dom";
import { Info } from "@phosphor-icons/react";
import { ModuleHeader } from "@/components/module/module-header";
import { useAppStore } from "@/store/app-store";
import { PAGE_CONTAINER_CLASS, paddingToStyle } from "@/lib/spacing";
import { cn } from "@/lib/utils";
import type { ModuleId } from "@/lib/registry";

interface ComingSoonPageProps {
  moduleId: ModuleId;
}

export function ComingSoonPage({ moduleId }: ComingSoonPageProps) {
  const contentPadding = useAppStore((s) => s.contentPadding);
  return (
    <div data-scroll-region="page" className={cn(PAGE_CONTAINER_CLASS, "gap-6 overflow-y-auto")} style={paddingToStyle(contentPadding)}>
      <ModuleHeader moduleId={moduleId} />

      {/* Not-yet-implemented notice */}
      <div className="flex items-start gap-2 rounded-md border border-dashed bg-muted/30 p-3 text-xs text-muted-foreground">
        <Info size={16} className="mt-0.5 shrink-0" />
        <div className="space-y-1">
          <div className="font-medium text-foreground/80">该模块尚未实现</div>
          <div>
            按迁移计划在后续阶段迁入。优先级参考
            <Link
              to="/"
              className="mx-1 text-primary underline-offset-2 hover:underline"
            >
              首页
            </Link>
            的状态徽章，或
            <code className="mx-1 rounded bg-background px-1 py-0.5 text-caption">
              AGENTS.md
            </code>
            里的模块清单。
          </div>
        </div>
      </div>
    </div>
  );
}

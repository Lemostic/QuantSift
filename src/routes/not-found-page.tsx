import { Link } from "react-router-dom";
import { House, MagnifyingGlass } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";

export function NotFoundPage() {
  return (
    <div
      data-scroll-region="page"
      className="surface-hero relative flex h-full flex-col items-center justify-center overflow-y-auto px-6 py-16 text-center"
    >
      {/* 点阵底纹：只作为背景结构，不参与布局与可读性。 */}
      <div
        aria-hidden
        className="surface-grid pointer-events-none absolute inset-0 opacity-25"
      />
      <div className="relative flex w-full max-w-sm flex-col items-center">
        <div className="font-mono text-caption font-semibold tracking-[0.18em] text-primary">
          SIGNAL LOST
        </div>
        <div className="numeric mt-3 text-5xl font-semibold leading-none text-foreground">
          404
        </div>
        <p className="mt-4 text-body font-semibold text-foreground">
          这个页面不存在
        </p>
        <p className="mt-1.5 text-caption leading-5 text-foreground-muted">
          链接可能已失效，或该模块已被移出当前版本。回到工作台继续研究，
          或用搜索直接跳转。
        </p>
        <div className="mt-6 flex items-center gap-2">
          <Button asChild className="gap-2">
            <Link to="/">
              <House size={15} />
              回到工作台
            </Link>
          </Button>
          <Button
            type="button"
            variant="outline"
            className="gap-2"
            onClick={() =>
              window.dispatchEvent(new Event("quantsift:open-command-palette"))
            }
          >
            <MagnifyingGlass size={15} />
            搜索
          </Button>
        </div>
        <div className="mt-8 flex items-center gap-2 font-mono text-caption text-foreground-subtle">
          <span className="h-1.5 w-1.5 rounded-full bg-primary/60" />
          QUANTSIFT · LOCAL RESEARCH
        </div>
      </div>
    </div>
  );
}

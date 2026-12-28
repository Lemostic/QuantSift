import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  Eraser,
  MagnifyingGlass,
  Moon,
  Sun,
  type Icon,
} from "@phosphor-icons/react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { searchNavRoutes, type NavRoute } from "@/nav/nav-registry";
import { useAppStore } from "@/store/app-store";

interface PaletteCommand {
  id: string;
  kind: "route" | "action";
  name: string;
  description: string;
  keywords: string[];
  icon: Icon;
  /** 路由命令：跳转目标；动作命令：执行函数。 */
  path?: string;
  run?: () => void;
}

function routeCommand(route: NavRoute): PaletteCommand {
  return {
    id: `route:${route.path}`,
    kind: "route",
    name: route.label,
    description: route.description,
    keywords: [route.path, route.shortLabel, ...route.keywords],
    icon: route.icon,
    path: route.path,
  };
}

function matchesAction(command: PaletteCommand, query: string) {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return true;
  return [command.name, command.description, ...command.keywords].some((value) =>
    value.toLowerCase().includes(normalized),
  );
}

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const recentRoutes = useAppStore((s) => s.recentRoutes);
  const trackRecentRoute = useAppStore((s) => s.trackRecentRoute);
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const beginnerMode = useAppStore((s) => s.beginnerMode);
  const setBeginnerMode = useAppStore((s) => s.setBeginnerMode);

  // 动作命令：只放应用里真实存在的操作（真实 store 动作），不虚构功能。
  // 目前没有「刷新行情」类全局事件，故不提供该命令。
  const actions = useMemo<PaletteCommand[]>(() => {
    const dark = theme === "dark";
    return [
      {
        id: "action:toggle-theme",
        kind: "action",
        name: dark ? "切换为浅色主题" : "切换为深色主题",
        description: "在浅色与深色界面之间切换",
        keywords: ["theme", "dark", "light", "主题", "外观", "深浅"],
        icon: dark ? Sun : Moon,
        run: () => setTheme(dark ? "light" : "dark"),
      },
      {
        id: "action:toggle-beginner",
        kind: "action",
        name: beginnerMode ? "关闭新手模式" : "开启新手模式",
        description: "简洁解释模式：只影响说明文案，不改变量化计算",
        keywords: ["beginner", "新手", "解释", "向导", "简单"],
        icon: MagnifyingGlass,
        run: () => setBeginnerMode(!beginnerMode),
      },
    ];
  }, [beginnerMode, setBeginnerMode, setTheme, theme]);

  const routeCommands = useMemo<PaletteCommand[]>(
    () => searchNavRoutes(query, recentRoutes).map(routeCommand),
    [query, recentRoutes],
  );
  const actionCommands = useMemo(
    () => actions.filter((action) => matchesAction(action, query)),
    [actions, query],
  );
  const results = useMemo(
    () => [...routeCommands, ...actionCommands],
    [actionCommands, routeCommands],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    const openPalette = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("quantsift:open-command-palette", openPalette);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("quantsift:open-command-palette", openPalette);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (active >= results.length) setActive(Math.max(0, results.length - 1));
  }, [active, results.length]);

  useEffect(() => {
    if (!open) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-command-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const commit = (index: number) => {
    const command = results[index];
    if (!command) return;
    setOpen(false);
    if (command.path) {
      trackRecentRoute(command.path);
      navigate(command.path);
      return;
    }
    command.run?.();
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        className="max-h-[80vh] max-w-[620px] overflow-hidden rounded-lg p-0"
        hideClose
      >
        <DialogTitle className="sr-only">工作区命令</DialogTitle>
        <div className="flex items-center gap-3 border-b border-border px-4 py-3">
          <MagnifyingGlass size={16} className="text-foreground-muted" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setActive((value) => Math.min(results.length - 1, value + 1));
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setActive((value) => Math.max(0, value - 1));
              } else if (event.key === "Enter") {
                event.preventDefault();
                commit(active);
              }
            }}
            placeholder="搜索页面或命令"
            aria-label="搜索页面或命令"
            className="flex-1 bg-transparent text-sm outline-none placeholder:text-foreground-subtle"
            autoComplete="off"
            spellCheck={false}
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="清空搜索"
              className="grid h-7 w-7 place-items-center text-foreground-subtle hover:bg-accent hover:text-foreground active:scale-[0.96]"
            >
              <Eraser size={14} />
            </button>
          )}
          <kbd className="rounded border border-border px-1.5 py-0.5 font-mono text-caption text-foreground-subtle">
            ESC
          </kbd>
        </div>

        <div ref={listRef} className="max-h-[420px] overflow-y-auto p-1.5">
          {results.length === 0 ? (
            <div className="grid min-h-40 place-items-center px-4 text-center">
              <div>
                <MagnifyingGlass size={22} className="mx-auto text-foreground-subtle" />
                <p className="mt-2 text-xs font-medium">没有匹配的工作区</p>
                <p className="mt-1 text-caption text-foreground-muted">
                  尝试搜索“持仓”“K线”或“提醒”
                </p>
              </div>
            </div>
          ) : (
            <AnimatePresence initial={false}>
              {results.map((command, index) => {
                const CommandIcon = command.icon;
                const selected = active === index;
                return (
                  <motion.button
                    key={command.id}
                    type="button"
                    data-command-index={index}
                    initial={{ opacity: 0, y: 3 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => commit(index)}
                    className="relative grid w-full grid-cols-[34px_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2.5 text-left outline-none"
                  >
                    {selected && (
                      <motion.span
                        layoutId="command-highlight"
                        className="absolute inset-0 rounded-md bg-primary/[0.075]"
                        transition={{ type: "spring", stiffness: 300, damping: 28 }}
                      />
                    )}
                    <span
                      className={cn(
                        "relative grid h-8 w-8 place-items-center rounded-md border",
                        selected
                          ? "border-primary/30 bg-primary/10 text-primary"
                          : "border-border bg-background text-foreground-muted",
                      )}
                    >
                      <CommandIcon size={16} />
                    </span>
                    <span className="relative min-w-0">
                      <span className="block truncate text-xs font-medium">{command.name}</span>
                      <span className="mt-0.5 block truncate text-caption text-foreground-muted">
                        {command.description}
                      </span>
                    </span>
                    <span className="relative font-mono text-caption text-foreground-subtle">
                      {command.path ?? "动作"}
                    </span>
                  </motion.button>
                );
              })}
            </AnimatePresence>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-t border-border bg-muted/25 px-4 py-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-caption text-foreground-subtle">
            <ShortcutHint keys={["⌘/Ctrl", "K"]} label="打开" />
            <ShortcutHint keys={["↑", "↓"]} label="选择" />
            <ShortcutHint keys={["Enter"]} label="运行" separator={false} />
            <ShortcutHint keys={["Esc"]} label="关闭" separator={false} />
          </div>
          <span className="font-mono text-caption text-foreground-subtle">
            {routeCommands.length} 个页面 · {actionCommands.length} 个动作
          </span>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ShortcutHint({
  keys,
  label,
  separator = true,
}: {
  keys: string[];
  label: string;
  separator?: boolean;
}) {
  return (
    <span className="flex items-center gap-1">
      {keys.map((key, index) => (
        <span key={key} className="flex items-center gap-1">
          {index > 0 && separator && (
            <span className="text-foreground-subtle/60">+</span>
          )}
          <kbd className="rounded border border-border bg-background-elevated px-1 py-0.5">
            {key}
          </kbd>
        </span>
      ))}
      <span className="ml-0.5">{label}</span>
    </span>
  );
}

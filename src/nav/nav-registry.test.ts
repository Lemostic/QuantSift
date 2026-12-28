import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { NAV_ROUTES, navTitleFor, normalizeNavPath, searchNavRoutes } from "./nav-registry";

/**
 * 注册表是导航的单一真源（R21）。这些断言锁定三件事：
 * 1. 注册表与 `src/App.tsx` 的真实路由表一致（防止两边漂移）；
 * 2. 每条路由的顶栏标题唯一且非空（修掉 6 条路由回落「研究工具」的缺陷）；
 * 3. 检索命中与排序确定（中文标签、英文别名、最近使用、注册表顺序）。
 */

/**
 * 有意**不**登记到导航注册表的路由。
 *
 * `App.tsx` 里的每条业务路由都必须出现在注册表里，否则本测试失败；但首次
 * 引导页（`/welcome`）只通过「新装用户守卫重定向」或偏好页的重新运行入口
 * 到达，既不属于导航轨，也不应出现在 Cmd+K 搜索结果里，因此在这里显式排除。
 * 这是一份白名单：新增业务路由时必须登记注册表，不能靠这里蒙混过关。
 */
const NON_NAV_ROUTE_PATHS: readonly string[] = ["/welcome"];

function appRoutePaths(): string[] {
  const source = readFileSync(
    fileURLToPath(new URL("../App.tsx", import.meta.url)),
    "utf8",
  );
  const body = source.slice(
    source.indexOf("createBrowserRouter"),
    source.indexOf("export function App"),
  );
  const paths = new Set<string>();
  if (body.match(/\{\s*index:\s*true/)) paths.add("/");
  for (const match of Array.from(body.matchAll(/\{\s*path:\s*"([^"]+)"/g))) {
    const raw = match[1];
    if (raw === "*") continue;
    const path = raw.startsWith("/") ? raw : `/${raw}`;
    if (NON_NAV_ROUTE_PATHS.includes(path)) continue;
    paths.add(path);
  }
  return Array.from(paths);
}

function firstEnglishKeyword(route: (typeof NAV_ROUTES)[number]): string {
  const keyword = route.keywords.find((value) => /^[a-z0-9]+$/i.test(value));
  if (!keyword) throw new Error(`路由 ${route.path} 缺少英文检索别名`);
  return keyword;
}

describe("navigation registry", () => {
  it("covers exactly the 18 routes declared in App.tsx with unique paths", () => {
    const registryPaths = NAV_ROUTES.map((route) => route.path);

    expect(NAV_ROUTES).toHaveLength(18);
    expect(new Set(registryPaths).size).toBe(18);
    expect([...registryPaths].sort()).toEqual(appRoutePaths().sort());
  });

  it("keeps the rail layout contract: 17 primary routes plus a footer entry", () => {
    const primary = NAV_ROUTES.filter((route) => route.primary);

    expect(primary).toHaveLength(17);
    expect(primary.map((route) => route.path)).not.toContain("/modules/preferences");
    expect(
      NAV_ROUTES.find((route) => route.path === "/modules/preferences")?.primary,
    ).toBe(false);
  });

  it("places 智能选股 in the research group right after 智能分析 (v1.2)", () => {
    const researchPaths = NAV_ROUTES.filter(
      (route) => route.group === "research",
    ).map((route) => route.path);

    expect(researchPaths).toEqual([
      "/",
      "/watchlist",
      "/intelligence",
      "/smart-stocks",
      "/smart-funds",
      "/indices",
      "/replay",
      "/experiments",
    ]);

    const route = NAV_ROUTES.find((item) => item.path === "/smart-stocks")!;
    expect(route.label).toBe("智能选股");
    expect(route.shortLabel).toBe("选股");
    for (const keyword of ["智能选股", "选股", "筛选", "发现"]) {
      expect(route.keywords).toContain(keyword);
    }
    expect(searchNavRoutes("智能选股")[0].path).toBe("/smart-stocks");
    expect(searchNavRoutes("筛选").map((match) => match.path)).toContain(
      "/smart-stocks",
    );
  });

  it("places 智能选基 in the research group right after 智能选股 (v1.2 R27-4)", () => {
    const route = NAV_ROUTES.find((item) => item.path === "/smart-funds")!;
    expect(route.group).toBe("research");
    expect(route.label).toBe("智能选基");
    expect(route.shortLabel).toBe("选基");
    for (const keyword of ["智能选基", "选基", "基金", "筛选", "发现"]) {
      expect(route.keywords).toContain(keyword);
    }
    expect(searchNavRoutes("智能选基")[0].path).toBe("/smart-funds");
    expect(searchNavRoutes("选基")[0].path).toBe("/smart-funds");
    expect(searchNavRoutes("筛选").map((match) => match.path)).toContain(
      "/smart-funds",
    );
    // 「选股」检索不被选基条目抢占首位（关键词互不吞并）。
    expect(searchNavRoutes("选股")[0].path).toBe("/smart-stocks");
  });

  it("produces a unique, non-empty top-bar title for every route", () => {
    const titles = NAV_ROUTES.map((route) => {
      const resolved = navTitleFor(route.path);
      expect(resolved.title.trim().length).toBeGreaterThan(0);
      expect(resolved.section.trim().length).toBeGreaterThan(0);
      expect(resolved.title).toBe(route.label);
      return resolved.title;
    });

    expect(new Set(titles).size).toBe(NAV_ROUTES.length);
    // 分区名不需要唯一，但必须是稳定的短标签。v1.5 起分区名改为中文
    // （顶栏眉标不再用全大写英文 token —— 那正是「2019 量化终端」
    // 观感的直接来源），因此这里校验「短且不含分隔符」。
    for (const route of NAV_ROUTES) {
      const section = navTitleFor(route.path).section;
      expect(section.length).toBeLessThanOrEqual(6);
      expect(section).not.toMatch(/[/\s·|/]/);
    }
  });

  it("resolves titles for normalized paths and falls back for unknown ones", () => {
    expect(navTitleFor("/watchlist/")).toEqual({
      section: "自选监控",
      title: "我的观察列表",
    });
    expect(navTitleFor("/modules/preferences?section=ai")).toEqual({
      section: "系统设置",
      title: "偏好设置",
    });
    expect(navTitleFor("/does-not-exist")).toEqual({
      section: "研究工作台",
      title: "研究工具",
    });
    expect(normalizeNavPath("/")).toBe("/");
    expect(normalizeNavPath("/scans////")).toBe("/scans");
  });

  it("finds every route by its Chinese label and by an English keyword", () => {
    for (const route of NAV_ROUTES) {
      const byLabel = searchNavRoutes(route.label);
      expect(byLabel.length).toBeGreaterThan(0);
      expect(byLabel[0].path).toBe(route.path);

      const byKeyword = searchNavRoutes(firstEnglishKeyword(route));
      expect(byKeyword.map((match) => match.path)).toContain(route.path);
    }
  });

  it("matches paths, short labels, keywords, case-insensitively", () => {
    expect(searchNavRoutes("/glossary")[0].path).toBe("/glossary");
    expect(searchNavRoutes("glossary")[0].path).toBe("/glossary");
    expect(searchNavRoutes("GLOSSARY")[0].path).toBe("/glossary");
    expect(searchNavRoutes("自选")[0].path).toBe("/watchlist");
    expect(searchNavRoutes("  watchlist  ")[0].path).toBe("/watchlist");
    expect(searchNavRoutes("毫无关联的词")).toEqual([]);
  });

  it("ranks recently used paths before registry order", () => {
    const all = searchNavRoutes("", ["/glossary", "/alerts"]);
    expect(all.map((route) => route.path).slice(0, 2)).toEqual([
      "/glossary",
      "/alerts",
    ]);
    expect(all.slice(2).map((route) => route.path)).toEqual(
      NAV_ROUTES.map((route) => route.path).filter(
        (path) => path !== "/glossary" && path !== "/alerts",
      ),
    );

    // 匹配层级优先：完全相等（「研究」是工作台的短标签）压过前缀匹配。
    // 同层级（前缀）内，最近使用压过注册表顺序。
    const ranked = searchNavRoutes("研究", ["/mission"]);
    expect(ranked.slice(0, 3).map((route) => route.path)).toEqual([
      "/",
      "/mission",
      "/replay",
    ]);
    expect(
      ranked
        .filter((route) => route.label.startsWith("研究") && route.path !== "/")
        .map((route) => route.path),
    ).toEqual(["/mission", "/replay"]);
  });

  it("returns a deterministic order for equal-relevance matches", () => {
    const first = searchNavRoutes("研究").map((route) => route.path);
    const second = searchNavRoutes("研究").map((route) => route.path);

    expect(first).toEqual(second);
    // 同层级按注册表顺序，前缀整体排在子串之前。
    expect(first).toEqual([
      "/",
      "/replay",
      "/mission",
      "/portfolio",
      "/backtest",
    ]);

    const recentA = searchNavRoutes("提醒", ["/alerts"]).map((route) => route.path);
    const recentB = searchNavRoutes("提醒", ["/alerts"]).map((route) => route.path);
    expect(recentA).toEqual(recentB);
    expect(recentA[0]).toBe("/alerts");
  });
});

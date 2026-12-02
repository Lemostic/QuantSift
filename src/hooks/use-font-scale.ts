import { useEffect } from "react";
import { applyFontScale, type FontScaleSettings } from "@/lib/font-scale";
import { useAppStore } from "@/store/app-store";

/**
 * 把持久化的字号设置同步到文档根节点。
 *
 * 只写 CSS 变量，不改组件树：字号缩放完全由 `index.css` 的 remap 规则
 * 完成，路由切换与懒加载页面都能继承同一套倍率。
 */
export function useFontScale(): FontScaleSettings {
  const fontScale = useAppStore((state) => state.fontScale);

  useEffect(() => {
    applyFontScale(fontScale);
  }, [fontScale]);

  return fontScale;
}

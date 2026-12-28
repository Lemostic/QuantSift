/**
 * 关键点浮窗的纯定位算法。
 *
 * 浮窗锚定在鼠标指针（或信号列表定位的落点）附近：优先放在右侧，
 * 放不下就翻到左侧；垂直方向同理。最终位置会被夹在图表容器内部，
 * 避免被右缘、底缘裁掉。
 */
export interface KeyPointPanelPositionInput {
  anchorX: number;
  anchorY: number;
  containerWidth: number;
  containerHeight: number;
  /** 期望宽度（实际宽度会被容器宽度限制）。 */
  panelWidth?: number;
  /** 当前浮窗高度（用于上下翻转与夹取）。 */
  panelHeight?: number;
  margin?: number;
  gap?: number;
}

export interface KeyPointPanelPosition {
  left: number;
  top: number;
  width: number;
  maxHeight: number;
  side: "right" | "left";
  vertical: "below" | "above";
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

export function computeKeyPointPanelPosition(
  input: KeyPointPanelPositionInput,
): KeyPointPanelPosition {
  const margin = input.margin ?? 8;
  const gap = input.gap ?? 14;
  const containerWidth = Math.max(0, input.containerWidth);
  const containerHeight = Math.max(0, input.containerHeight);
  const maxWidth = Math.max(0, containerWidth - margin * 2);
  const width = Math.min(input.panelWidth ?? 320, maxWidth);
  const maxHeight = Math.max(0, containerHeight - margin * 2);
  const panelHeight = Math.min(input.panelHeight ?? 360, maxHeight);
  const anchorX = clamp(input.anchorX, 0, containerWidth);
  const anchorY = clamp(input.anchorY, 0, containerHeight);

  let side: "right" | "left" = "right";
  let left = anchorX + gap;
  if (left + width > containerWidth - margin) {
    side = "left";
    left = anchorX - gap - width;
  }
  left = clamp(left, margin, containerWidth - width - margin);

  let vertical: "below" | "above" = "below";
  let top = anchorY + gap;
  if (top + panelHeight > containerHeight - margin) {
    vertical = "above";
    top = anchorY - gap - panelHeight;
  }
  top = clamp(top, margin, containerHeight - panelHeight - margin);

  return {
    left: Math.round(left),
    top: Math.round(top),
    width: Math.round(width),
    maxHeight: Math.round(maxHeight),
    side,
    vertical,
  };
}

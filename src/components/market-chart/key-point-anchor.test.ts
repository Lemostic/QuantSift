import { describe, expect, it } from "vitest";
import { computeKeyPointPanelPosition } from "./key-point-anchor";

const base = {
  anchorX: 200,
  anchorY: 160,
  containerWidth: 900,
  containerHeight: 720,
  panelWidth: 320,
  panelHeight: 360,
};

describe("computeKeyPointPanelPosition", () => {
  it("places the panel to the right and below when there is room", () => {
    const position = computeKeyPointPanelPosition(base);
    expect(position.side).toBe("right");
    expect(position.vertical).toBe("below");
    expect(position.left).toBe(214);
    expect(position.top).toBe(174);
  });

  it("flips to the left and above near the right-bottom corner", () => {
    const position = computeKeyPointPanelPosition({
      ...base,
      anchorX: 860,
      anchorY: 690,
    });
    expect(position.side).toBe("left");
    expect(position.vertical).toBe("above");
    expect(position.left).toBeLessThan(860);
    expect(position.left + position.width).toBeLessThanOrEqual(900 - 8);
    expect(position.top).toBeGreaterThanOrEqual(8);
    expect(position.top + 360).toBeLessThanOrEqual(720 - 8);
  });

  it("keeps the panel inside the container for every anchor", () => {
    for (const anchorX of [-50, 0, 100, 450, 850, 1000]) {
      for (const anchorY of [-50, 0, 120, 300, 500, 700]) {
        const position = computeKeyPointPanelPosition({
          ...base,
          anchorX,
          anchorY,
        });
        expect(position.left).toBeGreaterThanOrEqual(8);
        expect(position.left + position.width).toBeLessThanOrEqual(900 - 8);
        expect(position.top).toBeGreaterThanOrEqual(8);
        expect(position.top + 360).toBeLessThanOrEqual(720 - 8);
      }
    }
  });

  it("shrinks the width and height on a narrow container", () => {
    const position = computeKeyPointPanelPosition({
      anchorX: 180,
      anchorY: 200,
      containerWidth: 300,
      containerHeight: 240,
      panelWidth: 320,
      panelHeight: 360,
    });
    expect(position.width).toBe(284);
    expect(position.maxHeight).toBe(224);
    expect(position.left).toBe(8);
    expect(position.top).toBeGreaterThanOrEqual(8);
  });
});

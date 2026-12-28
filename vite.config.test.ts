import { describe, expect, it } from "vitest";
import { VITE_WATCH_IGNORED } from "./vite.config";

describe("Vite development watch scope", () => {
  it("ignores generated native and sidecar trees", () => {
    expect(VITE_WATCH_IGNORED).toEqual(
      expect.arrayContaining(["**/src-tauri/**", "**/sidecar/**"]),
    );
  });
});

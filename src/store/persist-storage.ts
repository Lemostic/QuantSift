import { createJSONStorage } from "zustand/middleware";

/**
 * 构造一个对「localStorage 不可用」有防护的 zustand persist storage。
 *
 * 背景：`createJSONStorage(getStorage)` 只有在 `getStorage()` **抛错**时才返回
 * `undefined`。而 persist 中间件在 storage 为 `undefined` 时会走官方降级路径
 * ——「只更新内存 + 打一条 warning」，这正是 `src/store/app-store.test.ts`
 * 里 mock `console.warn` 的预期行为。
 *
 * 但部分运行时里 `globalThis.localStorage` 是**已声明但值为 undefined** 的全局
 * （Node ≥ 24 未启用 `--localstorage-file` 时即是如此）。此时 getter 静默返回
 * `undefined` 而不抛错，zustand 会构造出一个 `setItem` 会调用
 * `undefined.setItem` 的 storage，于是 persist 的每次写入都抛
 * `TypeError: Cannot read properties of undefined (reading 'setItem')`。
 *
 * 这里显式抛错，让 persist 回到它设计好的降级行为：浏览器里 localStorage 一定
 * 存在，因此生产路径完全不受影响；测试与受限运行时则安全降级为内存状态。
 */
export function createSafeJsonStorage<T>(): ReturnType<typeof createJSONStorage<T>> {
  return createJSONStorage<T>(() => {
    const storage = globalThis.localStorage as Storage | undefined;
    if (!storage) {
      throw new Error("localStorage is unavailable in this runtime");
    }
    return storage;
  });
}

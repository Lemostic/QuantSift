/** 推送任务变化事件（窗口内广播，用于提醒中心等只读视图刷新）。 */
export const PUSH_CHANGED_EVENT = "quantsift:push-changed";

/** Rust 到点事件：窗口时间到达时广播，载荷是窗口 id。 */
export const PUSH_WINDOW_DUE_EVENT = "quantsift://push-window-due";

/** 托盘菜单「立即推送今日简报」事件。 */
export const PUSH_NOW_EVENT = "quantsift://push-now";

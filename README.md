# QuantSift

QuantSift 是一款本地优先的个人桌面量化研究助手。首个版本聚焦 A 股与公募基金的日频数据，通过透明的趋势、动量和波动风险因子，对观察标的进行排序并解释推荐原因。

> QuantSift 只提供研究线索，不构成投资建议，不承诺收益，也不会自动下单。

## 当前版本（1.3.5）

- Tauri 2 + React 19 + TypeScript 桌面应用
- 股票、基金统一标的与日线模型
- 可替换的 `MarketDataProvider` 数据边界
- 东方财富实时数据源（Rust 原生 HTTP），失败时自动回退离线样例
- 本地行情缓存：启动即渲染缓存、增量刷新最新行情、离线兜底
- MA5/MA20、20 日动量、年化波动率因子
- “买入观察 / 继续观察 / 暂不交易”三级研究信号
- 因子拆解、推荐理由、风险提示和数据时间
- 持仓成本、浮动盈亏、当日盈亏与退出风险复核
- 可解释智能研判：因子一致性、滚动稳定度、市场状态与关键价位
- 首页 K 线明确标注买卖点：趋势突破/回踩确认买点，趋势破位/动量转弱/高位回落卖点
- 专业级 K 线图：指标图例（MA5/MA20/BOLL/MACD/KDJ/RSI 当前值、颜色与线条一致）、十字光标 OHLC 读数、全屏弹窗垂直居中
- 智能分析工作台：多模型并行 AI 研判（DeepSeek/MiniMax/通义/Kimi/OpenAI 等一键预设）、研究简报随会话本地留存、随机因子（全球市场/国内市场/政策面等 tag 可勾选，支持 AI 评审增量更新因子目录）、共识买入/卖出/持有/观望信号
- 交易时段定时智能扫描（09:00–15:00 可配置间隔，标的可勾选参与），分析会话按 今日/本周/本月/全部 维度留存，同标的近期结论作为记忆参与后续分析
- 持仓研究 0.8 增量：选中持仓后展示日/周/月多周期趋势共振、ATR14 波动率、风险预算仓位上限与 2R 参考价；所有结果标注行情日期并明确为研究辅助
- 组合决策中心：集中度/暴露风险总览、市场回撤/波动放大/单标的跳空压力测试、本地 Markdown 研究快照（最近 20 份）
- 确定性回测：止损/止盈/时间退出边界、佣金印花税与滑点成本、权益与回撤曲线
- 本地命令面板，可快速跳转研究、监控、持仓、扫描和提醒工作区
- 1.0 研究证据回放：按交易日回放因子、关键点、扫描/AI 证据，查看 1/5/20 日后验结果并保存采纳/忽略/待复核卡片
- 1.0 个人因子实验室：无代码调整趋势/动量/波动权重，执行确定性实验并保存可比较版本；不会静默修改生产策略
- 投资术语手册：内置 52 条炒股/基金/指标/回测/智能分析专有名词，界面虚线下划线词语悬停即查、一键跳转手册，支持从网络手动更新词条
- 内置离线行情样例，开发和演示不依赖外部 API

1.1 实时化与可用性：

- 实时报价：东方财富 / 腾讯 / 新浪三源快照链，按标的失败隔离，场外基金标注 NAV 口径
- 交易日历：周末与已核实休市日判定、盘中时段（盘前/集合竞价/早盘/午休/午盘/已收）与下一交易日
- 价格口径披露：推荐结果标注 `close` / `intraday` / `nav`、盘中未收盘 bar 只在内存合成、不进缓存
- 信号台账与后验记分卡：按标的+交易日+信号记录，1/5/20 日命中率、平均收益与盈亏比（样本不足时明确标注）
- 今日行动收件箱：聚合可执行信号、持仓风险、过期数据、失败扫描、告警积压与待定结论
- 首次运行向导：源健康检查 → 选可用源 → 加标的 → 启用扫描
- 偏好页分区化：分区导航、设置检索与 `?section=` 深链

1.2 智能选股与选基：

- `/smart-stocks`：A 股全市场快照筛选，支持可配权重、上下界与候选上限
- `/smart-funds`：场外基金与 ETF 筛选，按 1/3/6 月收益、波动率、最大回撤与距高点打分
- F10 选股器：按 A 股全市场含 F10 摘要字段的条件筛选

1.3 托盘常驻与每日推送：

- 应用常驻系统托盘，关闭窗口只隐藏不退出；可配置 Windows 开机自启
- Bark 每日简报推送：自选基金按 cron 窗口生成多模型共识简报，推送到手机并给出买入/赎回参考结论
- 推送设置、推送记录与发件箱在偏好页与提醒中心可见，支持测试推送与失败重发

数据流：前端只依赖 `MarketDataProvider` 契约。生产模式通过 Tauri 命令
（`eastmoney_list_instruments` / `eastmoney_get_daily_bars`）调用内置的 Rust
数据服务（`src-tauri/src/market/`），直接读取东方财富公开接口拉取 A 股、ETF
与场外基金日线（股票/ETF 为前复权日 K，场外基金为净值），不依赖 Python 或
第三方密钥；网络失败时自动回退到内置离线样例，并在看板顶部显示数据源与
回退提示。所有抓取的日线会写入本地缓存（`src/cache/`）：研究台启动时先
展示缓存结果，再增量刷新最新行情；实时源不可用时缓存行情可离线查看，
偏好页可查看缓存统计并手动清空。

智能分析（`src/ai/`）：在“偏好设置”中配置一个或多个 OpenAI 兼容模型
（DeepSeek、MiniMax、通义、Kimi、OpenAI 等，一键预设，密钥仅保存在本机）。
智能分析页可手动触发，或在交易时段（默认 09:00–15:00，可配间隔）自动对
“参与智能分析”的标的执行扫描：每次分析并行调用所有启用模型 → 共识信号
（买入/卖出/持有/观望）→ 会话留存（含研究简报、因子种子、各模型结论），
并可按时间维度回看、作为同标的后续分析的记忆参考。模型调用经 Rust 命令
（`llm_chat_completion`）执行，密钥随调用传递、不落盘。研究简报使用本地
离线样本（`WebResearchProvider` 接缝保留，未来可扩展外部搜索源）。

## 开发

环境要求：Node.js 20+、pnpm 9+、Rust 工具链。macOS 需 Xcode Command Line
Tools；Windows 需 MSVC 工具链与 WebView2。

```powershell
pnpm install
pnpm test
pnpm lint
pnpm dev
```

启动 Tauri 开发模式：

```powershell
pnpm tauri dev
```

Rust 数据服务单元测试（使用录制响应，不依赖网络）：

```powershell
cd src-tauri
cargo test --lib
```

## Windows 打包

双击仓库根目录的 `build-windows.cmd`。脚本会依次执行依赖检查、测试、类型检查和 Tauri 打包，完成后自动打开安装包目录。

Windows Smart App Control 会阻止 Rust 构建生成的临时 EXE/DLL。脚本检测到该状态时会打开相应的 Windows 安全页面，并等待用户手动关闭；脚本不会修改安全注册表或关闭 Defender。

安装包内置简体中文与英文，安装向导自动跟随系统语言（中文系统显示简体中文）。

产物默认位于：

```text
src-tauri\target\release\bundle\
```

## macOS 打包

在 macOS 上运行 `./build-macos.sh` 构建**通用包（Universal Binary）**，同一安装包同时支持 Intel（x86_64）和 Apple Silicon（arm64）机型。

脚本会依次完成依赖安装、测试、类型检查，并通过 `rustup` 自动补装 `x86_64-apple-darwin` 与 `aarch64-apple-darwin` 两个 Rust 目标，然后以 `universal-apple-darwin` 目标构建 Tauri 应用。

环境要求：macOS + Xcode Command Line Tools、Node.js 20+、pnpm 9+、Rust（rustup）。

```bash
./build-macos.sh               # 完整构建（含测试与类型检查）
./build-macos.sh --skip-check  # 跳过 Rust 目标安装检查，仅构建
./build-macos.sh --help        # 查看用法
```

产物默认位于：

```text
src-tauri/target/universal-apple-darwin/release/bundle/
```

构建完成后可用 `lipo` 验证是否为通用二进制：

```bash
lipo -archs src-tauri/target/universal-apple-darwin/release/bundle/macos/QuantSift.app/Contents/MacOS/QuantSift
# 预期输出：x86_64 arm64
```

首次构建需要同时编译两个架构，耗时较长属正常现象。注意：Tauri 默认生成的 `.app` 为未签名（ad-hoc）构建，直接分发给其他 Mac 时需自行处理签名与公证。

## 主要目录

```text
src/quant/       领域类型与推荐引擎
src/ai/          智能分析：多模型研判、随机因子、网络研究、会话留存、盘中调度
src/cache/       本地行情缓存、增量刷新与新鲜度计算
src/data/        数据提供方契约、东方财富 provider、离线样例、回退注册表
src/alerts/      提醒中心：策略、候选构建、去重与发件箱
src/push/        Bark 推送：客户端、Cron 调度、模板与每日简报
src/scans/       自动扫描：交易日调度、运行历史
src/signals/     信号台账与后验记分卡
src/market-session/ 交易日历与盘中时段判定
src/screen/      全市场选股与选基
src/backtest/    确定性回测
src/routes/      桌面视图（含智能分析工作台）
src-tauri/       Tauri 2 后端与打包配置
  src/market/    Rust 原生东方财富数据服务（HTTP + 解析 + 命令）
  src/ai.rs      Rust AI 命令（LLM 对话、Tavily 搜索）
  src/push.rs    Rust Bark 推送与调度事件
  src/tray.rs    系统托盘常驻
  src/autostart.rs 开机自启
scripts/         Windows 构建脚本
build-macos.sh   macOS 通用包构建脚本
docs/            产品边界与后续实施说明
```

## License

MIT。桌面基础壳源自 Lemostic/velora，保留原项目许可声明。

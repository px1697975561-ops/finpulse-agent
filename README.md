# FinPulse（账单脉搏）V2.0 — AI 个人消费账单诊断与财务规划 Agent

> **在线体验（零配置免 Key 即开即用）**：[https://px1697975561-ops.github.io/finpulse-agent/](https://px1697975561-ops.github.io/finpulse-agent/)
> **完整产品需求文档（PRD）**：[docs/PRD.md](https://github.com/px1697975561-ops/finpulse-agent/blob/main/docs/PRD.md)

面向高校学生与职场新人的 **AI 个人消费账单诊断与财务规划 Agent**。采用现代 SaaS 四视图工作台与 **「确定性 Tool Calling + Human-in-the-Loop 人工纠偏 + 大模型语义归因 + 金融合规护栏 + 自动化 Eval 评测台」** 架构，纯前端本地优先运行，零配置开箱即用。

---

## V2.0 核心功能亮点（AI PM 视角）

1. **📊 财务诊断总览（Dashboard）**
   - 4 张带进度指示条的核心财务 KPI 卡 + 高清交互式消费结构环图（点击任意类目直接筛选明细）+ 50/30/20 现金流评估条。
   - **双模式消费节律图**：支持在「每日消费脉冲趋势」与「24 小时消费时段热力分布（高亮 22:00–04:00 深夜冲动红区）」之间一键切换。
2. **🤖 Agent 决策台 & 隐私脱敏透明度**
   - 完整可视化 4 个确定性工具执行流水线（`parse_bills` → `detect_anomalies` → `score_health` → `simulate_budget`），支持展开结构化 JSON 输出与单键重跑，实现 **0% 算术幻觉**。
   - 内置 **脱敏 LLM 上下文预览** 与 **前置金融合规护栏（Guardrail）**，支持零配置本地引擎与 BYOK（DeepSeek / 硅基流动 / OpenAI）真实大模型双模式切换。
3. **🎯 目标攒钱沙盘 & 五维能力雷达图**
   - 设定真实攒钱目标（如「寒假旅行 ¥2,500」「换新 iPad ¥4,000」「3 个月应急备用金 ¥6,000」或自定义金额），拖动预算削减滑块实时联动更新 **五维财务能力双层对比雷达图** 与 **12 个月复利储蓄预测曲线**（自动标出目标达标月份）。
4. **🔄 Human-in-the-Loop 人工分类纠偏闭环**
   - 在「账单明细」弹窗中，支持用户手动修正任意单笔交易的 AI 归类，修改后立即触发 4 个确定性 Tool 全量重算并刷新所有看板指标。
5. **🧪 内置 AI PM 离线自动化评测台（Offline Eval Suite）**
   - 内置 12 项实时可运行自动化测试用例，覆盖 **算术零幻觉校验、15 样本中文商户分类准确率、金融合规红线攻击拦截（零误杀）、脏数据容错与隐私脱敏校验**，一键跑出真实评测分。

---

## 项目结构

```text
finpulse-agent/
├── index.html          # 现代 SaaS 四视图交互工作台
├── styles.css          # 清爽现代浅色金融风设计系统（零外部 CDN 依赖）
├── js/
│   ├── presets.js      # 3 套真实预设账单场景数据集
│   ├── agent-tools.js  # 4 个确定性 Agent 工具 + 人工纠偏聚合 + 五维雷达与复利沙盘引擎
│   ├── charts.js       # 5 套纯本地交互式 SVG 图表（环图/趋势/24h热力/雷达/12月储蓄预测）
│   ├── advisor.js      # 合规 Guardrail、脱敏上下文、本地与 BYOK 真实大模型顾问
│   ├── eval-suite.js   # 11 项自动化离线质量评测套件（Eval Suite）
│   └── app.js          # 四视图路由、Agent 编排器与 UI 状态控制器
├── docs/
│   └── PRD.md          # 产品需求文档
└── README.md
```

---

## 本地运行与 GitHub Pages 部署

纯静态前端应用，**无需安装依赖或构建打包**：
- **本地预览**：直接用浏览器打开 `index.html`，或在目录运行 `python -m http.server 8765` 后访问 `http://127.0.0.1:8765`。
- **GitHub Pages**：推送至 GitHub 公开仓库 `main` 分支，在 `Settings -> Pages` 选择 `main` / `/ (root)` 保存即可上线。

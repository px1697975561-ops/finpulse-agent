# FinPulse（账单脉搏）— AI 个人消费账单诊断与财务规划 Agent

> 一个面向高校学生与职场新人的 **AI 个人消费账单诊断与财务规划 Agent**。采用 **「确定性 Tool Calling + 大模型语义归因 + 金融合规风控护栏」** 混合架构，纯前端本地优先运行，支持零配置一键体验及 BYOK 接入真实大模型。

---

## 核心产品亮点（PM 视角）

1. **Tool Calling 消除算术幻觉（0% 算错账）**
   - 账单解析（`parse_bills`）、异常检测（`detect_anomalies`）、50/30/20 财务健康度评分（`score_health`）与预算削减模拟（`simulate_budget`）全部由确定性代码工具执行，右侧 AI 顾问严格引用工具精确结果，杜绝通用大模型算错账的痛点。
   - 页面左侧完整展示 4 步 Agent 执行链路，支持一键展开查看每个工具的结构化 JSON 输出。
2. **隐私优先 + 金融合规风控护栏（Guardrail）**
   - 账单明文 100% 在用户浏览器本地解析与渲染，无后端落库；启用 BYOK 真实模型模式时，系统自动脱敏上下文（仅发送聚合分类统计，不传原始商户明细）。
   - 对话前置金融合规护栏，拦截荐股、收益承诺、虚拟币杠杆与网贷套现等越界咨询（界面内置「🛡️ 测试合规拦截」一键体验按钮）。
3. **零门槛体验 + 互动预算模拟器**
   - 内置 3 套真实账单场景（「研一生活费诊断」「实习打工人账单」「冲刺攒钱计划」），同时也支持粘贴自由文本或上传微信/支付宝导出的 CSV 账单。
   - 拖动预算削减滑块，实时联动测算「预计月可多攒」「年化可攒」与「健康分提升」，并支持一键导出 Markdown 诊断报告。

---

## 系统架构

```mermaid
flowchart LR
    Input["用户输入 (CSV/文本/一键预设)"] --> Orchestrator["Agent Workflow Orchestrator"]
    Orchestrator --> T1["Tool 1: parse_bills"]
    T1 --> T2["Tool 2: detect_anomalies"]
    T2 --> T3["Tool 3: score_health"]
    T3 --> T4["Tool 4: simulate_budget"]
    T4 --> Dashboard["交互式可视化看板 + 预算模拟器"]
    T4 --> Context["脱敏聚合上下文"]
    UserQ["用户追问"] --> Guardrail{"金融合规护栏 (Guardrail)"}
    Guardrail -- "命中红线" --> SafeReply["安全拒答 + 稳健引导"]
    Guardrail -- "合规咨询" --> LLM["AI 财务顾问 (本地引擎 / BYOK API)"]
    Context --> LLM
```

---

## 项目结构

```text
finpulse-agent/
├── index.html          # 单屏三栏交互工作台
├── styles.css          # 清爽现代浅色金融风样式系统（零外部 CDN 依赖）
├── js/
│   ├── presets.js      # 3 套真实预设账单场景数据集
│   ├── agent-tools.js  # 4 个确定性 Agent 工具实现（解析/异常/评分/模拟）
│   ├── charts.js       # 纯本地交互式 SVG 环形图与趋势脉冲图
│   ├── advisor.js      # 合规 Guardrail、脱敏上下文、本地与 BYOK 大模型引擎
│   └── app.js          # Agent 编排器与 UI 状态控制器
├── docs/
│   └── PRD.md          # 完整 V1.0 产品需求文档（痛点/架构/MVP/兜底/评测指标）
└── README.md
```

---

## 本地运行与 GitHub Pages 部署

本项目为纯静态前端应用，**无需安装依赖或构建打包**：

- **本地预览**：直接用浏览器打开 `index.html`，或在项目根目录运行 `python -m http.server 8080` 后访问 `http://localhost:8080`。
- **GitHub Pages 发布**：将代码推送到 GitHub 公开仓库的 `main` 分支，在仓库 `Settings -> Pages -> Source` 选择 `Deploy from a branch`（`main` / `/ (root)`）保存即可上线。

---

## 产品文档

完整产品需求文档请查看：[docs/PRD.md](./docs/PRD.md)

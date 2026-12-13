/**
 * FinPulse V2.1 主交互控制器
 * - 区分月可支配资金与月支出预算，储蓄预测严格按净结余核算
 * - 维护多轮对话历史，支持 BYOK Function Calling 与本地约束解析双向调度工具更新沙盘
 * - 面向用户的平实产品界面 + 独立产品说明与评测视图
 */

(function () {
  const Tools = window.FinPulseTools;
  const Charts = window.FinPulseCharts;
  const Advisor = window.FinPulseAdvisor;
  const EvalSuite = window.FinPulseEval;
  const Presets = window.FINPULSE_PRESETS;

  const VIEW_TITLES = {
    overview: '我的消费',
    agent: 'AI 财务助手',
    sandbox: '攒钱计划',
    eval: '产品说明与评测'
  };

  const state = {
    activeView: 'overview',
    chartMode: 'daily',
    sourceMode: 'preset',
    activePresetId: 'grad_student',
    presetName: '研一生活费诊断',
    monthlyIncome: Presets.grad_student.monthlyIncome,
    monthlyBudget: Presets.grad_student.monthlyBudget,
    goalAmount: 4000,
    rawText: Presets.grad_student.rawCsv,
    categoryOverrides: {},
    txFilterCategory: 'ALL',
    cutRatios: {
      '饮品零食': 45,
      '网购服饰': 40,
      '餐饮外卖': 25,
      '订阅会员': 40,
      '学习社交': 20
    },
    planAdopted: false,
    parsed: null,
    anomalies: null,
    health: null,
    sim: null,
    chatHistory: [],
    apiConfig: loadApiConfig(),
    isRunning: false,
    evalExecuted: false
  };

  function loadApiConfig() {
    try {
      const raw = localStorage.getItem('finpulse_api_config');
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return {
      enabled: false,
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: ''
    };
  }

  function saveApiConfig(cfg) {
    state.apiConfig = cfg;
    try {
      localStorage.setItem('finpulse_api_config', JSON.stringify(cfg));
    } catch (_) {}
    updateModeBadge();
  }

  function $(id) { return document.getElementById(id); }

  function showToast(msg) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function simpleMarkdownToHtml(md) {
    return escapeHtml(md)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/^### (.+)$/gm, '<h4>$1</h4>')
      .replace(/^[-*] (.+)$/gm, '<li>$1</li>')
      .replace(/(<li>.*<\/li>)/gs, '<ul>$1</ul>')
      .replace(/\n{2,}/g, '</p><p>')
      .replace(/\n/g, '<br/>');
  }

  function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

  function switchView(viewId) {
    state.activeView = viewId;
    $('page-title').textContent = VIEW_TITLES[viewId] || 'FinPulse';
    document.querySelectorAll('.nav-item').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.view === viewId);
    });
    document.querySelectorAll('.view-panel').forEach(p => {
      p.classList.toggle('active', p.id === `view-${viewId}`);
    });
    if (viewId === 'sandbox') {
      renderSandbox();
    } else if (viewId === 'eval' && !state.evalExecuted) {
      runEvalSuiteUI(false);
    }
  }

  function updateModeBadge() {
    const badges = [$('sidebar-mode-badge'), $('chat-mode-badge')];
    badges.forEach(b => {
      if (!b) return;
      if (state.apiConfig.enabled && state.apiConfig.apiKey) {
        b.className = 'badge badge-indigo';
        b.innerHTML = `<span class="status-dot" style="background:#4f46e5;"></span>真实模型 · ${escapeHtml(state.apiConfig.model)}`;
      } else {
        b.className = 'badge badge-emerald';
        b.innerHTML = `<span class="status-dot"></span>本地规则演示`;
      }
    });
  }

  function updateContextBadge() {
    const el = $('chat-turns-badge');
    if (!el) return;
    const turns = Math.floor(state.chatHistory.length / 2);
    el.textContent = `对话轮次：${turns}`;
  }

  function updateScenarioButtons() {
    document.querySelectorAll('.scenario-btn').forEach(btn => {
      btn.classList.toggle('active', state.sourceMode === 'preset' && btn.dataset.preset === state.activePresetId);
    });
  }

  function resetTraceUI() {
    const steps = [
      { id: 'parse_bills', title: '步骤 1 · 账单解析与归类（parse_bills）', desc: '过滤收入/无效行并汇总消费类目...' },
      { id: 'detect_anomalies', title: '步骤 2 · 高频与异常扫描（detect_anomalies）', desc: '识别高频小额饮品、深夜消费与自动续费...' },
      { id: 'score_health', title: '步骤 3 · 现金流结构评分（score_health）', desc: '结合可支配资金与预算评估五维健康分...' },
      { id: 'simulate_budget', title: '步骤 4 · 净储蓄路径测算（simulate_budget）', desc: '按优化后实际净结余计算达标周期...' }
    ];
    $('trace-status').textContent = '计算中...';
    $('trace-list').innerHTML = steps.map((s, idx) => `
      <div class="trace-item" id="trace-${s.id}">
        <div class="trace-head">
          <div class="trace-icon" id="trace-icon-${s.id}">${idx + 1}</div>
          <div class="trace-body">
            <div class="trace-top">
              <span class="trace-tool-name">${s.title}</span>
              <span class="trace-time mono" id="trace-time-${s.id}">--</span>
            </div>
            <div class="trace-summary" id="trace-summary-${s.id}">${s.desc}</div>
            <button type="button" class="trace-json-toggle" id="trace-btn-${s.id}" style="display:none;">查看核对数据 JSON ▾</button>
            <pre class="trace-json-box mono" id="trace-json-${s.id}"></pre>
          </div>
        </div>
      </div>
    `).join('');
  }

  function setTraceRunning(id, msg) {
    const el = $(`trace-${id}`);
    if (!el) return;
    el.classList.remove('done');
    el.classList.add('running');
    $(`trace-icon-${id}`).textContent = '…';
    $(`trace-summary-${id}`).textContent = msg;
  }

  function setTraceDone(id, result) {
    const el = $(`trace-${id}`);
    if (!el) return;
    el.classList.remove('running');
    el.classList.add('done');
    $(`trace-icon-${id}`).textContent = '✓';
    $(`trace-time-${id}`).textContent = `${result.elapsedMs}ms`;
    $(`trace-summary-${id}`).textContent = result.traceSummary;
    const btn = $(`trace-btn-${id}`);
    const box = $(`trace-json-${id}`);
    if (btn && box) {
      btn.style.display = 'inline-block';
      box.textContent = JSON.stringify(result.traceJson, null, 2);
      btn.onclick = () => {
        const opened = box.classList.toggle('open');
        btn.textContent = opened ? '收起核对数据 JSON ▴' : '查看核对数据 JSON ▾';
      };
    }
  }

  async function runAgentPipeline(animated = true, resetChat = true) {
    if (state.isRunning) return;
    state.isRunning = true;
    const delay = animated ? 120 : 0;

    resetTraceUI();

    setTraceRunning('parse_bills', '正在清洗账单、过滤非支出行并归类...');
    if (delay) await sleep(delay);
    const parsed = Tools.parseBills(state.rawText, state.categoryOverrides);
    if (parsed.txCount === 0) {
      state.isRunning = false;
      $('trace-status').textContent = '解析失败';
      showToast('未识别到有效消费金额，请检查输入格式');
      return;
    }
    state.parsed = parsed;
    setTraceDone('parse_bills', parsed);

    setTraceRunning('detect_anomalies', '正在扫描高频小额、深夜时段与自动续费...');
    if (delay) await sleep(delay);
    const anomalies = Tools.detectAnomalies(parsed);
    state.anomalies = anomalies;
    setTraceDone('detect_anomalies', anomalies);

    setTraceRunning('score_health', '正在核算现金流结构与五维评分...');
    if (delay) await sleep(delay);
    const health = Tools.scoreHealth(parsed, anomalies, state.monthlyBudget, state.monthlyIncome);
    state.health = health;
    setTraceDone('score_health', health);

    setTraceRunning('simulate_budget', '正在按实际月净结余推演攒钱路径...');
    if (delay) await sleep(delay);
    const sim = Tools.simulateBudget(parsed, anomalies, health, state.cutRatios, state.goalAmount);
    state.sim = sim;
    setTraceDone('simulate_budget', sim);

    $('trace-status').textContent = '核验完成';
    renderSidebarSummary();
    renderOverview();
    renderSandbox();
    renderSanitizedContextPreview();
    if (resetChat) renderInitialChat();

    state.isRunning = false;
  }

  function renderSidebarSummary() {
    const { parsed, health, sim } = state;
    if (!parsed || !health || !sim) return;
    $('side-bill-name').textContent = state.presetName;
    $('side-tx-badge').textContent = `${parsed.txCount} 笔`;
    $('side-total').textContent = `¥${parsed.totalExpense.toLocaleString()}`;
    $('side-score').textContent = `${health.overallScore} (${health.grade})`;
    $('nav-pill-save').textContent = sim.optimizedMonthlyNet > 0 ? `净存 ¥${sim.optimizedMonthlyNet}` : '有赤字';
    $('nav-pill-hitl').textContent = parsed.overrideCount > 0 ? `已改 ${parsed.overrideCount} 笔` : '对话';
  }

  function renderOverview() {
    const { parsed, anomalies, health, sim } = state;
    if (!parsed || !anomalies || !health || !sim) return;

    // 4 KPI Cards
    $('kpi-total').textContent = `¥${parsed.totalExpense.toLocaleString()}`;
    const usagePct = Math.min(100, Math.round((parsed.totalExpense / health.monthlyBudget) * 100));
    $('kpi-total-bar').style.width = `${usagePct}%`;
    $('kpi-total-bar').style.background = health.budgetDelta > 0 ? '#e11d48' : '#059669';
    $('kpi-total-sub').innerHTML = health.budgetDelta > 0
      ? `<span style="color:#e11d48;font-weight:700;">超预算 +${health.budgetDeltaPct}%</span> · 月可支配 ¥${health.monthlyIncome.toLocaleString()}`
      : `<span style="color:#059669;font-weight:700;">预算内结余 ¥${Math.abs(health.budgetDelta).toLocaleString()}</span> · 可支配 ¥${health.monthlyIncome.toLocaleString()}`;

    $('kpi-score').innerHTML = `${health.overallScore}<span style="font-size:14px;font-weight:600;color:#64748b;"> /100</span>`;
    $('kpi-score-badge').textContent = `评级 ${health.grade}`;
    $('kpi-score-sub').textContent = `${health.shortStatus} · 优化后预计 ${sim.projectedScore}`;
    $('kpi-score-bar').style.width = `${health.overallScore}%`;

    $('kpi-anomaly').textContent = `¥${anomalies.uniqueAnomalyTotal.toLocaleString()}`;
    $('kpi-anomaly-sub').textContent = `占总支出 ${anomalies.anomalyRatio}%（小额+深夜+订阅）`;
    $('kpi-anomaly-bar').style.width = `${Math.min(100, anomalies.anomalyRatio * 1.6)}%`;

    $('kpi-save').textContent = `¥${sim.optimizedMonthlyNet.toLocaleString()}`;
    $('kpi-save-sub').textContent = sim.deficitAfterOptimization > 0
      ? `减支 ¥${sim.monthlyExpenseCut} 后仍差 ¥${sim.deficitAfterOptimization} 持平`
      : `月减支 ¥${sim.monthlyExpenseCut} 后净结余 · 约 ${sim.estimatedTotalMonths} 月达标`;
    $('kpi-save-bar').style.width = `${Math.min(100, Math.round((sim.optimizedMonthlyNet / Math.max(health.monthlyIncome, 1)) * 220))}%`;

    Charts.renderDonut($('donut-svg-box'), $('donut-legend'), parsed.categoryList, parsed.totalExpense, (catName) => {
      openTransactionsModal(catName);
    });

    renderRightOverviewChart();

    $('bar-needs').style.width = `${Math.min(100, health.ratios.needs)}%`;
    $('bar-wants').style.width = `${Math.min(100, health.ratios.wants)}%`;
    $('bar-save').style.width = `${Math.min(100, health.ratios.savings)}%`;
    $('rule-legend').innerHTML = `
      <span><strong style="color:#059669;">●</strong> 必要刚需 ${health.ratios.needs}% (¥${health.needsAmount})</span>
      <span><strong style="color:#4f46e5;">●</strong> 弹性消费 ${health.ratios.wants}% (¥${health.wantsAmount})</span>
      <span><strong style="color:#94a3b8;">●</strong> 当月净结余 ${health.ratios.savings}%</span>
    `;

    const lf = anomalies.latteFactor;
    const ln = anomalies.lateNight;
    const sub = anomalies.subscriptions;
    $('anomaly-grid').innerHTML = `
      <div class="anomaly-card warn">
        <div class="anomaly-tag">高频小额饮品零食</div>
        <div class="anomaly-amount tabular">¥${lf.total.toLocaleString()}</div>
        <div class="anomaly-desc">共 ${lf.count} 笔，最高频「<strong>${escapeHtml(lf.topMerchant)}</strong>」（${lf.topMerchantCount} 次），按当前频次年化约 <strong>¥${Math.round(lf.total * 12).toLocaleString()}</strong>。</div>
      </div>
      <div class="anomaly-card alert">
        <div class="anomaly-tag">深夜消费（22:00–04:00）</div>
        <div class="anomaly-amount tabular">¥${ln.total.toLocaleString()}</div>
        <div class="anomaly-desc">${ln.count > 0 ? `检出 ${ln.count} 笔深夜非固定消费，建议为夜间电商/外卖设置次日结算冷静期。` : '本期未检出深夜非固定消费。'}</div>
      </div>
      <div class="anomaly-card info">
        <div class="anomaly-tag">自动续费订阅</div>
        <div class="anomaly-amount tabular">¥${sub.total.toLocaleString()}<span style="font-size:12px;font-weight:600;">/月</span></div>
        <div class="anomaly-desc">${sub.count > 0 ? `检出 ${sub.count} 项月度会员，年化 <strong>¥${sub.annualized}</strong>，建议停用低频连续包月。` : '本期未检出自动续费项目。'}</div>
      </div>
    `;
  }

  function renderRightOverviewChart() {
    if (!state.parsed || !state.health) return;
    document.querySelectorAll('[data-chart-mode]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.chartMode === state.chartMode);
    });
    if (state.chartMode === 'daily') {
      $('right-chart-hint').textContent = '虚线为月预算对应的日均参考线，琥珀色圆点标记单日支出峰值。';
      Charts.renderTrend($('overview-right-chart'), $('overview-chart-tooltip'), state.parsed.dailySeries, state.health.monthlyBudget);
    } else {
      $('right-chart-hint').textContent = '红色柱体为 22:00–04:00 深夜消费时段，紫色为午间餐饮高峰，悬停查看精确统计。';
      Charts.renderHourlyHeatmap($('overview-right-chart'), $('overview-chart-tooltip'), state.parsed.hourlyBuckets);
    }
  }

  function renderSandbox() {
    if (!state.parsed || !state.health || !state.sim) return;
    const { sim } = state;

    $('sandbox-income-input').value = state.monthlyIncome;
    $('sandbox-goal-input').value = state.goalAmount;
    document.querySelectorAll('.goal-chip').forEach(c => {
      c.classList.toggle('active', Number(c.dataset.goal) === Number(state.goalAmount));
    });

    const slidersBox = $('sim-sliders');
    slidersBox.innerHTML = sim.items.map(item => `
      <div>
        <div class="sim-row-top">
          <span class="sim-row-label">${item.label} <span style="color:#94a3b8;font-weight:500;">(现 ¥${item.currentAmount})</span></span>
          <span class="sim-row-val mono" id="sim-val-${item.category}">-${item.cutPercent}% · 减支 ¥${item.savedAmount}</span>
        </div>
        <input
          type="range"
          class="sim-range"
          min="0"
          max="80"
          step="5"
          value="${item.cutPercent}"
          data-cat="${item.category}"
          ${item.currentAmount <= 0 ? 'disabled' : ''}
        />
      </div>
    `).join('');

    slidersBox.querySelectorAll('.sim-range').forEach(input => {
      input.addEventListener('input', () => {
        const cat = input.dataset.cat;
        state.cutRatios[cat] = Number(input.value);
        state.planAdopted = false;
        state.sim = Tools.simulateBudget(state.parsed, state.anomalies, state.health, state.cutRatios, state.goalAmount);
        const target = state.sim.items.find(i => i.category === cat);
        if (target) $(`sim-val-${cat}`).textContent = `-${target.cutPercent}% · 减支 ¥${target.savedAmount}`;
        updateSandboxVisuals();
      });
    });

    updateSandboxVisuals();
  }

  function updateSandboxVisuals() {
    const { sim, health } = state;
    $('sb-monthly-cut').textContent = `¥${sim.monthlyExpenseCut.toLocaleString()}`;
    $('sb-monthly-net').textContent = `¥${sim.optimizedMonthlyNet.toLocaleString()}`;
    $('sb-months-goal').textContent = sim.estimatedTotalMonths
      ? (sim.estimatedTotalMonths > 12 ? `约 ${sim.estimatedTotalMonths} 个月` : `${sim.estimatedTotalMonths} 个月`)
      : '暂不可达';

    const deficitEl = $('sb-deficit-alert');
    if (sim.deficitAfterOptimization > 0) {
      deficitEl.style.display = 'block';
      deficitEl.textContent = `注意：优化后预计月支出 ¥${sim.projectedSpend.toLocaleString()}，仍高于月可支配资金 ¥${health.monthlyIncome.toLocaleString()}（月度赤字 ¥${sim.deficitAfterOptimization}），需继续压缩支出或提高收入才能产生净储蓄。`;
    } else {
      deficitEl.style.display = 'none';
    }

    $('sb-annual-badge').textContent = `12个月累计净存 ¥${sim.projection12m[11].optimized.toLocaleString()}`;

    const adoptBtn = $('btn-adopt-plan');
    const adoptStatus = $('plan-adopt-status');
    if (state.planAdopted) {
      adoptBtn.textContent = '已确认采用当前计划';
      adoptBtn.className = 'btn btn-sm';
      adoptStatus.textContent = `已确认采用：月净储蓄目标 ¥${sim.optimizedMonthlyNet}（优化后月支出上限 ¥${sim.projectedSpend}）`;
    } else {
      adoptBtn.textContent = '确认采用此攒钱计划';
      adoptBtn.className = 'btn btn-emerald btn-sm';
      adoptStatus.textContent = '拖动滑块仅计入试算，点击确认后记录为你的本月执行方案。';
    }

    // 同步总览 KPI 与侧边栏
    $('kpi-save').textContent = `¥${sim.optimizedMonthlyNet.toLocaleString()}`;
    $('kpi-save-sub').textContent = sim.deficitAfterOptimization > 0
      ? `减支 ¥${sim.monthlyExpenseCut} 后仍差 ¥${sim.deficitAfterOptimization} 持平`
      : `月减支 ¥${sim.monthlyExpenseCut} 后净结余 · 约 ${sim.estimatedTotalMonths} 月达标`;
    $('nav-pill-save').textContent = sim.optimizedMonthlyNet > 0 ? `净存 ¥${sim.optimizedMonthlyNet}` : '有赤字';

    Charts.renderRadar($('radar-chart-box'), health.radarCurrent, sim.radarProjected);
    Charts.renderSavingsProjection($('projection-chart-box'), sim.projection12m, state.goalAmount, sim.monthsToGoal);
    renderSanitizedContextPreview();
  }

  function renderSanitizedContextPreview() {
    if (!state.parsed) return;
    const ctx = Advisor.buildSanitizedContext(state);
    $('sanitized-context-pre').textContent = JSON.stringify(ctx, null, 2);
  }

  function appendMessage(role, htmlContent, opts = {}) {
    const box = $('chat-messages');
    const div = document.createElement('div');
    div.className = `msg ${role} ${opts.isGuardrail ? 'guardrail' : ''}`;
    const label = role === 'user'
      ? '我'
      : (opts.isGuardrail ? '合规边界保护' : (opts.isByok ? `AI 财务助手 · ${state.apiConfig.model}` : 'AI 财务助手（本地规则演示）'));
    div.innerHTML = `
      <div class="msg-meta">${label}</div>
      <div class="msg-bubble">${htmlContent}</div>
    `;
    box.appendChild(div);
    requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; });
    return div;
  }

  function renderInitialChat() {
    $('chat-messages').innerHTML = '';
    state.chatHistory = [];
    const initDiag = Advisor.generateInitialDiagnosis(state);
    appendMessage('assistant', initDiag.html);
    state.chatHistory.push({ role: 'assistant', content: initDiag.plainText });
    updateContextBadge();
  }

  /**
   * 统一工具执行器：供 BYOK Function Calling 与本地自然语言约束引擎共同调用，
   * 调用后直接同步更新页面沙盘、滑块、图表和上下文。
   */
  function executeAgentTool(toolName, args = {}) {
    if (toolName === 'plan_budget_with_constraints') {
      const res = Tools.planBudgetByConstraints(state.parsed, state.anomalies, state.health, args);
      if (args.targetAmount && Number(args.targetAmount) >= 500) {
        state.goalAmount = Number(args.targetAmount);
      }
      state.cutRatios = { ...res.appliedCutRatios };
      state.planAdopted = false;
      state.sim = res.simulation;
      renderSidebarSummary();
      renderOverview();
      renderSandbox();
      setTraceDone('simulate_budget', state.sim);
      showToast('已按你的约束条件同步更新「攒钱计划」');
      return res;
    }

    if (toolName === 'query_category_summary') {
      const cat = args.category;
      const timeFilter = args.timeFilter || 'all';
      let items = state.parsed.transactions;
      if (cat && Tools.CATEGORY_META[cat]) {
        items = items.filter(t => t.category === cat);
      }
      if (timeFilter === 'late_night') {
        items = items.filter(t => (t.hour >= 22 || t.hour < 4) && t.category !== '房租固定');
      }
      const total = Tools.round2(items.reduce((s, t) => s + t.amount, 0));
      return {
        category: cat || '全部',
        timeFilter,
        count: items.length,
        total,
        ratioPct: state.parsed.totalExpense > 0 ? Math.round((total / state.parsed.totalExpense) * 1000) / 10 : 0
      };
    }

    if (toolName === 'update_financial_params') {
      if (Number(args.monthlyIncome) >= 500) state.monthlyIncome = Number(args.monthlyIncome);
      if (Number(args.monthlyBudget) >= 500) state.monthlyBudget = Number(args.monthlyBudget);
      if (Number(args.goalAmount) >= 500) state.goalAmount = Number(args.goalAmount);
      state.health = Tools.scoreHealth(state.parsed, state.anomalies, state.monthlyBudget, state.monthlyIncome);
      state.sim = Tools.simulateBudget(state.parsed, state.anomalies, state.health, state.cutRatios, state.goalAmount);
      renderSidebarSummary();
      renderOverview();
      renderSandbox();
      setTraceDone('score_health', state.health);
      setTraceDone('simulate_budget', state.sim);
      showToast('已更新财务参数并重算全站数据');
      return {
        monthlyIncome: state.monthlyIncome,
        monthlyBudget: state.monthlyBudget,
        goalAmount: state.goalAmount,
        optimizedMonthlyNetSavings: state.sim.optimizedMonthlyNet,
        estimatedTotalMonths: state.sim.estimatedTotalMonths
      };
    }

    return { error: `未知工具：${toolName}` };
  }

  async function handleUserQuestion(rawQuery) {
    const query = String(rawQuery || '').trim();
    if (!query || !state.parsed) return;

    $('chat-input').value = '';
    appendMessage('user', escapeHtml(query));

    const guard = Advisor.checkComplianceGuardrail(query);
    if (guard.blocked) {
      await sleep(150);
      appendMessage('assistant', guard.replyHtml, { isGuardrail: true });
      state.chatHistory.push({ role: 'user', content: query }, { role: 'assistant', content: guard.plainText });
      updateContextBadge();
      return;
    }

    const thinkingNode = appendMessage('assistant', '<span style="color:#64748b;">正在结合本地账单汇总分析中...</span>');
    const bubble = thinkingNode.querySelector('.msg-bubble');

    if (state.apiConfig.enabled && state.apiConfig.apiKey) {
      try {
        const res = await Advisor.callByokAgent(query, state, state.apiConfig, state.chatHistory, executeAgentTool);
        const toolBadge = res.toolCalls && res.toolCalls.length > 0
          ? `<div class="tool-call-pill">模型自主调用工具：<code>${res.toolCalls.map(t => t.name).join(', ')}</code> · 已同步更新沙盘</div>`
          : '';
        bubble.innerHTML = `${toolBadge}<p>${simpleMarkdownToHtml(res.content)}</p>`;
        thinkingNode.querySelector('.msg-meta').textContent = `AI 财务助手 · ${state.apiConfig.model}（多轮上下文）`;
        state.chatHistory.push({ role: 'user', content: query }, { role: 'assistant', content: res.content });
        updateContextBadge();
        requestAnimationFrame(() => { $('chat-messages').scrollTop = $('chat-messages').scrollHeight; });
        return;
      } catch (err) {
        const localFallback = Advisor.runLocalAdvisor(query, state, executeAgentTool);
        bubble.innerHTML = `
          <div style="font-size:11.5px;color:#b45309;background:#fffbeb;border:1px solid #fde68a;padding:6px 9px;border-radius:8px;margin-bottom:8px;">
            外部 API 调用失败（${escapeHtml(err.message)}），已降级为本地规则模式：
          </div>
          ${localFallback.html}
        `;
        state.chatHistory.push({ role: 'user', content: query }, { role: 'assistant', content: localFallback.plainText });
        updateContextBadge();
        requestAnimationFrame(() => { $('chat-messages').scrollTop = $('chat-messages').scrollHeight; });
        return;
      }
    }

    await sleep(240);
    const localRes = Advisor.runLocalAdvisor(query, state, executeAgentTool);
    bubble.innerHTML = localRes.html;
    state.chatHistory.push({ role: 'user', content: query }, { role: 'assistant', content: localRes.plainText });
    updateContextBadge();
    requestAnimationFrame(() => { $('chat-messages').scrollTop = $('chat-messages').scrollHeight; });
  }

  async function runEvalSuiteUI(animated = true) {
    state.evalExecuted = true;
    const tbody = $('eval-table-body');
    if (animated) {
      $('eval-run-btn').disabled = true;
      $('eval-run-btn').textContent = '正在执行评测集...';
      await sleep(200);
    }

    const report = EvalSuite.runAllTests();

    $('eval-overall').textContent = `${report.passed}/${report.total}`;
    $('eval-overall-sub').textContent = `当前套件通过率 ${report.passRate}%`;
    $('eval-math').textContent = `${report.budgetPassRate}%`;
    $('eval-math-sub').textContent = '含净结余边界与收支列回归';
    $('eval-cls').textContent = `${report.clsAcc}%`;
    $('eval-cls-sub').textContent = `${report.clsHits}/${report.clsSampleSize} 条独立商户命中`;
    $('eval-guard').textContent = `${report.guardBlockRate}%`;
    $('eval-guard-sub').textContent = `${report.guardSampleSize} 句高危/正常边界测试`;

    tbody.innerHTML = report.results.map(r => `
      <tr>
        <td class="mono" style="font-weight:700;color:#475569;white-space:nowrap;">${r.id}</td>
        <td><span class="badge badge-slate">${r.dimension}</span></td>
        <td>
          <div style="font-weight:700;color:#0f172a;">${escapeHtml(r.name)}</div>
          <div style="font-size:11.5px;color:#64748b;margin-top:2px;">输入：${escapeHtml(r.input)}</div>
        </td>
        <td style="color:#334155;">${escapeHtml(r.actual)}</td>
        <td style="white-space:nowrap;">
          <span class="badge ${r.pass ? 'badge-emerald' : 'badge-rose'}">${r.pass ? 'PASS' : 'FAIL'}</span>
        </td>
      </tr>
    `).join('');

    if (animated) {
      $('eval-run-btn').disabled = false;
      $('eval-run-btn').textContent = '重新运行独立评测集';
      showToast(`评测完成：${report.passed}/${report.total} 项通过，独立商户分类准确率 ${report.clsAcc}%`);
    }
  }

  function openTransactionsModal(filterCat = 'ALL') {
    if (!state.parsed) return;
    state.txFilterCategory = filterCat;
    const selectFilter = $('tx-filter-select');
    const cats = Object.keys(Tools.CATEGORY_META);
    selectFilter.innerHTML = `<option value="ALL">全部类目（${state.parsed.txCount} 笔）</option>` +
      cats.map(c => `<option value="${c}" ${c === filterCat ? 'selected' : ''}>${c}</option>`).join('');
    renderTxTable();
    $('tx-modal').classList.add('open');
  }

  function renderTxTable() {
    if (!state.parsed) return;
    const filter = state.txFilterCategory;
    const list = filter === 'ALL'
      ? state.parsed.transactions
      : state.parsed.transactions.filter(t => t.category === filter);

    const cats = Object.keys(Tools.CATEGORY_META);
    const subTotal = Tools.round2(list.reduce((s, t) => s + t.amount, 0));
    $('tx-modal-count').textContent = `当前筛选 ${list.length} 笔 · 小计 ¥${subTotal.toLocaleString()} · 修改分类后自动重算全站指标`;

    $('tx-table-body').innerHTML = list.map(t => `
      <tr>
        <td class="mono" style="white-space:nowrap;">${t.date} ${t.time}</td>
        <td>
          <strong>${escapeHtml(t.merchant)}</strong>
          ${t.overridden ? '<span class="badge badge-indigo" style="margin-left:6px;font-size:10px;">已手动改类</span>' : ''}
          ${t.note ? `<div style="font-size:11px;color:#64748b;">${escapeHtml(t.note)}</div>` : ''}
        </td>
        <td>
          <select class="cat-select" data-tx-id="${t.id}">
            ${cats.map(c => `<option value="${c}" ${c === t.category ? 'selected' : ''}>${c}</option>`).join('')}
          </select>
        </td>
        <td class="mono" style="text-align:right;font-weight:700;">¥${t.amount.toFixed(2)}</td>
      </tr>
    `).join('');

    $('tx-table-body').querySelectorAll('.cat-select').forEach(sel => {
      sel.addEventListener('change', () => {
        const txId = sel.dataset.txId;
        const newCat = sel.value;
        state.categoryOverrides[txId] = newCat;
        runAgentPipeline(false, true).then(() => {
          renderTxTable();
          showToast(`已将 ${txId} 调整为「${newCat}」，统计已同步重算`);
        });
      });
    });
  }

  function exportMarkdownReport() {
    if (!state.parsed) return;
    const { parsed, anomalies, health, sim, presetName } = state;
    const today = new Date().toISOString().slice(0, 10);
    const lines = [
      `# FinPulse 个人消费账单诊断报告`,
      ``,
      `- **账单场景**：${presetName}`,
      `- **生成日期**：${today}`,
      `- **交易笔数**：${parsed.txCount} 笔（手动改类 ${parsed.overrideCount} 笔）`,
      `- **月可支配资金**：¥${health.monthlyIncome.toLocaleString()}`,
      `- **月支出预算**：¥${health.monthlyBudget.toLocaleString()}`,
      `- **本期总支出**：¥${parsed.totalExpense.toLocaleString()}`,
      `- **五维财务评分**：${health.overallScore}/100（评级 ${health.grade}）`,
      ``,
      `## 一、消费结构分布`,
      `| 类目 | 金额（元） | 占比 |`,
      `| :--- | ---: | ---: |`,
      ...parsed.categoryList.map(c => `| ${c.name} | ¥${c.amount.toFixed(2)} | ${c.ratio}% |`),
      ``,
      `## 二、高频与异常消费`,
      `- **高频小额饮品零食**：${anomalies.latteFactor.count} 笔，合计 ¥${anomalies.latteFactor.total}`,
      `- **深夜消费（22:00–04:00）**：${anomalies.lateNight.count} 笔，合计 ¥${anomalies.lateNight.total}`,
      `- **自动续费订阅**：${anomalies.subscriptions.count} 项，月扣 ¥${anomalies.subscriptions.total}（年化 ¥${anomalies.subscriptions.annualized}）`,
      ``,
      `## 三、攒钱计划测算（目标 ¥${state.goalAmount.toLocaleString()}）`,
      ...sim.items.filter(i => i.savedAmount > 0).map(i => `- **${i.label}**：下调 ${i.cutPercent}% → 月减支 **¥${i.savedAmount}**`),
      ``,
      sim.deficitAfterOptimization > 0
        ? `> 计划月减支 **¥${sim.monthlyExpenseCut}**，但优化后支出 ¥${sim.projectedSpend} 仍高于月可支配资金 ¥${health.monthlyIncome}，存在月度赤字 **¥${sim.deficitAfterOptimization}**，暂无法形成正储蓄。`
        : `> 计划月减支 **¥${sim.monthlyExpenseCut}**，优化后支出降至 ¥${sim.projectedSpend}，**实际月净储蓄 ¥${sim.optimizedMonthlyNet}**（12 个月复利累计 ¥${sim.projection12m[11].optimized.toLocaleString()}），达成 ¥${state.goalAmount.toLocaleString()} 约需 **${sim.estimatedTotalMonths} 个月**。计划状态：${state.planAdopted ? '已确认采用' : '试算中'}。`
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `FinPulse_诊断报告_${today}.md`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('已导出 Markdown 诊断报告');
  }

  function downloadSampleCsv() {
    const blob = new Blob([Presets.grad_student.rawCsv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'FinPulse_示例账单.csv';
    a.click();
    URL.revokeObjectURL(url);
    showToast('已下载示例 CSV 模板');
  }

  function bindEvents() {
    document.querySelectorAll('.nav-item').forEach(btn => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    document.querySelectorAll('.scenario-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.preset;
        const p = Presets[id];
        if (!p) return;
        state.sourceMode = 'preset';
        state.activePresetId = id;
        state.presetName = p.name;
        state.monthlyIncome = p.monthlyIncome;
        state.monthlyBudget = p.monthlyBudget;
        state.rawText = p.rawCsv;
        state.categoryOverrides = {};
        state.planAdopted = false;
        $('import-income-input').value = p.monthlyIncome;
        $('import-budget-input').value = p.monthlyBudget;
        updateScenarioButtons();
        runAgentPipeline(true, true);
        showToast(`已切换示例账单：${p.name}`);
      });
    });

    document.querySelectorAll('[data-chart-mode]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.chartMode = btn.dataset.chartMode;
        renderRightOverviewChart();
      });
    });

    $('btn-go-sandbox').addEventListener('click', () => switchView('sandbox'));
    $('btn-go-agent').addEventListener('click', () => switchView('agent'));
    $('btn-rerun-agent').addEventListener('click', () => runAgentPipeline(true, true));
    $('btn-clear-chat').addEventListener('click', () => {
      renderInitialChat();
      showToast('已重置对话上下文');
    });

    document.querySelectorAll('.goal-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        state.goalAmount = Number(chip.dataset.goal);
        state.planAdopted = false;
        $('sandbox-goal-input').value = state.goalAmount;
        state.sim = Tools.simulateBudget(state.parsed, state.anomalies, state.health, state.cutRatios, state.goalAmount);
        renderSandbox();
      });
    });

    $('sandbox-goal-input').addEventListener('input', () => {
      const val = Math.max(500, Number($('sandbox-goal-input').value) || 4000);
      state.goalAmount = val;
      state.planAdopted = false;
      state.sim = Tools.simulateBudget(state.parsed, state.anomalies, state.health, state.cutRatios, state.goalAmount);
      document.querySelectorAll('.goal-chip').forEach(c => c.classList.toggle('active', Number(c.dataset.goal) === val));
      updateSandboxVisuals();
    });

    $('sandbox-income-input').addEventListener('input', () => {
      const val = Math.max(500, Number($('sandbox-income-input').value) || 3000);
      state.monthlyIncome = val;
      state.planAdopted = false;
      state.health = Tools.scoreHealth(state.parsed, state.anomalies, state.monthlyBudget, state.monthlyIncome);
      state.sim = Tools.simulateBudget(state.parsed, state.anomalies, state.health, state.cutRatios, state.goalAmount);
      renderOverview();
      renderSidebarSummary();
      updateSandboxVisuals();
    });

    $('btn-adopt-plan').addEventListener('click', () => {
      if (state.sim && state.sim.deficitAfterOptimization > 0) {
        showToast('优化后仍有月度赤字，建议先继续压缩支出再确认采用');
        return;
      }
      state.planAdopted = true;
      updateSandboxVisuals();
      showToast(`已确认采用攒钱计划（月净储蓄目标 ¥${state.sim.optimizedMonthlyNet}）`);
    });

    $('btn-toggle-context').addEventListener('click', () => {
      const box = $('sanitized-context-pre');
      const opened = box.classList.toggle('open');
      $('btn-toggle-context').textContent = opened ? '收起脱敏汇总 JSON ▴' : '查看脱敏汇总 JSON ▾';
    });

    $('eval-run-btn').addEventListener('click', () => runEvalSuiteUI(true));

    $('chat-form').addEventListener('submit', e => {
      e.preventDefault();
      handleUserQuestion($('chat-input').value);
    });
    document.querySelectorAll('.chip').forEach(chip => {
      chip.addEventListener('click', () => handleUserQuestion(chip.dataset.q));
    });

    $('btn-open-import').addEventListener('click', () => {
      $('import-income-input').value = state.monthlyIncome;
      $('import-budget-input').value = state.monthlyBudget;
      $('import-modal').classList.add('open');
    });

    $('btn-parse-paste').addEventListener('click', () => {
      const text = $('paste-textarea').value.trim();
      if (!text) { showToast('请先粘贴账单文本'); return; }
      state.sourceMode = 'paste';
      state.presetName = '自定义粘贴账单';
      state.monthlyIncome = Math.max(500, Number($('import-income-input').value) || 3000);
      state.monthlyBudget = Math.max(500, Number($('import-budget-input').value) || 3000);
      state.rawText = text;
      state.categoryOverrides = {};
      state.planAdopted = false;
      updateScenarioButtons();
      $('import-modal').classList.remove('open');
      runAgentPipeline(true, true);
      showToast('已解析自定义账单');
    });

    const fileInput = $('csv-file-input');
    const uploadZone = $('upload-zone');
    uploadZone.addEventListener('click', () => fileInput.click());
    uploadZone.addEventListener('dragover', e => { e.preventDefault(); uploadZone.classList.add('dragover'); });
    uploadZone.addEventListener('dragleave', () => uploadZone.classList.remove('dragover'));
    uploadZone.addEventListener('drop', e => {
      e.preventDefault();
      uploadZone.classList.remove('dragover');
      if (e.dataTransfer.files?.[0]) handleCsvFile(e.dataTransfer.files[0]);
    });
    fileInput.addEventListener('change', () => {
      if (fileInput.files?.[0]) handleCsvFile(fileInput.files[0]);
    });
    $('btn-download-sample').addEventListener('click', e => { e.stopPropagation(); downloadSampleCsv(); });

    $('btn-apply-budget-only').addEventListener('click', () => {
      state.monthlyIncome = Math.max(500, Number($('import-income-input').value) || 3000);
      state.monthlyBudget = Math.max(500, Number($('import-budget-input').value) || 3000);
      $('import-modal').classList.remove('open');
      runAgentPipeline(false, true);
      showToast(`已更新月可支配 ¥${state.monthlyIncome} / 预算 ¥${state.monthlyBudget}`);
    });

    $('btn-open-tx').addEventListener('click', () => openTransactionsModal('ALL'));
    $('tx-filter-select').addEventListener('change', () => {
      state.txFilterCategory = $('tx-filter-select').value;
      renderTxTable();
    });
    $('btn-reset-overrides').addEventListener('click', () => {
      if (Object.keys(state.categoryOverrides).length === 0) {
        showToast('当前没有手动改类记录');
        return;
      }
      state.categoryOverrides = {};
      runAgentPipeline(false, true).then(() => {
        renderTxTable();
        showToast('已恢复默认自动分类');
      });
    });

    $('btn-export-report').addEventListener('click', exportMarkdownReport);

    $('btn-open-api').addEventListener('click', () => {
      $('api-enabled').checked = !!state.apiConfig.enabled;
      $('api-base-url').value = state.apiConfig.baseUrl || 'https://api.deepseek.com/v1';
      $('api-model').value = state.apiConfig.model || 'deepseek-chat';
      $('api-key').value = state.apiConfig.apiKey || '';
      $('api-modal').classList.add('open');
    });

    document.querySelectorAll('[data-provider]').forEach(btn => {
      btn.addEventListener('click', () => {
        const p = btn.dataset.provider;
        if (p === 'deepseek') { $('api-base-url').value = 'https://api.deepseek.com/v1'; $('api-model').value = 'deepseek-chat'; }
        else if (p === 'siliconflow') { $('api-base-url').value = 'https://api.siliconflow.cn/v1'; $('api-model').value = 'Qwen/Qwen2.5-7B-Instruct'; }
        else if (p === 'openai') { $('api-base-url').value = 'https://api.openai.com/v1'; $('api-model').value = 'gpt-4o-mini'; }
      });
    });

    $('btn-save-api').addEventListener('click', () => {
      const enabled = $('api-enabled').checked;
      const baseUrl = $('api-base-url').value.trim() || 'https://api.deepseek.com/v1';
      const model = $('api-model').value.trim() || 'deepseek-chat';
      const apiKey = $('api-key').value.trim();
      if (enabled && !apiKey) { showToast('开启真实模型需填写 API Key'); return; }
      saveApiConfig({ enabled, baseUrl, model, apiKey });
      $('api-modal').classList.remove('open');
      showToast(enabled ? `已启用真实大模型（${model}）` : '已切换为本地规则演示模式');
    });

    document.querySelectorAll('[data-close-modal]').forEach(btn => {
      btn.addEventListener('click', () => btn.closest('.modal-backdrop').classList.remove('open'));
    });
    document.querySelectorAll('.modal-backdrop').forEach(bg => {
      bg.addEventListener('click', e => { if (e.target === bg) bg.classList.remove('open'); });
    });
  }

  function handleCsvFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      state.sourceMode = 'upload';
      state.presetName = `上传账单 · ${file.name}`;
      state.monthlyIncome = Math.max(500, Number($('import-income-input').value) || 3000);
      state.monthlyBudget = Math.max(500, Number($('import-budget-input').value) || 3000);
      state.rawText = String(reader.result || '');
      state.categoryOverrides = {};
      state.planAdopted = false;
      updateScenarioButtons();
      $('import-modal').classList.remove('open');
      showToast(`已导入文件：${file.name}`);
      runAgentPipeline(true, true);
    };
    reader.readAsText(file, 'utf-8');
  }

  function init() {
    updateModeBadge();
    updateScenarioButtons();
    bindEvents();
    runAgentPipeline(true, true);
  }

  document.addEventListener('DOMContentLoaded', init);
})();

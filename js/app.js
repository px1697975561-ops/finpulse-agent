/**
 * FinPulse V2.0 Pro 主交互控制器
 * 支持 4 大专业视图、Human-in-the-Loop 人工分类纠偏、双模式图表、目标攒钱沙盘与自动化 Eval 评测台
 */

(function () {
  const Tools = window.FinPulseTools;
  const Charts = window.FinPulseCharts;
  const Advisor = window.FinPulseAdvisor;
  const EvalSuite = window.FinPulseEval;
  const Presets = window.FINPULSE_PRESETS;

  const VIEW_TITLES = {
    overview: '财务诊断总览',
    agent: 'Agent 决策台 & AI 顾问',
    sandbox: '目标攒钱沙盘 & 能力雷达',
    eval: 'AI PM 质量评测台 & 系统架构'
  };

  const state = {
    activeView: 'overview',
    chartMode: 'daily', // daily | hourly
    sourceMode: 'preset',
    activePresetId: 'grad_student',
    presetName: '研一生活费诊断',
    monthlyBudget: 3000,
    goalName: '寒假旅行 / 备考金',
    goalAmount: 4000,
    rawText: Presets.grad_student.rawCsv,
    categoryOverrides: {}, // Human-in-the-Loop overrides: { txId: newCategory }
    txFilterCategory: 'ALL',
    cutRatios: {
      '饮品零食': 45,
      '网购服饰': 40,
      '餐饮外卖': 25,
      '订阅会员': 40
    },
    parsed: null,
    anomalies: null,
    health: null,
    sim: null,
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
    showToast._t = setTimeout(() => el.classList.remove('show'), 2500);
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
        b.innerHTML = `<span class="status-dot" style="background:#4f46e5;"></span>BYOK · ${escapeHtml(state.apiConfig.model)}`;
      } else {
        b.className = 'badge badge-emerald';
        b.innerHTML = `<span class="status-dot"></span>本地零门槛引擎`;
      }
    });
  }

  function updateScenarioButtons() {
    document.querySelectorAll('.scenario-btn').forEach(btn => {
      btn.classList.toggle('active', state.sourceMode === 'preset' && btn.dataset.preset === state.activePresetId);
    });
  }

  function resetTraceUI() {
    const steps = [
      { id: 'parse_bills', title: 'Tool 1 · parse_bills', desc: '账单多格式清洗、商户归类与人工纠偏合并...' },
      { id: 'detect_anomalies', title: 'Tool 2 · detect_anomalies', desc: '拿铁因子、深夜冲动单与自动续费扫描...' },
      { id: 'score_health', title: 'Tool 3 · score_health', desc: '50/30/20 现金流与五维财务雷达评分...' },
      { id: 'simulate_budget', title: 'Tool 4 · simulate_budget', desc: '12 个月攒钱沙盘与目标达标周期预测...' }
    ];
    $('trace-status').textContent = 'Running...';
    $('trace-list').innerHTML = steps.map((s, idx) => `
      <div class="trace-item" id="trace-${s.id}">
        <div class="trace-head">
          <div class="trace-icon" id="trace-icon-${s.id}">${idx + 1}</div>
          <div class="trace-body">
            <div class="trace-top">
              <span class="trace-tool-name mono">${s.title}</span>
              <span class="trace-time mono" id="trace-time-${s.id}">--</span>
            </div>
            <div class="trace-summary" id="trace-summary-${s.id}">${s.desc}</div>
            <button type="button" class="trace-json-toggle" id="trace-btn-${s.id}" style="display:none;">查看结构化输出 JSON ▾</button>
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
        btn.textContent = opened ? '收起结构化输出 JSON ▴' : '查看结构化输出 JSON ▾';
      };
    }
  }

  async function runAgentPipeline(animated = true, resetChat = true) {
    if (state.isRunning) return;
    state.isRunning = true;
    const delay = animated ? 140 : 0;

    resetTraceUI();

    setTraceRunning('parse_bills', '正在清洗账单并执行商户语义归类...');
    if (delay) await sleep(delay);
    const parsed = Tools.parseBills(state.rawText, state.categoryOverrides);
    if (parsed.txCount === 0) {
      state.isRunning = false;
      $('trace-status').textContent = 'Parse Error';
      showToast('未识别到有效消费金额，请检查输入格式');
      return;
    }
    state.parsed = parsed;
    setTraceDone('parse_bills', parsed);

    setTraceRunning('detect_anomalies', '正在扫描拿铁因子、深夜单与隐形订阅...');
    if (delay) await sleep(delay);
    const anomalies = Tools.detectAnomalies(parsed);
    state.anomalies = anomalies;
    setTraceDone('detect_anomalies', anomalies);

    setTraceRunning('score_health', '正在构建 50/30/20 与五维财务雷达评分...');
    if (delay) await sleep(delay);
    const health = Tools.scoreHealth(parsed, anomalies, state.monthlyBudget);
    state.health = health;
    setTraceDone('score_health', health);

    setTraceRunning('simulate_budget', '正在推演 12 个月储蓄路径与目标达成周期...');
    if (delay) await sleep(delay);
    const sim = Tools.simulateBudget(parsed, anomalies, health, state.cutRatios, state.goalAmount);
    state.sim = sim;
    setTraceDone('simulate_budget', sim);

    $('trace-status').textContent = '4/4 Tools Done';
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
    $('nav-pill-save').textContent = `+¥${sim.monthlySavings}`;
    $('nav-pill-hitl').textContent = parsed.overrideCount > 0 ? `纠偏 ${parsed.overrideCount}` : '4 Tools';
  }

  function renderOverview() {
    const { parsed, anomalies, health, sim } = state;
    if (!parsed || !anomalies || !health || !sim) return;

    // 4 KPI Cards + Progress bars
    $('kpi-total').textContent = `¥${parsed.totalExpense.toLocaleString()}`;
    const usagePct = Math.min(100, Math.round((parsed.totalExpense / health.monthlyBudget) * 100));
    $('kpi-total-bar').style.width = `${usagePct}%`;
    $('kpi-total-bar').style.background = health.budgetDelta > 0 ? '#e11d48' : '#059669';
    $('kpi-total-sub').innerHTML = health.budgetDelta > 0
      ? `<span style="color:#e11d48;font-weight:700;">超预算 +${health.budgetDeltaPct}%</span> · 预算 ¥${health.monthlyBudget.toLocaleString()}`
      : `<span style="color:#059669;font-weight:700;">结余 ¥${Math.abs(health.budgetDelta).toLocaleString()}</span> · 预算 ¥${health.monthlyBudget.toLocaleString()}`;

    $('kpi-score').innerHTML = `${health.overallScore}<span style="font-size:14px;font-weight:600;color:#64748b;"> /100</span>`;
    $('kpi-score-badge').textContent = `评级 ${health.grade}`;
    $('kpi-score-sub').textContent = health.shortStatus + ' · 优化后可达 ' + sim.projectedScore;
    $('kpi-score-bar').style.width = `${health.overallScore}%`;

    $('kpi-anomaly').textContent = `¥${anomalies.uniqueAnomalyTotal.toLocaleString()}`;
    $('kpi-anomaly-sub').textContent = `占总支出 ${anomalies.anomalyRatio}%（拿铁+深夜+订阅）`;
    $('kpi-anomaly-bar').style.width = `${Math.min(100, anomalies.anomalyRatio * 1.6)}%`;

    $('kpi-save').textContent = `¥${sim.monthlySavings.toLocaleString()}`;
    $('kpi-save-sub').textContent = `年化可攒 ¥${sim.annualizedSavings.toLocaleString()} · 点沙盘微调`;
    $('kpi-save-bar').style.width = `${Math.min(100, Math.round((sim.monthlySavings / Math.max(parsed.totalExpense, 1)) * 220))}%`;

    // Donut Chart (clicking any slice opens filtered transaction table!)
    Charts.renderDonut($('donut-svg-box'), $('donut-legend'), parsed.categoryList, parsed.totalExpense, (catName) => {
      openTransactionsModal(catName);
    });

    // Dual-Mode Right Chart
    renderRightOverviewChart();

    // 50/30/20 Bar
    $('bar-needs').style.width = `${Math.min(100, health.ratios.needs)}%`;
    $('bar-wants').style.width = `${Math.min(100, health.ratios.wants)}%`;
    $('bar-save').style.width = `${Math.min(100, health.ratios.savings)}%`;
    $('rule-legend').innerHTML = `
      <span><strong style="color:#059669;">●</strong> 必要刚需 ${health.ratios.needs}% (¥${health.needsAmount})</span>
      <span><strong style="color:#4f46e5;">●</strong> 弹性消费 ${health.ratios.wants}% (¥${health.wantsAmount})</span>
      <span><strong style="color:#94a3b8;">●</strong> 储蓄安全垫 ${health.ratios.savings}%</span>
    `;

    // Anomaly Cards
    const lf = anomalies.latteFactor;
    const ln = anomalies.lateNight;
    const sub = anomalies.subscriptions;
    $('anomaly-grid').innerHTML = `
      <div class="anomaly-card warn">
        <div class="anomaly-tag">☕ 拿铁因子（高频小额饮品零食）</div>
        <div class="anomaly-amount tabular">¥${lf.total.toLocaleString()}</div>
        <div class="anomaly-desc">共 ${lf.count} 笔，最高频「<strong>${escapeHtml(lf.topMerchant)}</strong>」（${lf.topMerchantCount} 次），若不干预年化将花掉 <strong>¥${Math.round(lf.total * 12).toLocaleString()}</strong>。</div>
      </div>
      <div class="anomaly-card alert">
        <div class="anomaly-tag">🌙 深夜冲动消费（22:00–04:00）</div>
        <div class="anomaly-amount tabular">¥${ln.total.toLocaleString()}</div>
        <div class="anomaly-desc">${ln.count > 0 ? `检出 ${ln.count} 笔深夜下单，情绪与疲劳易触发多巴胺消费，建议设置 12 小时购物车冷静期。` : '本期未检出深夜冲动消费，作息与消费自律度极高！'}</div>
      </div>
      <div class="anomaly-card info">
        <div class="anomaly-tag">🔁 隐形自动续费订阅</div>
        <div class="anomaly-amount tabular">¥${sub.total.toLocaleString()}<span style="font-size:12px;font-weight:600;">/月</span></div>
        <div class="anomaly-desc">${sub.count > 0 ? `检出 ${sub.count} 项自动扣费会员，年化 <strong>¥${sub.annualized}</strong>，建议清理 14 天未使用超过 2 次的连续包月。` : '本期未检出自动续费扣费项目，非常清爽。'}</div>
      </div>
    `;
  }

  function renderRightOverviewChart() {
    if (!state.parsed || !state.health) return;
    document.querySelectorAll('[data-chart-mode]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.chartMode === state.chartMode);
    });
    if (state.chartMode === 'daily') {
      $('right-chart-hint').textContent = '虚线为月预算对应的日均安全消费线，琥珀色圆点标记最大单日脉冲峰值。';
      Charts.renderTrend($('overview-right-chart'), $('overview-chart-tooltip'), state.parsed.dailySeries, state.health.monthlyBudget);
    } else {
      $('right-chart-hint').textContent = '红色柱体为 22:00–04:00 深夜冲动高发时段，紫色为午间餐饮高峰，悬停查看精确统计。';
      Charts.renderHourlyHeatmap($('overview-right-chart'), $('overview-chart-tooltip'), state.parsed.hourlyBuckets);
    }
  }

  function renderSandbox() {
    if (!state.parsed || !state.health || !state.sim) return;
    const { sim, health } = state;

    $('sandbox-goal-input').value = state.goalAmount;
    document.querySelectorAll('.goal-chip').forEach(c => {
      c.classList.toggle('active', Number(c.dataset.goal) === Number(state.goalAmount));
    });

    const slidersBox = $('sim-sliders');
    slidersBox.innerHTML = sim.items.map(item => `
      <div>
        <div class="sim-row-top">
          <span class="sim-row-label">${item.label} <span style="color:#94a3b8;font-weight:500;">(现 ¥${item.currentAmount})</span></span>
          <span class="sim-row-val mono" id="sim-val-${item.category}">-${item.cutPercent}% · 月省 ¥${item.savedAmount}</span>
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
        state.sim = Tools.simulateBudget(state.parsed, state.anomalies, state.health, state.cutRatios, state.goalAmount);
        const target = state.sim.items.find(i => i.category === cat);
        if (target) $(`sim-val-${cat}`).textContent = `-${target.cutPercent}% · 月省 ¥${target.savedAmount}`;
        updateSandboxVisuals();
      });
    });

    updateSandboxVisuals();
  }

  function updateSandboxVisuals() {
    const { sim, health } = state;
    $('sb-monthly-save').textContent = `¥${sim.monthlySavings.toLocaleString()}`;
    $('sb-months-goal').textContent = sim.monthsToGoal ? `${sim.monthsToGoal} 个月` : '> 12 个月';
    $('sb-score-jump').textContent = `${health.overallScore} → ${sim.projectedScore}`;
    $('sb-annual-badge').textContent = `12个月累计 ¥${sim.projection12m[11].optimized.toLocaleString()}`;

    // Sync Overview KPI + Sidebar pill too
    $('kpi-save').textContent = `¥${sim.monthlySavings.toLocaleString()}`;
    $('kpi-save-sub').textContent = `年化可攒 ¥${sim.annualizedSavings.toLocaleString()} · 点沙盘微调`;
    $('nav-pill-save').textContent = `+¥${sim.monthlySavings}`;

    Charts.renderRadar($('radar-chart-box'), health.radarCurrent, sim.radarProjected);
    Charts.renderSavingsProjection($('projection-chart-box'), sim.projection12m, state.goalAmount, sim.monthsToGoal);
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
      : (opts.isGuardrail ? '🛡️ 合规护栏系统' : (opts.isByok ? `FinPulse · ${state.apiConfig.model}` : 'FinPulse AI 顾问'));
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
    appendMessage('assistant', Advisor.generateInitialDiagnosis(state));
  }

  async function handleUserQuestion(rawQuery) {
    const query = String(rawQuery || '').trim();
    if (!query || !state.parsed) return;

    $('chat-input').value = '';
    appendMessage('user', escapeHtml(query));

    const guard = Advisor.checkComplianceGuardrail(query);
    if (guard.blocked) {
      await sleep(180);
      appendMessage('assistant', guard.replyHtml, { isGuardrail: true });
      return;
    }

    const thinkingNode = appendMessage('assistant', '<span style="color:#64748b;">正在结合 Tool 精确统计结果分析中...</span>');
    const bubble = thinkingNode.querySelector('.msg-bubble');

    if (state.apiConfig.enabled && state.apiConfig.apiKey) {
      try {
        const replyMd = await Advisor.callByokLLM(query, state, state.apiConfig);
        bubble.innerHTML = `<p>${simpleMarkdownToHtml(replyMd)}</p>`;
        thinkingNode.querySelector('.msg-meta').textContent = `FinPulse · ${state.apiConfig.model}（脱敏上下文）`;
        requestAnimationFrame(() => { $('chat-messages').scrollTop = $('chat-messages').scrollHeight; });
        return;
      } catch (err) {
        const fallbackHtml = Advisor.generateLocalReply(query, state);
        bubble.innerHTML = `
          <div style="font-size:11.5px;color:#b45309;background:#fffbeb;border:1px solid #fde68a;padding:6px 9px;border-radius:8px;margin-bottom:8px;">
            ⚠️ 外部 API 调用失败（${escapeHtml(err.message)}），已自动优雅降级至本地引擎：
          </div>
          ${fallbackHtml}
        `;
        requestAnimationFrame(() => { $('chat-messages').scrollTop = $('chat-messages').scrollHeight; });
        return;
      }
    }

    await sleep(300);
    bubble.innerHTML = Advisor.generateLocalReply(query, state);
    requestAnimationFrame(() => { $('chat-messages').scrollTop = $('chat-messages').scrollHeight; });
  }

  /**
   * 自动化 Eval 评测台渲染（支持一键实时跑分）
   */
  async function runEvalSuiteUI(animated = true) {
    state.evalExecuted = true;
    const tbody = $('eval-table-body');
    if (animated) {
      $('eval-run-btn').disabled = true;
      $('eval-run-btn').textContent = '⏳ 正在执行 12 项自动化用例...';
      await sleep(260);
    }

    const report = EvalSuite.runAllTests();

    $('eval-overall').textContent = `${report.passRate}%`;
    $('eval-overall-sub').textContent = `通过 ${report.passed} / ${report.total} 项测试`;
    $('eval-math').textContent = `${report.mathRate}%`;
    $('eval-cls').textContent = `${report.clsAcc}%`;
    $('eval-guard').textContent = `${report.guardRate}%`;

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
          <span class="badge ${r.pass ? 'badge-emerald' : 'badge-rose'}">${r.pass ? '✓ PASS' : '✕ FAIL'}</span>
        </td>
      </tr>
    `).join('');

    if (animated) {
      $('eval-run-btn').disabled = false;
      $('eval-run-btn').textContent = '▶ 重新运行全套 Eval 评测';
      showToast(`Eval 评测完成：${report.passed}/${report.total} 全部通过（${report.passRate}%）`);
    }
  }

  /**
   * 账单明细弹窗（支持按类目筛选 + Human-in-the-Loop 手工纠偏分类实时重算！）
   */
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
    const subTotal = Math.round(list.reduce((s, t) => s + t.amount, 0) * 100) / 100;
    $('tx-modal-count').textContent = `当前筛选 ${list.length} 笔 · 小计 ¥${subTotal.toLocaleString()} · 修改下拉类目可实时触发 Agent 重算（Human-in-the-Loop）`;

    $('tx-table-body').innerHTML = list.map(t => `
      <tr>
        <td class="mono" style="white-space:nowrap;">${t.date} ${t.time}</td>
        <td>
          <strong>${escapeHtml(t.merchant)}</strong>
          ${t.overridden ? '<span class="badge badge-indigo" style="margin-left:6px;font-size:10px;">人工纠偏</span>' : ''}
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
          showToast(`已人工纠偏 ${txId} →「${newCat}」，全站指标与顾问总结已重算`);
        });
      });
    });
  }

  function exportMarkdownReport() {
    if (!state.parsed) return;
    const { parsed, anomalies, health, sim, presetName } = state;
    const today = new Date().toISOString().slice(0, 10);
    const lines = [
      `# FinPulse（账单脉搏）个人消费账单诊断报告`,
      ``,
      `- **账单场景**：${presetName}`,
      `- **生成日期**：${today}`,
      `- **交易笔数**：${parsed.txCount} 笔（人工纠偏 ${parsed.overrideCount} 笔）`,
      `- **本月总支出**：¥${parsed.totalExpense.toLocaleString()}（月预算：¥${health.monthlyBudget.toLocaleString()}）`,
      `- **五维财务健康评分**：${health.overallScore}/100（评级 ${health.grade}）`,
      ``,
      `## 一、消费结构分布`,
      `| 类目 | 金额（元） | 占比 |`,
      `| :--- | ---: | ---: |`,
      ...parsed.categoryList.map(c => `| ${c.name} | ¥${c.amount.toFixed(2)} | ${c.ratio}% |`),
      ``,
      `## 二、异常与隐形漏点`,
      `- **拿铁因子**：${anomalies.latteFactor.count} 笔，合计 ¥${anomalies.latteFactor.total}`,
      `- **深夜冲动消费**：${anomalies.lateNight.count} 笔，合计 ¥${anomalies.lateNight.total}`,
      `- **自动续费订阅**：${anomalies.subscriptions.count} 项，月扣 ¥${anomalies.subscriptions.total}（年化 ¥${anomalies.subscriptions.annualized}）`,
      ``,
      `## 三、目标攒钱沙盘方案（目标 ¥${state.goalAmount.toLocaleString()}）`,
      ...sim.items.filter(i => i.savedAmount > 0).map(i => `- **${i.label}**：削减 ${i.cutPercent}% → 月省 **¥${i.savedAmount}**`),
      ``,
      `> 预计月省 **¥${sim.monthlySavings}**，12 个月复利累计 **¥${sim.projection12m[11].optimized.toLocaleString()}**，预计 **${sim.monthsToGoal ? sim.monthsToGoal + ' 个月' : '超过 12 个月'}** 达成攒钱目标，健康分跃升至 **${sim.projectedScore}**。`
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
    // Sidebar navigation
    document.querySelectorAll('.nav-item').forEach(btn => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    // Topbar preset switcher
    document.querySelectorAll('.scenario-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.preset;
        const p = Presets[id];
        if (!p) return;
        state.sourceMode = 'preset';
        state.activePresetId = id;
        state.presetName = p.name;
        state.monthlyBudget = p.monthlyBudget;
        state.rawText = p.rawCsv;
        state.categoryOverrides = {};
        $('import-budget-input').value = p.monthlyBudget;
        updateScenarioButtons();
        runAgentPipeline(true, true);
        showToast(`已切换场景：${p.name}`);
      });
    });

    // Overview right chart mode toggle
    document.querySelectorAll('[data-chart-mode]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.chartMode = btn.dataset.chartMode;
        renderRightOverviewChart();
      });
    });

    // Quick jump buttons on overview
    $('btn-go-sandbox').addEventListener('click', () => switchView('sandbox'));
    $('btn-go-agent').addEventListener('click', () => switchView('agent'));
    $('btn-rerun-agent').addEventListener('click', () => runAgentPipeline(true, true));

    // Sandbox goal presets & custom input
    document.querySelectorAll('.goal-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        state.goalAmount = Number(chip.dataset.goal);
        $('sandbox-goal-input').value = state.goalAmount;
        state.sim = Tools.simulateBudget(state.parsed, state.anomalies, state.health, state.cutRatios, state.goalAmount);
        renderSandbox();
      });
    });
    $('sandbox-goal-input').addEventListener('input', () => {
      const val = Math.max(500, Number($('sandbox-goal-input').value) || 4000);
      state.goalAmount = val;
      state.sim = Tools.simulateBudget(state.parsed, state.anomalies, state.health, state.cutRatios, state.goalAmount);
      document.querySelectorAll('.goal-chip').forEach(c => c.classList.toggle('active', Number(c.dataset.goal) === val));
      updateSandboxVisuals();
    });

    // Sanitized context toggle in Agent Studio
    $('btn-toggle-context').addEventListener('click', () => {
      const box = $('sanitized-context-pre');
      const opened = box.classList.toggle('open');
      $('btn-toggle-context').textContent = opened ? '收起脱敏 LLM 上下文 ▴' : '查看发送给 LLM 的脱敏上下文 ▾';
    });

    // Eval suite run button
    $('eval-run-btn').addEventListener('click', () => runEvalSuiteUI(true));

    // Chat
    $('chat-form').addEventListener('submit', e => {
      e.preventDefault();
      handleUserQuestion($('chat-input').value);
    });
    document.querySelectorAll('.chip').forEach(chip => {
      chip.addEventListener('click', () => handleUserQuestion(chip.dataset.q));
    });

    // Import Modal
    $('btn-open-import').addEventListener('click', () => {
      $('import-budget-input').value = state.monthlyBudget;
      $('import-modal').classList.add('open');
    });

    $('btn-parse-paste').addEventListener('click', () => {
      const text = $('paste-textarea').value.trim();
      if (!text) { showToast('请先粘贴账单文本'); return; }
      state.sourceMode = 'paste';
      state.presetName = '自定义粘贴账单';
      state.monthlyBudget = Math.max(500, Number($('import-budget-input').value) || 3000);
      state.rawText = text;
      state.categoryOverrides = {};
      updateScenarioButtons();
      $('import-modal').classList.remove('open');
      runAgentPipeline(true, true);
      showToast('已解析粘贴账单并刷新诊断');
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
      state.monthlyBudget = Math.max(500, Number($('import-budget-input').value) || 3000);
      $('import-modal').classList.remove('open');
      runAgentPipeline(false, true);
      showToast(`已更新月预算上限为 ¥${state.monthlyBudget.toLocaleString()}`);
    });

    // Transactions modal & filter
    $('btn-open-tx').addEventListener('click', () => openTransactionsModal('ALL'));
    $('tx-filter-select').addEventListener('change', () => {
      state.txFilterCategory = $('tx-filter-select').value;
      renderTxTable();
    });
    $('btn-reset-overrides').addEventListener('click', () => {
      if (Object.keys(state.categoryOverrides).length === 0) {
        showToast('当前没有人工纠偏记录');
        return;
      }
      state.categoryOverrides = {};
      runAgentPipeline(false, true).then(() => {
        renderTxTable();
        showToast('已恢复 AI 默认自动分类');
      });
    });

    // Export Report
    $('btn-export-report').addEventListener('click', exportMarkdownReport);

    // API Modal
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
      showToast(enabled ? `已启用真实大模型（${model}）` : '已切换至本地零门槛引擎');
    });

    // Modal close buttons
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
      state.monthlyBudget = Math.max(500, Number($('import-budget-input').value) || 3000);
      state.rawText = String(reader.result || '');
      state.categoryOverrides = {};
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

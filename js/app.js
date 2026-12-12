/**
 * FinPulse 主交互控制器（Agent Workflow Orchestrator + UI Controller）
 */

(function () {
  const Tools = window.FinPulseTools;
  const Charts = window.FinPulseCharts;
  const Advisor = window.FinPulseAdvisor;
  const Presets = window.FINPULSE_PRESETS;

  const state = {
    sourceMode: 'preset', // preset | paste | upload
    activePresetId: 'grad_student',
    presetName: '研一生活费诊断',
    monthlyBudget: 3000,
    rawText: Presets.grad_student.rawCsv,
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
    isRunning: false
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

  function $(id) {
    return document.getElementById(id);
  }

  function showToast(msg) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove('show'), 2400);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function simpleMarkdownToHtml(md) {
    const escaped = escapeHtml(md);
    return escaped
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/^### (.+)$/gm, '<h4>$1</h4>')
      .replace(/^[-*] (.+)$/gm, '<li>$1</li>')
      .replace(/(<li>.*<\/li>)/gs, '<ul>$1</ul>')
      .replace(/\n{2,}/g, '</p><p>')
      .replace(/\n/g, '<br/>');
  }

  function updateModeBadge() {
    const badge = $('mode-badge');
    if (!badge) return;
    if (state.apiConfig.enabled && state.apiConfig.apiKey) {
      badge.className = 'badge badge-indigo';
      badge.innerHTML = `<span class="status-dot" style="background:#4f46e5;"></span>真实模型 · ${escapeHtml(state.apiConfig.model)}`;
    } else {
      badge.className = 'badge badge-emerald';
      badge.innerHTML = `<span class="status-dot"></span>本地零门槛引擎（免 Key）`;
    }
  }

  function renderPresetList() {
    const container = $('preset-list');
    if (!container) return;
    container.innerHTML = Object.values(Presets).map(p => {
      const active = state.sourceMode === 'preset' && state.activePresetId === p.id;
      return `
        <button type="button" class="preset-card ${active ? 'active' : ''}" data-preset="${p.id}">
          <div class="preset-top">
            <span>${p.name}</span>
            <span class="mono" style="font-size:12px;">预算 ¥${p.monthlyBudget.toLocaleString()}</span>
          </div>
          <div class="preset-desc">${p.tag}</div>
        </button>
      `;
    }).join('');

    container.querySelectorAll('.preset-card').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.preset;
        const preset = Presets[id];
        if (!preset) return;
        state.sourceMode = 'preset';
        state.activePresetId = id;
        state.presetName = preset.name;
        state.monthlyBudget = preset.monthlyBudget;
        state.rawText = preset.rawCsv;
        $('budget-input').value = preset.monthlyBudget;
        renderPresetList();
        runAgentPipeline(true);
      });
    });
  }

  function resetTraceUI() {
    const steps = [
      { id: 'parse_bills', title: 'Tool 1 · parse_bills', desc: '等待账单清洗与智能归类...' },
      { id: 'detect_anomalies', title: 'Tool 2 · detect_anomalies', desc: '等待拿铁因子与深夜异常检测...' },
      { id: 'score_health', title: 'Tool 3 · score_health', desc: '等待 50/30/20 健康度评分...' },
      { id: 'simulate_budget', title: 'Tool 4 · simulate_budget', desc: '等待生成可执行预算方案...' }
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

  function setTraceStepRunning(stepId, runningMsg) {
    const item = $(`trace-${stepId}`);
    if (!item) return;
    item.classList.remove('done');
    item.classList.add('running');
    $(`trace-icon-${stepId}`).textContent = '…';
    $(`trace-summary-${stepId}`).textContent = runningMsg;
  }

  function setTraceStepDone(stepId, result) {
    const item = $(`trace-${stepId}`);
    if (!item) return;
    item.classList.remove('running');
    item.classList.add('done');
    $(`trace-icon-${stepId}`).textContent = '✓';
    $(`trace-time-${stepId}`).textContent = `${result.elapsedMs}ms`;
    $(`trace-summary-${stepId}`).textContent = result.traceSummary;
    const btn = $(`trace-btn-${stepId}`);
    const box = $(`trace-json-${stepId}`);
    if (btn && box) {
      btn.style.display = 'inline-block';
      box.textContent = JSON.stringify(result.traceJson, null, 2);
      btn.onclick = () => {
        const opened = box.classList.toggle('open');
        btn.textContent = opened ? '收起结构化输出 JSON ▴' : '查看结构化输出 JSON ▾';
      };
    }
  }

  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  async function runAgentPipeline(animated = true) {
    if (state.isRunning) return;
    state.isRunning = true;

    const delay = animated ? 170 : 0;
    resetTraceUI();

    // Step 1: parse_bills
    setTraceStepRunning('parse_bills', '正在清洗账单并执行商户关键词归类...');
    if (delay) await sleep(delay);
    const parsed = Tools.parseBills(state.rawText);

    if (parsed.txCount === 0) {
      state.isRunning = false;
      $('trace-status').textContent = 'Parse Error';
      setTraceStepRunning('parse_bills', '未识别到有效消费金额，请检查格式或点击左侧预设账单体验。');
      showToast('未解析到有效支出记录，请参考示例格式粘贴');
      return;
    }
    state.parsed = parsed;
    setTraceStepDone('parse_bills', parsed);

    // Step 2: detect_anomalies
    setTraceStepRunning('detect_anomalies', '正在扫描拿铁因子、深夜冲动单与订阅扣费...');
    if (delay) await sleep(delay);
    const anomalies = Tools.detectAnomalies(parsed);
    state.anomalies = anomalies;
    setTraceStepDone('detect_anomalies', anomalies);

    // Step 3: score_health
    setTraceStepRunning('score_health', '正在按 50/30/20 法则评估财务健康度...');
    if (delay) await sleep(delay);
    const health = Tools.scoreHealth(parsed, anomalies, state.monthlyBudget);
    state.health = health;
    setTraceStepDone('score_health', health);

    // Step 4: simulate_budget
    setTraceStepRunning('simulate_budget', '正在生成互动预算削减测算模型...');
    if (delay) await sleep(delay);
    const sim = Tools.simulateBudget(parsed, anomalies, health, state.cutRatios);
    state.sim = sim;
    setTraceStepDone('simulate_budget', sim);

    $('trace-status').textContent = '4/4 Tools Done';
    renderDashboard();
    renderSimulator();
    renderInitialChat();

    state.isRunning = false;
  }

  function renderDashboard() {
    const { parsed, anomalies, health, sim } = state;
    if (!parsed || !anomalies || !health || !sim) return;

    // 4 KPI Cards
    $('kpi-total').textContent = `¥${parsed.totalExpense.toLocaleString()}`;
    const deltaEl = $('kpi-total-sub');
    if (health.budgetDelta > 0) {
      deltaEl.innerHTML = `<span style="color:#e11d48;font-weight:600;">超预算 +${health.budgetDeltaPct}%</span> · 共 ${parsed.txCount} 笔`;
    } else {
      deltaEl.innerHTML = `<span style="color:#059669;font-weight:600;">结余 ¥${Math.abs(health.budgetDelta).toLocaleString()}</span> · 共 ${parsed.txCount} 笔`;
    }

    $('kpi-score').innerHTML = `${health.overallScore}<span style="font-size:13px;font-weight:600;color:#64748b;"> /100</span>`;
    $('kpi-score-sub').textContent = `评级 ${health.grade} · ${health.shortStatus || health.statusText}`;

    $('kpi-anomaly').textContent = `¥${anomalies.uniqueAnomalyTotal.toLocaleString()}`;
    $('kpi-anomaly-sub').textContent = `占总支出 ${anomalies.anomalyRatio}%（隐形漏点）`;

    $('kpi-save').textContent = `¥${sim.monthlySavings.toLocaleString()}`;
    $('kpi-save-sub').textContent = `年化可多攒 ¥${sim.annualizedSavings.toLocaleString()}`;

    // Charts
    Charts.renderDonut($('donut-svg-box'), $('donut-legend'), parsed.categoryList, parsed.totalExpense);
    Charts.renderTrend($('trend-svg-box'), $('trend-tooltip'), parsed.dailySeries, health.monthlyBudget);

    // 50/30/20 Bar
    $('bar-needs').style.width = `${Math.min(100, health.ratios.needs)}%`;
    $('bar-wants').style.width = `${Math.min(100, health.ratios.wants)}%`;
    $('bar-save').style.width = `${Math.min(100, health.ratios.savings)}%`;
    $('rule-legend').innerHTML = `
      <span><strong style="color:#059669;">●</strong> 必要刚需 ${health.ratios.needs}% (¥${health.needsAmount})</span>
      <span><strong style="color:#4f46e5;">●</strong> 弹性消费 ${health.ratios.wants}% (¥${health.wantsAmount})</span>
      <span><strong style="color:#94a3b8;">●</strong> 储蓄缓冲 ${health.ratios.savings}%</span>
    `;

    // Anomaly Cards
    const lf = anomalies.latteFactor;
    const ln = anomalies.lateNight;
    const sub = anomalies.subscriptions;

    $('anomaly-grid').innerHTML = `
      <div class="anomaly-card warn">
        <div class="anomaly-tag">☕ 拿铁因子（高频小额）</div>
        <div class="anomaly-amount tabular">¥${lf.total.toLocaleString()}</div>
        <div class="anomaly-desc">${lf.count} 笔饮品零食，最高频「${escapeHtml(lf.topMerchant)}」（${lf.topMerchantCount} 次），年化约 ¥${Math.round(lf.total * 12).toLocaleString()}。</div>
      </div>
      <div class="anomaly-card alert">
        <div class="anomaly-tag">🌙 深夜冲动消费（22点后）</div>
        <div class="anomaly-amount tabular">¥${ln.total.toLocaleString()}</div>
        <div class="anomaly-desc">${ln.count > 0 ? `检出 ${ln.count} 笔深夜下单（外卖/网购等），建议开启 12 小时冷静期。` : '本期无深夜冲动消费，自律表现优秀！'}</div>
      </div>
      <div class="anomaly-card info">
        <div class="anomaly-tag">🔁 隐形自动续费订阅</div>
        <div class="anomaly-amount tabular">¥${sub.total.toLocaleString()}<span style="font-size:11px;font-weight:500;">/月</span></div>
        <div class="anomaly-desc">${sub.count > 0 ? `${sub.count} 项月度会员，年化支出 ¥${sub.annualized}，建议清理低频包月。` : '本期未检出自动续费扣款，支出清晰。'}</div>
      </div>
    `;
  }

  function renderSimulator() {
    const { parsed, anomalies, health, sim } = state;
    if (!sim) return;

    const slidersBox = $('sim-sliders');
    slidersBox.innerHTML = sim.items.map(item => `
      <div>
        <div class="sim-row-top">
          <span class="sim-row-label">${item.label} <span style="color:#94a3b8;font-weight:500;">(当前 ¥${item.currentAmount})</span></span>
          <span class="sim-row-val mono" id="sim-val-${item.category}">-${item.cutPercent}% · 省 ¥${item.savedAmount}</span>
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

    updateSimSummaryUI();

    slidersBox.querySelectorAll('.sim-range').forEach(input => {
      input.addEventListener('input', () => {
        const cat = input.dataset.cat;
        const pct = Number(input.value);
        state.cutRatios[cat] = pct;
        state.sim = Tools.simulateBudget(state.parsed, state.anomalies, state.health, state.cutRatios);
        const target = state.sim.items.find(i => i.category === cat);
        if (target) {
          $(`sim-val-${cat}`).textContent = `-${target.cutPercent}% · 省 ¥${target.savedAmount}`;
        }
        updateSimSummaryUI();
      });
    });
  }

  function updateSimSummaryUI() {
    const { sim } = state;
    $('kpi-save').textContent = `¥${sim.monthlySavings.toLocaleString()}`;
    $('kpi-save-sub').textContent = `年化可多攒 ¥${sim.annualizedSavings.toLocaleString()}`;
    $('sim-annual-badge').textContent = `年化多攒 ¥${sim.annualizedSavings.toLocaleString()}`;
    $('sim-summary-text').innerHTML = `
      执行当前削减方案后，预计月支出降至 <strong>¥${sim.projectedSpend.toLocaleString()}</strong>，
      每月可多攒 <strong>¥${sim.monthlySavings.toLocaleString()}</strong>，财务健康分预计从 <strong>${state.health.overallScore}</strong> 提升至 <strong>${sim.projectedScore}（+${sim.scoreBoost}分）</strong>。
    `;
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
    requestAnimationFrame(() => {
      box.scrollTop = box.scrollHeight;
    });
    return div;
  }

  function renderInitialChat() {
    $('chat-messages').innerHTML = '';
    const html = Advisor.generateInitialDiagnosis(state);
    appendMessage('assistant', html);
  }

  async function handleUserQuestion(rawQuery) {
    const query = String(rawQuery || '').trim();
    if (!query || !state.parsed) return;

    $('chat-input').value = '';
    appendMessage('user', escapeHtml(query));

    // 1. 合规风控护栏前置校验（无论本地还是 BYOK 都必须先过 Guardrail）
    const guard = Advisor.checkComplianceGuardrail(query);
    if (guard.blocked) {
      await sleep(220);
      appendMessage('assistant', guard.replyHtml, { isGuardrail: true });
      return;
    }

    // 2. 思考占位态
    const thinkingNode = appendMessage('assistant', '<span style="color:#64748b;">正在结合 Tool 精确统计结果分析中...</span>');
    const bubble = thinkingNode.querySelector('.msg-bubble');

    // 3. BYOK 真实大模型模式 vs 本地演示引擎
    if (state.apiConfig.enabled && state.apiConfig.apiKey) {
      try {
        const replyMd = await Advisor.callByokLLM(query, state, state.apiConfig);
        bubble.innerHTML = `<p>${simpleMarkdownToHtml(replyMd)}</p>`;
        thinkingNode.querySelector('.msg-meta').textContent = `FinPulse · ${state.apiConfig.model}（脱敏上下文）`;
        $('chat-messages').scrollTop = $('chat-messages').scrollHeight;
        return;
      } catch (err) {
        const fallbackHtml = Advisor.generateLocalReply(query, state);
        bubble.innerHTML = `
          <div style="font-size:11.5px;color:#b45309;background:#fffbeb;border:1px solid #fde68a;padding:6px 8px;border-radius:8px;margin-bottom:8px;">
            ⚠️ 外部 API 调用失败（${escapeHtml(err.message)}），已自动优雅降级至本地演示引擎：
          </div>
          ${fallbackHtml}
        `;
        $('chat-messages').scrollTop = $('chat-messages').scrollHeight;
        return;
      }
    }

    await sleep(360);
    bubble.innerHTML = Advisor.generateLocalReply(query, state);
    $('chat-messages').scrollTop = $('chat-messages').scrollHeight;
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
      `- **交易笔数**：${parsed.txCount} 笔`,
      `- **本月总支出**：¥${parsed.totalExpense.toLocaleString()}（月预算：¥${health.monthlyBudget.toLocaleString()}）`,
      `- **财务健康评分**：${health.overallScore}/100（评级 ${health.grade}）`,
      ``,
      `## 一、消费结构分布`,
      `| 类目 | 金额（元） | 占比 |`,
      `| :--- | ---: | ---: |`,
      ...parsed.categoryList.map(c => `| ${c.name} | ¥${c.amount.toFixed(2)} | ${c.ratio}% |`),
      ``,
      `## 二、三大隐形异常消费检出`,
      `- **拿铁因子（高频小额饮品零食）**：${anomalies.latteFactor.count} 笔，合计 ¥${anomalies.latteFactor.total}（最高频：${anomalies.latteFactor.topMerchant}）`,
      `- **深夜冲动消费（22:00–04:00）**：${anomalies.lateNight.count} 笔，合计 ¥${anomalies.lateNight.total}`,
      `- **自动续费订阅会员**：${anomalies.subscriptions.count} 项，月扣 ¥${anomalies.subscriptions.total}（年化 ¥${anomalies.subscriptions.annualized}）`,
      ``,
      `## 三、下月可执行预算优化方案`,
      ...sim.items.filter(i => i.savedAmount > 0).map(i => `- **${i.label}**：削减 ${i.cutPercent}%，预计月省 **¥${i.savedAmount}**`),
      ``,
      `> **测算结果**：执行以上方案后，下月预计可多攒 **¥${sim.monthlySavings}**（年化 **¥${sim.annualizedSavings.toLocaleString()}**），财务健康分预计跃升至 **${sim.projectedScore}**。`,
      ``,
      `---`,
      `*由 FinPulse（账单脉搏）AI 个人消费账单诊断 Agent 本地生成 · 仅供参考，不构成具体投资建议*`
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
    showToast('已下载示例 CSV 账单');
  }

  function openTransactionsModal() {
    if (!state.parsed) return;
    const tbody = $('tx-table-body');
    tbody.innerHTML = state.parsed.transactions.map(t => `
      <tr>
        <td class="mono">${t.date} ${t.time}</td>
        <td><strong>${escapeHtml(t.merchant)}</strong>${t.note ? `<div style="font-size:11px;color:#64748b;">${escapeHtml(t.note)}</div>` : ''}</td>
        <td><span class="badge badge-emerald" style="font-size:11px;">${t.category}</span></td>
        <td class="mono" style="text-align:right;font-weight:700;">¥${t.amount.toFixed(2)}</td>
      </tr>
    `).join('');
    $('tx-modal-count').textContent = `共 ${state.parsed.txCount} 笔有效支出 · 合计 ¥${state.parsed.totalExpense.toLocaleString()}`;
    $('tx-modal').classList.add('open');
  }

  function bindEvents() {
    // Source tabs
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.tab;
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b === btn));
        document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === `panel-${target}`));
      });
    });

    // Budget input
    $('budget-input').addEventListener('change', () => {
      const val = Math.max(500, Number($('budget-input').value) || 3000);
      state.monthlyBudget = val;
      $('budget-input').value = val;
      runAgentPipeline(false);
    });

    // Paste text analyze
    $('btn-parse-paste').addEventListener('click', () => {
      const text = $('paste-textarea').value.trim();
      if (!text) {
        showToast('请先粘贴账单文本');
        return;
      }
      state.sourceMode = 'paste';
      state.presetName = '自定义粘贴账单';
      state.rawText = text;
      renderPresetList();
      runAgentPipeline(true);
    });

    // File upload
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

    $('btn-download-sample').addEventListener('click', (e) => {
      e.stopPropagation();
      downloadSampleCsv();
    });

    // Chat submit & quick chips
    $('chat-form').addEventListener('submit', e => {
      e.preventDefault();
      handleUserQuestion($('chat-input').value);
    });
    document.querySelectorAll('.chip').forEach(chip => {
      chip.addEventListener('click', () => handleUserQuestion(chip.dataset.q));
    });

    // Header actions
    $('btn-export-report').addEventListener('click', exportMarkdownReport);
    $('btn-view-tx').addEventListener('click', openTransactionsModal);

    // Modals open/close
    $('btn-open-api').addEventListener('click', () => {
      $('api-enabled').checked = !!state.apiConfig.enabled;
      $('api-base-url').value = state.apiConfig.baseUrl || 'https://api.deepseek.com/v1';
      $('api-model').value = state.apiConfig.model || 'deepseek-chat';
      $('api-key').value = state.apiConfig.apiKey || '';
      $('api-modal').classList.add('open');
    });

    $('btn-open-prd').addEventListener('click', () => $('prd-modal').classList.add('open'));

    document.querySelectorAll('[data-close-modal]').forEach(btn => {
      btn.addEventListener('click', () => {
        btn.closest('.modal-backdrop').classList.remove('open');
      });
    });

    document.querySelectorAll('.modal-backdrop').forEach(bg => {
      bg.addEventListener('click', e => {
        if (e.target === bg) bg.classList.remove('open');
      });
    });

    // API provider quick-fill buttons
    document.querySelectorAll('[data-provider]').forEach(btn => {
      btn.addEventListener('click', () => {
        const p = btn.dataset.provider;
        if (p === 'deepseek') {
          $('api-base-url').value = 'https://api.deepseek.com/v1';
          $('api-model').value = 'deepseek-chat';
        } else if (p === 'siliconflow') {
          $('api-base-url').value = 'https://api.siliconflow.cn/v1';
          $('api-model').value = 'Qwen/Qwen2.5-7B-Instruct';
        } else if (p === 'openai') {
          $('api-base-url').value = 'https://api.openai.com/v1';
          $('api-model').value = 'gpt-4o-mini';
        }
      });
    });

    $('btn-save-api').addEventListener('click', () => {
      const enabled = $('api-enabled').checked;
      const baseUrl = $('api-base-url').value.trim() || 'https://api.deepseek.com/v1';
      const model = $('api-model').value.trim() || 'deepseek-chat';
      const apiKey = $('api-key').value.trim();
      if (enabled && !apiKey) {
        showToast('开启真实模型模式需填写 API Key');
        return;
      }
      saveApiConfig({ enabled, baseUrl, model, apiKey });
      $('api-modal').classList.remove('open');
      showToast(enabled ? `已切换至真实大模型（${model}）` : '已切换回本地零门槛引擎');
    });
  }

  function handleCsvFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      state.sourceMode = 'upload';
      state.presetName = `上传账单 · ${file.name}`;
      state.rawText = String(reader.result || '');
      renderPresetList();
      showToast(`已读取文件：${file.name}`);
      runAgentPipeline(true);
    };
    reader.readAsText(file, 'utf-8');
  }

  function init() {
    updateModeBadge();
    renderPresetList();
    bindEvents();
    runAgentPipeline(true);
  }

  document.addEventListener('DOMContentLoaded', init);
})();

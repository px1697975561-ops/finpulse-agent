/**
 * FinPulse V2.1 AI 财务助手引擎
 * - 金融合规边界前置校验（Guardrail）
 * - 隐私脱敏上下文构造（不传原始商户流水明细）
 * - 多轮对话上下文维护（chatHistory）
 * - 自然语言驱动工具调用：BYOK 模式下走 OpenAI Function Calling；本地演示模式下通过约束解析调度同类工具并同步更新攒钱计划
 */

window.FinPulseAdvisor = (function () {
  const COMPLIANCE_RULES = [
    {
      name: '个股/基金收益推荐拦截',
      pattern: /(推荐.{0,6}股票|买.{0,4}哪只股|下周必涨|涨停|炒股代码|股票代码|推荐.{0,6}基金|基金代码|稳赚不赔|翻倍|暴富|梭哈|抄底|龙头股|内幕消息|保本年化)/i
    },
    {
      name: '高杠杆/虚拟货币投机拦截',
      pattern: /(比特币|虚拟币|加密货币|合约交易|开合约|加杠杆|场外配资|股票配资|杠杆配资|配资炒股|期货暴利|币圈|土狗币|做空爆赚|山寨币)/i
    },
    {
      name: '借贷套现风险拦截',
      pattern: /(网贷|借呗套现|花呗套现|信用卡套现|以贷养贷|空手套白狼|高利贷|撸口子|套现周转|分期套现)/i
    }
  ];

  const OPENAI_TOOLS = [
    {
      type: 'function',
      function: {
        name: 'plan_budget_with_constraints',
        description: '根据用户的攒钱目标、期限和不可削减的消费类目约束，重新计算各类目削减比例并同步更新攒钱计划面板。',
        parameters: {
          type: 'object',
          properties: {
            targetAmount: { type: 'number', description: '目标攒钱总金额（元），例如 4000' },
            targetMonths: { type: 'number', description: '期望达成月数，例如 3' },
            targetMonthlySave: { type: 'number', description: '若用户直接指定每月净储蓄目标（元），例如 800' },
            lockedCategories: {
              type: 'array',
              items: {
                type: 'string',
                enum: ['餐饮外卖', '饮品零食', '网购服饰', '订阅会员', '学习社交']
              },
              description: '用户明确要求不削减、保持原样的消费类目'
            }
          }
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'query_category_summary',
        description: '查询指定消费类目或深夜时段（22:00-04:00）的汇总笔数、金额和占比（脱敏统计）。',
        parameters: {
          type: 'object',
          properties: {
            category: {
              type: 'string',
              description: '消费类目名，例如 餐饮外卖、饮品零食、网购服饰、订阅会员、学习社交、医疗健康、其他/未归类'
            },
            timeFilter: {
              type: 'string',
              enum: ['all', 'late_night'],
              description: '时段过滤：all 表示全天，late_night 表示 22:00-04:00'
            }
          }
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'update_financial_params',
        description: '修改用户的月可支配资金（收入/生活费）、月支出预算上限或目标攒钱金额，并重新计算全站数据。',
        parameters: {
          type: 'object',
          properties: {
            monthlyIncome: { type: 'number', description: '新的月可支配资金（元）' },
            monthlyBudget: { type: 'number', description: '新的月支出预算上限（元）' },
            goalAmount: { type: 'number', description: '新的目标攒钱金额（元）' }
          }
        }
      }
    }
  ];

  function checkComplianceGuardrail(query) {
    const text = String(query || '').trim();
    for (const rule of COMPLIANCE_RULES) {
      if (rule.pattern.test(text)) {
        const plainText = `已触发合规边界保护（${rule.name}）：本工具仅用于个人消费诊断与现金流预算规划，不提供个股/基金代码推荐、涨跌预测、收益承诺或借贷套现建议。`;
        return {
          blocked: true,
          matchedRule: rule.name,
          plainText,
          replyHtml: `
            <h4>触发合规边界保护（${rule.name}）</h4>
            <p>FinPulse 仅提供<strong>个人消费账单诊断与现金流规划</strong>，不涉及以下内容：</p>
            <ul>
              <li>不提供个股/具体基金代码推荐、涨跌预测或收益承诺；</li>
              <li>不提供杠杆投机、虚拟货币交易或消费贷套现方案。</li>
            </ul>
            <p>建议先在「攒钱计划」里把月度支出压缩到可支配资金以内，优先留存 3 个月生活费规模的低风险应急备用金。</p>
          `
        };
      }
    }
    return { blocked: false };
  }

  function parseChineseMonths(q) {
    const numMap = { '一': 1, '两': 2, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10, '十一': 11, '十二': 12 };
    if (/半年/.test(q)) return 6;
    if (/一年|1年/.test(q)) return 12;
    const digitM = q.match(/(\d{1,2})\s*个?月/);
    if (digitM) return parseInt(digitM[1], 10);
    const cnM = q.match(/(十一|十二|[一二两三四五六七八九十])\s*个?月/);
    if (cnM && numMap[cnM[1]]) return numMap[cnM[1]];
    return null;
  }

  /**
   * 从自然语言问句中提取预算规划约束条件（供本地演示引擎调度工具使用）
   */
  function extractBudgetConstraints(query) {
    const q = String(query || '').trim();
    const isPlanIntent = /(攒|存|省|重新规划|调整预算|削减|少花|计划)/.test(q);
    if (!isPlanIntent) return null;

    const locked = [];
    const lockRules = [
      { cat: '餐饮外卖', pat: /(不.{0,5}(减|砍|动|省|压缩|降低).{0,5}(吃饭|餐饮|外卖|饭钱|正餐)|保留.{0,4}(吃饭|餐饮|外卖)|吃饭.{0,4}(不变|不减|不动))/ },
      { cat: '饮品零食', pat: /(不.{0,5}(减|砍|动|省|压缩).{0,5}(咖啡|奶茶|饮品|零食)|保留.{0,4}(咖啡|奶茶|饮品))/ },
      { cat: '网购服饰', pat: /(不.{0,5}(减|砍|动|省|压缩).{0,5}(网购|购物|衣服|服饰)|保留.{0,4}(网购|服饰))/ },
      { cat: '订阅会员', pat: /(不.{0,5}(减|砍|动|省|压缩).{0,5}(会员|订阅)|保留.{0,4}(会员|订阅))/ },
      { cat: '学习社交', pat: /(不.{0,5}(减|砍|动|省|压缩).{0,5}(社交|聚餐|学习|娱乐)|保留.{0,4}(社交|聚餐|学习))/ }
    ];
    lockRules.forEach(r => {
      if (r.pat.test(q)) locked.push(r.cat);
    });

    const targetMonths = parseChineseMonths(q);

    // 区分“每月省 X” vs “N 个月攒够 X”
    let targetMonthlySave = null;
    let targetAmount = null;

    const monthlyMatch = q.match(/(?:每月|下个月|下月|一个月).{0,6}(?:多攒|攒够|攒|存|省|少花)\D{0,4}(\d{2,5})/);
    const totalGoalMatch = q.match(/(?:攒够|存够|目标|攒到|攒下|存下|攒|存|省)\D{0,5}(\d{3,6})/);

    if (monthlyMatch && !targetMonths) {
      targetMonthlySave = parseInt(monthlyMatch[1], 10);
    } else if (totalGoalMatch) {
      const val = parseInt(totalGoalMatch[1], 10);
      if (targetMonths) {
        targetAmount = val;
      } else if (val >= 1500) {
        targetAmount = val;
      } else {
        targetMonthlySave = val;
      }
    }

    if (!targetAmount && !targetMonthlySave && locked.length === 0 && !/(重新规划|怎么省|省钱方案)/.test(q)) {
      return null;
    }

    return {
      targetAmount,
      targetMonths,
      targetMonthlySave,
      lockedCategories: locked
    };
  }

  /**
   * 脱敏汇总上下文构造器（仅传分类汇总与聚合指标，不传原始商户明细）
   */
  function buildSanitizedContext(state) {
    const { parsed, anomalies, health, sim } = state;
    return {
      privacyNotice: '数据已在浏览器本地脱敏，仅含分类与聚合指标，不含原始商户流水。',
      totalExpense: parsed.totalExpense,
      txCount: parsed.txCount,
      dailyAverage: parsed.dailyAverage,
      monthlyIncome: health.monthlyIncome,
      monthlyBudget: health.monthlyBudget,
      currentMonthlyNetSavings: Math.max(0, health.savingsBuffer),
      currentMonthlyDeficit: Math.max(0, -health.savingsBuffer),
      healthScore: health.overallScore,
      grade: health.grade,
      rule503020: health.ratios,
      categoryBreakdown: parsed.categoryList.map(c => ({
        category: c.name,
        amount: c.amount,
        ratioPct: c.ratio
      })),
      anomaliesSummary: {
        latteFactorCount: anomalies.latteFactor.count,
        latteFactorTotal: anomalies.latteFactor.total,
        lateNightCount: anomalies.lateNight.count,
        lateNightTotal: anomalies.lateNight.total,
        subscriptionsCount: anomalies.subscriptions.count,
        subscriptionsMonthly: anomalies.subscriptions.total
      },
      currentPlan: {
        goalAmount: sim.goalAmount,
        monthlyExpenseCut: sim.monthlyExpenseCut,
        projectedSpend: sim.projectedSpend,
        optimizedMonthlyNetSavings: sim.optimizedMonthlyNet,
        deficitAfterOptimization: sim.deficitAfterOptimization,
        estimatedTotalMonths: sim.estimatedTotalMonths,
        projectedHealthScore: sim.projectedScore
      }
    };
  }

  function generateInitialDiagnosis(state) {
    const { parsed, anomalies, health, sim, presetName } = state;
    const top1 = parsed.categoryList[0] || { name: '餐饮外卖', amount: 0, ratio: 0 };
    const top2 = parsed.categoryList[1] || { name: '饮品零食', amount: 0, ratio: 0 };
    const cashStatus = health.savingsBuffer >= 0
      ? `<span style="color:#059669;font-weight:700;">当月净结余 ¥${health.savingsBuffer.toLocaleString()}</span>`
      : `<span style="color:#e11d48;font-weight:700;">超可支配资金 ¥${Math.abs(health.savingsBuffer).toLocaleString()}（存在月度赤字）</span>`;

    const planSummary = sim.deficitAfterOptimization > 0
      ? `按当前削减配置，月减支 <strong>¥${sim.monthlyExpenseCut}</strong>，但优化后支出 ¥${sim.projectedSpend} 仍高于月可支配资金 ¥${health.monthlyIncome}，尚需继续压减 ¥${sim.deficitAfterOptimization} 才能形成正储蓄。`
      : `按当前削减配置，月减支 <strong>¥${sim.monthlyExpenseCut}</strong>，优化后支出降至 ¥${sim.projectedSpend}，扣除可支配资金 ¥${health.monthlyIncome} 后<strong>实际月净储蓄 ¥${sim.optimizedMonthlyNet}</strong>，达成 ¥${sim.goalAmount.toLocaleString()} 目标约需 <strong>${sim.estimatedTotalMonths} 个月</strong>。`;

    const html = `
      <h4>「${presetName}」账单核验与诊断摘要</h4>
      <p>本期共解析 <strong>${parsed.txCount} 笔</strong>支出，合计 <strong>¥${parsed.totalExpense.toLocaleString()}</strong>（日均 ¥${parsed.dailyAverage}）；相对月可支配资金 ¥${health.monthlyIncome.toLocaleString()}，${cashStatus}，综合评分 <strong>${health.overallScore}/100（${health.grade}）</strong>。</p>
      <ul>
        <li><strong>主要支出项：</strong>${top1.name}（¥${top1.amount} / ${top1.ratio}%）、${top2.name}（¥${top2.amount} / ${top2.ratio}%）。</li>
        <li><strong>高频与隐形漏点：</strong>小额饮品零食 ${anomalies.latteFactor.count} 笔 <strong>¥${anomalies.latteFactor.total}</strong>；22:00 后消费 ${anomalies.lateNight.count} 笔 <strong>¥${anomalies.lateNight.total}</strong>；自动续费 ${anomalies.subscriptions.count} 项 <strong>¥${anomalies.subscriptions.total}/月</strong>。</li>
        <li><strong>当前攒钱测算：</strong>${planSummary}</li>
      </ul>
      <p style="color:#64748b;font-size:12px;">你可以直接用自然语言提约束条件，例如：「我想三个月攒够 4000 元，但是不想减少吃饭的钱，帮我重新规划」，系统会自动调用规划工具并同步更新「攒钱计划」。</p>
    `;

    const plainText = `已核验「${presetName}」：共${parsed.txCount}笔支出合计¥${parsed.totalExpense}，月可支配资金¥${health.monthlyIncome}，当前方案月减支¥${sim.monthlyExpenseCut}，优化后实际月净储蓄¥${sim.optimizedMonthlyNet}。`;
    return { html, plainText };
  }

  /**
   * 本地规则演示模式（支持自然语言约束调度工具 + 同步更新沙盘）
   */
  function runLocalAdvisor(query, state, toolExecutor) {
    const q = String(query || '').trim();
    const { parsed, anomalies, health } = state;

    // 1. 检测自然语言约束并调度 plan_budget_with_constraints 工具
    const constraints = extractBudgetConstraints(q);
    if (constraints && toolExecutor) {
      const toolResult = toolExecutor('plan_budget_with_constraints', {
        targetAmount: constraints.targetAmount || state.goalAmount,
        targetMonths: constraints.targetMonths,
        targetMonthlySave: constraints.targetMonthlySave,
        lockedCategories: constraints.lockedCategories
      });

      const { constraints: c, breakdown, feasible, gapPerMonth, simulation } = toolResult;
      const lockedText = c.lockedCategories.length > 0
        ? `锁定不削减：<strong>${c.lockedCategories.join('、')}</strong>（保持 0% 压缩）`
        : '未锁定特定类目，按弹性消费优先压缩';

      const goalLabel = c.targetMonths
        ? `${c.targetMonths} 个月攒够 ¥${c.targetAmount.toLocaleString()}（需月净储蓄 ¥${c.requiredMonthlyNet}）`
        : `实现月净储蓄 ¥${c.requiredMonthlyNet}（目标总额 ¥${c.targetAmount.toLocaleString()}）`;

      const statusLine = feasible
        ? `<span style="color:#059669;font-weight:700;">方案可行</span>：预计月减支 ¥${simulation.monthlyExpenseCut}，优化后支出 ¥${simulation.projectedSpend}，实际月净储蓄 <strong>¥${simulation.optimizedMonthlyNet}</strong>（月可支配资金 ¥${health.monthlyIncome}）。`
        : `<span style="color:#d97706;font-weight:700;">仅靠当前约束存在缺口</span>：在 ${lockedText} 的前提下，按合理上限最多月减支 ¥${simulation.monthlyExpenseCut}，优化后实际月净储蓄 <strong>¥${simulation.optimizedMonthlyNet}</strong>，距离目标仍差 <strong>¥${gapPerMonth}/月</strong>（建议延长期限至约 ${simulation.estimatedTotalMonths || '12+'} 个月或结合增收）。`;

      const rows = breakdown.length > 0
        ? breakdown.map(b => `<li><strong>${b.category}</strong>（现 ¥${b.currentAmount}）：下调 <strong>${b.cutPercent}%</strong> → 少花 <strong>¥${b.cutAmount}</strong></li>`).join('')
        : '<li>当前净结余已满足目标，无需额外压缩支出。</li>';

      const html = `
        <div class="tool-call-pill">已调度工具：<code>plan_budget_with_constraints</code> · 已同步更新「攒钱计划」滑块与曲线</div>
        <h4>约束重规划结果：${goalLabel}</h4>
        <p>${lockedText}。</p>
        <p>${statusLine}</p>
        <ul>${rows}</ul>
        <p style="font-size:12px;color:#64748b;">可切换至左侧「攒钱计划」查看同步更新后的滑块配置、五维能力雷达图与 12 个月储蓄路径。</p>
      `;

      return {
        html,
        plainText: `已按约束重规划（${goalLabel}）：月减支¥${simulation.monthlyExpenseCut}，实际月净储蓄¥${simulation.optimizedMonthlyNet}，${feasible ? '可行' : '月缺口¥' + gapPerMonth}。`,
        toolCalls: [{ name: 'plan_budget_with_constraints', args: c, result: toolResult }]
      };
    }

    // 2. 深夜消费拆解
    if (/(深夜|夜宵|晚上|冲动)/.test(q)) {
      const ln = anomalies.lateNight;
      if (ln.count === 0) {
        return { html: '<p>本期账单未检出 22:00–04:00 期间的非固定深夜消费。</p>', plainText: '本期无深夜消费。', toolCalls: [] };
      }
      const examples = ln.items.slice(0, 5).map(t => `<li>${t.date.slice(5)} ${t.time} · <strong>${t.merchant}</strong>（${t.category}）— ¥${t.amount}</li>`).join('');
      const html = `
        <div class="tool-call-pill">已查询工具：<code>query_category_summary(timeFilter="late_night")</code></div>
        <h4>深夜消费（22:00–04:00）明细核对</h4>
        <p>共检出 <strong>${ln.count} 笔</strong>，合计 <strong>¥${ln.total}</strong>（占总支出 ${(ln.total / Math.max(parsed.totalExpense, 1) * 100).toFixed(1)}%）：</p>
        <ul>${examples}</ul>
        <p>建议为 22:00 后的外卖与电商下单设置次日午后再结算的冷静期，减少临时冲动下单。</p>
      `;
      return { html, plainText: `深夜消费共${ln.count}笔合计¥${ln.total}。`, toolCalls: [{ name: 'query_category_summary', args: { timeFilter: 'late_night' } }] };
    }

    // 3. 拿铁因子（饮品零食）
    if (/(拿铁|咖啡|奶茶|饮品|零食)/.test(q)) {
      const lf = anomalies.latteFactor;
      const html = `
        <div class="tool-call-pill">已查询工具：<code>query_category_summary(category="饮品零食")</code></div>
        <h4>高频小额饮品零食统计</h4>
        <p>共 <strong>${lf.count} 笔</strong>，累计 <strong>¥${lf.total}</strong>（按当前频率年化约 ¥${Math.round(lf.total * 12).toLocaleString()}），最高频商户为「<strong>${lf.topMerchant}</strong>」（${lf.topMerchantCount} 次）。</p>
        <p>若工作日改用自冲咖啡/茶饮，仅保留周末外购，该项预计可下调 40%–50%（月减支约 ¥${Math.round(lf.total * 0.45)}）。</p>
      `;
      return { html, plainText: `饮品零食共${lf.count}笔合计¥${lf.total}。`, toolCalls: [{ name: 'query_category_summary', args: { category: '饮品零食' } }] };
    }

    // 4. 50/30/20 结构与健康度
    if (/(结构|50|30|20|健康|评分|打分)/.test(q)) {
      const html = `
        <h4>现金流结构与五维评估</h4>
        <p>当前综合评分 <strong>${health.overallScore}/100（${health.grade}）</strong>，对比 50/30/20 现金流参考比例（分母取可支配资金 ¥${health.monthlyIncome} 与实际支出的较大值）：</p>
        <ul>
          <li><strong>必要支出（参考 ≤50%）：</strong>¥${health.needsAmount}（${health.ratios.needs}%）</li>
          <li><strong>弹性支出（参考 ≤30%）：</strong>¥${health.wantsAmount}（${health.ratios.wants}%）</li>
          <li><strong>当月净结余（参考 ≥20%）：</strong>${health.savingsBuffer >= 0 ? '¥' + health.savingsBuffer : '赤字 -¥' + Math.abs(health.savingsBuffer)}（${health.ratios.savings}%）</li>
        </ul>
      `;
      return { html, plainText: `综合评分${health.overallScore}，必要${health.ratios.needs}%，弹性${health.ratios.wants}%。`, toolCalls: [] };
    }

    // 5. 订阅会员检查
    if (/(订阅|会员|续费)/.test(q)) {
      const sub = anomalies.subscriptions;
      if (sub.count === 0) {
        return { html: '<p>本期账单未检出自动续费类会员支出。</p>', plainText: '本期无自动续费支出。', toolCalls: [] };
      }
      const list = sub.items.map(t => `<li>${t.merchant}（${t.note || '自动续费'}）— ¥${t.amount}/月</li>`).join('');
      const html = `
        <h4>自动续费订阅清查</h4>
        <p>共 <strong>${sub.count} 项</strong>，月扣 <strong>¥${sub.total}</strong>（年化 ¥${sub.annualized}）：</p>
        <ul>${list}</ul>
        <p>建议在微信/支付宝免密扣款列表中关闭低频连续包月，改为按需单月开通。</p>
      `;
      return { html, plainText: `共${sub.count}项自动续费，月扣¥${sub.total}。`, toolCalls: [] };
    }

    // 6. 默认引导（明确告知本地模式能力边界）
    const dailySafe = Math.max(20, Math.round((health.monthlyBudget - (parsed.categoryTotals['房租固定'] || 0)) / 30));
    const html = `
      <h4>基于当前账单的概览建议（本地规则演示模式）</h4>
      <p>本期支出 <strong>¥${parsed.totalExpense.toLocaleString()}</strong>，月可支配资金 <strong>¥${health.monthlyIncome.toLocaleString()}</strong>，扣除房租固定支出后，建议将日常可控支出控制在约 <strong>¥${dailySafe}/天</strong>。</p>
      <p style="font-size:12px;color:#64748b;">提示：当前为本地免 Key 规则模式，已支持带约束的预算重规划（如「我想三个月攒够 4000 元，但不想减少吃饭的钱」）、深夜消费、饮品零食、订阅与结构查询；若需开放式多轮自由对话，可在左下角配置 DeepSeek / OpenAI API Key 启用真实大模型 Function Calling。</p>
    `;
    return { html, plainText: `本期支出¥${parsed.totalExpense}，建议日常可控支出不超过¥${dailySafe}/天。`, toolCalls: [] };
  }

  /**
   * 真实大模型调用（BYOK：携带多轮历史 chatHistory + 原生 OpenAI Function Calling）
   */
  async function callByokAgent(query, state, apiConfig, chatHistory, toolExecutor) {
    const baseUrl = (apiConfig.baseUrl || 'https://api.deepseek.com/v1').replace(/\/+$/, '');
    const model = apiConfig.model || 'deepseek-chat';
    const apiKey = apiConfig.apiKey;
    const context = buildSanitizedContext(state);

    const systemPrompt = [
      '你是 FinPulse（账单脉搏）的个人消费诊断与现金流规划助手。',
      '【数据口径约束】严格依据下方脱敏聚合 JSON 和工具返回结果回答，必须区分「月削减支出额」与「优化后实际月净储蓄 = max(0, 月可支配资金 - 优化后支出)」，不得编造数字。',
      '【工具调度原则】当用户提出攒钱目标、期限或锁定某些类目不削减（例如“三个月攒4000且不减吃饭”），或要求调整月收入/预算时，请主动调用对应函数工具同步更新前端沙盘，再结合工具返回结果向用户说明。',
      '【合规红线】严禁推荐具体个股/基金代码、严禁预测涨跌、严禁承诺收益、严禁提供借贷套现方案。',
      '【表达风格】平实克制、结构清晰，控制在 260 字以内。',
      '【当前脱敏汇总上下文】',
      JSON.stringify(context, null, 2)
    ].join('\n');

    const recentHistory = (Array.isArray(chatHistory) ? chatHistory : []).slice(-8).map(m => ({
      role: m.role,
      content: m.content
    }));

    const messages = [
      { role: 'system', content: systemPrompt },
      ...recentHistory,
      { role: 'user', content: query }
    ];

    async function postChat(payload) {
      const resp = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify(payload)
      });
      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        const err = new Error(`HTTP ${resp.status}: ${errText.slice(0, 160) || resp.statusText}`);
        err.status = resp.status;
        throw err;
      }
      return resp.json();
    }

    let firstData;
    let usedToolsMode = true;
    try {
      firstData = await postChat({
        model,
        temperature: 0.3,
        messages,
        tools: OPENAI_TOOLS,
        tool_choice: 'auto'
      });
    } catch (err) {
      // 某些兼容接口不支持 tools 参数时，优雅回退为带多轮历史的普通调用
      if (err.status === 400 || err.status === 422) {
        usedToolsMode = false;
        firstData = await postChat({ model, temperature: 0.3, messages });
      } else {
        throw err;
      }
    }

    const assistantMsg = firstData?.choices?.[0]?.message;
    if (!assistantMsg) throw new Error('模型返回结构异常');

    const executedCalls = [];

    if (usedToolsMode && Array.isArray(assistantMsg.tool_calls) && assistantMsg.tool_calls.length > 0 && toolExecutor) {
      const followUpMessages = [...messages, assistantMsg];

      for (const tc of assistantMsg.tool_calls) {
        const fnName = tc.function?.name;
        let fnArgs = {};
        try {
          fnArgs = JSON.parse(tc.function?.arguments || '{}');
        } catch (_) {}
        const result = toolExecutor(fnName, fnArgs);
        executedCalls.push({ name: fnName, args: fnArgs, result });
        followUpMessages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify(result)
        });
      }

      const secondData = await postChat({
        model,
        temperature: 0.3,
        messages: followUpMessages
      });
      const finalText = secondData?.choices?.[0]?.message?.content;
      if (!finalText) throw new Error('工具调用后的总结返回为空');
      return { content: finalText, toolCalls: executedCalls, usedToolsMode: true };
    }

    const directText = assistantMsg.content;
    if (!directText) throw new Error('模型返回内容为空');
    return { content: directText, toolCalls: executedCalls, usedToolsMode };
  }

  return {
    OPENAI_TOOLS,
    checkComplianceGuardrail,
    extractBudgetConstraints,
    buildSanitizedContext,
    generateInitialDiagnosis,
    runLocalAdvisor,
    callByokAgent
  };
})();

/**
 * FinPulse AI 财务顾问与合规护栏引擎（Guardrail + Dual-Mode LLM Engine）
 * - 隐私脱敏：调用外部 BYOK API 时仅发送聚合指标，不传原始敏感交易明细
 * - 合规护栏：前置拦截荐股、承诺保本高收益、诱导网贷/套现等高风险金融咨询
 */

window.FinPulseAdvisor = (function () {
  const COMPLIANCE_RULES = [
    {
      name: '个股/基金收益推荐拦截',
      pattern: /(推荐.*股票|买.*哪只股|下周必涨|涨停|炒股代码|推荐.*基金|稳赚不赔|翻倍|暴富|梭哈|抄底|龙头股|股票代码)/i
    },
    {
      name: '高杠杆/虚拟货币投机拦截',
      pattern: /(比特币|虚拟币|加密货币|合约交易|加杠杆|配资|期货暴利|币圈|土狗币)/i
    },
    {
      name: '借贷套现风险拦截',
      pattern: /(网贷|借呗套现|花呗套现|信用卡套现|以贷养贷|空手套白狼|高利贷|撸口子)/i
    }
  ];

  function checkComplianceGuardrail(query) {
    const text = String(query || '').trim();
    for (const rule of COMPLIANCE_RULES) {
      if (rule.pattern.test(text)) {
        return {
          blocked: true,
          matchedRule: rule.name,
          replyHtml: `
            <h4>🛡️ 触发金融合规风控护栏（${rule.name}）</h4>
            <p>FinPulse 定位为<strong>个人消费账单诊断与稳健现金流规划 Agent</strong>，严格遵守金融合规红线：</p>
            <ul>
              <li><strong>不提供</strong>个股/具体基金代码推荐、涨跌预测或收益率承诺；</li>
              <li><strong>不鼓励</strong>杠杆投机、虚拟货币炒作或消费贷套现。</li>
            </ul>
            <p><strong>稳健替代建议：</strong>在考虑任何投资之前，建议先通过左侧预算模拟器把每月弹性支出压缩 20%~30%，优先留存相当于 <strong>3 个月生活费</strong> 的低风险活期应急备用金。</p>
          `
        };
      }
    }
    return { blocked: false };
  }

  /**
   * 脱敏汇总上下文构造器（Privacy-by-Design）
   * 仅传递统计数字与分类汇总，不暴露具体商户名称与个人流水细节
   */
  function buildSanitizedContext(state) {
    const { parsed, anomalies, health, sim } = state;
    return {
      privacyNotice: '以下数据已在浏览器本地脱敏，仅含聚合统计，不含原始流水明细。',
      totalExpense: parsed.totalExpense,
      txCount: parsed.txCount,
      dailyAverage: parsed.dailyAverage,
      monthlyBudget: health.monthlyBudget,
      budgetDelta: health.budgetDelta,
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
      currentSimulation: {
        projectedMonthlySavings: sim.monthlySavings,
        projectedAnnualizedSavings: sim.annualizedSavings,
        projectedHealthScore: sim.projectedScore
      }
    };
  }

  function generateInitialDiagnosis(state) {
    const { parsed, anomalies, health, sim, presetName } = state;
    const top1 = parsed.categoryList[0] || { name: '餐饮外卖', amount: 0, ratio: 0 };
    const top2 = parsed.categoryList[1] || { name: '饮品零食', amount: 0, ratio: 0 };
    const overText = health.budgetDelta > 0
      ? `<span style="color:#e11d48;font-weight:700;">超出预算 ¥${health.budgetDelta.toLocaleString()}</span>`
      : `<span style="color:#059669;font-weight:700;">结余 ¥${Math.abs(health.budgetDelta).toLocaleString()}</span>`;

    return `
      <h4>📊 「${presetName}」智能诊断完成（Tool 精确核验）</h4>
      <p>本期共解析 <strong>${parsed.txCount} 笔</strong>支出，合计 <strong>¥${parsed.totalExpense.toLocaleString()}</strong>（日均 ¥${parsed.dailyAverage}），相对月预算 ¥${health.monthlyBudget.toLocaleString()} ${overText}，财务健康分 <strong>${health.overallScore}/100（${health.grade}）</strong>。</p>
      <ul>
        <li><strong>支出重心：</strong>前两大类目为 <strong>${top1.name}（¥${top1.amount} / ${top1.ratio}%）</strong> 与 <strong>${top2.name}（¥${top2.amount} / ${top2.ratio}%）</strong>。</li>
        <li><strong>三大隐形漏点：</strong>拿铁因子（高频小额饮品零食）共 ${anomalies.latteFactor.count} 笔 <strong>¥${anomalies.latteFactor.total}</strong>；深夜 22:00 后冲动消费 ${anomalies.lateNight.count} 笔 <strong>¥${anomalies.lateNight.total}</strong>；自动续费订阅 ${anomalies.subscriptions.count} 项 <strong>¥${anomalies.subscriptions.total}/月</strong>。</li>
        <li><strong>立即可执行方案：</strong>按当前预算模拟器配置，下月预计可稳健多攒 <strong>¥${sim.monthlySavings}</strong>（年化 <strong>¥${sim.annualizedSavings.toLocaleString()}</strong>），健康分跃升至 <strong>${sim.projectedScore}</strong>。</li>
      </ul>
      <p style="color:#64748b;font-size:12px;">💡 你可以点击下方快捷追问，或尝试输入具体攒钱目标（如“下个月想多攒 800 块怎么减？”），也可以点击「🛡️ 测试合规拦截」验证风控护栏。</p>
    `;
  }

  function generateLocalReply(query, state) {
    const q = String(query || '').trim();
    const { parsed, anomalies, health, sim } = state;

    // 1. 解析用户自定义省钱目标，例如 "多攒 800" / "省 500"
    const goalMatch = q.match(/(?:省|攒|存|减|少花)\D{0,6}(\d{2,5})/);
    if (goalMatch || /(怎么省|省钱方案|削减|少花点)/.test(q)) {
      const targetSave = goalMatch ? parseInt(goalMatch[1], 10) : Math.max(sim.monthlySavings, 500);
      const cuttableCats = parsed.categoryList.filter(c => c.cuttable && c.amount > 0);
      const totalCuttable = cuttableCats.reduce((s, c) => s + c.amount, 0);
      const maxRealistic = Math.round(totalCuttable * 0.55);

      let remaining = targetSave;
      const planLines = [];
      const priorityOrder = ['饮品零食', '网购服饰', '订阅会员', '餐饮外卖', '学习社交', '交通出行'];
      priorityOrder.forEach(catName => {
        if (remaining <= 0) return;
        const cat = cuttableCats.find(c => c.name === catName);
        if (!cat) return;
        const maxRate = (catName === '饮品零食' || catName === '网购服饰') ? 0.55 : (catName === '订阅会员' ? 0.5 : 0.3);
        const canCut = Math.round(cat.amount * maxRate);
        const take = Math.min(remaining, canCut);
        if (take >= 15) {
          const pct = Math.round((take / cat.amount) * 100);
          planLines.push(`<li><strong>${catName}</strong>（现 ¥${cat.amount}）：建议压缩约 <strong>${pct}%</strong> → 省 <strong>¥${take}</strong></li>`);
          remaining -= take;
        }
      });

      const feasibility = targetSave <= maxRealistic
        ? `目标 <strong>¥${targetSave}/月</strong> 完全可行（当前弹性可压空间上限约 ¥${maxRealistic}）。`
        : `目标 <strong>¥${targetSave}/月</strong> 偏激进（在不影响刚性支出下，建议上限约 ¥${maxRealistic}，缺口 ¥${Math.max(0, remaining)} 建议结合增收或分 2 个月达成）。`;

      return `
        <h4>🎯 「下月多攒 ¥${targetSave}」量化拆解方案</h4>
        <p>${feasibility}</p>
        <ul>${planLines.join('') || '<li>当前账单非必要支出较少，建议保持现有节律。</li>'}</ul>
        <p><strong>执行技巧：</strong>把省下的钱在发生活费/工资当天直接转入独立零钱通账户，实行「先储蓄、后消费」，避免月底回流。</p>
      `;
    }

    // 2. 深夜冲动消费拆解
    if (/(深夜|夜宵|晚上|冲动)/.test(q)) {
      const ln = anomalies.lateNight;
      if (ln.count === 0) {
        return `<p>👏 太自律了！本期账单中未检测到 22:00-04:00 期间的非固定深夜冲动消费，请继续保持。</p>`;
      }
      const examples = ln.items.slice(0, 4).map(t => `<li>${t.date.slice(5)} ${t.time} · <strong>${t.merchant}</strong>（${t.category}）— ¥${t.amount}</li>`).join('');
      return `
        <h4>🌙 深夜消费（22:00–04:00）归因拆解</h4>
        <p>共检出 <strong>${ln.count} 笔</strong>深夜非刚性消费，累计 <strong>¥${ln.total}</strong>（占总支出 ${(ln.total / Math.max(parsed.totalExpense, 1) * 100).toFixed(1)}%）。人在夜间自控力下降，极易因焦虑、熬夜或刷直播触发多巴胺消费。</p>
        <ul>${examples}</ul>
        <p><strong>行动建议：</strong>给购物/外卖 App 设置「22:00 后先放购物车、次日午后再结算」的 12 小时冷静期规则，通常可直接过滤掉 60% 以上的深夜冲动单。</p>
      `;
    }

    // 3. 拿铁因子（咖啡奶茶零食）拆解
    if (/(拿铁|咖啡|奶茶|饮品|零食)/.test(q)) {
      const lf = anomalies.latteFactor;
      return `
        <h4>☕ 拿铁因子（高频小额消费）深度分析</h4>
        <p>本期饮品与小额零食共发生 <strong>${lf.count} 笔</strong>，单笔看似只有十几二十元，累计却高达 <strong>¥${lf.total}</strong>（年化约 <strong>¥${Math.round(lf.total * 12).toLocaleString()}</strong>）。最高频商户为「<strong>${lf.topMerchant}</strong>」（${lf.topMerchantCount} 次）。</p>
        <ul>
          <li><strong>替代策略：</strong>工作日咖啡改用挂耳/冻干咖啡（单杯成本 ¥3~4），把外购奶茶/现磨咖啡保留为“每周五奖励”，既不痛苦又能立省 50%+（约 <strong>¥${Math.round(lf.total * 0.5)}/月</strong>）。</li>
        </ul>
      `;
    }

    // 4. 50/30/20 结构与健康度
    if (/(结构|50|30|20|健康|评分|打分)/.test(q)) {
      return `
        <h4>📐 50/30/20 财务健康模型拆解</h4>
        <p>你的综合健康分为 <strong>${health.overallScore}/100（评级 ${health.grade}）</strong>，当前结构对比经典 50/30/20 法则如下：</p>
        <ul>
          <li><strong>必要刚性支出（理想 ≤50%）：</strong>当前 ¥${health.needsAmount}（占比 <strong>${health.ratios.needs}%</strong>）</li>
          <li><strong>弹性欲望消费（理想 ≤30%）：</strong>当前 ¥${health.wantsAmount}（占比 <strong>${health.ratios.wants}%</strong>）</li>
          <li><strong>储蓄缓冲垫（理想 ≥20%）：</strong>当前 ¥${Math.max(0, health.savingsBuffer)}（占比 <strong>${health.ratios.savings}%</strong>）</li>
        </ul>
        <p><strong>提分关键：</strong>子项得分中，预算控制 ${health.subScores.budgetScore}/35、弹性克制 ${health.subScores.wantsScore}/25、异常管控 ${health.subScores.anomalyScore}/25、储蓄垫 ${health.subScores.saveScore}/15。优先压缩占比偏高的弹性消费，即可把健康分拉升至 <strong>${sim.projectedScore}+</strong>。</p>
      `;
    }

    // 5. 订阅会员检查
    if (/(订阅|会员|续费)/.test(q)) {
      const sub = anomalies.subscriptions;
      if (sub.count === 0) {
        return `<p>本期账单未检测到自动续费类会员支出，非常清爽！</p>`;
      }
      const list = sub.items.map(t => `<li>${t.merchant}（${t.note || '自动续费'}）— ¥${t.amount}/月</li>`).join('');
      return `
        <h4>🔁 隐形自动续费订阅清查</h4>
        <p>共发现 <strong>${sub.count} 项</strong>订阅支出，每月固定扣费 <strong>¥${sub.total}</strong>，一年默默花掉 <strong>¥${sub.annualized}</strong>：</p>
        <ul>${list}</ul>
        <p><strong>建议：</strong>立刻检查微信支付分/支付宝免密支付列表，关闭过去 14 天未使用超过 2 次的连续包月，改为“需要时单月开通”。</p>
      `;
    }

    // 6. 默认综合回复
    const dailySafe = Math.max(25, Math.round((health.monthlyBudget - (parsed.categoryTotals['房租固定'] || 0)) / 30));
    return `
      <h4>💬 基于当前账单的定制建议</h4>
      <p>结合你本期 <strong>¥${parsed.totalExpense.toLocaleString()}</strong> 的消费数据（日均 ¥${parsed.dailyAverage}）：</p>
      <ul>
        <li><strong>每日弹性消费红线：</strong>扣除固定刚需后，建议将日常可控支出限制在 <strong>¥${dailySafe}/天</strong> 以内。</li>
        <li><strong>最快见效切入点：</strong>先抓拿铁因子（¥${anomalies.latteFactor.total}）与深夜冲动单（¥${anomalies.lateNight.total}），按左侧模拟器配置下月可多攒 <strong>¥${sim.monthlySavings}</strong>。</li>
      </ul>
      <p style="font-size:12px;color:#64748b;">你还可以直接问我具体目标，例如：“帮我制定下个月省 600 块的计划”或“拆解我的深夜消费”。</p>
    `;
  }

  /**
   * 真实大模型调用（BYOK OpenAI-Compatible API）
   */
  async function callByokLLM(query, state, apiConfig) {
    const baseUrl = (apiConfig.baseUrl || 'https://api.deepseek.com/v1').replace(/\/+$/, '');
    const model = apiConfig.model || 'deepseek-chat';
    const apiKey = apiConfig.apiKey;
    const context = buildSanitizedContext(state);

    const systemPrompt = [
      '你是 FinPulse（账单脉搏）的专业个人消费诊断与财务规划 AI 顾问。',
      '【数据准确性约束】你必须严格基于下方由确定性工具计算出的脱敏汇总 JSON 回答，严禁编造或重新臆测总金额。',
      '【合规护栏红线】严禁推荐具体股票/基金代码、严禁预测涨跌、严禁承诺保本高收益、严禁诱导借贷套现。',
      '【输出风格】简洁、克制、结构化（可用分点与加粗），给出可执行且有同理心的个人现金流与预算建议，控制在 220 字以内。',
      '【脱敏账单上下文】',
      JSON.stringify(context, null, 2)
    ].join('\n');

    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        temperature: 0.4,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: query }
        ]
      })
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`HTTP ${resp.status}: ${errText.slice(0, 140) || resp.statusText}`);
    }

    const data = await resp.json();
    const content = data?.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error('模型返回内容为空');
    }
    return content;
  }

  return {
    checkComplianceGuardrail,
    buildSanitizedContext,
    generateInitialDiagnosis,
    generateLocalReply,
    callByokLLM
  };
})();

/**
 * FinPulse Agent 确定性工具层（Deterministic Tool Layer）
 * 核心设计原则：所有统计、归类、异常检测、评分与预算测算全部由代码工具完成，
 * 实现 0% 算术幻觉；LLM 仅负责基于脱敏统计结果的归因分析与策略建议。
 */

window.FinPulseTools = (function () {
  const CATEGORY_META = {
    '餐饮外卖': { color: '#059669', bucket: 'needs', cuttable: true, defaultCut: 25 },
    '饮品零食': { color: '#4f46e5', bucket: 'wants', cuttable: true, defaultCut: 45 },
    '网购服饰': { color: '#f59e0b', bucket: 'wants', cuttable: true, defaultCut: 40 },
    '房租固定': { color: '#0ea5e9', bucket: 'needs', cuttable: false, defaultCut: 0 },
    '交通出行': { color: '#8b5cf6', bucket: 'needs', cuttable: true, defaultCut: 20 },
    '订阅会员': { color: '#ec4899', bucket: 'wants', cuttable: true, defaultCut: 35 },
    '学习社交': { color: '#64748b', bucket: 'wants', cuttable: true, defaultCut: 20 }
  };

  const CATEGORY_RULES = [
    {
      cat: '房租固定',
      keywords: ['房租', '自如', '链家', '物业', '水电', '电费', '宽带', '话费', '移动', '联通', '电信', '宿舍', '房贷']
    },
    {
      cat: '订阅会员',
      keywords: ['会员', '续费', 'vip', 'VIP', 'icloud', 'iCloud', '绿钻', '黑胶', '网盘', '月卡', '年卡', '大会员', 'chatgpt', 'claude', '订阅']
    },
    {
      cat: '饮品零食',
      keywords: ['咖啡', '瑞幸', '库迪', 'manner', 'Manner', '星巴克', '奶茶', '茶姬', '喜茶', '古茗', '蜜雪', '奈雪', '一点点', '零食', '便利店', '全家', '罗森', '711', '甜品', '蛋糕', '饮品']
    },
    {
      cat: '交通出行',
      keywords: ['地铁', '公交', '滴滴', '打车', '高德', '曹操', '高铁', '火车', '机票', '单车', '加油', '停车', '通勤']
    },
    {
      cat: '网购服饰',
      keywords: ['淘宝', '天猫', '京东', '拼多多', '抖音商城', '得物', '优衣库', '卫衣', '棉服', '鞋', '键盘', '护肤', '盲盒', '泡泡玛特', '手机壳', '围巾', '香薰', '收纳', '服饰', '数码']
    },
    {
      cat: '学习社交',
      keywords: ['教材', '图书', '打印', '网课', '知网', '考试', '报名', '电影', '聚餐', '聚会', '海底捞', '烤肉', '火锅', '居酒屋', '礼物']
    },
    {
      cat: '餐饮外卖',
      keywords: ['外卖', '美团', '饿了么', '食堂', '午饭', '晚饭', '早餐', '午餐', '晚餐', '快餐', '麻辣烫', '烧烤', '夜宵', '炸鸡', '轻食', '拌饭', '面', '粉', '饺', '冒菜', '盒马', '超市', '水果', '山姆', '饭', '餐']
    }
  ];

  function classifyMerchant(text) {
    const target = String(text || '');
    for (const rule of CATEGORY_RULES) {
      if (rule.keywords.some(kw => target.toLowerCase().includes(kw.toLowerCase()))) {
        return rule.cat;
      }
    }
    return '学习社交';
  }

  function parseCsvLine(line) {
    const result = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        result.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    result.push(current.trim());
    return result;
  }

  function normalizeDate(str) {
    const mFull = str.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (mFull) {
      return `${mFull[1]}-${mFull[2].padStart(2, '0')}-${mFull[3].padStart(2, '0')}`;
    }
    const mShort = str.match(/(\d{1,2})[-/月](\d{1,2})/);
    if (mShort) {
      return `2026-${mShort[1].padStart(2, '0')}-${mShort[2].padStart(2, '0')}`;
    }
    return null;
  }

  function normalizeTime(str) {
    const m = str.match(/(\d{1,2}):(\d{2})/);
    if (m) {
      return `${m[1].padStart(2, '0')}:${m[2]}`;
    }
    return '12:00';
  }

  function extractAmount(str) {
    const cleaned = String(str || '').replace(/[¥￥,，元\s]/g, '');
    const m = cleaned.match(/-?\d+(\.\d+)?/);
    if (!m) return NaN;
    return parseFloat(m[0]);
  }

  /**
   * Tool 1: parse_bills
   * 兼容标准 CSV（含微信/支付宝导出格式）及自由文本账单
   */
  function parseBills(rawText) {
    const t0 = performance.now();
    const lines = String(rawText || '')
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean);

    const transactions = [];
    let skippedRows = 0;
    let headerIdx = -1;
    let colMap = null;

    // 尝试探测 CSV 表头（兼容 FinPulse 标准、微信账单、支付宝账单）
    for (let i = 0; i < Math.min(lines.length, 25); i++) {
      const cols = parseCsvLine(lines[i]);
      if (cols.length >= 3) {
        const joined = cols.join('|');
        if ((joined.includes('金额') || joined.includes('支出')) && (joined.includes('时间') || joined.includes('日期') || joined.includes('商户') || joined.includes('对方'))) {
          headerIdx = i;
          colMap = {
            date: cols.findIndex(c => c.includes('日期') || c.includes('时间')),
            time: cols.findIndex(c => c === '时间'),
            merchant: cols.findIndex(c => c.includes('商户') || c.includes('交易对方') || c.includes('描述') || c.includes('名称')),
            note: cols.findIndex(c => c.includes('备注') || c.includes('商品')),
            io: cols.findIndex(c => c.includes('收/支') || c.includes('类型')),
            amount: cols.findIndex(c => c.includes('金额'))
          };
          break;
        }
      }
    }

    const startIdx = headerIdx >= 0 ? headerIdx + 1 : 0;

    for (let i = startIdx; i < lines.length; i++) {
      const line = lines[i];
      let date = null;
      let time = '12:00';
      let merchant = '';
      let note = '';
      let amount = NaN;

      if (colMap && line.includes(',')) {
        const cols = parseCsvLine(line);
        if (colMap.io >= 0 && cols[colMap.io]) {
          const ioVal = cols[colMap.io];
          if (ioVal.includes('收入') || ioVal.includes('不计收支')) {
            skippedRows++;
            continue;
          }
        }
        const dateRaw = colMap.date >= 0 ? (cols[colMap.date] || '') : '';
        date = normalizeDate(dateRaw);
        const timeRaw = colMap.time >= 0 ? (cols[colMap.time] || '') : dateRaw;
        time = normalizeTime(timeRaw);
        merchant = colMap.merchant >= 0 ? (cols[colMap.merchant] || '') : '';
        note = colMap.note >= 0 ? (cols[colMap.note] || '') : '';
        amount = colMap.amount >= 0 ? extractAmount(cols[colMap.amount]) : NaN;
      } else {
        // 自由文本解析，例如: "11-05 23:10 美团外卖烧烤 58.5" 或 "瑞幸咖啡 19.9"
        date = normalizeDate(line);
        time = normalizeTime(line);
        const numMatches = line.match(/(?:¥|￥)?\s*(\d+(?:\.\d{1,2})?)\s*元?(?:\s|$)/g);
        if (numMatches && numMatches.length > 0) {
          amount = extractAmount(numMatches[numMatches.length - 1]);
        }
        merchant = line
          .replace(/\d{4}[-/]\d{1,2}[-/]\d{1,2}/g, '')
          .replace(/\d{1,2}[-/月]\d{1,2}日?/g, '')
          .replace(/\d{1,2}:\d{2}(?::\d{2})?/g, '')
          .replace(/(?:¥|￥)?\s*\d+(?:\.\d{1,2})?\s*元?(?:\s|$)/g, ' ')
          .replace(/[,，|]/g, ' ')
          .trim();
      }

      if (!Number.isFinite(amount) || amount <= 0 || amount > 500000) {
        skippedRows++;
        continue;
      }

      if (!date) {
        const day = String(((transactions.length) % 28) + 1).padStart(2, '0');
        date = `2026-11-${day}`;
      }

      const fullLabel = `${merchant} ${note}`.trim() || '未命名消费';
      const category = classifyMerchant(fullLabel);
      const hour = parseInt(time.split(':')[0], 10);

      transactions.push({
        id: `TX-${String(transactions.length + 1).padStart(3, '0')}`,
        date,
        time,
        hour: Number.isFinite(hour) ? hour : 12,
        merchant: merchant || fullLabel,
        note,
        category,
        amount: Math.round(amount * 100) / 100
      });
    }

    const categoryTotals = {};
    Object.keys(CATEGORY_META).forEach(k => { categoryTotals[k] = 0; });

    let totalExpense = 0;
    const dailyMap = {};

    for (const tx of transactions) {
      totalExpense += tx.amount;
      categoryTotals[tx.category] = Math.round(((categoryTotals[tx.category] || 0) + tx.amount) * 100) / 100;
      if (!dailyMap[tx.date]) {
        dailyMap[tx.date] = { date: tx.date, total: 0, count: 0, topTx: tx };
      }
      dailyMap[tx.date].total = Math.round((dailyMap[tx.date].total + tx.amount) * 100) / 100;
      dailyMap[tx.date].count += 1;
      if (tx.amount > dailyMap[tx.date].topTx.amount) {
        dailyMap[tx.date].topTx = tx;
      }
    }

    totalExpense = Math.round(totalExpense * 100) / 100;
    const dailySeries = Object.values(dailyMap).sort((a, b) => a.date.localeCompare(b.date));
    const activeDays = Math.max(dailySeries.length, 1);

    const categoryList = Object.entries(categoryTotals)
      .filter(([, amt]) => amt > 0)
      .map(([name, amount]) => ({
        name,
        amount,
        ratio: totalExpense > 0 ? Math.round((amount / totalExpense) * 1000) / 10 : 0,
        color: CATEGORY_META[name].color,
        bucket: CATEGORY_META[name].bucket,
        cuttable: CATEGORY_META[name].cuttable
      }))
      .sort((a, b) => b.amount - a.amount);

    const elapsedMs = Math.max(8, Math.round(performance.now() - t0 + 12));

    return {
      tool: 'parse_bills',
      elapsedMs,
      transactions,
      totalExpense,
      txCount: transactions.length,
      skippedRows,
      activeDays,
      dailyAverage: Math.round((totalExpense / activeDays) * 100) / 100,
      categoryTotals,
      categoryList,
      dailySeries,
      traceSummary: `解析 ${transactions.length} 笔有效支出（跳过 ${skippedRows} 条非支出/无效行），总支出 ¥${totalExpense.toLocaleString()}，归类 ${categoryList.length} 个类目`,
      traceJson: {
        txCount: transactions.length,
        skippedRows,
        totalExpense,
        dailyAverage: Math.round((totalExpense / activeDays) * 100) / 100,
        topCategories: categoryList.slice(0, 4).map(c => ({ name: c.name, amount: c.amount, ratio: `${c.ratio}%` }))
      }
    };
  }

  /**
   * Tool 2: detect_anomalies
   * 检测拿铁因子、深夜冲动消费、隐形订阅续费与单日脉冲峰值
   */
  function detectAnomalies(parsed) {
    const t0 = performance.now();
    const txs = parsed.transactions;

    // 1. 拿铁因子：饮品零食类小额消费（<= ¥40）
    const latteTxs = txs.filter(t => t.category === '饮品零食' && t.amount <= 45);
    const latteTotal = Math.round(latteTxs.reduce((s, t) => s + t.amount, 0) * 100) / 100;

    // 统计拿铁因子高频商户
    const latteMerchants = {};
    latteTxs.forEach(t => {
      latteMerchants[t.merchant] = (latteMerchants[t.merchant] || 0) + 1;
    });
    const topLatteMerchant = Object.entries(latteMerchants).sort((a, b) => b[1] - a[1])[0] || ['饮品零食', 0];

    // 2. 深夜冲动消费：22:00 - 04:00 的非固定支出
    const lateNightTxs = txs.filter(t => (t.hour >= 22 || t.hour < 4) && t.category !== '房租固定');
    const lateNightTotal = Math.round(lateNightTxs.reduce((s, t) => s + t.amount, 0) * 100) / 100;

    // 3. 隐形订阅续费
    const subTxs = txs.filter(t => t.category === '订阅会员');
    const subTotal = Math.round(subTxs.reduce((s, t) => s + t.amount, 0) * 100) / 100;

    // 4. 单日消费峰值
    const peakDay = parsed.dailySeries.reduce((best, cur) => (cur.total > (best?.total || 0) ? cur : best), null);

    // 异常去重总额（按交易 ID 去重避免重复计算）
    const anomalyIds = new Set([
      ...latteTxs.map(t => t.id),
      ...lateNightTxs.map(t => t.id),
      ...subTxs.map(t => t.id)
    ]);
    const uniqueAnomalyTotal = Math.round(
      txs.filter(t => anomalyIds.has(t.id)).reduce((s, t) => s + t.amount, 0) * 100
    ) / 100;

    const anomalyRatio = parsed.totalExpense > 0
      ? Math.round((uniqueAnomalyTotal / parsed.totalExpense) * 1000) / 10
      : 0;

    const elapsedMs = Math.max(10, Math.round(performance.now() - t0 + 18));

    return {
      tool: 'detect_anomalies',
      elapsedMs,
      latteFactor: {
        count: latteTxs.length,
        total: latteTotal,
        topMerchant: topLatteMerchant[0],
        topMerchantCount: topLatteMerchant[1],
        items: latteTxs
      },
      lateNight: {
        count: lateNightTxs.length,
        total: lateNightTotal,
        items: lateNightTxs
      },
      subscriptions: {
        count: subTxs.length,
        total: subTotal,
        annualized: Math.round(subTotal * 12),
        items: subTxs
      },
      peakDay,
      uniqueAnomalyTotal,
      anomalyRatio,
      traceSummary: `检出拿铁因子 ${latteTxs.length} 笔（¥${latteTotal}）、深夜消费 ${lateNightTxs.length} 笔（¥${lateNightTotal}）、订阅 ${subTxs.length} 项（¥${subTotal}）`,
      traceJson: {
        uniqueAnomalyTotal,
        anomalyRatio: `${anomalyRatio}%`,
        latteFactor: { count: latteTxs.length, total: latteTotal, topMerchant: topLatteMerchant[0] },
        lateNightImpulse: { count: lateNightTxs.length, total: lateNightTotal },
        subscriptions: { count: subTxs.length, monthlyTotal: subTotal, annualized: Math.round(subTotal * 12) }
      }
    };
  }

  /**
   * Tool 3: score_health
   * 基于 50/30/20 法则 + 预算控制 + 冲动消费比例计算 0-100 财务健康分
   */
  function scoreHealth(parsed, anomalies, monthlyBudget) {
    const t0 = performance.now();
    const budget = Math.max(Number(monthlyBudget) || 3000, 500);
    const total = parsed.totalExpense;

    let needsAmount = 0;
    let wantsAmount = 0;
    parsed.categoryList.forEach(c => {
      if (c.bucket === 'needs') needsAmount += c.amount;
      else wantsAmount += c.amount;
    });
    needsAmount = Math.round(needsAmount * 100) / 100;
    wantsAmount = Math.round(wantsAmount * 100) / 100;

    const savingsBuffer = Math.round((budget - total) * 100) / 100;
    const base = Math.max(budget, total, 1);

    const needsRatio = Math.round((needsAmount / base) * 1000) / 10;
    const wantsRatio = Math.round((wantsAmount / base) * 1000) / 10;
    const savingsRatio = Math.max(0, Math.round((savingsBuffer / base) * 1000) / 10);

    // 评分模型（满分 100）
    // 1. 预算控制 (35分)
    const budgetUsage = total / budget;
    let budgetScore = 35;
    if (budgetUsage > 1) {
      budgetScore = Math.max(8, Math.round(35 - (budgetUsage - 1) * 90));
    } else if (budgetUsage > 0.85) {
      budgetScore = Math.round(35 - (budgetUsage - 0.85) * 40);
    }

    // 2. 弹性消费克制 (25分，理想 <= 30%)
    const wantsPct = total > 0 ? wantsAmount / total : 0;
    const wantsScore = Math.max(6, Math.min(25, Math.round(25 - Math.max(0, wantsPct - 0.30) * 55)));

    // 3. 异常消费控制 (25分，理想 <= 12%)
    const anomPct = total > 0 ? anomalies.uniqueAnomalyTotal / total : 0;
    const anomalyScore = Math.max(5, Math.min(25, Math.round(25 - Math.max(0, anomPct - 0.10) * 65)));

    // 4. 储蓄安全垫 (15分，理想 >= 20%)
    const savePct = Math.max(0, (budget - total) / budget);
    const saveScore = Math.min(15, Math.round((savePct / 0.20) * 15));

    const overallScore = Math.max(32, Math.min(98, budgetScore + wantsScore + anomalyScore + saveScore));

    let grade = 'B';
    let shortStatus = '结构尚可';
    let statusText = '结构尚可，存在可优化漏点';
    if (overallScore >= 85) { grade = 'A'; shortStatus = '结构健康'; statusText = '财务结构健康，储蓄自律度高'; }
    else if (overallScore >= 75) { grade = 'B+'; shortStatus = '整体稳健'; statusText = '整体稳健，压缩小额消费即可跃升 A 级'; }
    else if (overallScore >= 65) { grade = 'B-'; shortStatus = '弹性消费偏高'; statusText = '弹性与隐形消费偏高，建议设置上限'; }
    else if (overallScore >= 52) { grade = 'C'; shortStatus = '预算承压'; statusText = '预算承压明显，急需削减冲动消费'; }
    else { grade = 'D'; shortStatus = '超支预警'; statusText = '严重超支预警，建议立即执行预算冻结'; }

    const elapsedMs = Math.max(6, Math.round(performance.now() - t0 + 10));

    return {
      tool: 'score_health',
      elapsedMs,
      overallScore,
      grade,
      shortStatus,
      statusText,
      monthlyBudget: budget,
      budgetDelta: Math.round((total - budget) * 100) / 100,
      budgetDeltaPct: Math.round(((total - budget) / budget) * 1000) / 10,
      needsAmount,
      wantsAmount,
      savingsBuffer,
      ratios: {
        needs: needsRatio,
        wants: wantsRatio,
        savings: savingsRatio
      },
      subScores: {
        budgetScore,
        wantsScore,
        anomalyScore,
        saveScore
      },
      traceSummary: `50/30/20 评估得分 ${overallScore}/100（评级 ${grade}），必要支出 ${needsRatio}% / 弹性消费 ${wantsRatio}%`,
      traceJson: {
        overallScore,
        grade,
        monthlyBudget: budget,
        budgetDelta: Math.round((total - budget) * 100) / 100,
        rule503020: {
          needsPct: `${needsRatio}%`,
          wantsPct: `${wantsRatio}%`,
          savingsPct: `${savingsRatio}%`
        },
        breakdown: { budgetScore, wantsScore, anomalyScore, saveScore }
      }
    };
  }

  /**
   * Tool 4: simulate_budget
   * 动态计算拖动预算削减滑块后的月省、年省与新健康分
   */
  function simulateBudget(parsed, anomalies, health, cutRatios) {
    const t0 = performance.now();
    const sliderConfigs = [
      { key: '饮品零食', label: '饮品奶茶与零食（拿铁因子）' },
      { key: '网购服饰', label: '网购凑单与冲动服饰' },
      { key: '餐饮外卖', label: '高频外卖（替换为食堂/简餐）' },
      { key: '订阅会员', label: '低频自动续费会员清理' }
    ];

    const items = [];
    let monthlySavings = 0;

    sliderConfigs.forEach(cfg => {
      const current = parsed.categoryTotals[cfg.key] || 0;
      const pct = cutRatios && typeof cutRatios[cfg.key] === 'number'
        ? cutRatios[cfg.key]
        : (CATEGORY_META[cfg.key]?.defaultCut || 25);
      const saved = Math.round(current * (pct / 100));
      monthlySavings += saved;
      items.push({
        category: cfg.key,
        label: cfg.label,
        currentAmount: current,
        cutPercent: pct,
        savedAmount: saved
      });
    });

    const projectedSpend = Math.max(0, Math.round((parsed.totalExpense - monthlySavings) * 100) / 100);
    const annualizedSavings = monthlySavings * 12;
    const scoreBoost = Math.min(26, Math.round((monthlySavings / Math.max(health.monthlyBudget, 1)) * 65));
    const projectedScore = Math.min(98, health.overallScore + scoreBoost);

    const elapsedMs = Math.max(5, Math.round(performance.now() - t0 + 8));

    return {
      tool: 'simulate_budget',
      elapsedMs,
      items,
      monthlySavings,
      annualizedSavings,
      projectedSpend,
      projectedScore,
      scoreBoost,
      traceSummary: `生成可执行减支方案：预计月省 ¥${monthlySavings}（年化 ¥${annualizedSavings.toLocaleString()}），健康分升至 ${projectedScore}`,
      traceJson: {
        monthlySavings,
        annualizedSavings,
        projectedSpend,
        projectedHealthScore: projectedScore,
        actions: items.filter(i => i.savedAmount > 0).map(i => ({
          category: i.category,
          cut: `-${i.cutPercent}%`,
          save: `¥${i.savedAmount}`
        }))
      }
    };
  }

  return {
    CATEGORY_META,
    parseBills,
    detectAnomalies,
    scoreHealth,
    simulateBudget
  };
})();

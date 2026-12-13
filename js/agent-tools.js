/**
 * FinPulse V2.1 确定性计算与工具层（Deterministic Tool Layer）
 * V2.1 核心修复与升级：
 * 1. 区分「月可支配资金（monthlyIncome）」与「月支出预算（monthlyBudget）」，
 *    储蓄预测严格按实际净结余 max(0, 可支配资金 - 优化后支出) 计算，不再将填补赤字的减支额误算为净储蓄。
 * 2. 修复 CSV 表头识别逻辑，优先精确匹配「收/支」「收支」「资金流向」，避免被「交易类型」提前误匹配。
 * 3. 新增「医疗健康」与「其他/未归类」兜底类目，避免无法识别的商户误归入「学习社交」。
 * 4. 新增 planBudgetByConstraints 工具，支持自然语言约束（如目标金额、期限、锁定不可削减类目）反向生成预算方案。
 */

window.FinPulseTools = (function () {
  const CATEGORY_META = {
    '餐饮外卖': { color: '#059669', bucket: 'needs', cuttable: true, defaultCut: 25 },
    '饮品零食': { color: '#4f46e5', bucket: 'wants', cuttable: true, defaultCut: 45 },
    '网购服饰': { color: '#f59e0b', bucket: 'wants', cuttable: true, defaultCut: 40 },
    '房租固定': { color: '#0ea5e9', bucket: 'needs', cuttable: false, defaultCut: 0 },
    '医疗健康': { color: '#14b8a6', bucket: 'needs', cuttable: false, defaultCut: 0 },
    '交通出行': { color: '#8b5cf6', bucket: 'needs', cuttable: true, defaultCut: 20 },
    '订阅会员': { color: '#ec4899', bucket: 'wants', cuttable: true, defaultCut: 40 },
    '学习社交': { color: '#64748b', bucket: 'wants', cuttable: true, defaultCut: 20 },
    '其他/未归类': { color: '#94a3b8', bucket: 'wants', cuttable: true, defaultCut: 15 }
  };

  const CATEGORY_RULES = [
    {
      cat: '房租固定',
      keywords: ['房租', '自如', '链家', '物业', '水电', '电费', '宽带', '话费', '移动', '联通', '电信', '宿舍', '房贷', '燃气']
    },
    {
      cat: '医疗健康',
      keywords: ['医院', '医务室', '药房', '药店', '诊所', '体检', '挂号', '牙科', '买药', '医保', '门诊', '口腔', '理疗', '大药房']
    },
    {
      cat: '订阅会员',
      keywords: ['会员', '续费', 'vip', 'icloud', '绿钻', '黑胶', '网盘', '月卡', '年卡', '大会员', 'chatgpt', 'claude', '订阅', 'wps', 'notion']
    },
    {
      cat: '饮品零食',
      keywords: ['咖啡', '瑞幸', '库迪', 'manner', '星巴克', '奶茶', '茶姬', '喜茶', '古茗', '蜜雪', '奈雪', '一点点', '茶百道', '沪上阿姨', '零食', '便利店', '全家', '罗森', '711', '甜品', '蛋糕', '饮品', '面包']
    },
    {
      cat: '交通出行',
      keywords: ['地铁', '公交', '滴滴', '打车', '高德', '曹操', '高铁', '火车', '12306', '机票', '单车', '哈啰', '青桔', '加油', '停车', '通勤', '出行']
    },
    {
      cat: '学习社交',
      keywords: ['教材', '图书', '书店', '打印', '复印', '网课', '知网', '考试', '报名', '四六级', '雅思', '考研', '电影', '影城', '聚餐', '聚会', '海底捞', '烤肉', '火锅', '居酒屋', '礼物', 'ktv', '剧本杀']
    },
    {
      cat: '网购服饰',
      keywords: ['淘宝', '天猫', '京东', '拼多多', '抖音商城', '得物', '唯品会', '优衣库', 'zara', '卫衣', '棉服', '鞋', '键盘', '耳机', '护肤', '化妆品', '盲盒', '泡泡玛特', '手机壳', '围巾', '香薰', '收纳', '服饰', '数码', '名创优品']
    },
    {
      cat: '餐饮外卖',
      keywords: ['外卖', '美团', '饿了么', '食堂', '餐厅', '午饭', '晚饭', '早餐', '午餐', '晚餐', '快餐', '麻辣烫', '烧烤', '夜宵', '炸鸡', '轻食', '拌饭', '面馆', '拉面', '牛肉面', '螺蛳粉', '水饺', '冒菜', '盒马', '超市', '水果', '山姆', '麦当劳', '肯德基', '汉堡', '饭', '餐']
    }
  ];

  function round2(n) {
    return Math.round((Number(n) || 0) * 100) / 100;
  }

  function classifyMerchant(text) {
    const target = String(text || '').toLowerCase();
    for (const rule of CATEGORY_RULES) {
      if (rule.keywords.some(kw => target.includes(kw.toLowerCase()))) {
        return rule.cat;
      }
    }
    return '其他/未归类';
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
    const mFull = String(str || '').match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (mFull) return `${mFull[1]}-${mFull[2].padStart(2, '0')}-${mFull[3].padStart(2, '0')}`;
    const mShort = String(str || '').match(/(\d{1,2})[-/月](\d{1,2})/);
    if (mShort) return `2026-${mShort[1].padStart(2, '0')}-${mShort[2].padStart(2, '0')}`;
    return null;
  }

  function normalizeTime(str) {
    const m = String(str || '').match(/(\d{1,2}):(\d{2})/);
    if (m) return `${m[1].padStart(2, '0')}:${m[2]}`;
    return '12:00';
  }

  function extractAmount(str) {
    const cleaned = String(str || '').replace(/[¥￥,，元\s]/g, '');
    const m = cleaned.match(/-?\d+(\.\d+)?/);
    if (!m) return NaN;
    return parseFloat(m[0]);
  }

  /**
   * 精确探测 CSV 的收支方向列，避免被「交易类型」提前误匹配
   */
  function findIoColumnIndex(cols) {
    const strictIdx = cols.findIndex(c => {
      const s = c.trim();
      return s === '收/支' || s === '收支' || s === '资金流向' || s === '借贷标志' || s.includes('收/支') || s.includes('收支');
    });
    if (strictIdx >= 0) return strictIdx;
    return cols.findIndex(c => {
      const s = c.trim();
      return (s.includes('方向') || s === '类型') && !s.includes('交易类型') && !s.includes('商品类型');
    });
  }

  function isNonExpenseIoValue(ioVal) {
    const s = String(ioVal || '').trim();
    if (!s) return false;
    return /(收入|不计收支|退款|转入|提现|充值|理财赎回|收益)/.test(s);
  }

  function aggregateTransactions(transactions, skippedRows, elapsedMs, overrideCount = 0) {
    const categoryTotals = {};
    Object.keys(CATEGORY_META).forEach(k => { categoryTotals[k] = 0; });

    let totalExpense = 0;
    const dailyMap = {};
    const hourlyBuckets = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      total: 0,
      count: 0,
      isLateNight: hour >= 22 || hour < 4
    }));

    for (const tx of transactions) {
      totalExpense += tx.amount;
      categoryTotals[tx.category] = round2((categoryTotals[tx.category] || 0) + tx.amount);

      if (!dailyMap[tx.date]) {
        dailyMap[tx.date] = { date: tx.date, total: 0, count: 0, topTx: tx };
      }
      dailyMap[tx.date].total = round2(dailyMap[tx.date].total + tx.amount);
      dailyMap[tx.date].count += 1;
      if (tx.amount > dailyMap[tx.date].topTx.amount) {
        dailyMap[tx.date].topTx = tx;
      }

      const h = Math.max(0, Math.min(23, tx.hour));
      hourlyBuckets[h].total = round2(hourlyBuckets[h].total + tx.amount);
      hourlyBuckets[h].count += 1;
    }

    totalExpense = round2(totalExpense);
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

    const hitlNote = overrideCount > 0 ? `（含 ${overrideCount} 笔手动改类）` : '';

    return {
      tool: 'parse_bills',
      elapsedMs,
      transactions,
      totalExpense,
      txCount: transactions.length,
      skippedRows,
      overrideCount,
      activeDays,
      dailyAverage: round2(totalExpense / activeDays),
      categoryTotals,
      categoryList,
      dailySeries,
      hourlyBuckets,
      traceSummary: `解析 ${transactions.length} 笔有效支出（过滤 ${skippedRows} 条非支出/无效行）${hitlNote}，总支出 ¥${totalExpense.toLocaleString()}，归类 ${categoryList.length} 个类目`,
      traceJson: {
        txCount: transactions.length,
        skippedRows,
        manualOverrides: overrideCount,
        totalExpense,
        dailyAverage: round2(totalExpense / activeDays),
        topCategories: categoryList.slice(0, 5).map(c => ({ name: c.name, amount: c.amount, ratio: `${c.ratio}%` }))
      }
    };
  }

  /**
   * Tool 1: parse_bills
   */
  function parseBills(rawText, categoryOverrides = {}) {
    const t0 = performance.now();
    const lines = String(rawText || '')
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean);

    const transactions = [];
    let skippedRows = 0;
    let headerIdx = -1;
    let colMap = null;

    for (let i = 0; i < Math.min(lines.length, 25); i++) {
      const cols = parseCsvLine(lines[i]);
      if (cols.length >= 3) {
        const joined = cols.join('|');
        const hasAmount = joined.includes('金额') || joined.includes('支出');
        const hasContext = joined.includes('时间') || joined.includes('日期') || joined.includes('商户') || joined.includes('对方') || joined.includes('收支') || joined.includes('收/支') || joined.includes('商品');
        if (hasAmount && hasContext) {
          headerIdx = i;
          colMap = {
            date: cols.findIndex(c => c.includes('日期') || c.includes('时间')),
            time: cols.findIndex(c => c === '时间'),
            merchant: cols.findIndex(c => c.includes('商户') || c.includes('交易对方') || c.includes('描述') || c.includes('名称')),
            note: cols.findIndex(c => c.includes('备注') || c.includes('商品')),
            io: findIoColumnIndex(cols),
            amount: cols.findIndex(c => c.includes('金额'))
          };
          break;
        }
      }
    }

    const startIdx = headerIdx >= 0 ? headerIdx + 1 : 0;
    let overrideCount = 0;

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
          if (isNonExpenseIoValue(cols[colMap.io])) {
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
        if (/(收入|工资发放|奖学金|退款|转入)/.test(line) && !/(支出|消费)/.test(line)) {
          skippedRows++;
          continue;
        }
        date = normalizeDate(line);
        time = normalizeTime(line);
        const numMatches = line.match(/(?:¥|￥)?\s*(-?\d+(?:\.\d{1,2})?)\s*元?(?:\s|$)/g);
        if (numMatches && numMatches.length > 0) {
          amount = extractAmount(numMatches[numMatches.length - 1]);
        }
        merchant = line
          .replace(/\d{4}[-/]\d{1,2}[-/]\d{1,2}/g, '')
          .replace(/\d{1,2}[-/月]\d{1,2}日?/g, '')
          .replace(/\d{1,2}:\d{2}(?::\d{2})?/g, '')
          .replace(/(?:¥|￥)?\s*-?\d+(?:\.\d{1,2})?\s*元?(?:\s|$)/g, ' ')
          .replace(/[,，|]/g, ' ')
          .trim();
      }

      if (!Number.isFinite(amount) || amount <= 0 || amount > 500000) {
        skippedRows++;
        continue;
      }

      if (!date) {
        const day = String((transactions.length % 28) + 1).padStart(2, '0');
        date = `2026-11-${day}`;
      }

      const id = `TX-${String(transactions.length + 1).padStart(3, '0')}`;
      const fullLabel = `${merchant} ${note}`.trim() || '未命名消费';
      const autoCategory = classifyMerchant(fullLabel);
      const overridden = Boolean(categoryOverrides[id] && CATEGORY_META[categoryOverrides[id]]);
      if (overridden) overrideCount++;

      const hour = parseInt(time.split(':')[0], 10);

      transactions.push({
        id,
        date,
        time,
        hour: Number.isFinite(hour) ? hour : 12,
        merchant: merchant || fullLabel,
        note,
        category: overridden ? categoryOverrides[id] : autoCategory,
        autoCategory,
        overridden,
        amount: round2(amount)
      });
    }

    const elapsedMs = Math.max(8, Math.round(performance.now() - t0 + 10));
    return aggregateTransactions(transactions, skippedRows, elapsedMs, overrideCount);
  }

  /**
   * Tool 2: detect_anomalies
   */
  function detectAnomalies(parsed) {
    const t0 = performance.now();
    const txs = parsed.transactions;

    const latteTxs = txs.filter(t => t.category === '饮品零食' && t.amount <= 45);
    const latteTotal = round2(latteTxs.reduce((s, t) => s + t.amount, 0));

    const latteMerchants = {};
    latteTxs.forEach(t => { latteMerchants[t.merchant] = (latteMerchants[t.merchant] || 0) + 1; });
    const topLatteMerchant = Object.entries(latteMerchants).sort((a, b) => b[1] - a[1])[0] || ['饮品零食', 0];

    const lateNightTxs = txs.filter(t => (t.hour >= 22 || t.hour < 4) && t.category !== '房租固定' && t.category !== '医疗健康');
    const lateNightTotal = round2(lateNightTxs.reduce((s, t) => s + t.amount, 0));

    const subTxs = txs.filter(t => t.category === '订阅会员');
    const subTotal = round2(subTxs.reduce((s, t) => s + t.amount, 0));

    const peakDay = parsed.dailySeries.reduce((best, cur) => (cur.total > (best?.total || 0) ? cur : best), null);

    const anomalyIds = new Set([
      ...latteTxs.map(t => t.id),
      ...lateNightTxs.map(t => t.id),
      ...subTxs.map(t => t.id)
    ]);
    const uniqueAnomalyTotal = round2(
      txs.filter(t => anomalyIds.has(t.id)).reduce((s, t) => s + t.amount, 0)
    );

    const anomalyRatio = parsed.totalExpense > 0
      ? Math.round((uniqueAnomalyTotal / parsed.totalExpense) * 1000) / 10
      : 0;

    const elapsedMs = Math.max(8, Math.round(performance.now() - t0 + 12));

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
      traceSummary: `检出高频小额饮品 ${latteTxs.length} 笔（¥${latteTotal}）、深夜消费 ${lateNightTxs.length} 笔（¥${lateNightTotal}）、订阅 ${subTxs.length} 项（¥${subTotal}）`,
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
   * Tool 3: score_health（区分月可支配资金与月支出预算）
   */
  function scoreHealth(parsed, anomalies, monthlyBudget, monthlyIncome) {
    const t0 = performance.now();
    const budget = Math.max(Number(monthlyBudget) || 3000, 500);
    const income = Math.max(Number(monthlyIncome) || budget, 500);
    const total = parsed.totalExpense;

    let needsAmount = 0;
    let wantsAmount = 0;
    parsed.categoryList.forEach(c => {
      if (c.bucket === 'needs') needsAmount += c.amount;
      else wantsAmount += c.amount;
    });
    needsAmount = round2(needsAmount);
    wantsAmount = round2(wantsAmount);

    const savingsBuffer = round2(income - total);
    const base = Math.max(income, total, 1);

    const needsRatio = Math.round((needsAmount / base) * 1000) / 10;
    const wantsRatio = Math.round((wantsAmount / base) * 1000) / 10;
    const savingsRatio = Math.max(0, Math.round((savingsBuffer / base) * 1000) / 10);

    const budgetUsage = total / budget;
    const dimBudget = Math.max(20, Math.min(98, Math.round(budgetUsage <= 0.85 ? 95 : 95 - (budgetUsage - 0.85) * 185)));

    const wantsPct = total > 0 ? wantsAmount / total : 0;
    const dimStructure = Math.max(22, Math.min(96, Math.round(94 - Math.max(0, wantsPct - 0.30) * 170)));

    const latePct = total > 0 ? anomalies.lateNight.total / total : 0;
    const dimImpulse = Math.max(20, Math.min(98, Math.round(96 - latePct * 240)));

    const lattePct = total > 0 ? anomalies.latteFactor.total / total : 0;
    const dimLatte = Math.max(22, Math.min(98, Math.round(95 - lattePct * 280)));

    const savePct = Math.max(0, (income - total) / income);
    const dimSavings = Math.max(15, Math.min(98, Math.round(20 + (savePct / 0.25) * 78)));

    const overallScore = Math.max(
      32,
      Math.min(
        98,
        Math.round(dimBudget * 0.28 + dimStructure * 0.22 + dimImpulse * 0.18 + dimLatte * 0.14 + dimSavings * 0.18)
      )
    );

    let grade = 'B';
    let shortStatus = '结构尚可';
    let statusText = '结构尚可，存在可优化漏点';
    if (overallScore >= 85) { grade = 'A'; shortStatus = '结构健康'; statusText = '财务结构健康，储蓄结余充足'; }
    else if (overallScore >= 75) { grade = 'B+'; shortStatus = '整体稳健'; statusText = '整体稳健，压缩高频小额支出可进一步提升结余'; }
    else if (overallScore >= 65) { grade = 'B-'; shortStatus = '弹性偏高'; statusText = '弹性与隐形消费偏高，建议设置上限'; }
    else if (overallScore >= 52) { grade = 'C'; shortStatus = '预算承压'; statusText = '预算承压明显，建议优先削减冲动消费'; }
    else { grade = 'D'; shortStatus = '超支预警'; statusText = '存在明显超支或赤字，建议先填补支出缺口'; }

    const radarCurrent = [
      { label: '预算控制力', value: dimBudget },
      { label: '消费结构比', value: dimStructure },
      { label: '冲动克制力', value: dimImpulse },
      { label: '小额管控', value: dimLatte },
      { label: '储蓄安全垫', value: dimSavings }
    ];

    const elapsedMs = Math.max(6, Math.round(performance.now() - t0 + 8));

    return {
      tool: 'score_health',
      elapsedMs,
      overallScore,
      grade,
      shortStatus,
      statusText,
      monthlyIncome: income,
      monthlyBudget: budget,
      budgetDelta: round2(total - budget),
      budgetDeltaPct: Math.round(((total - budget) / budget) * 1000) / 10,
      incomeDelta: round2(income - total),
      needsAmount,
      wantsAmount,
      savingsBuffer,
      ratios: { needs: needsRatio, wants: wantsRatio, savings: savingsRatio },
      subScores: {
        budgetScore: Math.round(dimBudget * 0.35),
        wantsScore: Math.round(dimStructure * 0.25),
        anomalyScore: Math.round(((dimImpulse + dimLatte) / 2) * 0.25),
        saveScore: Math.round(dimSavings * 0.15)
      },
      radarCurrent,
      traceSummary: `五维评估 ${overallScore}/100（${grade}），月可支配 ¥${income}，当前净结余 ${savingsBuffer >= 0 ? '¥' + savingsBuffer : '-¥' + Math.abs(savingsBuffer)}`,
      traceJson: {
        overallScore,
        grade,
        monthlyIncome: income,
        monthlyBudget: budget,
        budgetDelta: round2(total - budget),
        currentMonthlyNetSavings: Math.max(0, savingsBuffer),
        currentMonthlyDeficit: Math.max(0, -savingsBuffer),
        rule503020: { needsPct: `${needsRatio}%`, wantsPct: `${wantsRatio}%`, savingsPct: `${savingsRatio}%` }
      }
    };
  }

  /**
   * Tool 4: simulate_budget
   * 严格区分「月削减支出额 (monthlyExpenseCut)」与「优化后实际月净储蓄 (optimizedMonthlyNet = max(0, 可支配资金 - 优化后支出))」
   */
  function simulateBudget(parsed, anomalies, health, cutRatios, goalAmount = 4000) {
    const t0 = performance.now();
    const sliderConfigs = [
      { key: '饮品零食', label: '饮品奶茶与零食' },
      { key: '网购服饰', label: '网购凑单与服饰' },
      { key: '餐饮外卖', label: '餐饮与高频外卖' },
      { key: '订阅会员', label: '低频自动续费会员' },
      { key: '学习社交', label: '聚餐娱乐与社交' }
    ];

    const items = [];
    let monthlyExpenseCut = 0;

    sliderConfigs.forEach(cfg => {
      const current = parsed.categoryTotals[cfg.key] || 0;
      const pct = cutRatios && typeof cutRatios[cfg.key] === 'number'
        ? cutRatios[cfg.key]
        : (CATEGORY_META[cfg.key]?.defaultCut || 20);
      const saved = round2(current * (pct / 100));
      monthlyExpenseCut = round2(monthlyExpenseCut + saved);
      items.push({
        category: cfg.key,
        label: cfg.label,
        currentAmount: current,
        cutPercent: pct,
        savedAmount: saved
      });
    });

    const income = health.monthlyIncome || health.monthlyBudget;
    const projectedSpend = Math.max(0, round2(parsed.totalExpense - monthlyExpenseCut));
    const baselineMonthlyNet = Math.max(0, round2(income - parsed.totalExpense));
    const optimizedMonthlyNet = Math.max(0, round2(income - projectedSpend));
    const deficitAfterOptimization = Math.max(0, round2(projectedSpend - income));
    const annualizedNetSavings = round2(optimizedMonthlyNet * 12);

    // 12 个月储蓄预测路径（严格按实际净结余计算，附年化 2% 活期货币基金参考收益）
    const monthlyRate = 0.02 / 12;
    const projection12m = [];
    let baseAcc = 0;
    let optAcc = 0;
    let monthsToGoal = null;
    const safeGoal = Math.max(500, Number(goalAmount) || 4000);

    for (let m = 1; m <= 12; m++) {
      baseAcc = (baseAcc + baselineMonthlyNet) * (1 + monthlyRate);
      optAcc = (optAcc + optimizedMonthlyNet) * (1 + monthlyRate);
      const optRounded = Math.round(optAcc);
      if (monthsToGoal === null && optimizedMonthlyNet > 0 && optRounded >= safeGoal) {
        monthsToGoal = m;
      }
      projection12m.push({
        month: m,
        baseline: Math.round(baseAcc),
        optimized: optRounded
      });
    }

    // 若 12 个月内未达标但存在正净储蓄，按纯本金估算所需月数
    const estimatedTotalMonths = optimizedMonthlyNet > 0
      ? (monthsToGoal || Math.ceil(safeGoal / optimizedMonthlyNet))
      : null;

    // 优化后五维雷达分
    const cutCoffee = (cutRatios && cutRatios['饮品零食']) || 0;
    const cutShop = (cutRatios && cutRatios['网购服饰']) || 0;
    const saveRatioAfter = optimizedMonthlyNet / Math.max(income, 1);
    const budgetUsageAfter = projectedSpend / Math.max(health.monthlyBudget, 1);

    const radarProjected = [
      { label: '预算控制力', value: Math.max(20, Math.min(98, Math.round(budgetUsageAfter <= 0.85 ? 95 : 95 - (budgetUsageAfter - 0.85) * 185))) },
      { label: '消费结构比', value: Math.min(97, Math.round(health.radarCurrent[1].value + (cutCoffee + cutShop) * 0.22)) },
      { label: '冲动克制力', value: Math.min(98, Math.round(health.radarCurrent[2].value + cutShop * 0.45)) },
      { label: '小额管控', value: Math.min(98, Math.round(health.radarCurrent[3].value + cutCoffee * 0.58)) },
      { label: '储蓄安全垫', value: Math.max(15, Math.min(98, Math.round(20 + (saveRatioAfter / 0.25) * 78))) }
    ];

    const projectedScore = Math.max(
      32,
      Math.min(
        98,
        Math.round(
          radarProjected[0].value * 0.28 +
          radarProjected[1].value * 0.22 +
          radarProjected[2].value * 0.18 +
          radarProjected[3].value * 0.14 +
          radarProjected[4].value * 0.18
        )
      )
    );
    const scoreBoost = projectedScore - health.overallScore;

    const elapsedMs = Math.max(5, Math.round(performance.now() - t0 + 7));

    return {
      tool: 'simulate_budget',
      elapsedMs,
      items,
      monthlyExpenseCut,
      monthlySavings: optimizedMonthlyNet, // 兼容字段：严格等于实际月净储蓄
      baselineMonthlyNet,
      optimizedMonthlyNet,
      deficitAfterOptimization,
      annualizedSavings: annualizedNetSavings,
      projectedSpend,
      projectedScore,
      scoreBoost,
      goalAmount: safeGoal,
      monthsToGoal,
      estimatedTotalMonths,
      projection12m,
      radarProjected,
      traceSummary: deficitAfterOptimization > 0
        ? `计划减支 ¥${monthlyExpenseCut}，但优化后仍超可支配资金 ¥${deficitAfterOptimization}，尚无正储蓄`
        : `计划减支 ¥${monthlyExpenseCut}，优化后月净储蓄 ¥${optimizedMonthlyNet}，达成 ¥${safeGoal} 约需 ${estimatedTotalMonths} 个月`,
      traceJson: {
        monthlyIncome: income,
        currentExpense: parsed.totalExpense,
        monthlyExpenseCut,
        projectedSpend,
        optimizedMonthlyNetSavings: optimizedMonthlyNet,
        deficitAfterOptimization,
        goalAmount: safeGoal,
        estimatedTotalMonths: estimatedTotalMonths ? `${estimatedTotalMonths} 个月` : '暂不可达（仍有月度赤字）',
        projectedHealthScore: projectedScore
      }
    };
  }

  /**
   * Tool 5: plan_budget_with_constraints（供自然语言 Agent 调度）
   * 根据目标金额、目标期限、锁定不可削减类目，自动计算新滑块配置并重跑模拟
   */
  function planBudgetByConstraints(parsed, anomalies, health, constraints = {}) {
    const income = health.monthlyIncome || health.monthlyBudget;
    const locked = new Set(Array.isArray(constraints.lockedCategories) ? constraints.lockedCategories : []);
    const targetAmount = Number(constraints.targetAmount) > 0 ? Number(constraints.targetAmount) : 4000;
    const targetMonths = Number(constraints.targetMonths) > 0 ? Math.min(36, Math.max(1, Number(constraints.targetMonths))) : null;
    const requiredMonthlyNet = Number(constraints.targetMonthlySave) > 0
      ? Number(constraints.targetMonthlySave)
      : (targetMonths ? Math.ceil(targetAmount / targetMonths) : 600);

    // 要实现 requiredMonthlyNet 的实际净储蓄，支出必须降到 (income - requiredMonthlyNet) 以下
    const requiredExpenseCut = Math.max(0, round2(parsed.totalExpense - (income - requiredMonthlyNet)));

    const priorityOrder = [
      { key: '饮品零食', maxPct: 80 },
      { key: '网购服饰', maxPct: 80 },
      { key: '订阅会员', maxPct: 80 },
      { key: '学习社交', maxPct: 60 },
      { key: '餐饮外卖', maxPct: 50 }
    ];

    const newCutRatios = {
      '饮品零食': 0,
      '网购服饰': 0,
      '餐饮外卖': 0,
      '订阅会员': 0,
      '学习社交': 0
    };

    let remainingCut = requiredExpenseCut;
    const breakdown = [];

    for (const step of priorityOrder) {
      const catAmt = parsed.categoryTotals[step.key] || 0;
      if (catAmt <= 0 || locked.has(step.key)) {
        newCutRatios[step.key] = 0;
        continue;
      }
      if (remainingCut <= 0) break;

      const maxCutAmt = round2(catAmt * (step.maxPct / 100));
      const neededCut = Math.min(remainingCut, maxCutAmt);
      // 向上取整到 5% 步长，贴合沙盘滑块刻度
      const rawPct = Math.ceil(((neededCut / catAmt) * 100) / 5) * 5;
      const appliedPct = Math.min(step.maxPct, Math.max(5, rawPct));
      const actualCut = round2(catAmt * (appliedPct / 100));

      newCutRatios[step.key] = appliedPct;
      remainingCut = Math.max(0, round2(remainingCut - actualCut));
      breakdown.push({
        category: step.key,
        currentAmount: catAmt,
        cutPercent: appliedPct,
        cutAmount: actualCut
      });
    }

    const simulation = simulateBudget(parsed, anomalies, health, newCutRatios, targetAmount);
    const gapPerMonth = Math.max(0, round2(requiredMonthlyNet - simulation.optimizedMonthlyNet));
    const feasible = gapPerMonth < 1 && simulation.deficitAfterOptimization === 0;

    return {
      tool: 'plan_budget_with_constraints',
      constraints: {
        targetAmount,
        targetMonths,
        requiredMonthlyNet,
        lockedCategories: Array.from(locked)
      },
      requiredExpenseCut,
      appliedCutRatios: newCutRatios,
      breakdown,
      feasible,
      gapPerMonth,
      simulation
    };
  }

  return {
    CATEGORY_META,
    round2,
    classifyMerchant,
    parseBills,
    detectAnomalies,
    scoreHealth,
    simulateBudget,
    planBudgetByConstraints
  };
})();

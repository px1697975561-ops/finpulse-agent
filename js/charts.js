/**
 * FinPulse V2.0 纯本地交互式 SVG 图表套件（零外部 CDN 依赖）
 * 包含：消费结构环形图、每日脉冲趋势图、24小时时段分布图、五维财务对比雷达图、12个月攒钱预测曲线
 */

window.FinPulseCharts = (function () {
  function formatMoney(num) {
    return '¥' + Number(num || 0).toLocaleString('zh-CN', { maximumFractionDigits: 1 });
  }

  /**
   * 1. 消费结构环形图（支持悬停高亮 + 点击联动筛选账单明细）
   */
  function renderDonut(svgContainer, legendContainer, categoryList, totalExpense, onCategoryClick) {
    if (!svgContainer || !legendContainer) return;

    if (!categoryList || categoryList.length === 0 || totalExpense <= 0) {
      svgContainer.innerHTML = '<div style="font-size:12px;color:#94a3b8;text-align:center;padding-top:70px;">暂无数据</div>';
      legendContainer.innerHTML = '';
      return;
    }

    const r = 64;
    const cx = 88;
    const cy = 88;
    const circumference = 2 * Math.PI * r;
    let offset = 0;

    const slices = categoryList.map((item, idx) => {
      const fraction = item.amount / totalExpense;
      const dash = Math.max(fraction * circumference, 2.5);
      const slice = { ...item, idx, dash, gap: Math.max(circumference - dash, 0), offset };
      offset += dash;
      return slice;
    });

    svgContainer.innerHTML = `
      <svg viewBox="0 0 176 176" width="176" height="176" aria-label="消费结构环形图">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#e5e9f0" stroke-width="20" />
        ${slices.map(s => `
          <circle
            class="donut-slice"
            data-idx="${s.idx}"
            cx="${cx}" cy="${cy}" r="${r}"
            fill="none"
            stroke="${s.color}"
            stroke-width="20"
            stroke-dasharray="${s.dash.toFixed(2)} ${s.gap.toFixed(2)}"
            stroke-dashoffset="${(-s.offset).toFixed(2)}"
            transform="rotate(-90 ${cx} ${cy})"
            style="cursor:pointer;transition:stroke-width 0.16s ease, opacity 0.16s ease;"
          />
        `).join('')}
        <text id="donut-val" x="${cx}" y="${cy - 3}" text-anchor="middle" font-size="16" font-weight="800" fill="#0f172a">${formatMoney(totalExpense)}</text>
        <text id="donut-lbl" x="${cx}" y="${cy + 15}" text-anchor="middle" font-size="11" font-weight="600" fill="#64748b">本月总支出</text>
      </svg>
    `;

    legendContainer.innerHTML = slices.map(s => `
      <div class="legend-item" data-idx="${s.idx}" title="点击查看「${s.name}」明细">
        <div class="legend-left">
          <span class="legend-dot" style="background:${s.color}"></span>
          <span class="legend-name">${s.name}</span>
        </div>
        <div class="legend-val tabular">${formatMoney(s.amount)} <span style="font-weight:500;color:#64748b;font-size:11.5px;">${s.ratio}%</span></div>
      </div>
    `).join('');

    const valEl = svgContainer.querySelector('#donut-val');
    const lblEl = svgContainer.querySelector('#donut-lbl');
    const sliceEls = svgContainer.querySelectorAll('.donut-slice');
    const legEls = legendContainer.querySelectorAll('.legend-item');

    function highlight(idx) {
      sliceEls.forEach(el => {
        const active = Number(el.dataset.idx) === idx;
        el.setAttribute('stroke-width', active ? '24' : '20');
        el.style.opacity = idx === -1 || active ? '1' : '0.32';
      });
      legEls.forEach(el => el.classList.toggle('active', Number(el.dataset.idx) === idx));
      if (idx === -1) {
        valEl.textContent = formatMoney(totalExpense);
        lblEl.textContent = '本月总支出';
      } else {
        const s = slices[idx];
        valEl.textContent = formatMoney(s.amount);
        lblEl.textContent = `${s.name} · ${s.ratio}%`;
      }
    }

    sliceEls.forEach(el => {
      const idx = Number(el.dataset.idx);
      el.addEventListener('mouseenter', () => highlight(idx));
      el.addEventListener('mouseleave', () => highlight(-1));
      el.addEventListener('click', () => onCategoryClick && onCategoryClick(slices[idx].name));
    });
    legEls.forEach(el => {
      const idx = Number(el.dataset.idx);
      el.addEventListener('mouseenter', () => highlight(idx));
      el.addEventListener('mouseleave', () => highlight(-1));
      el.addEventListener('click', () => onCategoryClick && onCategoryClick(slices[idx].name));
    });
  }

  /**
   * 2. 每日消费脉冲趋势图
   */
  function renderTrend(containerEl, tooltipEl, dailySeries, monthlyBudget) {
    if (!containerEl) return;
    if (!dailySeries || dailySeries.length === 0) {
      containerEl.innerHTML = '<div style="font-size:12px;color:#94a3b8;text-align:center;padding:64px 0;">暂无趋势数据</div>';
      return;
    }

    const W = 460;
    const H = 216;
    const padL = 46;
    const padR = 20;
    const padT = 30;
    const padB = 28;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const dailyBudget = Math.round((monthlyBudget || 3000) / 30);
    const maxVal = Math.max(...dailySeries.map(d => d.total), dailyBudget * 1.5, 120);

    const points = dailySeries.map((d, idx) => {
      const x = dailySeries.length === 1
        ? padL + plotW / 2
        : padL + (idx / (dailySeries.length - 1)) * plotW;
      const y = padT + plotH - (d.total / maxVal) * plotH;
      return { ...d, x, y, idx };
    });

    const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const areaPath = `${linePath} L${points[points.length - 1].x.toFixed(1)},${(padT + plotH).toFixed(1)} L${points[0].x.toFixed(1)},${(padT + plotH).toFixed(1)} Z`;

    const budgetY = padT + plotH - (dailyBudget / maxVal) * plotH;
    const peak = points.reduce((best, cur) => (cur.total > best.total ? cur : best), points[0]);
    const yTicks = [0, 0.5, 1].map(f => ({ val: Math.round(maxVal * f), y: padT + plotH - f * plotH }));
    const xLabelIndexes = dailySeries.length <= 5
      ? points.map((_, i) => i)
      : [0, Math.floor(points.length * 0.33), Math.floor(points.length * 0.66), points.length - 1];
    const peakLabelX = Math.min(Math.max(peak.x, padL + 60), W - padR - 60);

    containerEl.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;" aria-label="每日消费趋势图">
        <defs>
          <linearGradient id="fpAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#059669" stop-opacity="0.28" />
            <stop offset="100%" stop-color="#059669" stop-opacity="0.02" />
          </linearGradient>
        </defs>
        ${yTicks.map(t => `
          <line x1="${padL}" y1="${t.y.toFixed(1)}" x2="${W - padR}" y2="${t.y.toFixed(1)}" stroke="#e5e9f0" stroke-dasharray="3 3" stroke-width="1" />
          <text x="${padL - 7}" y="${(t.y + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="#94a3b8">¥${t.val}</text>
        `).join('')}

        <line x1="${padL}" y1="${budgetY.toFixed(1)}" x2="${W - padR}" y2="${budgetY.toFixed(1)}" stroke="#4f46e5" stroke-dasharray="4 3" stroke-width="1.3" opacity="0.75" />
        <text x="${W - padR - 2}" y="${Math.max(18, budgetY - 6).toFixed(1)}" text-anchor="end" font-size="10" font-weight="600" fill="#4f46e5">日均安全线 ¥${dailyBudget}</text>

        <path d="${areaPath}" fill="url(#fpAreaGrad)" />
        <path d="${linePath}" fill="none" stroke="#059669" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />

        ${points.map(p => `
          <circle
            class="trend-dot"
            data-idx="${p.idx}"
            cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}"
            r="${p.idx === peak.idx ? 4.5 : 3}"
            fill="${p.idx === peak.idx ? '#f59e0b' : '#059669'}"
            stroke="#ffffff" stroke-width="1.5"
            style="cursor:pointer;"
          />
        `).join('')}

        <text x="${peakLabelX.toFixed(1)}" y="${Math.max(16, peak.y - 10).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="#b45309">
          峰值 ${peak.date.slice(5)} · ¥${Math.round(peak.total)}
        </text>

        ${xLabelIndexes.map(i => `
          <text x="${points[i].x.toFixed(1)}" y="${H - 7}" text-anchor="middle" font-size="10" fill="#94a3b8">${points[i].date.slice(5)}</text>
        `).join('')}
      </svg>
    `;

    containerEl.querySelectorAll('.trend-dot').forEach(dot => {
      dot.addEventListener('mouseenter', () => {
        const p = points[Number(dot.dataset.idx)];
        dot.setAttribute('r', '6');
        if (!tooltipEl) return;
        tooltipEl.innerHTML = `
          <div style="font-weight:700;margin-bottom:2px;">${p.date} · ¥${p.total.toFixed(1)}（${p.count} 笔）</div>
          <div style="opacity:0.85;">最大单笔：${p.topTx.merchant} ¥${p.topTx.amount}</div>
        `;
        const rect = containerEl.getBoundingClientRect();
        const dotRect = dot.getBoundingClientRect();
        tooltipEl.style.left = `${Math.min(Math.max(dotRect.left - rect.left - 70, 4), rect.width - 180)}px`;
        tooltipEl.style.top = `${Math.max(dotRect.top - rect.top - 56, 4)}px`;
        tooltipEl.style.opacity = '1';
      });
      dot.addEventListener('mouseleave', () => {
        const idx = Number(dot.dataset.idx);
        dot.setAttribute('r', idx === peak.idx ? '4.5' : '3');
        if (tooltipEl) tooltipEl.style.opacity = '0';
      });
    });
  }

  /**
   * 3. 24小时消费时段分布柱状热力图（高亮 22:00-04:00 深夜冲动红区）
   */
  function renderHourlyHeatmap(containerEl, tooltipEl, hourlyBuckets) {
    if (!containerEl || !hourlyBuckets) return;

    const W = 460;
    const H = 216;
    const padL = 44;
    const padR = 16;
    const padT = 26;
    const padB = 30;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const maxVal = Math.max(...hourlyBuckets.map(b => b.total), 50);
    const barGap = 4;
    const barW = (plotW / 24) - barGap;

    const yTicks = [0, 0.5, 1].map(f => ({ val: Math.round(maxVal * f), y: padT + plotH - f * plotH }));

    containerEl.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;" aria-label="24小时消费时段分布图">
        ${yTicks.map(t => `
          <line x1="${padL}" y1="${t.y.toFixed(1)}" x2="${W - padR}" y2="${t.y.toFixed(1)}" stroke="#e5e9f0" stroke-dasharray="3 3" stroke-width="1" />
          <text x="${padL - 7}" y="${(t.y + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="#94a3b8">¥${t.val}</text>
        `).join('')}

        <!-- 深夜冲动区背景标注 (0-3点 & 22-23点) -->
        <rect x="${padL}" y="${padT}" width="${(plotW / 24) * 4}" height="${plotH}" fill="#fff1f2" opacity="0.7" />
        <rect x="${padL + (plotW / 24) * 22}" y="${padT}" width="${(plotW / 24) * 2}" height="${plotH}" fill="#fff1f2" opacity="0.7" />
        <text x="${padL + 6}" y="${padT + 12}" font-size="9.5" font-weight="700" fill="#e11d48">🌙 深夜高风险区 (22:00-04:00)</text>

        ${hourlyBuckets.map((b, i) => {
          const h = b.total > 0 ? Math.max(4, (b.total / maxVal) * plotH) : 0;
          const x = padL + i * (plotW / 24) + barGap / 2;
          const y = padT + plotH - h;
          const fill = b.isLateNight ? '#e11d48' : (b.hour >= 11 && b.hour <= 14 ? '#4f46e5' : '#059669');
          return `
            <rect
              class="hour-bar"
              data-hour="${b.hour}"
              x="${x.toFixed(1)}" y="${y.toFixed(1)}"
              width="${barW.toFixed(1)}" height="${h.toFixed(1)}"
              rx="3"
              fill="${fill}"
              opacity="${b.total > 0 ? '0.88' : '0.15'}"
              style="cursor:pointer;transition:opacity 0.15s ease;"
            />
          `;
        }).join('')}

        ${[0, 4, 8, 12, 16, 20, 23].map(hr => {
          const x = padL + hr * (plotW / 24) + (plotW / 48);
          return `<text x="${x.toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="10" fill="#94a3b8">${String(hr).padStart(2, '0')}:00</text>`;
        }).join('')}
      </svg>
    `;

    containerEl.querySelectorAll('.hour-bar').forEach(bar => {
      bar.addEventListener('mouseenter', () => {
        const hr = Number(bar.dataset.hour);
        const b = hourlyBuckets[hr];
        if (!tooltipEl) return;
        tooltipEl.innerHTML = `
          <div style="font-weight:700;margin-bottom:2px;">${String(hr).padStart(2, '0')}:00–${String((hr + 1) % 24).padStart(2, '0')}:00 · ¥${b.total}（${b.count} 笔）</div>
          <div style="opacity:0.85;">${b.isLateNight ? '🌙 深夜冲动消费敏感时段' : '日间常规消费时段'}</div>
        `;
        const rect = containerEl.getBoundingClientRect();
        const barRect = bar.getBoundingClientRect();
        tooltipEl.style.left = `${Math.min(Math.max(barRect.left - rect.left - 70, 4), rect.width - 190)}px`;
        tooltipEl.style.top = `${Math.max(barRect.top - rect.top - 52, 4)}px`;
        tooltipEl.style.opacity = '1';
      });
      bar.addEventListener('mouseleave', () => {
        if (tooltipEl) tooltipEl.style.opacity = '0';
      });
    });
  }

  /**
   * 4. 五维财务能力双层雷达图（当前状态 vs 优化后状态）
   */
  function renderRadar(containerEl, radarCurrent, radarProjected) {
    if (!containerEl || !radarCurrent || !radarProjected) return;

    const W = 340;
    const H = 286;
    const cx = W / 2;
    const cy = 148;
    const maxR = 80;
    const n = radarCurrent.length;

    function polar(idx, val, clamp = true) {
      const angle = (Math.PI * 2 * idx) / n - Math.PI / 2;
      const effVal = clamp ? Math.max(0, Math.min(100, val)) : val;
      const r = (effVal / 100) * maxR;
      return {
        x: cx + r * Math.cos(angle),
        y: cy + r * Math.sin(angle)
      };
    }

    function polyPoints(arr) {
      return arr.map((item, i) => {
        const pt = polar(i, item.value);
        return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
      }).join(' ');
    }

    const rings = [25, 50, 75, 100].map(level => {
      const pts = Array.from({ length: n }, (_, i) => {
        const pt = polar(i, level);
        return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
      }).join(' ');
      return `<polygon points="${pts}" fill="none" stroke="#e2e8f0" stroke-width="1" />`;
    }).join('');

    const axes = radarCurrent.map((item, i) => {
      const outer = polar(i, 100);
      const lblPt = polar(i, i === 0 ? 128 : 136, false);
      const cur = item.value;
      const proj = radarProjected[i].value;
      return `
        <line x1="${cx}" y1="${cy}" x2="${outer.x.toFixed(1)}" y2="${outer.y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1" />
        <text x="${lblPt.x.toFixed(1)}" y="${(lblPt.y - 3).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="#334155">${item.label}</text>
        <text x="${lblPt.x.toFixed(1)}" y="${(lblPt.y + 11).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="600" fill="#059669">${cur} → ${proj}</text>
      `;
    }).join('');

    containerEl.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" style="width:100%;max-width:340px;margin:0 auto;display:block;" aria-label="五维财务能力对比雷达图">
        ${rings}
        ${axes}
        <polygon points="${polyPoints(radarCurrent)}" fill="#94a3b8" fill-opacity="0.18" stroke="#64748b" stroke-width="1.8" stroke-dasharray="4 3" />
        <polygon points="${polyPoints(radarProjected)}" fill="#059669" fill-opacity="0.22" stroke="#059669" stroke-width="2.4" />
        ${radarProjected.map((item, i) => {
          const pt = polar(i, item.value);
          return `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="3.5" fill="#059669" stroke="#ffffff" stroke-width="1.5" />`;
        }).join('')}
      </svg>
    `;
  }

  /**
   * 5. 12 个月储蓄增长预测曲线（维持现状 vs 优化方案 + 目标达标线）
   */
  function renderSavingsProjection(containerEl, projection12m, goalAmount, monthsToGoal) {
    if (!containerEl || !projection12m || projection12m.length === 0) return;

    const W = 460;
    const H = 225;
    const padL = 52;
    const padR = 22;
    const padT = 26;
    const padB = 30;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const maxOpt = projection12m[projection12m.length - 1].optimized;
    const maxVal = Math.max(maxOpt, goalAmount * 1.15, 1000);

    function px(month) {
      return padL + ((month - 1) / 11) * plotW;
    }
    function py(val) {
      return padT + plotH - (val / maxVal) * plotH;
    }

    const optLine = projection12m.map((d, i) => `${i === 0 ? 'M' : 'L'}${px(d.month).toFixed(1)},${py(d.optimized).toFixed(1)}`).join(' ');
    const optArea = `${optLine} L${px(12).toFixed(1)},${(padT + plotH).toFixed(1)} L${px(1).toFixed(1)},${(padT + plotH).toFixed(1)} Z`;
    const baseLine = projection12m.map((d, i) => `${i === 0 ? 'M' : 'L'}${px(d.month).toFixed(1)},${py(d.baseline).toFixed(1)}`).join(' ');

    const goalY = py(goalAmount);
    const yTicks = [0, 0.5, 1].map(f => ({ val: Math.round(maxVal * f), y: padT + plotH - f * plotH }));

    let milestoneHtml = '';
    if (monthsToGoal && monthsToGoal <= 12) {
      const mItem = projection12m[monthsToGoal - 1];
      const mx = px(mItem.month);
      const my = py(mItem.optimized);
      const labelX = Math.min(Math.max(mx, padL + 52), W - padR - 52);
      milestoneHtml = `
        <circle cx="${mx.toFixed(1)}" cy="${my.toFixed(1)}" r="5" fill="#d97706" stroke="#ffffff" stroke-width="2" />
        <text x="${labelX.toFixed(1)}" y="${Math.max(16, my - 13).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="800" fill="#b45309" style="paint-order:stroke;stroke:#ffffff;stroke-width:3px;">
          第 ${monthsToGoal} 个月达标！
        </text>
      `;
    }

    containerEl.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;" aria-label="12个月储蓄预测曲线">
        <defs>
          <linearGradient id="fpSaveGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#059669" stop-opacity="0.28" />
            <stop offset="100%" stop-color="#059669" stop-opacity="0.02" />
          </linearGradient>
        </defs>
        ${yTicks.map(t => `
          <line x1="${padL}" y1="${t.y.toFixed(1)}" x2="${W - padR}" y2="${t.y.toFixed(1)}" stroke="#e5e9f0" stroke-dasharray="3 3" stroke-width="1" />
          <text x="${padL - 7}" y="${(t.y + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="#94a3b8">¥${t.val.toLocaleString()}</text>
        `).join('')}

        <line x1="${padL}" y1="${goalY.toFixed(1)}" x2="${W - padR}" y2="${goalY.toFixed(1)}" stroke="#d97706" stroke-dasharray="5 4" stroke-width="1.5" />
        <text x="${W - padR - 2}" y="${Math.max(15, goalY - 6).toFixed(1)}" text-anchor="end" font-size="10" font-weight="700" fill="#b45309">目标线 ¥${goalAmount.toLocaleString()}</text>

        <path d="${optArea}" fill="url(#fpSaveGrad)" />
        <path d="${baseLine}" fill="none" stroke="#94a3b8" stroke-width="1.8" stroke-dasharray="4 4" />
        <path d="${optLine}" fill="none" stroke="#059669" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />

        ${projection12m.map(d => `
          <circle cx="${px(d.month).toFixed(1)}" cy="${py(d.optimized).toFixed(1)}" r="2.8" fill="#059669" stroke="#ffffff" stroke-width="1.2" />
        `).join('')}

        ${milestoneHtml}

        ${[1, 3, 6, 9, 12].map(m => `
          <text x="${px(m).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="10" fill="#94a3b8">第${m}月</text>
        `).join('')}
      </svg>
    `;
  }

  return {
    renderDonut,
    renderTrend,
    renderHourlyHeatmap,
    renderRadar,
    renderSavingsProjection
  };
})();

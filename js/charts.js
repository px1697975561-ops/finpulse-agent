/**
 * FinPulse 纯本地 SVG 交互式图表组件（零外部 CDN 依赖，离线/GitHub Pages 极速稳定渲染）
 */

window.FinPulseCharts = (function () {
  function formatMoney(num) {
    return '¥' + Number(num || 0).toLocaleString('zh-CN', { maximumFractionDigits: 1 });
  }

  function renderDonut(svgContainer, legendContainer, categoryList, totalExpense) {
    if (!svgContainer || !legendContainer) return;

    if (!categoryList || categoryList.length === 0 || totalExpense <= 0) {
      svgContainer.innerHTML = '<div style="font-size:12px;color:#94a3b8;text-align:center;padding-top:58px;">暂无数据</div>';
      legendContainer.innerHTML = '';
      return;
    }

    const r = 50;
    const cx = 69;
    const cy = 69;
    const circumference = 2 * Math.PI * r;
    let offset = 0;

    const slices = categoryList.map((item, idx) => {
      const fraction = item.amount / totalExpense;
      const dash = Math.max(fraction * circumference, 2);
      const slice = {
        ...item,
        idx,
        dash,
        gap: Math.max(circumference - dash, 0),
        offset
      };
      offset += dash;
      return slice;
    });

    const circlesHtml = slices.map(s => `
      <circle
        class="donut-slice"
        data-idx="${s.idx}"
        cx="${cx}" cy="${cy}" r="${r}"
        fill="none"
        stroke="${s.color}"
        stroke-width="18"
        stroke-dasharray="${s.dash.toFixed(2)} ${s.gap.toFixed(2)}"
        stroke-dashoffset="${(-s.offset).toFixed(2)}"
        transform="rotate(-90 ${cx} ${cy})"
        style="cursor:pointer;transition:stroke-width 0.16s ease, opacity 0.16s ease;"
      />
    `).join('');

    svgContainer.innerHTML = `
      <svg viewBox="0 0 138 138" width="138" height="138" aria-label="消费结构环形图">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#e2e8f0" stroke-width="17" />
        ${circlesHtml}
        <text id="donut-val" x="${cx}" y="${cy - 2}" text-anchor="middle" font-size="13.5" font-weight="800" fill="#0f172a">${formatMoney(totalExpense)}</text>
        <text id="donut-lbl" x="${cx}" y="${cy + 14}" text-anchor="middle" font-size="10" font-weight="600" fill="#64748b">本月总支出</text>
      </svg>
    `;

    legendContainer.innerHTML = slices.map(s => `
      <div class="legend-item" data-idx="${s.idx}" title="${s.name}：${formatMoney(s.amount)} (${s.ratio}%)">
        <div class="legend-left">
          <span class="legend-dot" style="background:${s.color}"></span>
          <span class="legend-name">${s.name}</span>
        </div>
        <div class="legend-val tabular">${s.ratio}%</div>
      </div>
    `).join('');

    const valEl = svgContainer.querySelector('#donut-val');
    const lblEl = svgContainer.querySelector('#donut-lbl');
    const sliceEls = svgContainer.querySelectorAll('.donut-slice');
    const legEls = legendContainer.querySelectorAll('.legend-item');

    function highlight(idx) {
      sliceEls.forEach(el => {
        const active = Number(el.dataset.idx) === idx;
        el.setAttribute('stroke-width', active ? '22' : '18');
        el.style.opacity = idx === -1 || active ? '1' : '0.35';
      });
      legEls.forEach(el => {
        el.classList.toggle('active', Number(el.dataset.idx) === idx);
      });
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
      el.addEventListener('mouseenter', () => highlight(Number(el.dataset.idx)));
      el.addEventListener('mouseleave', () => highlight(-1));
    });
    legEls.forEach(el => {
      el.addEventListener('mouseenter', () => highlight(Number(el.dataset.idx)));
      el.addEventListener('mouseleave', () => highlight(-1));
    });
  }

  function renderTrend(containerEl, tooltipEl, dailySeries, monthlyBudget) {
    if (!containerEl) return;
    if (!dailySeries || dailySeries.length === 0) {
      containerEl.innerHTML = '<div style="font-size:12px;color:#94a3b8;text-align:center;padding:48px 0;">暂无趋势数据</div>';
      return;
    }

    const W = 380;
    const H = 198;
    const padL = 42;
    const padR = 20;
    const padT = 30;
    const padB = 26;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const dailyBudget = Math.round((monthlyBudget || 3000) / 30);
    const maxVal = Math.max(...dailySeries.map(d => d.total), dailyBudget * 1.4, 100);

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

    const yTicks = [0, 0.5, 1].map(f => {
      const val = Math.round(maxVal * f);
      const y = padT + plotH - f * plotH;
      return { val, y };
    });

    const xLabelIndexes = dailySeries.length <= 4
      ? points.map((_, i) => i)
      : [0, Math.floor(points.length / 2), points.length - 1];

    const peakLabelX = Math.min(Math.max(peak.x, padL + 56), W - padR - 56);

    containerEl.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;" aria-label="每日消费趋势图">
        <defs>
          <linearGradient id="fpAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#059669" stop-opacity="0.28" />
            <stop offset="100%" stop-color="#059669" stop-opacity="0.02" />
          </linearGradient>
        </defs>
        ${yTicks.map(t => `
          <line x1="${padL}" y1="${t.y.toFixed(1)}" x2="${W - padR}" y2="${t.y.toFixed(1)}" stroke="#e2e8f0" stroke-dasharray="3 3" stroke-width="1" />
          <text x="${padL - 6}" y="${(t.y + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="#94a3b8">¥${t.val}</text>
        `).join('')}

        <line x1="${padL}" y1="${budgetY.toFixed(1)}" x2="${W - padR}" y2="${budgetY.toFixed(1)}" stroke="#4f46e5" stroke-dasharray="4 3" stroke-width="1.2" opacity="0.7" />
        <text x="${W - padR - 2}" y="${Math.max(18, budgetY - 6).toFixed(1)}" text-anchor="end" font-size="9.5" font-weight="600" fill="#4f46e5">日均预算线 ¥${dailyBudget}</text>

        <path d="${areaPath}" fill="url(#fpAreaGrad)" />
        <path d="${linePath}" fill="none" stroke="#059669" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />

        ${points.map(p => `
          <circle
            class="trend-dot"
            data-idx="${p.idx}"
            cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}"
            r="${p.idx === peak.idx ? 4.2 : 2.8}"
            fill="${p.idx === peak.idx ? '#f59e0b' : '#059669'}"
            stroke="#ffffff" stroke-width="1.4"
            style="cursor:pointer;"
          />
        `).join('')}

        <text x="${peakLabelX.toFixed(1)}" y="${Math.max(16, peak.y - 10).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#b45309">
          峰值 ${peak.date.slice(5)} ¥${Math.round(peak.total)}
        </text>

        ${xLabelIndexes.map(i => `
          <text x="${points[i].x.toFixed(1)}" y="${H - 6}" text-anchor="middle" font-size="9.5" fill="#94a3b8">${points[i].date.slice(5)}</text>
        `).join('')}
      </svg>
    `;

    const dots = containerEl.querySelectorAll('.trend-dot');
    dots.forEach(dot => {
      dot.addEventListener('mouseenter', (e) => {
        const p = points[Number(dot.dataset.idx)];
        dot.setAttribute('r', '5.5');
        if (!tooltipEl) return;
        tooltipEl.innerHTML = `
          <div style="font-weight:700;margin-bottom:2px;">${p.date} · 支出 ¥${p.total.toFixed(1)}（${p.count}笔）</div>
          <div style="opacity:0.85;">最大单笔：${p.topTx.merchant} ¥${p.topTx.amount}</div>
        `;
        const rect = containerEl.getBoundingClientRect();
        const dotRect = dot.getBoundingClientRect();
        const left = Math.min(Math.max(dotRect.left - rect.left - 65, 4), rect.width - 175);
        const top = Math.max(dotRect.top - rect.top - 52, 4);
        tooltipEl.style.left = `${left}px`;
        tooltipEl.style.top = `${top}px`;
        tooltipEl.style.opacity = '1';
      });
      dot.addEventListener('mouseleave', () => {
        const idx = Number(dot.dataset.idx);
        dot.setAttribute('r', idx === peak.idx ? '4.2' : '2.8');
        if (tooltipEl) tooltipEl.style.opacity = '0';
      });
    });
  }

  return {
    renderDonut,
    renderTrend
  };
})();

/**
 * Finance OS — Minimalist Doughnut Chart Manager (Chart.js)
 */
(function (global) {
  'use strict';

  const { CATEGORIES, formatK, escapeHtml } = global.FinanceOS.Config;

  class ChartsManager {
    constructor(canvasId, centerTotalId, legendContainerId) {
      this.canvasId = canvasId;
      this.centerTotalId = centerTotalId;
      this.legendContainerId = legendContainerId;
      this.chart = null;
      this.lastSpentByCategory = {};
    }

    _getThemeTokens() {
      const isDark = document.documentElement.classList.contains('dark');
      return {
        cardBg: isDark ? '#121215' : '#FFFFFF',
        emptyTrack: isDark ? '#27272A' : '#E4E4E7',
        tooltipBg: isDark ? '#18181D' : '#09090B',
        tooltipText: '#FAFAFA',
        tooltipBorder: isDark ? '#27272A' : '#18181B'
      };
    }

    update(spentByCategory = {}) {
      this.lastSpentByCategory = { ...spentByCategory };
      const canvas = document.getElementById(this.canvasId);
      const centerEl = document.getElementById(this.centerTotalId);
      const legendEl = document.getElementById(this.legendContainerId);

      const values = CATEGORIES.map((c) => Math.max(0, Number(spentByCategory[c.id]) || 0));
      const totalSpent = values.reduce((sum, v) => sum + v, 0);

      if (centerEl) {
        centerEl.textContent = formatK(totalSpent);
      }

      this._renderLegend(legendEl, values, totalSpent);

      if (!canvas || typeof global.Chart === 'undefined') return;

      const tokens = this._getThemeTokens();
      const isEmpty = totalSpent <= 0;

      const dataValues = isEmpty ? [1] : values;
      const bgColors = isEmpty ? [tokens.emptyTrack] : CATEGORIES.map((c) => c.color);
      const labels = isEmpty ? ['Chưa có chi tiêu'] : CATEGORIES.map((c) => c.name);

      if (!this.chart) {
        const ctx = canvas.getContext('2d');
        this.chart = new global.Chart(ctx, {
          type: 'doughnut',
          data: {
            labels,
            datasets: [
              {
                data: dataValues,
                backgroundColor: bgColors,
                borderColor: tokens.cardBg,
                borderWidth: isEmpty ? 0 : 2.5,
                hoverOffset: isEmpty ? 0 : 4
              }
            ]
          },
          options: {
            responsive: true,
            maintainAspectRatio: true,
            cutout: '76%',
            animation: {
              duration: 380,
              easing: 'easeOutQuart'
            },
            plugins: {
              legend: {
                display: false
              },
              tooltip: {
                enabled: !isEmpty,
                backgroundColor: tokens.tooltipBg,
                titleColor: tokens.tooltipText,
                bodyColor: tokens.tooltipText,
                borderColor: tokens.tooltipBorder,
                borderWidth: 1,
                padding: 10,
                cornerRadius: 10,
                displayColors: true,
                boxWidth: 8,
                boxHeight: 8,
                usePointStyle: true,
                titleFont: {
                  family: 'Inter, sans-serif',
                  size: 11,
                  weight: '600'
                },
                bodyFont: {
                  family: 'Inter, sans-serif',
                  size: 12,
                  weight: '500'
                },
                callbacks: {
                  label: (context) => {
                    const val = Number(context.raw) || 0;
                    const pct = totalSpent > 0 ? ((val / totalSpent) * 100).toFixed(1) : '0.0';
                    return ` ${formatK(val)} (${pct}%)`;
                  }
                }
              }
            }
          }
        });
      } else {
        const dataset = this.chart.data.datasets[0];
        this.chart.data.labels = labels;
        dataset.data = dataValues;
        dataset.backgroundColor = bgColors;
        dataset.borderColor = tokens.cardBg;
        dataset.borderWidth = isEmpty ? 0 : 2.5;
        dataset.hoverOffset = isEmpty ? 0 : 4;

        const tooltipOpts = this.chart.options.plugins.tooltip;
        tooltipOpts.enabled = !isEmpty;
        tooltipOpts.backgroundColor = tokens.tooltipBg;
        tooltipOpts.borderColor = tokens.tooltipBorder;
        tooltipOpts.callbacks.label = (context) => {
          const val = Number(context.raw) || 0;
          const pct = totalSpent > 0 ? ((val / totalSpent) * 100).toFixed(1) : '0.0';
          return ` ${formatK(val)} (${pct}%)`;
        };

        this.chart.update();
      }
    }

    refreshTheme() {
      this.update(this.lastSpentByCategory);
    }

    _renderLegend(container, values, totalSpent) {
      if (!container) return;

      container.innerHTML = CATEGORIES.map((cat, idx) => {
        const val = values[idx];
        const pct = totalSpent > 0 ? ((val / totalSpent) * 100).toFixed(1) : '0.0';
        return `
          <div class="flex items-center justify-between gap-2 text-xs py-0.5">
            <div class="flex items-center gap-2 min-w-0">
              <span class="w-2 h-2 rounded-full shrink-0" style="background-color: ${cat.color};"></span>
              <span class="fos-text-secondary truncate">${escapeHtml(cat.name)}</span>
            </div>
            <div class="flex items-center gap-2 shrink-0 tabular-nums">
              <span class="font-medium fos-text-primary">${formatK(val)}</span>
              <span class="text-[11px] fos-text-secondary w-11 text-right">${pct}%</span>
            </div>
          </div>
        `;
      }).join('');
    }
  }

  global.FinanceOS = global.FinanceOS || {};
  global.FinanceOS.ChartsManager = ChartsManager;
})(window);

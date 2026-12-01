/**
 * Finance OS — Main Single-Page PWA Controller
 */
(function (global) {
  'use strict';

  const {
    STORAGE_KEYS,
    CATEGORIES,
    CATEGORY_MAP,
    QUICK_PRESETS,
    normalizeVN,
    formatK,
    formatChipAmount,
    formatFullVND,
    parseAmountInput,
    getLocalMonthKey,
    getLocalDateStr,
    shiftMonthKey,
    formatMonthLabel,
    getMonthTimeMetrics,
    formatDayGroupLabel,
    createDefaultBudgetForMonth,
    escapeHtml
  } = global.FinanceOS.Config;

  const { ExpenseMemoryEngine, ApiSyncService, ChartsManager } = global.FinanceOS;

  class FinanceOSApp {
    constructor() {
      this.state = {
        currentMonth: getLocalMonthKey(),
        mobileTab: 'quick-log', // 'quick-log' | 'budget' | 'analytics'
        desktopView: 'all', // 'all' | 'analytics' | 'budget'
        selectedCategory: 'nutrition_fuel',
        isAutoDetected: false,
        manualCategoryOverride: false,
        historyCategoryFilter: 'all',
        historySearchQuery: '',
        transactions: [],
        budgets: {},
        deferredPwaPrompt: null
      };

      this.memoryEngine = new ExpenseMemoryEngine();
      this.chartsManager = new ChartsManager(
        'expense-doughnut-chart',
        'doughnut-center-total',
        'doughnut-legend'
      );
      this.apiService = new ApiSyncService((syncInfo) => this.updateSyncIndicator(syncInfo));
    }

    init() {
      this.loadLocalState();
      this.memoryEngine.rebuildFromTransactions(this.state.transactions);

      this.syncThemeIcons();
      this.initDefaultDateInput();
      this.renderQuickPresets();
      this.renderHistoryFilterPills();
      this.renderBudgetSlidersDOM();
      this.bindEvents();
      this.registerServiceWorker();

      this.renderAll();
      this.refreshLucideIcons();

      // Đồng bộ ngầm nhẹ nhàng khi khởi động nếu có kết nối mạng
      if (navigator.onLine) {
        this.performSilentInitialSync();
      } else {
        this.updateSyncIndicator({
          status: 'offline',
          detail: 'Ngoại tuyến',
          pendingCount: this.apiService.getQueue().length
        });
      }
    }

    /* ========================================================================
       LOCAL PERSISTENCE & STATE HELPERS
       ======================================================================== */

    loadLocalState() {
      try {
        const rawTx = localStorage.getItem(STORAGE_KEYS.TRANSACTIONS);
        if (rawTx) {
          const parsedTx = JSON.parse(rawTx);
          if (Array.isArray(parsedTx)) {
            this.state.transactions = parsedTx;
          }
        }
      } catch (e) {}

      try {
        const rawBudgets = localStorage.getItem(STORAGE_KEYS.BUDGETS);
        if (rawBudgets) {
          const parsedBudgets = JSON.parse(rawBudgets);
          if (parsedBudgets && typeof parsedBudgets === 'object') {
            this.state.budgets = parsedBudgets;
          }
        }
      } catch (e) {}

      this.ensureBudgetForMonth(this.state.currentMonth);
    }

    saveTransactionsLocal() {
      try {
        localStorage.setItem(STORAGE_KEYS.TRANSACTIONS, JSON.stringify(this.state.transactions));
      } catch (e) {}
    }

    saveBudgetsLocal() {
      try {
        localStorage.setItem(STORAGE_KEYS.BUDGETS, JSON.stringify(this.state.budgets));
      } catch (e) {}
    }

    ensureBudgetForMonth(monthKey) {
      if (!this.state.budgets[monthKey]) {
        // Kế thừa cấu hình của tháng gần nhất nếu đã từng thiết lập, nếu chưa thì dùng mặc định
        const existingMonths = Object.keys(this.state.budgets).sort();
        if (existingMonths.length > 0) {
          const latest = this.state.budgets[existingMonths[existingMonths.length - 1]];
          this.state.budgets[monthKey] = {
            totalAvailable: Number(latest.totalAvailable) || 8000,
            allocations: { ...latest.allocations }
          };
        } else {
          this.state.budgets[monthKey] = createDefaultBudgetForMonth();
        }
        this.saveBudgetsLocal();
      }
      return this.state.budgets[monthKey];
    }

    getMonthTransactions(monthKey = this.state.currentMonth) {
      return this.state.transactions.filter((tx) => tx.month === monthKey);
    }

    getSpentByCategory(monthKey = this.state.currentMonth) {
      const spent = {};
      CATEGORIES.forEach((c) => {
        spent[c.id] = 0;
      });
      this.getMonthTransactions(monthKey).forEach((tx) => {
        if (spent[tx.category] !== undefined) {
          spent[tx.category] += Number(tx.amount) || 0;
        }
      });
      return spent;
    }

    initDefaultDateInput() {
      const dateInput = document.getElementById('expense-date');
      if (!dateInput) return;
      const todayMonth = getLocalMonthKey();
      if (this.state.currentMonth === todayMonth) {
        dateInput.value = getLocalDateStr();
      } else {
        dateInput.value = `${this.state.currentMonth}-01`;
      }
    }

    refreshLucideIcons() {
      if (global.lucide && typeof global.lucide.createIcons === 'function') {
        global.lucide.createIcons({
          attrs: {
            'stroke-width': 1.75
          }
        });
      }
    }

    /* ========================================================================
       EVENT BINDINGS
       ======================================================================== */

    bindEvents() {
      // Chuyển đổi Dark / Light Mode
      document.getElementById('btn-theme-toggle')?.addEventListener('click', () => {
        this.toggleTheme();
      });

      // Chuyển tháng trước / sau
      document.getElementById('btn-prev-month')?.addEventListener('click', () => {
        this.changeMonth(-1);
      });
      document.getElementById('btn-next-month')?.addEventListener('click', () => {
        this.changeMonth(1);
      });

      // Đồng bộ thủ công trên thanh Header & Pill
      document.getElementById('btn-manual-sync')?.addEventListener('click', () => {
        this.handleManualSync(true);
      });
      document.getElementById('btn-sync-pill')?.addEventListener('click', () => {
        this.openSettingsModal();
      });

      // Mở / đóng Modal Cài đặt (Bánh răng)
      document.getElementById('btn-open-settings')?.addEventListener('click', () => {
        this.openSettingsModal();
      });
      document.getElementById('btn-close-settings')?.addEventListener('click', () => {
        this.closeSettingsModal();
      });
      document.getElementById('settings-modal')?.addEventListener('click', (e) => {
        if (e.target.id === 'settings-modal') this.closeSettingsModal();
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') this.closeSettingsModal();
      });

      // Các nút trong Modal Cài đặt
      document.getElementById('btn-save-api-url')?.addEventListener('click', () => {
        const urlInput = document.getElementById('input-api-url');
        const saved = this.apiService.setApiUrl(urlInput?.value || '');
        if (urlInput) urlInput.value = saved;
        this.showToast('Đã lưu địa chỉ Google Apps Script API_URL', '#10B981');
      });

      document.getElementById('btn-reset-api-url')?.addEventListener('click', () => {
        const def = this.apiService.resetApiUrl();
        const urlInput = document.getElementById('input-api-url');
        if (urlInput) urlInput.value = def;
        this.showToast('Đã khôi phục API_URL mặc định', '#3B82F6');
      });

      document.getElementById('btn-modal-sync-now')?.addEventListener('click', () => {
        this.handleManualSync(true);
      });

      document.getElementById('btn-load-demo-data')?.addEventListener('click', () => {
        this.loadSampleDemoData();
      });

      document.getElementById('btn-export-json')?.addEventListener('click', () => {
        this.exportBackupJson();
      });

      document.getElementById('btn-clear-local-data')?.addEventListener('click', () => {
        this.clearAllLocalData();
      });

      // Mobile Bottom Navigation (< 1024px)
      document.querySelectorAll('.mobile-nav-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const tab = btn.getAttribute('data-mobile-tab');
          if (tab) this.setMobileTab(tab);
        });
      });

      // Desktop View Switcher (>= 1024px)
      document.querySelectorAll('.desktop-view-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const view = btn.getAttribute('data-desktop-view');
          if (view) this.setDesktopView(view);
        });
      });

      // Resize listener để đảm bảo hiển thị đúng giữa Mobile (< 1024px) và Desktop (>= 1024px)
      window.addEventListener('resize', () => {
        this.applyResponsiveVisibility();
      });

      // Ô nhập Ghi chú (Smart Expense Memory: Predictive Chips + Auto-Category Match)
      const noteInput = document.getElementById('expense-note');
      const clearNoteBtn = document.getElementById('btn-clear-note');

      noteInput?.addEventListener('input', () => {
        this.handleNoteInput(noteInput.value);
      });

      noteInput?.addEventListener('focus', () => {
        if (noteInput.value.trim().length >= 1) {
          this.renderPredictiveChips(noteInput.value);
        }
      });

      clearNoteBtn?.addEventListener('click', () => {
        if (!noteInput) return;
        noteInput.value = '';
        this.state.manualCategoryOverride = false;
        this.state.isAutoDetected = false;
        this.handleNoteInput('');
        noteInput.focus();
      });

      // Ô nhập Số tiền (k₫)
      const amountInput = document.getElementById('expense-amount');
      amountInput?.addEventListener('input', () => {
        this.updateAmountVndHint();
      });

      // Submit Form Ghi chi nhanh (Optimistic UI)
      document.getElementById('quick-log-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        this.handleQuickLogSubmit();
      });

      // Ngân sách: Ô Mức tài chính hiện có tháng này
      const totalAvailInput = document.getElementById('budget-total-available');
      totalAvailInput?.addEventListener('input', () => {
        const budget = this.ensureBudgetForMonth(this.state.currentMonth);
        const val = parseAmountInput(totalAvailInput.value);
        budget.totalAvailable = Number.isFinite(val) && val >= 0 ? val : 0;
        this.saveBudgetsLocal();
        this.updateBudgetDynamicUI({ skipActiveInput: totalAvailInput });
        this.renderSafeToSpendHeader();
        this.renderCategoryGrid();
        this.renderBurnRateTrackers();
      });

      // Nút Lưu & Đồng bộ Ngân sách
      document.getElementById('btn-save-budget')?.addEventListener('click', () => {
        this.handleSaveBudgetSync();
      });

      // Lịch sử giao dịch: Tìm kiếm nhanh
      const searchInput = document.getElementById('history-search-input');
      const clearSearchBtn = document.getElementById('btn-clear-search');

      searchInput?.addEventListener('input', () => {
        this.state.historySearchQuery = searchInput.value;
        if (clearSearchBtn) {
          clearSearchBtn.classList.toggle('hidden', !searchInput.value.trim());
        }
        this.renderTransactionHistory();
      });

      clearSearchBtn?.addEventListener('click', () => {
        if (!searchInput) return;
        searchInput.value = '';
        this.state.historySearchQuery = '';
        clearSearchBtn.classList.add('hidden');
        this.renderTransactionHistory();
        searchInput.focus();
      });

      // PWA Install Prompt
      window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        this.state.deferredPwaPrompt = e;
        const installBtn = document.getElementById('btn-install-pwa');
        if (installBtn) {
          installBtn.classList.remove('hidden');
          installBtn.classList.add('inline-flex');
        }
      });

      document.getElementById('btn-install-pwa')?.addEventListener('click', async () => {
        if (!this.state.deferredPwaPrompt) return;
        this.state.deferredPwaPrompt.prompt();
        await this.state.deferredPwaPrompt.userChoice;
        this.state.deferredPwaPrompt = null;
        const installBtn = document.getElementById('btn-install-pwa');
        if (installBtn) {
          installBtn.classList.add('hidden');
          installBtn.classList.remove('inline-flex');
        }
      });

      // Tự động đẩy hàng đợi & kéo dữ liệu mới khi có mạng trở lại hoặc khi mở lại app trên điện thoại
      window.addEventListener('online', () => {
        this.performThrottledSync();
      });

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && navigator.onLine) {
          this.performThrottledSync();
        }
      });

      window.addEventListener('focus', () => {
        if (navigator.onLine) {
          this.performThrottledSync();
        }
      });
    }

    /* ========================================================================
       THEME & RESPONSIVE NAVIGATION
       ======================================================================== */

    toggleTheme() {
      const root = document.documentElement;
      const isDark = root.classList.toggle('dark');
      const nextTheme = isDark ? 'dark' : 'light';
      try {
        localStorage.setItem(STORAGE_KEYS.THEME, nextTheme);
      } catch (e) {}

      const metaTheme = document.getElementById('meta-theme-color');
      if (metaTheme) {
        metaTheme.setAttribute('content', isDark ? '#09090B' : '#FAFAFA');
      }

      this.syncThemeIcons();
      this.chartsManager.refreshTheme();
    }

    syncThemeIcons() {
      const isDark = document.documentElement.classList.contains('dark');
      const sunIcon = document.getElementById('icon-theme-sun');
      const moonIcon = document.getElementById('icon-theme-moon');
      if (sunIcon && moonIcon) {
        sunIcon.classList.toggle('hidden', !isDark);
        moonIcon.classList.toggle('hidden', isDark);
      }
    }

    changeMonth(delta) {
      this.state.currentMonth = shiftMonthKey(this.state.currentMonth, delta);
      this.ensureBudgetForMonth(this.state.currentMonth);
      this.initDefaultDateInput();
      this.renderAll();
      this.refreshLucideIcons();
    }

    setMobileTab(tab) {
      this.state.mobileTab = tab;
      document.querySelectorAll('.mobile-nav-btn').forEach((btn) => {
        const active = btn.getAttribute('data-mobile-tab') === tab;
        btn.classList.toggle('fos-text-primary', active);
        btn.classList.toggle('fos-text-secondary', !active);
      });
      this.applyResponsiveVisibility();
      if (tab === 'analytics') {
        this.chartsManager.update(this.getSpentByCategory());
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    setDesktopView(view) {
      this.state.desktopView = view;
      document.querySelectorAll('.desktop-view-btn').forEach((btn) => {
        const active = btn.getAttribute('data-desktop-view') === view;
        btn.classList.toggle('fos-btn-primary', active);
        btn.classList.toggle('fos-text-secondary', !active);
      });
      this.applyResponsiveVisibility();
    }

    applyResponsiveVisibility() {
      const isDesktop = window.innerWidth >= 1024;
      const quickEl = document.getElementById('section-quick-log');
      const budgetEl = document.getElementById('section-budget');
      const analyticsEl = document.getElementById('section-analytics');

      if (!quickEl || !budgetEl || !analyticsEl) return;

      if (isDesktop) {
        quickEl.classList.remove('fos-mobile-hidden', 'hidden');
        const showAnalytics = this.state.desktopView === 'all' || this.state.desktopView === 'analytics';
        const showBudget = this.state.desktopView === 'all' || this.state.desktopView === 'budget';
        analyticsEl.classList.remove('fos-mobile-hidden');
        budgetEl.classList.remove('fos-mobile-hidden');
        analyticsEl.classList.toggle('hidden', !showAnalytics);
        budgetEl.classList.toggle('hidden', !showBudget);
      } else {
        quickEl.classList.remove('hidden');
        analyticsEl.classList.remove('hidden');
        budgetEl.classList.remove('hidden');

        quickEl.classList.toggle('fos-mobile-hidden', this.state.mobileTab !== 'quick-log');
        budgetEl.classList.toggle('fos-mobile-hidden', this.state.mobileTab !== 'budget');
        analyticsEl.classList.toggle('fos-mobile-hidden', this.state.mobileTab !== 'analytics');
      }
    }

    /* ========================================================================
       ZONE 1: QUICK-LOG, PRESETS & SMART EXPENSE MEMORY
       ======================================================================== */

    renderQuickPresets() {
      const strip = document.getElementById('quick-presets-strip');
      if (!strip) return;

      strip.innerHTML = QUICK_PRESETS.map((preset, idx) => {
        const cat = CATEGORY_MAP[preset.category];
        return `
          <button
            type="button"
            data-preset-idx="${idx}"
            class="preset-chip shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium fos-btn-ghost fos-text-primary whitespace-nowrap"
          >
            <span class="w-2 h-2 rounded-full shrink-0" style="background-color: ${cat.color};"></span>
            <span class="tabular-nums">${escapeHtml(preset.label)}</span>
          </button>
        `;
      }).join('');

      strip.querySelectorAll('.preset-chip').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.getAttribute('data-preset-idx'));
          const preset = QUICK_PRESETS[idx];
          if (!preset) return;

          const noteInput = document.getElementById('expense-note');
          const amountInput = document.getElementById('expense-amount');
          const clearNoteBtn = document.getElementById('btn-clear-note');

          if (noteInput) noteInput.value = preset.note;
          if (amountInput) amountInput.value = String(preset.amount);
          if (clearNoteBtn) clearNoteBtn.classList.remove('hidden');

          this.state.selectedCategory = preset.category;
          this.state.manualCategoryOverride = true;
          this.state.isAutoDetected = false;

          this.hidePredictiveChips();
          this.updateAutoCategoryBadge();
          this.updateAmountVndHint();
          this.renderCategoryGrid();

          document.getElementById('btn-save-expense')?.focus();
        });
      });
    }

    handleNoteInput(rawNote) {
      const trimmed = rawNote.trim();
      const clearBtn = document.getElementById('btn-clear-note');
      if (clearBtn) {
        clearBtn.classList.toggle('hidden', trimmed.length === 0);
      }

      if (trimmed.length === 0) {
        this.state.manualCategoryOverride = false;
        this.state.isAutoDetected = false;
        this.hidePredictiveChips();
        this.updateAutoCategoryBadge();
        return;
      }

      // 1. Thanh gợi ý tức thì (Predictive Chips) từ 1 ký tự trở lên
      this.renderPredictiveChips(rawNote);

      // 2. Tự động nhận diện nhóm (Auto-Category Match) ngay khi gõ mà không cần chạm chip
      if (!this.state.manualCategoryOverride) {
        const detected = this.memoryEngine.detectCategory(rawNote);
        if (detected && CATEGORY_MAP[detected.category]) {
          this.state.selectedCategory = detected.category;
          this.state.isAutoDetected = true;
          this.updateAutoCategoryBadge();
          this.renderCategoryGrid();
        } else if (this.state.isAutoDetected) {
          this.state.isAutoDetected = false;
          this.updateAutoCategoryBadge();
        }
      }
    }

    renderPredictiveChips(rawQuery) {
      const container = document.getElementById('predictive-chips-container');
      const list = document.getElementById('predictive-chips-list');
      if (!container || !list) return;

      const predictions = this.memoryEngine.getPredictions(rawQuery, 7);
      if (predictions.length === 0) {
        this.hidePredictiveChips();
        return;
      }

      container.classList.remove('hidden');
      list.innerHTML = predictions
        .map((pred, idx) => {
          const cat = CATEGORY_MAP[pred.dominantCategory] || CATEGORIES[0];
          return `
            <button
              type="button"
              data-pred-idx="${idx}"
              class="predictive-chip animate-chip shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs fos-subtle-box hover:border-zinc-400 dark:hover:border-zinc-500 fos-interactive whitespace-nowrap"
            >
              <span class="w-2 h-2 rounded-full shrink-0" style="background-color: ${cat.color};"></span>
              <span class="fos-text-primary font-medium">${escapeHtml(pred.displayNote)}</span>
              <span class="fos-text-secondary">•</span>
              <span class="tabular-nums font-semibold fos-text-primary">${formatChipAmount(pred.lastAmount)}</span>
            </button>
          `;
        })
        .join('');

      list.querySelectorAll('.predictive-chip').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.getAttribute('data-pred-idx'));
          const pred = predictions[idx];
          if (!pred) return;

          const noteInput = document.getElementById('expense-note');
          const amountInput = document.getElementById('expense-amount');
          const clearBtn = document.getElementById('btn-clear-note');

          if (noteInput) noteInput.value = pred.displayNote;
          if (clearBtn) clearBtn.classList.remove('hidden');

          // Chỉ điền số tiền nếu ô tiền đang trống (đúng chuẩn yêu cầu tương tác 2 chiều)
          const wasAmountEmpty = !amountInput || !amountInput.value.trim();
          if (wasAmountEmpty && amountInput && pred.lastAmount > 0) {
            amountInput.value = String(pred.lastAmount);
            this.updateAmountVndHint();
          }

          this.state.selectedCategory = pred.dominantCategory;
          this.state.isAutoDetected = true;
          this.state.manualCategoryOverride = false;

          this.hidePredictiveChips();
          this.updateAutoCategoryBadge();
          this.renderCategoryGrid();

          if (amountInput && !amountInput.value.trim()) {
            amountInput.focus();
          } else {
            document.getElementById('btn-save-expense')?.focus();
          }
        });
      });
    }

    hidePredictiveChips() {
      const container = document.getElementById('predictive-chips-container');
      if (container) container.classList.add('hidden');
    }

    updateAutoCategoryBadge() {
      const badge = document.getElementById('auto-category-badge');
      const dot = document.getElementById('auto-category-dot');
      if (!badge || !dot) return;

      if (this.state.isAutoDetected) {
        const cat = CATEGORY_MAP[this.state.selectedCategory];
        if (cat) dot.style.backgroundColor = cat.color;
        badge.classList.remove('hidden');
        badge.classList.add('inline-flex');
      } else {
        badge.classList.add('hidden');
        badge.classList.remove('inline-flex');
      }
    }

    updateAmountVndHint() {
      const amountInput = document.getElementById('expense-amount');
      const hintEl = document.getElementById('amount-vnd-hint');
      if (!amountInput || !hintEl) return;

      const val = parseAmountInput(amountInput.value);
      if (Number.isFinite(val) && val > 0) {
        hintEl.textContent = `= ${formatFullVND(val)}`;
      } else {
        hintEl.textContent = 'Đơn vị: nghìn đồng (k₫)';
      }
    }

    renderSafeToSpendHeader() {
      const budget = this.ensureBudgetForMonth(this.state.currentMonth);
      const spentByCat = this.getSpentByCategory(this.state.currentMonth);
      const metrics = getMonthTimeMetrics(this.state.currentMonth);

      const totalAllocated5 = CATEGORIES.reduce(
        (sum, c) => sum + (Number(budget.allocations[c.id]) || 0),
        0
      );
      const totalSpent5 = CATEGORIES.reduce((sum, c) => sum + (spentByCat[c.id] || 0), 0);
      const remaining5 = totalAllocated5 - totalSpent5;
      const safeToday = remaining5 > 0 ? remaining5 / metrics.remainingDays : 0;
      const spentPct = totalAllocated5 > 0 ? (totalSpent5 / totalAllocated5) * 100 : 0;

      const safeValueEl = document.getElementById('safe-to-spend-value');
      const safeSubEl = document.getElementById('safe-to-spend-sub');
      const daysBadgeEl = document.getElementById('remaining-days-badge');
      const progressEl = document.getElementById('monthly-progress-bar');
      const spentSummaryEl = document.getElementById('monthly-spent-summary');
      const remainSummaryEl = document.getElementById('monthly-remaining-summary');

      if (safeValueEl) {
        safeValueEl.textContent = formatK(Math.round(safeToday));
      }

      if (daysBadgeEl) {
        if (metrics.relation === 'current') {
          daysBadgeEl.textContent = `Còn ${metrics.remainingDays} ngày`;
        } else if (metrics.relation === 'past') {
          daysBadgeEl.textContent = 'Tháng đã kết thúc';
        } else {
          daysBadgeEl.textContent = `${metrics.totalDays} ngày dự kiến`;
        }
      }

      if (safeSubEl) {
        if (remaining5 < 0) {
          safeSubEl.innerHTML = `<span class="text-rose-500 font-medium">Vượt ${formatK(Math.abs(remaining5))}</span>`;
        } else {
          safeSubEl.textContent = `${Math.min(999, Math.round(spentPct))}% hạn mức tháng`;
        }
      }

      if (progressEl) {
        progressEl.style.width = `${Math.min(100, Math.max(0, spentPct))}%`;
        if (remaining5 < 0) {
          progressEl.style.backgroundColor = '#F43F5E';
        } else if (metrics.relation === 'current' && spentPct > metrics.elapsedPercent + 8) {
          progressEl.style.backgroundColor = '#F59E0B';
        } else {
          progressEl.style.backgroundColor = 'var(--text-primary)';
        }
      }

      if (spentSummaryEl) {
        spentSummaryEl.textContent = `Đã tiêu: ${formatK(totalSpent5)} / ${formatK(totalAllocated5)}`;
      }
      if (remainSummaryEl) {
        remainSummaryEl.textContent =
          remaining5 >= 0
            ? `Còn lại: ${formatK(remaining5)}`
            : `Âm hạn mức: -${formatK(Math.abs(remaining5))}`;
      }
    }

    renderCategoryGrid() {
      const grid = document.getElementById('category-selection-grid');
      const selectedHint = document.getElementById('selected-category-hint');
      if (!grid) return;

      const budget = this.ensureBudgetForMonth(this.state.currentMonth);
      const spentByCat = this.getSpentByCategory(this.state.currentMonth);

      const currentCat = CATEGORY_MAP[this.state.selectedCategory];
      if (selectedHint && currentCat) {
        selectedHint.textContent = currentCat.name;
      }

      grid.innerHTML = CATEGORIES.map((cat, idx) => {
        const isSelected = this.state.selectedCategory === cat.id;
        const allocated = Number(budget.allocations[cat.id]) || 0;
        const spent = spentByCat[cat.id] || 0;
        const remaining = allocated - spent;
        const spanClass = idx === CATEGORIES.length - 1 ? 'col-span-2' : '';

        const balanceLabel =
          remaining >= 0
            ? `Còn ${formatK(remaining)}`
            : `Vượt ${formatK(Math.abs(remaining))}`;

        const balanceColorClass = remaining >= 0 ? 'fos-text-secondary' : 'text-rose-500 font-medium';

        return `
          <button
            type="button"
            data-cat="${cat.id}"
            data-selected="${isSelected ? 'true' : 'false'}"
            class="fos-cat-btn ${spanClass} p-3 flex flex-col justify-between gap-1.5 fos-interactive"
          >
            <div class="flex items-center justify-between gap-2 w-full">
              <span class="inline-flex items-center gap-2 min-w-0">
                <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background-color: ${cat.color};"></span>
                <span class="text-xs font-medium fos-text-primary leading-snug line-clamp-1">${escapeHtml(cat.name)}</span>
              </span>
              <span class="w-4 h-4 rounded-full flex items-center justify-center shrink-0 transition-opacity ${
                isSelected ? 'opacity-100' : 'opacity-0'
              }" style="background-color: ${cat.color};">
                <svg viewBox="0 0 16 16" class="w-2.5 h-2.5 text-white" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="3.5 8.5 6.5 11.5 12.5 4.5"></polyline>
                </svg>
              </span>
            </div>
            <div class="text-[11px] tabular-nums ${balanceColorClass} pl-4">
              ${balanceLabel}
            </div>
          </button>
        `;
      }).join('');

      grid.querySelectorAll('.fos-cat-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const catId = btn.getAttribute('data-cat');
          if (!catId) return;
          this.state.selectedCategory = catId;
          this.state.manualCategoryOverride = true;
          this.state.isAutoDetected = false;
          this.updateAutoCategoryBadge();
          this.renderCategoryGrid();
        });
      });
    }

    handleQuickLogSubmit() {
      const noteInput = document.getElementById('expense-note');
      const amountInput = document.getElementById('expense-amount');
      const dateInput = document.getElementById('expense-date');

      const amount = parseAmountInput(amountInput?.value);
      if (!Number.isFinite(amount) || amount <= 0) {
        this.showToast('Vui lòng nhập số tiền hợp lệ lớn hơn 0k₫', '#F43F5E');
        amountInput?.focus();
        return;
      }

      const cat = CATEGORY_MAP[this.state.selectedCategory] || CATEGORIES[0];
      const note = (noteInput?.value || '').trim() || cat.name;
      const dateStr = (dateInput?.value || '').trim() || getLocalDateStr();
      const txMonth = dateStr.slice(0, 7);
      const nowIso = new Date().toISOString();

      const newTx = {
        id: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        date: dateStr,
        month: txMonth,
        category: cat.id,
        amount,
        note,
        createdAt: nowIso
      };

      // Optimistic UI: Cập nhật ngay lập tức trạng thái màn hình & từ điển thói quen
      this.state.transactions.unshift(newTx);
      this.saveTransactionsLocal();
      this.memoryEngine.rebuildFromTransactions(this.state.transactions);

      if (txMonth !== this.state.currentMonth) {
        this.state.currentMonth = txMonth;
        this.ensureBudgetForMonth(txMonth);
      }

      // Làm sạch ô nhập cho thao tác tiếp theo
      if (noteInput) noteInput.value = '';
      if (amountInput) amountInput.value = '';
      document.getElementById('btn-clear-note')?.classList.add('hidden');
      this.state.isAutoDetected = false;
      this.state.manualCategoryOverride = false;
      this.hidePredictiveChips();
      this.updateAutoCategoryBadge();
      this.updateAmountVndHint();

      this.renderAll();
      this.refreshLucideIcons();

      this.showToast(`Đã lưu • ${note} (${formatK(amount)})`, cat.color);

      // Gửi ngầm lên Google Apps Script
      this.apiService.pushBackground({
        action: 'addTransaction',
        ...newTx,
        categoryName: cat.name,
        Date: newTx.date,
        Category: newTx.category,
        Amount: newTx.amount,
        Note: newTx.note
      });
    }

    /* ========================================================================
       ZONE 2: ZERO-BASED MONTHLY BUDGET ALLOCATION
       ======================================================================== */

    renderBudgetSlidersDOM() {
      const listEl = document.getElementById('budget-allocations-list');
      if (!listEl) return;

      listEl.innerHTML = CATEGORIES.map((cat) => {
        return `
          <div class="p-3.5 rounded-xl border fos-border space-y-2.5" style="background-color: var(--bg-main);" data-budget-row="${cat.id}">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-2 min-w-0">
                <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background-color: ${cat.color};"></span>
                <span class="text-xs font-semibold fos-text-primary truncate">${escapeHtml(cat.name)}</span>
              </div>
              <div class="flex items-center gap-2 shrink-0 text-[11px] fos-text-secondary tabular-nums">
                <span id="budget-cat-spent-${cat.id}">Đã tiêu: 0k₫</span>
                <span>•</span>
                <span id="budget-cat-share-${cat.id}" class="font-medium fos-text-primary">0%</span>
              </div>
            </div>

            <div class="flex items-center gap-3.5">
              <div class="flex-1 flex items-center">
                <input
                  id="budget-slider-${cat.id}"
                  data-cat-slider="${cat.id}"
                  type="range"
                  min="0"
                  max="10000"
                  step="10"
                  value="0"
                  class="fos-slider"
                />
              </div>
              <div class="relative w-28 shrink-0 flex items-center">
                <input
                  id="budget-input-${cat.id}"
                  data-cat-input="${cat.id}"
                  type="number"
                  inputmode="decimal"
                  min="0"
                  step="10"
                  value="0"
                  class="w-full fos-input pl-2.5 pr-8 py-1.5 text-sm font-semibold text-right tabular-nums"
                  style="background-color: var(--bg-card);"
                />
                <span class="absolute right-2.5 text-[11px] font-medium fos-text-secondary select-none">k₫</span>
              </div>
            </div>
          </div>
        `;
      }).join('');

      // Gắn sự kiện 2 chiều mượt mà giữa thanh trượt & ô nhập số chính xác
      listEl.querySelectorAll('[data-cat-slider]').forEach((slider) => {
        slider.addEventListener('input', () => {
          const catId = slider.getAttribute('data-cat-slider');
          const val = Number(slider.value) || 0;
          this.handleCategoryAllocationChange(catId, val, slider);
        });
      });

      listEl.querySelectorAll('[data-cat-input]').forEach((numInput) => {
        numInput.addEventListener('input', () => {
          const catId = numInput.getAttribute('data-cat-input');
          const parsed = parseAmountInput(numInput.value);
          const val = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
          this.handleCategoryAllocationChange(catId, val, numInput);
        });
      });
    }

    handleCategoryAllocationChange(catId, newValue, activeElement) {
      const budget = this.ensureBudgetForMonth(this.state.currentMonth);
      budget.allocations[catId] = Math.max(0, Math.round(newValue * 10) / 10);
      this.saveBudgetsLocal();

      this.updateBudgetDynamicUI({ skipActiveInput: activeElement });
      this.renderSafeToSpendHeader();
      this.renderCategoryGrid();
      this.renderBurnRateTrackers();
    }

    updateBudgetDynamicUI(options = {}) {
      const { skipActiveInput = null } = options;
      const budget = this.ensureBudgetForMonth(this.state.currentMonth);
      const spentByCat = this.getSpentByCategory(this.state.currentMonth);
      const totalAvailable = Number(budget.totalAvailable) || 0;

      const monthBadge = document.getElementById('budget-month-badge');
      if (monthBadge) monthBadge.textContent = formatMonthLabel(this.state.currentMonth);

      const totalAvailInput = document.getElementById('budget-total-available');
      if (totalAvailInput && skipActiveInput !== totalAvailInput) {
        totalAvailInput.value = String(totalAvailable);
      }

      const vndTextEl = document.getElementById('budget-available-vnd-text');
      if (vndTextEl) {
        vndTextEl.textContent = `Tương đương: ${formatFullVND(totalAvailable)}`;
      }

      const totalAllocated5 = CATEGORIES.reduce(
        (sum, c) => sum + (Number(budget.allocations[c.id]) || 0),
        0
      );

      const sliderMax = Math.max(totalAvailable, totalAllocated5, 2000);

      CATEGORIES.forEach((cat) => {
        const alloc = Number(budget.allocations[cat.id]) || 0;
        const spent = spentByCat[cat.id] || 0;
        const sharePct = totalAvailable > 0 ? ((alloc / totalAvailable) * 100).toFixed(1) : '0.0';

        const sliderEl = document.getElementById(`budget-slider-${cat.id}`);
        const inputEl = document.getElementById(`budget-input-${cat.id}`);
        const spentEl = document.getElementById(`budget-cat-spent-${cat.id}`);
        const shareEl = document.getElementById(`budget-cat-share-${cat.id}`);

        if (sliderEl) {
          sliderEl.max = String(Math.max(sliderMax, alloc));
          if (skipActiveInput !== sliderEl) {
            sliderEl.value = String(alloc);
          }
        }
        if (inputEl && skipActiveInput !== inputEl) {
          inputEl.value = String(alloc);
        }
        if (spentEl) {
          spentEl.textContent = `Đã tiêu: ${formatK(spent)}`;
        }
        if (shareEl) {
          shareEl.textContent = `${sharePct}%`;
        }
      });

      // Cập nhật Thẻ Quỹ đệm biến động & Sự kiện
      const buffer = totalAvailable - totalAllocated5;
      const isOverBudget = buffer < -0.001;
      const retentionPct =
        totalAvailable > 0 ? (buffer / totalAvailable) * 100 : isOverBudget ? -100 : 0;

      const bufferCard = document.getElementById('buffer-fund-card');
      const bufferAmountEl = document.getElementById('buffer-amount-value');
      const bufferPercentEl = document.getElementById('buffer-percent-value');
      const warningBanner = document.getElementById('buffer-overbudget-warning');
      const warningText = document.getElementById('buffer-warning-text');
      const totalAllocLabel = document.getElementById('budget-total-allocated-label');
      const stackedBar = document.getElementById('budget-stacked-bar');

      if (totalAllocLabel) {
        totalAllocLabel.textContent = formatK(totalAllocated5);
      }

      if (bufferAmountEl) {
        bufferAmountEl.textContent = isOverBudget
          ? `-${formatK(Math.abs(buffer))}`
          : formatK(buffer);
        bufferAmountEl.classList.toggle('text-rose-500', isOverBudget);
        bufferAmountEl.classList.toggle('fos-text-primary', !isOverBudget);
      }

      if (bufferPercentEl) {
        bufferPercentEl.textContent = isOverBudget
          ? `Vượt ${Math.abs(retentionPct).toFixed(1)}%`
          : `Giữ lại ${Math.max(0, retentionPct).toFixed(1)}%`;
        bufferPercentEl.classList.toggle('text-rose-500', isOverBudget);
        bufferPercentEl.classList.toggle('fos-text-secondary', !isOverBudget);
      }

      if (bufferCard) {
        bufferCard.style.borderColor = isOverBudget
          ? 'rgba(244, 63, 94, 0.48)'
          : 'var(--border-color)';
      }

      if (warningBanner && warningText) {
        if (isOverBudget) {
          warningBanner.classList.remove('hidden');
          warningBanner.classList.add('flex');
          warningText.textContent = `Tổng 5 nhóm phân bổ vượt số tiền hiện có ${formatK(
            Math.abs(buffer)
          )}. Hãy điều chỉnh lại hạn mức!`;
        } else {
          warningBanner.classList.add('hidden');
          warningBanner.classList.remove('flex');
        }
      }

      if (stackedBar) {
        const denom = Math.max(totalAvailable, totalAllocated5, 1);
        const segments = CATEGORIES.map((cat) => {
          const alloc = Number(budget.allocations[cat.id]) || 0;
          const pct = (alloc / denom) * 100;
          if (pct <= 0) return '';
          return `<div class="h-full transition-all duration-300" style="width: ${pct.toFixed(
            2
          )}%; background-color: ${cat.color};" title="${escapeHtml(cat.name)}: ${formatK(
            alloc
          )}"></div>`;
        }).join('');
        stackedBar.innerHTML = segments;
      }
    }

    handleSaveBudgetSync() {
      const budget = this.ensureBudgetForMonth(this.state.currentMonth);
      this.saveBudgetsLocal();

      const totalAllocated5 = CATEGORIES.reduce(
        (sum, c) => sum + (Number(budget.allocations[c.id]) || 0),
        0
      );
      const buffer = (Number(budget.totalAvailable) || 0) - totalAllocated5;

      this.showToast(
        `Đã lưu ngân sách ${formatMonthLabel(this.state.currentMonth)} • Quỹ đệm ${formatK(buffer)}`,
        buffer >= 0 ? '#10B981' : '#F43F5E'
      );

      this.apiService.pushBackground({
        action: 'saveBudget',
        month: this.state.currentMonth,
        totalAvailable: budget.totalAvailable,
        availableCash: budget.totalAvailable,
        totalBudget: totalAllocated5,
        buffer,
        bufferReserve: buffer,
        allocations: { ...budget.allocations },
        ...budget.allocations
      });
    }

    /* ========================================================================
       ZONE 3: ANALYTICS (BURN-RATE TRACKERS, DOUGHNUT, GROUPED HISTORY)
       ======================================================================== */

    renderBurnRateTrackers() {
      const container = document.getElementById('burn-rate-trackers');
      const timeLabelEl = document.getElementById('time-elapsed-label');
      if (!container) return;

      const budget = this.ensureBudgetForMonth(this.state.currentMonth);
      const spentByCat = this.getSpentByCategory(this.state.currentMonth);
      const metrics = getMonthTimeMetrics(this.state.currentMonth);
      const markerPct = Math.min(100, Math.max(0, metrics.elapsedPercent));

      if (timeLabelEl) {
        if (metrics.relation === 'current') {
          timeLabelEl.textContent = `Nhịp tháng: Ngày ${metrics.elapsedDays}/${metrics.totalDays} (${Math.round(markerPct)}%)`;
        } else if (metrics.relation === 'past') {
          timeLabelEl.textContent = `Tháng trước (100% thời gian)`;
        } else {
          timeLabelEl.textContent = `Tháng tới (0% thời gian)`;
        }
      }

      container.innerHTML = CATEGORIES.map((cat) => {
        const allocated = Number(budget.allocations[cat.id]) || 0;
        const spent = spentByCat[cat.id] || 0;
        const rawBurnPct = allocated > 0 ? (spent / allocated) * 100 : spent > 0 ? 100 : 0;
        const fillWidth = Math.min(100, Math.max(0, rawBurnPct));

        let statusText = 'Trong nhịp';
        let statusClass = 'fos-text-secondary';
        let barColor = cat.color;

        if (spent > allocated) {
          statusText = `Vượt ${formatK(spent - allocated)}`;
          statusClass = 'text-rose-500 font-medium';
          barColor = '#F43F5E';
        } else if (metrics.relation === 'current' && spent > 0 && rawBurnPct > markerPct + 5) {
          statusText = 'Nhanh hơn nhịp';
          statusClass = 'text-amber-500 font-medium';
        }

        return `
          <div class="space-y-1.5">
            <div class="flex items-center justify-between gap-2 text-xs">
              <div class="flex items-center gap-2 min-w-0">
                <span class="w-2 h-2 rounded-full shrink-0" style="background-color: ${cat.color};"></span>
                <span class="font-medium fos-text-primary truncate">${escapeHtml(cat.name)}</span>
              </div>
              <div class="flex items-center gap-2 shrink-0 tabular-nums">
                <span class="text-[11px] ${statusClass}">${statusText}</span>
                <span class="font-semibold fos-text-primary">${formatK(spent)}</span>
                <span class="fos-text-secondary">/ ${formatK(allocated)}</span>
              </div>
            </div>

            <!-- Horizontal Burn-rate Bar + Vertical Elapsed-Days Milestone -->
            <div class="burn-track">
              <div class="burn-fill" style="width: ${fillWidth.toFixed(1)}%; background-color: ${barColor};"></div>
              <div
                class="burn-time-marker"
                style="left: ${markerPct.toFixed(2)}%;"
                title="Mốc thời gian đã trôi qua: ${Math.round(markerPct)}%"
              ></div>
            </div>
          </div>
        `;
      }).join('');
    }

    renderHistoryFilterPills() {
      const container = document.getElementById('history-filter-pills');
      if (!container) return;

      const allPill = `
        <button
          type="button"
          data-filter-cat="all"
          data-active="${this.state.historyCategoryFilter === 'all' ? 'true' : 'false'}"
          class="fos-filter-pill px-3 py-1.5 text-xs font-medium shrink-0"
        >
          Tất cả nhóm
        </button>
      `;

      const catPills = CATEGORIES.map((cat) => {
        const isActive = this.state.historyCategoryFilter === cat.id;
        return `
          <button
            type="button"
            data-filter-cat="${cat.id}"
            data-cat="${cat.id}"
            data-active="${isActive ? 'true' : 'false'}"
            class="fos-filter-pill inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium shrink-0"
          >
            <span class="w-2 h-2 rounded-full shrink-0" style="background-color: ${cat.color};"></span>
            <span>${escapeHtml(cat.name)}</span>
          </button>
        `;
      }).join('');

      container.innerHTML = allPill + catPills;

      container.querySelectorAll('[data-filter-cat]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const selected = btn.getAttribute('data-filter-cat') || 'all';
          this.state.historyCategoryFilter = selected;
          this.renderHistoryFilterPills();
          this.renderTransactionHistory();
        });
      });
    }

    renderTransactionHistory() {
      const container = document.getElementById('transactions-grouped-list');
      const subtitleEl = document.getElementById('history-summary-subtitle');
      if (!container) return;

      const monthTx = this.getMonthTransactions(this.state.currentMonth);
      const qNorm = normalizeVN(this.state.historySearchQuery);

      const filtered = monthTx.filter((tx) => {
        if (
          this.state.historyCategoryFilter !== 'all' &&
          tx.category !== this.state.historyCategoryFilter
        ) {
          return false;
        }
        if (qNorm) {
          const cat = CATEGORY_MAP[tx.category];
          const noteNorm = normalizeVN(tx.note);
          const catNorm = cat ? normalizeVN(cat.name) : '';
          return noteNorm.includes(qNorm) || catNorm.includes(qNorm) || String(tx.amount).includes(qNorm);
        }
        return true;
      });

      const totalFilteredAmount = filtered.reduce((s, tx) => s + (Number(tx.amount) || 0), 0);
      if (subtitleEl) {
        subtitleEl.textContent = `${filtered.length} giao dịch • Tổng ${formatK(totalFilteredAmount)}`;
      }

      if (filtered.length === 0) {
        container.innerHTML = `
          <div class="py-10 text-center fos-subtle-box">
            <div class="w-10 h-10 rounded-2xl mx-auto mb-2.5 flex items-center justify-center fos-card fos-text-secondary">
              <i data-lucide="inbox" class="w-5 h-5"></i>
            </div>
            <p class="text-sm font-medium fos-text-primary">Chưa có giao dịch phù hợp</p>
            <p class="text-xs fos-text-secondary mt-1">Ghi khoản chi đầu tiên ở khung Ghi chi nhanh để bắt đầu theo dõi.</p>
          </div>
        `;
        this.refreshLucideIcons();
        return;
      }

      // Sắp xếp mới nhất lên đầu & gom nhóm theo ngày
      const sorted = [...filtered].sort((a, b) => {
        if (a.date !== b.date) return a.date < b.date ? 1 : -1;
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      });

      const groups = new Map();
      sorted.forEach((tx) => {
        if (!groups.has(tx.date)) {
          groups.set(tx.date, []);
        }
        groups.get(tx.date).push(tx);
      });

      const groupHtml = [];
      groups.forEach((items, dateStr) => {
        const dayTotal = items.reduce((s, item) => s + (Number(item.amount) || 0), 0);
        const dayLabel = formatDayGroupLabel(dateStr);

        const rowsHtml = items
          .map((tx) => {
            const cat = CATEGORY_MAP[tx.category] || CATEGORIES[0];
            return `
              <div class="group flex items-center justify-between gap-3 p-3 rounded-xl border fos-border hover:border-zinc-400 dark:hover:border-zinc-600 transition-all" style="background-color: var(--bg-main);">
                <div class="flex items-center gap-3 min-w-0">
                  <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background-color: ${cat.color};"></span>
                  <div class="min-w-0">
                    <div class="text-sm font-medium fos-text-primary truncate">${escapeHtml(tx.note)}</div>
                    <div class="text-[11px] fos-text-secondary truncate">${escapeHtml(cat.name)}</div>
                  </div>
                </div>

                <div class="flex items-center gap-2 shrink-0">
                  <span class="text-sm font-semibold fos-text-primary tabular-nums">-${formatK(tx.amount)}</span>
                  <button
                    type="button"
                    data-reuse-tx="${escapeHtml(tx.id)}"
                    title="Ghi lại khoản này"
                    aria-label="Ghi lại khoản này"
                    class="p-1.5 rounded-lg fos-text-secondary hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 transition-all"
                  >
                    <i data-lucide="copy-plus" class="w-3.5 h-3.5"></i>
                  </button>
                  <button
                    type="button"
                    data-delete-tx="${escapeHtml(tx.id)}"
                    title="Xóa giao dịch"
                    aria-label="Xóa giao dịch"
                    class="p-1.5 rounded-lg fos-text-secondary hover:text-rose-500 hover:bg-rose-500/10 transition-all"
                  >
                    <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                  </button>
                </div>
              </div>
            `;
          })
          .join('');

        groupHtml.push(`
          <div class="space-y-2">
            <div class="flex items-center justify-between text-xs px-1">
              <span class="font-semibold fos-text-secondary">${escapeHtml(dayLabel)}</span>
              <span class="tabular-nums font-medium fos-text-secondary">Tổng ngày: ${formatK(dayTotal)}</span>
            </div>
            <div class="space-y-2">
              ${rowsHtml}
            </div>
          </div>
        `);
      });

      container.innerHTML = groupHtml.join('');
      this.refreshLucideIcons();

      // Sự kiện Ghi lại nhanh 1 giao dịch cũ
      container.querySelectorAll('[data-reuse-tx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const txId = btn.getAttribute('data-reuse-tx');
          const found = this.state.transactions.find((t) => t.id === txId);
          if (!found) return;

          const noteInput = document.getElementById('expense-note');
          const amountInput = document.getElementById('expense-amount');
          if (noteInput) noteInput.value = found.note;
          if (amountInput) amountInput.value = String(found.amount);
          document.getElementById('btn-clear-note')?.classList.remove('hidden');

          this.state.selectedCategory = found.category;
          this.state.isAutoDetected = true;
          this.state.manualCategoryOverride = false;
          this.updateAutoCategoryBadge();
          this.updateAmountVndHint();
          this.renderCategoryGrid();

          if (window.innerWidth < 1024) {
            this.setMobileTab('quick-log');
          }
          this.showToast(`Đã điền lại "${found.note}" vào khung Ghi nhanh`, '#3B82F6');
        });
      });

      // Sự kiện Xóa giao dịch (Optimistic UI)
      container.querySelectorAll('[data-delete-tx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const txId = btn.getAttribute('data-delete-tx');
          this.deleteTransaction(txId);
        });
      });
    }

    deleteTransaction(txId) {
      const idx = this.state.transactions.findIndex((t) => t.id === txId);
      if (idx === -1) return;

      const [removed] = this.state.transactions.splice(idx, 1);
      this.saveTransactionsLocal();
      this.memoryEngine.rebuildFromTransactions(this.state.transactions);

      this.renderAll();
      this.refreshLucideIcons();
      this.showToast(`Đã xóa khoản chi "${removed.note}"`, '#71717A');

      this.apiService.pushBackground({
        action: 'deleteTransaction',
        id: removed.id
      });
    }

    /* ========================================================================
       FULL RENDER & CLOUD SYNC ORCHESTRATION
       ======================================================================== */

    renderAll() {
      const monthLabelEl = document.getElementById('current-month-label');
      if (monthLabelEl) {
        monthLabelEl.textContent = formatMonthLabel(this.state.currentMonth);
      }

      this.applyResponsiveVisibility();
      this.renderSafeToSpendHeader();
      this.renderCategoryGrid();
      this.updateBudgetDynamicUI();
      this.renderBurnRateTrackers();
      this.chartsManager.update(this.getSpentByCategory(this.state.currentMonth));
      this.renderTransactionHistory();
      this.updateModalStats();
    }

    updateSyncIndicator({ status, detail, pendingCount }) {
      const dot = document.getElementById('sync-status-dot');
      const text = document.getElementById('sync-status-text');
      const syncIcon = document.getElementById('icon-manual-sync');
      const queueBadge = document.getElementById('pending-queue-badge');

      if (text) text.textContent = detail || 'Sẵn sàng';

      if (dot) {
        dot.className = 'w-1.5 h-1.5 rounded-full ';
        if (status === 'syncing') dot.className += 'bg-blue-500 animate-pulse';
        else if (status === 'synced') dot.className += 'bg-emerald-500';
        else if (status === 'offline') dot.className += 'bg-amber-500';
        else dot.className += 'bg-emerald-500';
      }

      if (syncIcon) {
        syncIcon.classList.toggle('animate-spin', status === 'syncing');
      }

      if (queueBadge) {
        if (pendingCount > 0) {
          queueBadge.textContent = String(pendingCount);
          queueBadge.classList.remove('hidden');
          queueBadge.classList.add('inline-flex');
        } else {
          queueBadge.classList.add('hidden');
          queueBadge.classList.remove('inline-flex');
        }
      }

      this.updateModalStats();
    }

    async performSilentInitialSync() {
      this._lastAutoSyncAt = Date.now();
      const res = await this.apiService.manualSync(this.state.currentMonth);
      if (res.ok) {
        this.mergeRemoteData(res);
      }
    }

    async performThrottledSync() {
      const now = Date.now();
      if (this._lastAutoSyncAt && now - this._lastAutoSyncAt < 10000) {
        return;
      }
      this._lastAutoSyncAt = now;
      await this.handleManualSync(false);
    }

    async handleManualSync(showFeedback = true) {
      const res = await this.apiService.manualSync(this.state.currentMonth);
      if (res.ok) {
        this.mergeRemoteData(res);
        if (showFeedback) {
          this.showToast('Đồng bộ Google Sheets thành công', '#10B981');
        }
      } else if (showFeedback) {
        this.showToast(res.message || 'Không thể kết nối Google Apps Script', '#F59E0B');
      }
    }

    mergeRemoteData({ transactions, budgets }) {
      if (Array.isArray(transactions)) {
        // Hợp nhất theo ID, giữ lại các giao dịch cục bộ chưa có trên sheet (nếu có)
        const remoteMap = new Map();
        transactions.forEach((tx) => remoteMap.set(tx.id, tx));
        const pendingIds = new Set(
          this.apiService
            .getQueue()
            .filter((q) => q.action === 'addTransaction')
            .map((q) => q.id)
        );
        this.state.transactions.forEach((localTx) => {
          if (pendingIds.has(localTx.id) && !remoteMap.has(localTx.id)) {
            remoteMap.set(localTx.id, localTx);
          }
        });
        this.state.transactions = Array.from(remoteMap.values());
        this.saveTransactionsLocal();
        this.memoryEngine.rebuildFromTransactions(this.state.transactions);
      }

      if (budgets && typeof budgets === 'object') {
        this.state.budgets = {
          ...this.state.budgets,
          ...budgets
        };
        this.saveBudgetsLocal();
      }

      this.renderAll();
      this.refreshLucideIcons();
    }

    /* ========================================================================
       SETTINGS MODAL, DEMO DATA & BACKUP TOOLS
       ======================================================================== */

    openSettingsModal() {
      const modal = document.getElementById('settings-modal');
      const urlInput = document.getElementById('input-api-url');
      if (urlInput) {
        urlInput.value = this.apiService.getApiUrl();
      }
      this.updateModalStats();
      if (modal) {
        modal.classList.remove('hidden');
        modal.classList.add('flex');
      }
    }

    closeSettingsModal() {
      const modal = document.getElementById('settings-modal');
      if (modal) {
        modal.classList.add('hidden');
        modal.classList.remove('flex');
      }
    }

    updateModalStats() {
      const statusEl = document.getElementById('modal-sync-status');
      const pendingEl = document.getElementById('modal-pending-count');
      const memoryEl = document.getElementById('modal-memory-count');

      if (statusEl) statusEl.textContent = this.apiService.statusDetail || 'Sẵn sàng';
      if (pendingEl) pendingEl.textContent = `${this.apiService.getQueue().length} mục`;
      if (memoryEl) memoryEl.textContent = `${this.memoryEngine.getLearnedCount()} khoản chi`;
    }

    loadSampleDemoData() {
      const now = new Date();
      const todayStr = getLocalDateStr(now);
      const yesterdayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
      const yesterdayStr =
        getLocalMonthKey(yesterdayDate) === this.state.currentMonth
          ? getLocalDateStr(yesterdayDate)
          : todayStr;

      const sampleItems = [
        { note: 'Vé ngày tập gym cùng bạn', amount: 50, category: 'fitness_sports', date: todayStr },
        { note: 'Cà phê / Ăn trưa', amount: 35, category: 'nutrition_fuel', date: todayStr },
        { note: 'Gửi xe', amount: 5, category: 'housing_commute', date: todayStr },
        { note: 'Cá ngừ & Trứng gà', amount: 65, category: 'nutrition_fuel', date: yesterdayStr },
        { note: 'Đổ xăng Wave', amount: 60, category: 'housing_commute', date: yesterdayStr },
        { note: 'Gia hạn công cụ AI học thuật', amount: 240, category: 'tech_academics', date: yesterdayStr },
        { note: 'Cà phê cuối tuần cùng bạn', amount: 95, category: 'social_dating', date: yesterdayStr }
      ];

      sampleItems.forEach((item, i) => {
        const txMonth = item.date.slice(0, 7);
        this.state.transactions.push({
          id: `demo_${Date.now()}_${i}`,
          date: item.date,
          month: txMonth,
          category: item.category,
          amount: item.amount,
          note: item.note,
          createdAt: new Date(Date.now() - i * 3600000).toISOString()
        });
      });

      this.saveTransactionsLocal();
      this.memoryEngine.rebuildFromTransactions(this.state.transactions);
      this.renderAll();
      this.refreshLucideIcons();
      this.closeSettingsModal();
      this.showToast('Đã nạp 7 giao dịch mẫu minh họa', '#6366F1');
    }

    exportBackupJson() {
      const data = {
        exportedAt: new Date().toISOString(),
        app: 'Finance OS',
        budgets: this.state.budgets,
        transactions: this.state.transactions
      };
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `finance-os-backup-${this.state.currentMonth}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      this.showToast('Đã tải xuống bản sao lưu JSON', '#10B981');
    }

    clearAllLocalData() {
      if (!window.confirm('Bạn có chắc muốn xóa toàn bộ giao dịch cục bộ trên trình duyệt này?')) {
        return;
      }
      this.state.transactions = [];
      this.state.budgets = {};
      try {
        localStorage.removeItem(STORAGE_KEYS.TRANSACTIONS);
        localStorage.removeItem(STORAGE_KEYS.BUDGETS);
        localStorage.removeItem(STORAGE_KEYS.MEMORY_CACHE);
        localStorage.removeItem(STORAGE_KEYS.SYNC_QUEUE);
      } catch (e) {}

      this.ensureBudgetForMonth(this.state.currentMonth);
      this.memoryEngine = new ExpenseMemoryEngine();
      this.memoryEngine.rebuildFromTransactions([]);
      this.renderAll();
      this.refreshLucideIcons();
      this.closeSettingsModal();
      this.showToast('Đã làm mới dữ liệu cục bộ', '#71717A');
    }

    /* ========================================================================
       TOAST NOTIFICATION & PWA SERVICE WORKER
       ======================================================================== */

    showToast(message, dotColor = '#10B981') {
      const container = document.getElementById('toast-container');
      if (!container) return;

      const toast = document.createElement('div');
      toast.className =
        'fos-toast pointer-events-auto px-4 py-2.5 rounded-2xl flex items-center gap-2.5 text-xs font-medium max-w-full animate-chip';
      toast.innerHTML = `
        <span class="w-2 h-2 rounded-full shrink-0" style="background-color: ${dotColor};"></span>
        <span class="truncate tabular-nums">${escapeHtml(message)}</span>
      `;

      container.appendChild(toast);

      setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(-6px)';
        setTimeout(() => toast.remove(), 220);
      }, 2600);
    }

    registerServiceWorker() {
      if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
        window.addEventListener('load', () => {
          navigator.serviceWorker.register('./sw.js').catch(() => {
            // Bỏ qua nếu môi trường local không hỗ trợ SW
          });
        });
      }
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    const app = new FinanceOSApp();
    app.init();
    global.FinanceOS.app = app;
  });
})(window);

/**
 * Finance OS — Core Configuration, Semantic Categories & Utilities
 */
(function (global) {
  'use strict';

  const DEFAULT_API_URL =
    'https://script.google.com/macros/s/AKfycbxWZHCqrVm0qkDvPM9bPBIu6Jpe0mHTLjIr_jax7KOmXbbUh6W_khErnY2SZR4UYGpQ/exec';

  const STORAGE_KEYS = {
    API_URL: 'finance_os_api_url',
    THEME: 'finance_os_theme',
    TRANSACTIONS: 'finance_os_transactions_v1',
    BUDGETS: 'finance_os_budgets_v1',
    MEMORY_CACHE: 'finance_os_memory_cache_v1',
    SYNC_QUEUE: 'finance_os_sync_queue_v1',
    LAST_SYNC: 'finance_os_last_sync_v1'
  };

  const CATEGORIES = [
    {
      id: 'housing_commute',
      name: 'Nhà ở, Hóa đơn & Di chuyển',
      color: '#3B82F6',
      tint: 'rgba(59, 130, 246, 0.08)',
      borderTint: 'rgba(59, 130, 246, 0.55)',
      defaultAllocation: 2500
    },
    {
      id: 'nutrition_fuel',
      name: 'Dinh dưỡng & Cà phê',
      color: '#10B981',
      tint: 'rgba(16, 185, 129, 0.08)',
      borderTint: 'rgba(16, 185, 129, 0.55)',
      defaultAllocation: 2200
    },
    {
      id: 'fitness_sports',
      name: 'Thể chất & Tập Gym',
      color: '#F59E0B',
      tint: 'rgba(245, 158, 11, 0.08)',
      borderTint: 'rgba(245, 158, 11, 0.55)',
      defaultAllocation: 600
    },
    {
      id: 'tech_academics',
      name: 'Công cụ AI, Tech & Học thuật',
      color: '#6366F1',
      tint: 'rgba(99, 102, 241, 0.08)',
      borderTint: 'rgba(99, 102, 241, 0.55)',
      defaultAllocation: 700
    },
    {
      id: 'social_dating',
      name: 'Hẹn hò, Xã giao & Phong cách',
      color: '#F43F5E',
      tint: 'rgba(244, 63, 94, 0.08)',
      borderTint: 'rgba(244, 63, 94, 0.55)',
      defaultAllocation: 1000
    }
  ];

  const CATEGORY_MAP = CATEGORIES.reduce((acc, cat) => {
    acc[cat.id] = cat;
    return acc;
  }, {});

  const DEFAULT_MONTHLY_AVAILABLE = 8000; // 8.000k₫ (8 triệu đồng)

  const QUICK_PRESETS = [
    {
      label: 'Vé gym bạn • 50k',
      amount: 50,
      category: 'fitness_sports',
      note: 'Vé ngày tập gym cùng bạn'
    },
    {
      label: 'Gửi xe • 5k',
      amount: 5,
      category: 'housing_commute',
      note: 'Gửi xe'
    },
    {
      label: 'Cà phê / Trưa • 30k',
      amount: 30,
      category: 'nutrition_fuel',
      note: 'Cà phê / Ăn trưa'
    },
    {
      label: 'Đổ xăng • 60k',
      amount: 60,
      category: 'housing_commute',
      note: 'Đổ xăng Wave'
    }
  ];

  /**
   * Chuẩn hóa chuỗi tiếng Việt: bỏ dấu hoàn toàn, chuyển đ/Đ -> d, chữ thường
   * VD: "Vé ngày tập gym" -> "ve ngay tap gym"
   */
  function normalizeVN(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'd')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Định dạng con số đơn vị nghìn đồng (k₫)
   */
  function formatK(value, options = {}) {
    const { withUnit = true, decimals = null } = options;
    const num = Number(value) || 0;
    const isInt = Math.abs(num - Math.round(num)) < 0.001;
    const maxFraction = decimals !== null ? decimals : isInt ? 0 : 1;
    const formatted = new Intl.NumberFormat('vi-VN', {
      minimumFractionDigits: 0,
      maximumFractionDigits: maxFraction
    }).format(num);
    return withUnit ? `${formatted}k₫` : formatted;
  }

  /**
   * Định dạng chip ngắn gọn: 50 -> "50k"
   */
  function formatChipAmount(value) {
    const num = Number(value) || 0;
    const isInt = Math.abs(num - Math.round(num)) < 0.001;
    const formatted = new Intl.NumberFormat('vi-VN', {
      minimumFractionDigits: 0,
      maximumFractionDigits: isInt ? 0 : 1
    }).format(num);
    return `${formatted}k`;
  }

  /**
   * Quy đổi từ k₫ sang VNĐ đầy đủ để hiển thị gợi ý trực quan
   */
  function formatFullVND(valueK) {
    const vnd = Math.round((Number(valueK) || 0) * 1000);
    return `${new Intl.NumberFormat('vi-VN').format(vnd)} ₫`;
  }

  /**
   * Chuyển chuỗi nhập số tiền (hỗ trợ cả dấu phẩy và dấu chấm thập phân) sang số
   */
  function parseAmountInput(raw) {
    if (raw === null || raw === undefined) return NaN;
    const cleaned = String(raw).trim().replace(/,/g, '.').replace(/[^0-9.]/g, '');
    if (!cleaned) return NaN;
    const parts = cleaned.split('.');
    const normalized = parts.length > 2 ? `${parts[0]}.${parts.slice(1).join('')}` : cleaned;
    const val = parseFloat(normalized);
    return Number.isFinite(val) ? Math.round(val * 100) / 100 : NaN;
  }

  /**
   * Trả về chuỗi YYYY-MM theo giờ địa phương
   */
  function getLocalMonthKey(dateObj = new Date()) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
  }

  /**
   * Trả về chuỗi YYYY-MM-DD theo giờ địa phương
   */
  function getLocalDateStr(dateObj = new Date()) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const d = String(dateObj.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  /**
   * Chuyển chuỗi YYYY-MM tiến/lùi delta tháng
   */
  function shiftMonthKey(monthKey, delta) {
    const [y, m] = monthKey.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    return getLocalMonthKey(d);
  }

  /**
   * Định dạng nhãn tháng: "2026-12" -> "Tháng 12/2026"
   */
  function formatMonthLabel(monthKey) {
    const [y, m] = monthKey.split('-');
    return `Tháng ${m}/${y}`;
  }

  /**
   * Tính toán chỉ số thời gian của tháng (Số ngày trong tháng, số ngày đã qua, số ngày còn lại)
   */
  function getMonthTimeMetrics(monthKey, now = new Date()) {
    const [year, month] = monthKey.split('-').map(Number);
    const totalDays = new Date(year, month, 0).getDate();
    const currentMonthKey = getLocalMonthKey(now);

    if (monthKey === currentMonthKey) {
      const todayDay = now.getDate();
      // Bao gồm cả hôm nay trong số ngày còn lại để Safe-to-Spend luôn chính xác (từ 1..totalDays)
      const remainingDays = Math.max(1, totalDays - todayDay + 1);
      const elapsedDays = todayDay;
      const elapsedPercent = Math.min(100, Math.max(0, (elapsedDays / totalDays) * 100));
      return { totalDays, elapsedDays, remainingDays, elapsedPercent, relation: 'current' };
    }

    if (monthKey < currentMonthKey) {
      return {
        totalDays,
        elapsedDays: totalDays,
        remainingDays: 1,
        elapsedPercent: 100,
        relation: 'past'
      };
    }

    return {
      totalDays,
      elapsedDays: 0,
      remainingDays: totalDays,
      elapsedPercent: 0,
      relation: 'future'
    };
  }

  /**
   * Nhãn nhóm ngày cho danh sách giao dịch: "Hôm nay", "Hôm qua", hoặc "Thứ ..., DD/MM/YYYY"
   */
  function formatDayGroupLabel(dateStr, now = new Date()) {
    const todayStr = getLocalDateStr(now);
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    const yesterdayStr = getLocalDateStr(yesterday);

    if (dateStr === todayStr) return 'Hôm nay';
    if (dateStr === yesterdayStr) return 'Hôm qua';

    const [y, m, d] = dateStr.split('-').map(Number);
    if (!y || !m || !d) return dateStr;
    const dt = new Date(y, m - 1, d);
    const weekdays = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
    const wd = weekdays[dt.getDay()];
    return `${wd}, ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
  }

  function createDefaultBudgetForMonth() {
    const allocations = {};
    CATEGORIES.forEach((cat) => {
      allocations[cat.id] = cat.defaultAllocation;
    });
    return {
      totalAvailable: DEFAULT_MONTHLY_AVAILABLE,
      allocations
    };
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  global.FinanceOS = global.FinanceOS || {};
  global.FinanceOS.Config = {
    DEFAULT_API_URL,
    STORAGE_KEYS,
    CATEGORIES,
    CATEGORY_MAP,
    DEFAULT_MONTHLY_AVAILABLE,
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
  };
})(window);

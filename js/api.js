/**
 * Finance OS — Google Apps Script Backend Sync & Offline Queue Adapter
 *
 * Bắt buộc mọi POST dùng:
 *   headers: { "Content-Type": "text/plain;charset=utf-8" }
 *   redirect: "follow"
 */
(function (global) {
  'use strict';

  const {
    DEFAULT_API_URL,
    STORAGE_KEYS,
    CATEGORIES,
    CATEGORY_MAP,
    normalizeVN,
    getLocalDateStr,
    getLocalMonthKey
  } = global.FinanceOS.Config;

  class ApiSyncService {
    constructor(onStatusChange) {
      this.onStatusChange = typeof onStatusChange === 'function' ? onStatusChange : () => {};
      this.status = 'idle'; // 'idle' | 'syncing' | 'synced' | 'offline'
      this.statusDetail = 'Sẵn sàng';
      this._ensureApiUrlInitialized();
    }

    _ensureApiUrlInitialized() {
      try {
        const existing = localStorage.getItem(STORAGE_KEYS.API_URL);
        if (!existing || !existing.trim()) {
          localStorage.setItem(STORAGE_KEYS.API_URL, DEFAULT_API_URL);
        }
      } catch (e) {}
    }

    getApiUrl() {
      try {
        return (localStorage.getItem(STORAGE_KEYS.API_URL) || DEFAULT_API_URL).trim();
      } catch (e) {
        return DEFAULT_API_URL;
      }
    }

    setApiUrl(newUrl) {
      const cleaned = String(newUrl || '').trim() || DEFAULT_API_URL;
      try {
        localStorage.setItem(STORAGE_KEYS.API_URL, cleaned);
      } catch (e) {}
      return cleaned;
    }

    resetApiUrl() {
      return this.setApiUrl(DEFAULT_API_URL);
    }

    getQueue() {
      try {
        const raw = localStorage.getItem(STORAGE_KEYS.SYNC_QUEUE);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
      } catch (e) {
        return [];
      }
    }

    _saveQueue(queue) {
      try {
        localStorage.setItem(STORAGE_KEYS.SYNC_QUEUE, JSON.stringify(queue));
      } catch (e) {}
    }

    enqueueOperation(payload) {
      const queue = this.getQueue();
      // Khử trùng lặp nếu cập nhật ngân sách cùng tháng hoặc xóa giao dịch chưa gửi
      if (payload.action === 'saveBudget' && payload.month) {
        const filtered = queue.filter(
          (item) => !(item.action === 'saveBudget' && item.month === payload.month)
        );
        filtered.push({ ...payload, queuedAt: Date.now() });
        this._saveQueue(filtered);
        return filtered.length;
      }
      if (payload.action === 'deleteTransaction' && payload.id) {
        const hadUnsentAdd = queue.some(
          (item) => item.action === 'addTransaction' && item.id === payload.id
        );
        const filtered = queue.filter(
          (item) => !(item.action === 'addTransaction' && item.id === payload.id)
        );
        if (!hadUnsentAdd) {
          filtered.push({ ...payload, queuedAt: Date.now() });
        }
        this._saveQueue(filtered);
        return filtered.length;
      }

      queue.push({ ...payload, queuedAt: Date.now() });
      this._saveQueue(queue);
      return queue.length;
    }

    _emitStatus(status, detail) {
      this.status = status;
      this.statusDetail = detail;
      this.onStatusChange({
        status,
        detail,
        pendingCount: this.getQueue().length
      });
    }

    /**
     * Gửi POST tới Google Apps Script với cấu hình tương thích tuyệt đối
     */
    async postPayload(payload) {
      const url = this.getApiUrl();
      if (!url) throw new Error('Chưa cấu hình API_URL');

      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        redirect: 'follow',
        body: JSON.stringify(payload)
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const text = await response.text();
      if (text) {
        try {
          const json = JSON.parse(text);
          if (json && (json.status === 'error' || json.ok === false || json.error)) {
            throw new Error(json.message || json.error || 'Lỗi từ Apps Script');
          }
          return json;
        } catch (parseErr) {
          if (text.includes('<!DOCTYPE html>') && text.includes('Error')) {
            throw new Error('Apps Script trả về trang lỗi');
          }
        }
      }
      return { ok: true };
    }

    /**
     * Gửi ngầm 1 tác vụ (Optimistic UI). Nếu lỗi mạng/URL, tự lưu vào hàng đợi cục bộ.
     */
    async pushBackground(payload) {
      this._emitStatus('syncing', 'Đang đồng bộ...');
      try {
        await this.postPayload(payload);
        localStorage.setItem(STORAGE_KEYS.LAST_SYNC, new Date().toISOString());
        this._emitStatus('synced', 'Đã đồng bộ');
        return { ok: true };
      } catch (err) {
        this.enqueueOperation(payload);
        this._emitStatus('offline', 'Lưu trên máy');
        return { ok: false, error: err.message };
      }
    }

    /**
     * Đẩy hàng đợi tồn đọng và kéo dữ liệu mới nhất từ Google Sheets
     */
    async manualSync(monthKey) {
      const url = this.getApiUrl();
      if (!url) {
        this._emitStatus('offline', 'Thiếu URL');
        return { ok: false, message: 'Vui lòng nhập API_URL hợp lệ.' };
      }

      this._emitStatus('syncing', 'Đang đồng bộ...');

      try {
        // 1. Đẩy các mục chờ trong hàng đợi
        const queue = this.getQueue();
        if (queue.length > 0) {
          const remaining = [];
          for (let i = 0; i < queue.length; i++) {
            try {
              await this.postPayload(queue[i]);
            } catch (e) {
              remaining.push(...queue.slice(i));
              break;
            }
          }
          this._saveQueue(remaining);
          if (remaining.length > 0) {
            throw new Error('Không thể đẩy hàng đợi lên Google Sheets');
          }
        }

        // 2. Tải dữ liệu từ Google Sheets qua GET
        const sep = url.includes('?') ? '&' : '?';
        const getUrl = `${url}${sep}action=getAll&month=${encodeURIComponent(monthKey || '')}&t=${Date.now()}`;
        const res = await fetch(getUrl, {
          method: 'GET',
          redirect: 'follow'
        });

        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }

        const rawJson = await res.json();
        const normalized = this._normalizeRemoteData(rawJson);

        localStorage.setItem(STORAGE_KEYS.LAST_SYNC, new Date().toISOString());
        this._emitStatus('synced', 'Đã đồng bộ');
        return {
          ok: true,
          ...normalized
        };
      } catch (err) {
        this._emitStatus('offline', 'Lưu trên máy');
        return {
          ok: false,
          message: `Chưa kết nối được Apps Script (${err.message}). Dữ liệu vẫn an toàn trên thiết bị.`
        };
      }
    }

    /**
     * Chuẩn hóa linh hoạt dữ liệu trả về từ nhiều phiên bản Google Apps Script khác nhau
     */
    _normalizeRemoteData(raw) {
      const payload = raw && raw.data && typeof raw.data === 'object' ? raw.data : raw;
      let rawTxList = null;
      let rawBudgets = null;

      if (Array.isArray(payload)) {
        rawTxList = payload;
      } else if (payload && typeof payload === 'object') {
        if (Array.isArray(payload.transactions)) rawTxList = payload.transactions;
        else if (Array.isArray(payload.expenses)) rawTxList = payload.expenses;
        else if (Array.isArray(payload.items)) rawTxList = payload.items;

        rawBudgets = payload.budgets || payload.budget || payload.config || null;
      }

      const transactions = Array.isArray(rawTxList)
        ? rawTxList.map((item, idx) => this._normalizeTransaction(item, idx)).filter(Boolean)
        : null;

      const budgets = rawBudgets ? this._normalizeBudgets(rawBudgets) : null;

      return { transactions, budgets };
    }

    _resolveCategory(rawCat) {
      if (!rawCat) return 'nutrition_fuel';
      const trimmed = String(rawCat).trim();
      if (CATEGORY_MAP[trimmed]) return trimmed;

      const norm = normalizeVN(trimmed);
      for (const cat of CATEGORIES) {
        if (normalizeVN(cat.name) === norm || norm.includes(cat.id.split('_')[0])) {
          return cat.id;
        }
      }
      if (norm.includes('nha') || norm.includes('xe') || norm.includes('xang')) return 'housing_commute';
      if (norm.includes('ca phe') || norm.includes('dinh duong') || norm.includes('an')) return 'nutrition_fuel';
      if (norm.includes('gym') || norm.includes('the chat')) return 'fitness_sports';
      if (norm.includes('ai') || norm.includes('tech') || norm.includes('hoc')) return 'tech_academics';
      if (norm.includes('hen ho') || norm.includes('xa giao')) return 'social_dating';
      return 'nutrition_fuel';
    }

    _normalizeMonthKey(rawMonth, fallbackDateStr = '') {
      if (rawMonth !== null && rawMonth !== undefined) {
        const str = String(rawMonth).trim();
        if (/^\d{4}-\d{2}$/.test(str)) {
          return str;
        }
        const isoPrefix = str.match(/^(\d{4}-\d{2})-\d{2}/);
        if (isoPrefix) {
          return isoPrefix[1];
        }
        // Xử lý trường hợp Google Sheets tự chuyển "2026-12" thành Date string ("Tue Dec 01 2026...")
        const parsed = new Date(str);
        if (!Number.isNaN(parsed.getTime())) {
          return getLocalMonthKey(parsed);
        }
      }
      if (fallbackDateStr && /^\d{4}-\d{2}/.test(fallbackDateStr)) {
        return fallbackDateStr.slice(0, 7);
      }
      return null;
    }

    _normalizeTransaction(item, idx) {
      if (!item || typeof item !== 'object') return null;
      const amount = Number(item.amount ?? item.Amount ?? item.value ?? 0);
      if (!Number.isFinite(amount) || amount <= 0) return null;

      const note = String(item.note ?? item.Note ?? item.description ?? item.title ?? 'Khoản chi').trim();
      const category = this._resolveCategory(item.category ?? item.Category ?? item.group);

      let rawDate = item.date ?? item.Date ?? item.createdAt ?? item.Timestamp ?? '';
      let dateStr = getLocalDateStr();
      let createdAt = new Date().toISOString();

      if (rawDate) {
        const parsed = new Date(rawDate);
        if (!Number.isNaN(parsed.getTime())) {
          dateStr = getLocalDateStr(parsed);
          createdAt = parsed.toISOString();
        } else if (/^\d{4}-\d{2}-\d{2}/.test(String(rawDate))) {
          dateStr = String(rawDate).slice(0, 10);
          createdAt = `${dateStr}T12:00:00.000Z`;
        }
      }

      const month = this._normalizeMonthKey(item.month ?? item.Month, dateStr) || dateStr.slice(0, 7);
      const id = String(item.id ?? item.ID ?? `gas_${dateStr}_${idx}_${amount}`);

      return {
        id,
        date: dateStr,
        month,
        amount,
        category,
        note,
        createdAt
      };
    }

    _normalizeBudgets(rawBudgets) {
      if (!rawBudgets || typeof rawBudgets !== 'object') return null;
      const result = {};

      // Trường hợp lưu theo từng tháng: { "2026-12": { ... } } hoặc key bị Sheets đổi thành Date string
      const keys = Object.keys(rawBudgets);
      let matchedMonthEntries = 0;

      keys.forEach((k) => {
        const val = rawBudgets[k];
        if (!val || typeof val !== 'object' || Array.isArray(val)) return;
        const normalizedKey = this._normalizeMonthKey(k);
        if (normalizedKey) {
          result[normalizedKey] = this._extractSingleMonthBudget(val);
          matchedMonthEntries += 1;
        }
      });

      if (matchedMonthEntries > 0) {
        return result;
      }

      // Trường hợp trả về phẳng cho 1 tháng: { month: "2026-12", totalAvailable / availableCash, allocations }
      const targetMonth = this._normalizeMonthKey(rawBudgets.month) || getLocalMonthKey();
      result[targetMonth] = this._extractSingleMonthBudget(rawBudgets);
      return result;
    }

    _extractSingleMonthBudget(obj) {
      const allocSource = obj.allocations || obj.categories || obj;
      const allocations = {};
      let sumAlloc = 0;

      CATEGORIES.forEach((cat) => {
        const val = Number(allocSource[cat.id] ?? cat.defaultAllocation);
        const safeVal = Number.isFinite(val) && val >= 0 ? val : cat.defaultAllocation;
        allocations[cat.id] = safeVal;
        sumAlloc += safeVal;
      });

      const rawTotal = Number(
        obj.totalAvailable ??
          obj.availableCash ??
          obj.availableFunds ??
          obj.monthlyIncome ??
          obj.totalBudget ??
          sumAlloc
      );

      return {
        totalAvailable: Number.isFinite(rawTotal) && rawTotal >= 0 ? rawTotal : sumAlloc,
        allocations
      };
    }
  }

  global.FinanceOS = global.FinanceOS || {};
  global.FinanceOS.ApiSyncService = ApiSyncService;
})(window);

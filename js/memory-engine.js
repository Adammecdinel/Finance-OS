/**
 * Finance OS — Smart Expense Memory Engine (Client-side Habit Dictionary & Predictive Matching)
 */
(function (global) {
  'use strict';

  const { STORAGE_KEYS, CATEGORY_MAP, normalizeVN } = global.FinanceOS.Config;

  // Từ điển hạt giống ban đầu (chỉ đóng vai trò gợi ý nền độ ưu tiên thấp trước khi người dùng có lịch sử thực tế)
  const INITIAL_SEED_HABITS = [
    { displayNote: 'Vé ngày tập gym cùng bạn', dominantCategory: 'fitness_sports', lastAmount: 50 },
    { displayNote: 'Gửi xe', dominantCategory: 'housing_commute', lastAmount: 5 },
    { displayNote: 'Cà phê / Ăn trưa', dominantCategory: 'nutrition_fuel', lastAmount: 30 },
    { displayNote: 'Đổ xăng Wave', dominantCategory: 'housing_commute', lastAmount: 60 },
    { displayNote: 'Cà phê đen đá', dominantCategory: 'nutrition_fuel', lastAmount: 25 },
    { displayNote: 'Cá ngừ & Ức gà', dominantCategory: 'nutrition_fuel', lastAmount: 55 },
    { displayNote: 'Cá ngừ hộp', dominantCategory: 'nutrition_fuel', lastAmount: 38 },
    { displayNote: 'Sữa tươi & Chuối', dominantCategory: 'nutrition_fuel', lastAmount: 32 },
    { displayNote: 'Whey Protein / Creatine', dominantCategory: 'fitness_sports', lastAmount: 150 },
    { displayNote: 'Tiền điện & Internet', dominantCategory: 'housing_commute', lastAmount: 250 },
    { displayNote: 'Gói AI Claude / ChatGPT', dominantCategory: 'tech_academics', lastAmount: 500 },
    { displayNote: 'Sách & Tài liệu học thuật', dominantCategory: 'tech_academics', lastAmount: 120 },
    { displayNote: 'Cà phê hẹn hò cuối tuần', dominantCategory: 'social_dating', lastAmount: 120 },
    { displayNote: 'Ăn tối cùng bạn bè', dominantCategory: 'social_dating', lastAmount: 180 },
    { displayNote: 'Cắt tóc & Chăm sóc cá nhân', dominantCategory: 'social_dating', lastAmount: 80 }
  ];

  class ExpenseMemoryEngine {
    constructor() {
      this.dictionary = new Map();
      this._loadCachedDictionary();
    }

    _loadCachedDictionary() {
      try {
        const raw = localStorage.getItem(STORAGE_KEYS.MEMORY_CACHE);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            parsed.forEach((entry) => {
              if (entry && entry.normalizedNote && CATEGORY_MAP[entry.dominantCategory]) {
                this.dictionary.set(entry.normalizedNote, entry);
              }
            });
          }
        }
      } catch (e) {
        // Bỏ qua lỗi đọc cache
      }

      // Đảm bảo từ điển hạt giống luôn sẵn sàng cho trải nghiệm lần đầu
      this._ensureSeeds();
    }

    _ensureSeeds() {
      const seedTimestamp = 1700000000000;
      INITIAL_SEED_HABITS.forEach((seed) => {
        const norm = normalizeVN(seed.displayNote);
        if (norm && !this.dictionary.has(norm)) {
          this.dictionary.set(norm, {
            normalizedNote: norm,
            displayNote: seed.displayNote,
            count: 1,
            lastUsed: seedTimestamp,
            dominantCategory: seed.dominantCategory,
            lastAmount: seed.lastAmount,
            isSeed: true
          });
        }
      });
    }

    _saveCache() {
      try {
        const serialized = Array.from(this.dictionary.values());
        localStorage.setItem(STORAGE_KEYS.MEMORY_CACHE, JSON.stringify(serialized));
      } catch (e) {
        // Bỏ qua lỗi quota localStorage nếu có
      }
    }

    /**
     * Xây dựng lại toàn bộ từ điển thói quen từ danh sách transactions thực tế
     * kết hợp với bộ nhớ đã lưu trong localStorage.
     */
    rebuildFromTransactions(transactions = []) {
      // Giữ lại các mục đã học từ các tháng trước (nếu không còn nằm trong mảng hiện tại) ở dạng lịch sử nền
      const previousHistorical = new Map();
      this.dictionary.forEach((val, key) => {
        if (!val.isSeed) {
          previousHistorical.set(key, val);
        }
      });

      this.dictionary.clear();
      this._ensureSeeds();

      // Gom nhóm transactions theo tên khoản chi đã chuẩn hóa tiếng Việt
      const grouped = new Map();
      const sortedTx = [...transactions].sort((a, b) => {
        const ta = this._toTimestamp(a);
        const tb = this._toTimestamp(b);
        return ta - tb;
      });

      sortedTx.forEach((tx) => {
        const rawNote = (tx.note || '').trim();
        const norm = normalizeVN(rawNote);
        if (!norm || !CATEGORY_MAP[tx.category]) return;

        const ts = this._toTimestamp(tx);
        const amount = Number(tx.amount) || 0;

        if (!grouped.has(norm)) {
          grouped.set(norm, {
            normalizedNote: norm,
            displayNote: rawNote,
            count: 0,
            lastUsed: 0,
            lastAmount: amount,
            categoryFreq: {},
            latestCategory: tx.category
          });
        }

        const item = grouped.get(norm);
        item.count += 1;
        item.categoryFreq[tx.category] = (item.categoryFreq[tx.category] || 0) + 1;

        if (ts >= item.lastUsed) {
          item.lastUsed = ts;
          if (amount > 0) item.lastAmount = amount;
          item.displayNote = rawNote;
          item.latestCategory = tx.category;
        }
      });

      // Giữ lại lịch sử cache cũ nếu chưa có trong danh sách giao dịch hiện tại
      previousHistorical.forEach((prevEntry, norm) => {
        if (!grouped.has(norm)) {
          this.dictionary.set(norm, prevEntry);
        }
      });

      // Tính toán dominantCategory (nhóm phổ biến nhất, ưu tiên lần gần nhất nếu hòa)
      grouped.forEach((item, norm) => {
        let dominantCategory = item.latestCategory;
        let maxCount = -1;
        Object.entries(item.categoryFreq).forEach(([catId, freq]) => {
          if (freq > maxCount || (freq === maxCount && catId === item.latestCategory)) {
            maxCount = freq;
            dominantCategory = catId;
          }
        });

        this.dictionary.set(norm, {
          normalizedNote: norm,
          displayNote: item.displayNote,
          count: item.count,
          lastUsed: item.lastUsed,
          dominantCategory,
          lastAmount: item.lastAmount,
          isSeed: false
        });
      });

      this._saveCache();
    }

    _toTimestamp(tx) {
      if (tx.createdAt) {
        const t = Date.parse(tx.createdAt);
        if (!Number.isNaN(t)) return t;
      }
      if (tx.date) {
        const t = Date.parse(tx.date);
        if (!Number.isNaN(t)) return t;
      }
      return 0;
    }

    /**
     * Thanh gợi ý tức thì (Predictive Chips):
     * Khớp từ 1 ký tự trở lên (không dấu hoặc có dấu), xếp hạng theo Tần suất + Độ mới + Độ khớp
     */
    getPredictions(rawQuery, limit = 7) {
      if (!rawQuery || !String(rawQuery).trim()) return [];
      const q = normalizeVN(rawQuery);
      if (!q) return [];

      const qTokens = q.split(' ').filter(Boolean);
      const now = Date.now();
      const candidates = [];

      this.dictionary.forEach((entry) => {
        const target = entry.normalizedNote;
        const targetWords = target.split(' ');

        let matchQuality = 0;
        if (target === q) {
          matchQuality = 12;
        } else if (target.startsWith(q)) {
          matchQuality = 9;
        } else if (targetWords.some((w) => w.startsWith(q))) {
          matchQuality = 6.5;
        } else if (target.includes(q)) {
          matchQuality = 4.5;
        } else if (
          qTokens.length > 1 &&
          qTokens.every((tok) => targetWords.some((w) => w.startsWith(tok)))
        ) {
          matchQuality = 5;
        }

        if (matchQuality <= 0) return;

        // Điểm tần suất + Điểm độ mới (trong 45 ngày gần nhất)
        const frequencyScore = entry.isSeed ? 0.6 : Math.min(18, entry.count * 2.4);
        const ageDays = Math.max(0, (now - (entry.lastUsed || 0)) / 86400000);
        const recencyScore = entry.isSeed ? 0.2 : Math.max(0, 5 * Math.exp(-ageDays / 21));

        const totalScore = matchQuality + frequencyScore + recencyScore;
        candidates.push({
          ...entry,
          score: totalScore
        });
      });

      candidates.sort((a, b) => b.score - a.score);
      return candidates.slice(0, limit);
    }

    /**
     * Tự động nhận diện nhóm chi tiêu (Auto-Category Match) ngay khi người dùng gõ từ khóa
     * (VD: gõ "cá ngừ", "ca phe", "đổ xăng", "gym", "claude"...)
     */
    detectCategory(rawInput) {
      if (!rawInput) return null;
      const q = normalizeVN(rawInput);
      if (q.length < 2) return null;

      const qTokens = q.split(' ').filter(Boolean);
      let bestMatch = null;
      let bestScore = 0;

      this.dictionary.forEach((entry) => {
        const target = entry.normalizedNote;
        const targetWords = target.split(' ');
        let confidence = 0;

        if (target === q) {
          confidence = 100;
        } else if (q.length >= 3 && target.startsWith(q)) {
          confidence = 85;
        } else if (target.length >= 3 && q.includes(target)) {
          // VD: lịch sử có "gửi xe" hoặc "cà phê", người dùng gõ "cà phê muối sáng nay"
          confidence = 82;
        } else if (q.length >= 3 && target.includes(q)) {
          // VD: lịch sử có "cá ngừ & ức gà", người dùng gõ "cá ngừ" hoặc "ca ngu"
          confidence = 78;
        } else {
          // Khớp từ khóa quan trọng (>= 3 ký tự) theo ranh giới từ
          const meaningfulTokens = qTokens.filter((t) => t.length >= 3);
          if (meaningfulTokens.length > 0) {
            const matchedWords = meaningfulTokens.filter((tok) =>
              targetWords.some((w) => w === tok || (tok.length >= 4 && w.startsWith(tok)))
            );
            if (matchedWords.length === meaningfulTokens.length) {
              confidence = 72;
            } else if (matchedWords.some((w) => w.length >= 4)) {
              confidence = 60;
            }
          }
        }

        if (confidence <= 0) return;

        const habitWeight = entry.isSeed ? 1 : 5 + Math.min(15, entry.count * 2);
        const score = confidence + habitWeight;
        if (score > bestScore) {
          bestScore = score;
          bestMatch = entry;
        }
      });

      if (!bestMatch || bestScore < 60) return null;

      return {
        category: bestMatch.dominantCategory,
        matchedNote: bestMatch.displayNote,
        lastAmount: bestMatch.lastAmount
      };
    }

    getLearnedCount() {
      let count = 0;
      this.dictionary.forEach((entry) => {
        if (!entry.isSeed) count += 1;
      });
      return count || this.dictionary.size;
    }
  }

  global.FinanceOS = global.FinanceOS || {};
  global.FinanceOS.ExpenseMemoryEngine = ExpenseMemoryEngine;
})(window);

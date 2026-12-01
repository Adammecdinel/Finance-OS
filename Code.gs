/**
 * Finance OS — Google Apps Script Backend (Code.gs)
 *
 * Hướng dẫn cài đặt nhanh trên Google Sheets (nếu cần tạo mới Web App URL):
 * 1. Mở Google Sheets -> Tiện ích mở rộng (Extensions) -> Apps Script
 * 2. Dán toàn bộ nội dung file Code.gs này vào và nhấn Lưu
 * 3. Nhấn Triển khai (Deploy) -> Triển khai mới (New deployment) -> Ứng dụng web (Web app)
 *    - Thực thi dưới dạng (Execute as): Tôi (Me)
 *    - Ai có quyền truy cập (Who has access): Bất kỳ ai (Anyone)
 * 4. Sao chép URL Web App (.../exec) dán vào mục Bánh răng Cài đặt trên Finance OS.
 */

const TX_SHEET_NAME = 'Transactions';
const BUDGET_SHEET_NAME = 'Budgets';

function ensureSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  let txSheet = ss.getSheetByName(TX_SHEET_NAME);
  if (!txSheet) {
    txSheet = ss.insertSheet(TX_SHEET_NAME);
    txSheet.appendRow(['id', 'date', 'month', 'category', 'amount', 'note', 'createdAt']);
  }

  let budgetSheet = ss.getSheetByName(BUDGET_SHEET_NAME);
  if (!budgetSheet) {
    budgetSheet = ss.insertSheet(BUDGET_SHEET_NAME);
    budgetSheet.appendRow([
      'month',
      'totalAvailable',
      'housing_commute',
      'nutrition_fuel',
      'fitness_sports',
      'tech_academics',
      'social_dating',
      'updatedAt'
    ]);
  }

  return { txSheet, budgetSheet };
}

function formatDateCell(val) {
  if (val instanceof Date) {
    return Utilities.formatDate(val, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  return String(val || '').trim();
}

function formatMonthCell(val) {
  if (val instanceof Date) {
    return Utilities.formatDate(val, Session.getScriptTimeZone(), 'yyyy-MM');
  }
  const str = String(val || '').trim();
  const match = str.match(/^(\d{4}-\d{2})/);
  return match ? match[1] : str;
}

function doGet() {
  const { txSheet, budgetSheet } = ensureSheets();

  const txRows = txSheet.getDataRange().getValues();
  const transactions = [];
  for (let i = 1; i < txRows.length; i++) {
    const [id, date, month, category, amount, note, createdAt] = txRows[i];
    if (!id) continue;
    const formattedDate = formatDateCell(date);
    transactions.push({
      id: String(id),
      date: formattedDate,
      month: formatMonthCell(month) || formattedDate.slice(0, 7),
      category: String(category),
      amount: Number(amount) || 0,
      note: String(note || ''),
      createdAt: String(createdAt || '')
    });
  }

  const budgetRows = budgetSheet.getDataRange().getValues();
  const budgets = {};
  for (let i = 1; i < budgetRows.length; i++) {
    const [month, totalAvailable, housing, nutrition, fitness, tech, social] = budgetRows[i];
    const monthKey = formatMonthCell(month);
    if (!monthKey) continue;
    budgets[monthKey] = {
      totalAvailable: Number(totalAvailable) || 0,
      allocations: {
        housing_commute: Number(housing) || 0,
        nutrition_fuel: Number(nutrition) || 0,
        fitness_sports: Number(fitness) || 0,
        tech_academics: Number(tech) || 0,
        social_dating: Number(social) || 0
      }
    };
  }

  return jsonResponse({ status: 'success', transactions, budgets });
}

function doPost(e) {
  try {
    const { txSheet, budgetSheet } = ensureSheets();
    const payload = JSON.parse(e.postData.contents);
    const action = payload.action;

    if (action === 'addTransaction') {
      txSheet.appendRow([
        payload.id,
        "'" + String(payload.date || ''),
        "'" + String(payload.month || ''),
        payload.category,
        Number(payload.amount) || 0,
        payload.note || '',
        payload.createdAt || new Date().toISOString()
      ]);
      return jsonResponse({ status: 'success', action });
    }

    if (action === 'deleteTransaction') {
      const rows = txSheet.getDataRange().getValues();
      for (let i = rows.length - 1; i >= 1; i--) {
        if (String(rows[i][0]) === String(payload.id)) {
          txSheet.deleteRow(i + 1);
          break;
        }
      }
      return jsonResponse({ status: 'success', action });
    }

    if (action === 'saveBudget') {
      const month = formatMonthCell(payload.month);
      const alloc = payload.allocations || {};
      const rows = budgetSheet.getDataRange().getValues();
      const rowValues = [
        "'" + month,
        Number(payload.totalAvailable) || 0,
        Number(alloc.housing_commute) || 0,
        Number(alloc.nutrition_fuel) || 0,
        Number(alloc.fitness_sports) || 0,
        Number(alloc.tech_academics) || 0,
        Number(alloc.social_dating) || 0,
        new Date().toISOString()
      ];

      let updated = false;
      for (let i = 1; i < rows.length; i++) {
        if (formatMonthCell(rows[i][0]) === month) {
          budgetSheet.getRange(i + 1, 1, 1, rowValues.length).setValues([rowValues]);
          updated = true;
          break;
        }
      }
      if (!updated) {
        budgetSheet.appendRow(rowValues);
      }
      return jsonResponse({ status: 'success', action });
    }

    return jsonResponse({ status: 'error', message: 'Unknown action: ' + action });
  } catch (err) {
    return jsonResponse({ status: 'error', message: err.toString() });
  }
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

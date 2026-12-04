import type { Transaction, CategoryId, TransactionType, PaymentMethod } from '@/types';
import * as XLSX from 'xlsx';
 
export interface ParsedRow {
  date: string;
  description: string;
  amount: number;
  type: TransactionType;
  suggestedCategory: CategoryId;
  confidence: number;
}
 
export interface ParseResult {
  rows: ParsedRow[];
  skipped: number;
  fileName: string;
}
 
export function isExcelFile(fileName: string): boolean {
  return /\.(xlsx|xls)$/i.test(fileName);
}
 
// Converts the first sheet to CSV text. Dates are forced to yyyy-mm-dd so the parser can read them,
// and blank rows are dropped.
export function excelToCsvText(buffer: ArrayBuffer): string {
  const wb = XLSX.read(buffer, { type: 'array', cellDates: true });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  if (!sheet) return '';
  return XLSX.utils.sheet_to_csv(sheet, {
    FS: ',',
    RS: '\n',
    dateNF: 'yyyy-mm-dd',
    blankrows: false,
  });
}
 
const CATEGORY_KEYWORDS: Record<CategoryId, string[]> = {
  food: ['restaurant', 'cafe', 'coffee', 'grocery', 'supermarket', 'food', 'bakery', 'pizza', 'burger', 'bar', 'pub', 'dining', 'snack', 'doordash', 'uber eats', 'grubhub', 'market', 'deli'],
  utilities: ['electric', 'gas', 'water', 'internet', 'phone', 'mobile', 'utility', 'utilities', 'cable', 'heating', 'telecom', 'verizon', 'at&t', 'comcast', 'orange', 'vivacell', 'ucom'],
  entertainment: ['netflix', 'spotify', 'cinema', 'movie', 'theater', 'game', 'steam', 'playstation', 'xbox', 'concert', 'subscription', 'disney', 'hulu', 'youtube premium', 'twitch'],
  transport: ['fuel', 'gas station', 'uber', 'lyft', 'taxi', 'bus', 'train', 'metro', 'parking', 'car', 'transport', 'yandex', 'bolt', 'oil change', 'auto', 'subway', 'flight', 'airline', 'airport'],
  salary: ['salary', 'wage', 'payroll', 'paycheck', 'payment received', 'deposit from employer', 'direct deposit'],
  investments: ['dividend', 'interest', 'investment', 'stock', 'bond', 'crypto', 'etf', 'mutual fund', 'brokerage', 'capital gain'],
  shopping: ['amazon', 'store', 'shop', 'purchase', 'retail', 'mall', 'ebay', 'aliexpress', 'clothing', 'shoes', 'electronics', 'ikea', 'walmart', 'target'],
  healthcare: ['pharmacy', 'doctor', 'hospital', 'medical', 'dental', 'dentist', 'clinic', 'health', 'drug', 'medication', 'prescription', 'insurance', 'lab'],
  other: ['transfer', 'fee', 'charge', 'atm', 'withdrawal', 'deposit', 'payment', 'refund', 'penalty', 'fine', 'comm'],
};
 
function matchCategory(description: string): { category: CategoryId; confidence: number } {
  const lower = description.toLowerCase();
  let best: CategoryId = 'other';
  let bestScore = 0;
 
  for (const [cat, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
    for (const kw of keywords) {
      if (lower.includes(kw)) {
        const score = kw.length / lower.length + 0.5;
        if (score > bestScore) {
          bestScore = score;
          best = cat as CategoryId;
        }
      }
    }
  }
 
  return { category: best, confidence: bestScore > 0.6 ? 0.9 : bestScore > 0 ? 0.6 : 0.3 };
}
 
function pad2(v: string): string {
  return v.padStart(2, '0');
}
 
function parseDate(raw: string): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
 
  // 2026-12-01 (optionally followed by time)
  let m = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${pad2(m[2])}-${pad2(m[3])}`;
 
  // 2026/12/01 or 2026.12.01
  m = trimmed.match(/^(\d{4})[./](\d{1,2})[./](\d{1,2})/);
  if (m) return `${m[1]}-${pad2(m[2])}-${pad2(m[3])}`;
 
  // 01.12.2026, 01/12/2026, 01-12-2026 (day first)
  m = trimmed.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
  if (m) return `${m[3]}-${pad2(m[2])}-${pad2(m[1])}`;
 
  // 01.12.26, 01/12/26 (day first, two-digit year)
  m = trimmed.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2})$/);
  if (m) return `20${m[3]}-${pad2(m[2])}-${pad2(m[1])}`;
 
  // Excel serial date number (e.g. 46357)
  m = trimmed.match(/^(\d{5})(\.\d+)?$/);
  if (m) {
    const serial = parseFloat(trimmed);
    const d = new Date(Math.round((serial - 25569) * 86400 * 1000));
    if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
 
  return null;
}
 
function parseAmount(raw: string): number | null {
  let s = (raw ?? '').replace(/[^\d.,-]/g, '');
  if (!s) return null;
 
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
 
  if (lastComma > lastDot) {
    const decimals = s.length - lastComma - 1;
    if (lastDot === -1 && decimals === 3) {
      s = s.replace(/,/g, ''); // 1,500 -> 1500
    } else {
      s = s.replace(/\./g, '').replace(',', '.'); // 1.500,25 -> 1500.25
    }
  } else {
    s = s.replace(/,/g, ''); // 1,500.25 -> 1500.25
  }
 
  const n = parseFloat(s);
  return isNaN(n) ? null : Math.abs(n);
}
 
function splitCSVLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
 
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      result.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  result.push(current);
  return result.map((s) => s.trim());
}
 
interface Columns {
  date: number;
  desc: number;
  amount: number; // -1 if the file has separate debit/credit columns
  debit: number;  // -1 if absent
  credit: number; // -1 if absent
  kind: number;   // column that says debit/credit (income/expense), -1 if absent
}
 
function detectColumns(headers: string[]): Columns | null {
  const lower = headers.map((h) => h.toLowerCase().trim());
  let date = -1, desc = -1, amount = -1, debit = -1, credit = -1;
 
  for (let i = 0; i < lower.length; i++) {
    const h = lower[i];
    if (date === -1 && /date|дата|ամսաթիվ/.test(h)) date = i;
    if (desc === -1 && /desc|detail|memo|narrat|title|name|payee|merk|descript|описан|назначен|նկարագր|նկարագիր|վճարող/.test(h)) desc = i;
    if (debit === -1 && /debit|withdraw|расход|списан|дебет|ծախս|ելք/.test(h)) debit = i;
    if (credit === -1 && /credit|deposit|приход|зачисл|кредит|մուտք/.test(h)) credit = i;
    if (amount === -1 && /amount|sum|value|сумма|գումար/.test(h)) amount = i;
  }
 
  if (date === -1) return null;
  if (amount === -1 && debit === -1 && credit === -1) return null;
  // A column that says whether the row is a debit or a credit (e.g. "Type", "Тип операции")
  let kind = -1;
  for (let i = 0; i < lower.length; i++) {
    if (i === date || i === desc || i === amount || i === debit || i === credit) continue;
    if (/^type$|transaction type|dr\/cr|direction|тип|вид операц|տեսակ/.test(lower[i])) {
      kind = i;
      break;
    }
  }
 
  return { date, desc, amount, debit, credit, kind };
}
 
// If no description header was found, pick the column that holds the most free text.
function guessDescColumn(lines: string[], from: number, cols: Columns): number {
  const skip = new Set([cols.date, cols.amount, cols.debit, cols.credit, cols.kind]);
  const totals = new Map<number, number>();
  const limit = Math.min(lines.length, from + 200);
  for (let i = from; i < limit; i++) {
    const cells = splitCSVLine(lines[i]);
    if (!parseDate(cells[cols.date] ?? '')) continue;
    cells.forEach((c, idx) => {
      if (skip.has(idx) || !c) return;
      if (/^[\d\s.,+\-−–]*$/.test(c)) return;      // numbers
      if (/^[A-Za-z]{3}$/.test(c)) return;           // currency codes
      if (parseDate(c)) return;                      // dates
      totals.set(idx, (totals.get(idx) ?? 0) + c.length);
    });
  }
  let best = -1;
  let bestLen = 0;
  totals.forEach((len, idx) => {
    if (len > bestLen) { best = idx; bestLen = len; }
  });
  return best !== -1 ? best : cols.date + 1;
}
 
const NEGATIVE_AMOUNT = /[-−–]\s*\d|\(\s*\d/;
const INCOME_WORDS = /credit|deposit|income|incoming|salary|refund|received|приход|зачисл|кредит|поступлен|зарплат|մուտք|աշխատավարձ/i;
const EXPENSE_WORDS = /debit|withdraw|expense|outgoing|purchase|расход|списан|дебет|покупк|ելք|ծախս/i;
 
export function parseBankStatement(text: string, fileName: string): ParseResult {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return { rows: [], skipped: 0, fileName };
 
  // Banks often put account info above the table, so look for the header row in the first 30 lines.
  let headerIdx = 0;
  let cols: Columns | null = null;
  for (let i = 0; i < Math.min(lines.length, 30); i++) {
    const found = detectColumns(splitCSVLine(lines[i]));
    if (found) {
      cols = found;
      headerIdx = i;
      break;
    }
  }
 
  const rows: ParsedRow[] = [];
  let skipped = 0;
 
  if (cols) {
    if (cols.desc === -1) cols.desc = guessDescColumn(lines, headerIdx + 1, cols);
 
    // If the file uses signed amounts (some negative), then negative = expense and positive = income.
    let signed = false;
    if (cols.amount !== -1) {
      for (let i = headerIdx + 1; i < lines.length; i++) {
        const c = splitCSVLine(lines[i]);
        if (NEGATIVE_AMOUNT.test(c[cols.amount] ?? '')) {
          signed = true;
          break;
        }
      }
    }
 
    for (let i = headerIdx + 1; i < lines.length; i++) {
      const cells = splitCSVLine(lines[i]);
      const date = parseDate(cells[cols.date] ?? '');
      const desc = cells[cols.desc] ?? '';
 
      if (!date) {
        skipped++;
        continue;
      }
 
      let amount: number | null = null;
      let type: TransactionType = 'expense';
 
      const debitAmt = cols.debit !== -1 ? parseAmount(cells[cols.debit] ?? '') ?? 0 : 0;
      const creditAmt = cols.credit !== -1 ? parseAmount(cells[cols.credit] ?? '') ?? 0 : 0;
 
      if (creditAmt > 0 || debitAmt > 0) {
        // Separate income/expense columns (e.g. "Մուտք" / "Ելք", "Credit" / "Debit") decide the type.
        amount = creditAmt > 0 ? creditAmt : debitAmt;
        type = creditAmt > 0 ? 'income' : 'expense';
      } else if (cols.amount !== -1) {
        const amountStr = cells[cols.amount] ?? '';
        amount = parseAmount(amountStr);
        const kindStr = cols.kind !== -1 ? (cells[cols.kind] ?? '') : '';
 
        if (kindStr && EXPENSE_WORDS.test(kindStr)) {
          type = 'expense';
        } else if (kindStr && INCOME_WORDS.test(kindStr)) {
          type = 'income';
        } else if (signed) {
          type = NEGATIVE_AMOUNT.test(amountStr) ? 'expense' : 'income';
        } else {
          type = INCOME_WORDS.test(desc) ? 'income' : 'expense';
        }
      }
 
      if (amount === null || amount === 0) {
        skipped++;
        continue;
      }
 
      const { category, confidence } = matchCategory(desc);
      rows.push({ date, description: desc, amount, type, suggestedCategory: category, confidence });
    }
  } else {
    // Fallback: assume first column is the date and last column is the amount.
    for (const line of lines.slice(1)) {
      const cells = splitCSVLine(line);
      if (cells.length < 3) { skipped++; continue; }
      const date = parseDate(cells[0]);
      const amount = parseAmount(cells[cells.length - 1]);
      const desc = cells.slice(1, -1).join(' ');
      if (!date || amount === null || amount === 0) { skipped++; continue; }
      const { category, confidence } = matchCategory(desc);
      rows.push({ date, description: desc, amount, type: 'expense', suggestedCategory: category, confidence });
    }
  }
 
  return { rows, skipped, fileName };
}
 
export function rowToTransaction(
  row: ParsedRow,
  overrides?: Partial<Pick<Transaction, 'type' | 'category'>>,
): Transaction {
  return {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
    title: row.description.slice(0, 80) || 'Bank import',
    amount: Math.round(row.amount * 100) / 100,
    type: overrides?.type ?? row.type,
    category: overrides?.category ?? row.suggestedCategory,
    date: row.date,
    paymentMethod: 'bank' as PaymentMethod,
    note: 'Bank statement import',
  };
}
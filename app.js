const BOOKS_KEY = 'budget_books';
let books;
try { books = JSON.parse(localStorage.getItem(BOOKS_KEY)) || ['Main']; } catch (e) { books = ['Main']; }
if (!Array.isArray(books) || !books.length) books = ['Main'];

let activeBook = localStorage.getItem('budget_active_book');
if (!books.includes(activeBook)) activeBook = books[0];

const PALETTE = [
  '#ef4444', '#f97316', '#f59e0b', '#10b981', '#06b6d4',
  '#6366f1', '#a855f7', '#ec4899', '#84cc16', '#14b8a6',
  '#0ea5e9', '#e11d48', '#8b5cf6', '#eab308'
];

const DEFAULT_CATS = [
  ['Salary', 'income'], ['Freelance / Business', 'income'], ['Rental Income', 'income'],
  ['Interest & Dividends', 'income'], ['Gifts Received', 'income'], ['Other Income', 'income'],
  ['Home Loan', 'expense'], ['Bike EMI', 'expense'], ['Car EMI', 'expense'],
  ['Personal Loan', 'expense'], ['Credit Card Bill', 'expense'],
  ['Groceries & Food', 'expense'], ['Rent', 'expense'], ['Electricity & Utilities', 'expense'],
  ['Mobile & Internet', 'expense'], ['Transport & Fuel', 'expense'], ['Medical & Health', 'expense'],
  ['Education', 'expense'], ['Insurance', 'expense'], ['Savings & Investments', 'expense'],
  ['Shopping', 'expense'], ['Dining & Entertainment', 'expense'], ['Travel', 'expense'],
  ['Household & Maintenance', 'expense'], ['Other Expense', 'expense']
].map(([name, type]) => ({ name, type }));

let categories;
try { categories = JSON.parse(localStorage.getItem('budget_categories')); } catch (e) { categories = null; }
if (!Array.isArray(categories) || !categories.length) categories = DEFAULT_CATS;
categories = categories.map(c => ({ ...c, type: String(c.type || 'expense').trim() }));

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function getCurrentYearMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function todayStr() {
  return `${getCurrentYearMonth()}-${String(new Date().getDate()).padStart(2, '0')}`;
}

function fmtDate(s) {
  if (!s) return '—';
  const parts = s.split('-');
  if (parts.length !== 3) return s;
  return `${parts[2]}/${parts[1]}/${parts[0].slice(2)}`;
}

function formatCurrency(num) {
  return '₹' + Number(num || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

let selectedMonth = getCurrentYearMonth();
document.getElementById('currentMonthPicker').value = selectedMonth;

let sheetUrl = localStorage.getItem('budget_sheet_url') || '';
let chartInstances = {};
let currentFilter = 'all';
let editingId = null;
let selectedEntryIds = new Set();

// Analytics State
let analyticsPeriod = 'month'; // 'month' | 'quarter' | 'fy' | 'cy' | '2yr' | 'custom'
let catChartType = 'expense';  // 'expense' | 'income'

// ==========================================================
// UNDO / REDO HISTORY STACK
// ==========================================================
const MAX_HISTORY = 50;
let undoStack = [];
let redoStack = [];

function captureSnapshot() {
  return JSON.stringify({ entries, books, categories, activeBook });
}

function recordHistory() {
  undoStack.push(captureSnapshot());
  if (undoStack.length > MAX_HISTORY) undoStack.shift();
  redoStack = [];
  updateUndoRedoButtons();
}

function applySnapshot(snapshotStr) {
  const snap = JSON.parse(snapshotStr);
  entries = snap.entries || [];
  books = (Array.isArray(snap.books) && snap.books.length) ? snap.books : ['Main'];
  categories = (Array.isArray(snap.categories) && snap.categories.length) ? snap.categories : DEFAULT_CATS;
  categories = categories.map(c => ({ ...c, type: String(c.type || 'expense').trim() }));
  activeBook = books.includes(snap.activeBook) ? snap.activeBook : books[0];

  localStorage.setItem('budget_entries', JSON.stringify(entries));
  localStorage.setItem(BOOKS_KEY, JSON.stringify(books));
  localStorage.setItem('budget_categories', JSON.stringify(categories));
  localStorage.setItem('budget_active_book', activeBook);

  selectedEntryIds.clear();
  resetForm();
  renderBooks();
  renderCategories();
  render();
  autoSyncToGoogleSheet(false);
}

function undoAction() {
  if (undoStack.length === 0) return;
  redoStack.push(captureSnapshot());
  applySnapshot(undoStack.pop());
  updateUndoRedoButtons();
}

function redoAction() {
  if (redoStack.length === 0) return;
  undoStack.push(captureSnapshot());
  applySnapshot(redoStack.pop());
  updateUndoRedoButtons();
}

function updateUndoRedoButtons() {
  const u = document.getElementById('btnUndo');
  const r = document.getElementById('btnRedo');
  if (u) {
    u.disabled = undoStack.length === 0;
    u.title = undoStack.length ? `Undo (Ctrl+Z) — ${undoStack.length} left` : 'Nothing to undo';
  }
  if (r) {
    r.disabled = redoStack.length === 0;
    r.title = redoStack.length ? `Redo (Ctrl+Y) — ${redoStack.length} left` : 'Nothing to redo';
  }
}

document.addEventListener('keydown', (e) => {
  const tag = (e.target && e.target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

  const key = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && key === 'z' && !e.shiftKey) {
    e.preventDefault();
    undoAction();
  } else if ((e.ctrlKey || e.metaKey) && (key === 'y' || (key === 'z' && e.shiftKey))) {
    e.preventDefault();
    redoAction();
  }
});

// ==========================================================
// DATE & DATA NORMALIZATION
// ==========================================================
function normalizeToYearMonth(rawDate) {
  if (!rawDate) return null;
  if (rawDate instanceof Date && !isNaN(rawDate.getTime())) {
    return `${rawDate.getFullYear()}-${String(rawDate.getMonth() + 1).padStart(2, '0')}`;
  }
  const str = String(rawDate).trim();
  if (/^\d{4}-\d{2}$/.test(str)) return str;
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 7);

  const dmyMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (dmyMatch) return `${dmyMatch[3]}-${String(dmyMatch[2]).padStart(2, '0')}`;

  const myMatch = str.match(/^(\d{1,2})[\/\-](\d{4})/);
  if (myMatch) return `${myMatch[2]}-${String(myMatch[1]).padStart(2, '0')}`;

  if (!isNaN(str) && Number(str) > 25000 && Number(str) < 70000) {
    const excelEpoch = new Date((Number(str) - 25569) * 86400 * 1000);
    return `${excelEpoch.getFullYear()}-${String(excelEpoch.getMonth() + 1).padStart(2, '0')}`;
  }

  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}`;
  }
  return null;
}

function loadInitialEntries() {
  let combined = [];
  const stored = localStorage.getItem('budget_entries');
  if (stored) {
    try { combined = JSON.parse(stored) || []; } catch (e) { combined = []; }
  }
  combined = combined.map(item => ({
    ...item,
    month: item.month || selectedMonth,
    endMonth: normalizeToYearMonth(item.endMonth) || '',
    isAlways: typeof item.isAlways === 'boolean' ? item.isAlways : false,
    book: item.book || 'Main',
    date: item.date || `${item.month || selectedMonth}-01`,
    mode: item.mode || 'UPI',
    remarks: item.remarks || ''
  }));
  localStorage.setItem('budget_entries', JSON.stringify(combined));
  return combined;
}

let entries = loadInitialEntries();

function monthEntries() {
  return entries
    .filter(e => e.month === selectedMonth && (e.book || 'Main') === activeBook)
    .sort((a, b) => (a.date || '').localeCompare(b.date || ''));
}

function getVisibleEntries() {
  const q = (document.getElementById('searchBox').value || '').toLowerCase();
  const mf = document.getElementById('modeFilter').value;

  return monthEntries().filter(item => {
    if (q && !`${item.title} ${item.remarks || ''} ${item.category}`.toLowerCase().includes(q)) return false;
    if (mf && item.mode !== mf) return false;
    if (currentFilter === 'all') return true;
    if (currentFilter === 'always') return item.isAlways;
    return item.type === currentFilter;
  });
}

// ==========================================================
// BULK SELECTION & DELETE
// ==========================================================
function toggleEntrySelection(id, checked) {
  if (checked) {
    selectedEntryIds.add(id);
  } else {
    selectedEntryIds.delete(id);
  }
  render();
}

function toggleSelectAll(checked) {
  const visibleEntries = getVisibleEntries();
  if (checked) {
    visibleEntries.forEach(item => selectedEntryIds.add(item.id));
  } else {
    visibleEntries.forEach(item => selectedEntryIds.delete(item.id));
  }
  render();
}

function clearSelection() {
  selectedEntryIds.clear();
  render();
}

function updateBulkActionUI(visibleEntries = []) {
  const bar = document.getElementById('bulkActionBar');
  const countEl = document.getElementById('bulkSelectedCount');
  const selectAllEl = document.getElementById('selectAllCheckbox');
  const tableEl = document.getElementById('entriesTable');
  if (tableEl) tableEl.classList.toggle('has-selection', selectedEntryIds.size > 0);

  const validIds = new Set(entries.map(e => e.id));
  selectedEntryIds.forEach(id => {
    if (!validIds.has(id)) selectedEntryIds.delete(id);
  });

  if (bar && countEl) {
    bar.style.display = selectedEntryIds.size > 0 ? 'flex' : 'none';
    countEl.textContent = `${selectedEntryIds.size} item${selectedEntryIds.size > 1 ? 's' : ''} selected`;
  }

  if (selectAllEl) {
    const allSelected = visibleEntries.length > 0 && visibleEntries.every(i => selectedEntryIds.has(i.id));
    const someSelected = visibleEntries.some(i => selectedEntryIds.has(i.id));
    selectAllEl.checked = allSelected;
    selectAllEl.indeterminate = !allSelected && someSelected;
  }
}

function deleteSelectedEntries() {
  const count = selectedEntryIds.size;
  if (count === 0) return;

  if (!confirm(`Delete ${count} selected entr${count > 1 ? 'ies' : 'y'}?`)) return;

  recordHistory();
  if (editingId !== null && selectedEntryIds.has(editingId)) resetForm();

  entries = entries.filter(item => !selectedEntryIds.has(item.id));
  selectedEntryIds.clear();

  localStorage.setItem('budget_entries', JSON.stringify(entries));
  render();
  autoSyncToGoogleSheet(false, true);
}

// ==========================================================
// VIEW SWITCHING (Table vs Analytics)
// ==========================================================
function switchMainView(viewName) {
  const tableContainer = document.getElementById('viewTableContainer');
  const analyticsContainer = document.getElementById('viewAnalyticsContainer');
  const btnTable = document.getElementById('tabBtnTable');
  const btnAnalytics = document.getElementById('tabBtnAnalytics');

  if (viewName === 'analytics') {
    tableContainer.style.display = 'none';
    analyticsContainer.style.display = 'flex';
    btnTable.classList.remove('active');
    btnAnalytics.classList.add('active');
    populateAnalyticsSelectors();
    renderAnalyticsCharts();
  } else {
    tableContainer.style.display = 'flex';
    analyticsContainer.style.display = 'none';
    btnTable.classList.add('active');
    btnAnalytics.classList.remove('active');
  }
}

// ==========================================================
// GOOGLE SHEETS SYNC
// ==========================================================
function enableSheetEdit() {
  const drawer = document.getElementById('sheetConfigDrawer');
  const input = document.getElementById('sheetUrlInput');
  drawer.style.display = 'block';
  input.value = sheetUrl;
  input.focus();
}

function cancelSheetEdit() {
  document.getElementById('sheetConfigDrawer').style.display = 'none';
}

function saveDirectConfig() {
  sheetUrl = document.getElementById('sheetUrlInput').value.trim();
  localStorage.setItem('budget_sheet_url', sheetUrl);
  cancelSheetEdit();
  refreshSheetDisplay();
  if (sheetUrl) pullDataFromGoogleSheet(false);
}

function refreshSheetDisplay() {
  const badge = document.getElementById('syncBadge');
  const statusText = document.getElementById('syncStatusText');
  if (sheetUrl) {
    badge.className = 'sync-status-badge synced';
    statusText.textContent = 'Connected';
  } else {
    badge.className = 'sync-status-badge';
    statusText.textContent = 'Local Only';
  }
}

function getSyncTabName() {
  return activeBook === books[0]
    ? selectedMonth
    : `${activeBook} - ${selectedMonth}`;
}

async function pullDataFromGoogleSheet(showFeedback = true) {
  if (!sheetUrl) return;
  const tabName = getSyncTabName();

  const badge = document.getElementById('syncBadge');
  const statusText = document.getElementById('syncStatusText');

  badge.className = 'sync-status-badge syncing';
  statusText.textContent = 'Pulling...';

  try {
    const fetchUrl = `${sheetUrl}?month=${encodeURIComponent(tabName)}`;
    const response = await fetch(fetchUrl);
    const data = await response.json();

    if (data.status === 'success' && data.records && data.records.length > 0) {
      entries = entries.filter(e => !(e.month === selectedMonth && (e.book || 'Main') === activeBook));
      entries.push(...data.records.map(r => ({
        ...r,
        month: selectedMonth,
        book: activeBook,
        date: r.date || `${selectedMonth}-01`,
        mode: r.mode || 'UPI',
        remarks: r.remarks || ''
      })));
      localStorage.setItem('budget_entries', JSON.stringify(entries));

      render();
      badge.className = 'sync-status-badge synced';
      statusText.textContent = 'Connected';
      if (showFeedback) alert(`Pulled ${data.records.length} items from tab "${tabName}".`);
    } else {
      badge.className = 'sync-status-badge synced';
      statusText.textContent = 'Connected';
      if (showFeedback) alert(`No existing records found in tab "${tabName}".`);
    }
  } catch (err) {
    console.warn('Pull error:', err);
    badge.className = 'sync-status-badge error';
    statusText.textContent = 'Pull Error';
  }
}

function manualSyncToSheet() {
  if (!sheetUrl) {
    enableSheetEdit();
    alert('Please enter and save your Google Apps Script Web App URL first.');
    return;
  }
  autoSyncToGoogleSheet(true);
}

async function autoSyncToGoogleSheet(isManual = false, allowEmpty = false) {
  if (!sheetUrl) return;

  const monthData = monthEntries();
  if (monthData.length === 0 && !isManual && !allowEmpty) return;

  const tabName = getSyncTabName();
  const badge = document.getElementById('syncBadge');
  const statusText = document.getElementById('syncStatusText');

  badge.className = 'sync-status-badge syncing';
  statusText.textContent = 'Pushing...';

  const payload = JSON.stringify({
    month: tabName,
    records: monthData,
    forceClear: allowEmpty || isManual
  });

  try {
    await fetch(sheetUrl, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: payload
    });

    // Mark this tab as intentionally cleared/pushed so auto-pull won't restore it
    if (monthData.length === 0) {
      localStorage.setItem(`cleared_${tabName}`, '1');
    } else {
      localStorage.removeItem(`cleared_${tabName}`);
    }

    badge.className = 'sync-status-badge synced';
    statusText.textContent = 'Connected';
  } catch (err) {
    console.error('Push error:', err);
    badge.className = 'sync-status-badge error';
    statusText.textContent = 'Sync Error';
  }
}

// ==========================================================
// MONTH & BOOK NAVIGATION
// ==========================================================
function changeSelectedMonth(newMonth) {
  if (!newMonth) return;
  selectedMonth = newMonth;
  selectedEntryIds.clear();
  document.getElementById('currentMonthPicker').value = selectedMonth;
  document.getElementById('tableHeading').textContent = `Records for ${selectedMonth}`;
  resetForm();
  render();

  if (monthEntries().length === 0 && sheetUrl && !localStorage.getItem(`cleared_${getSyncTabName()}`)) {
    pullDataFromGoogleSheet(false);
  }
}

function stepMonth(delta) {
  const [y, m] = selectedMonth.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  const nextMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  changeSelectedMonth(nextMonth);
}

function renderBooks() {
  const s = document.getElementById('bookSelect');
  s.innerHTML = books.map(b =>
    `<option value="${esc(b)}"${b === activeBook ? ' selected' : ''}>${esc(b)}</option>`
  ).join('');
}

function switchBook(v) {
  activeBook = v;
  selectedEntryIds.clear();
  localStorage.setItem('budget_active_book', v);
  resetForm();
  render();

  if (monthEntries().length === 0 && sheetUrl && !localStorage.getItem(`cleared_${getSyncTabName()}`)) {
    pullDataFromGoogleSheet(false);
  }
}

function addBook() {
  const n = (prompt('Name for the new cash book (e.g., Uttarakhand Trip, Home Renovation):') || '').trim();
  if (!n) return;
  if (books.some(b => b.toLowerCase() === n.toLowerCase())) {
    alert('A book with that name already exists.');
    return;
  }
  recordHistory();
  books.push(n);
  localStorage.setItem(BOOKS_KEY, JSON.stringify(books));
  activeBook = n;
  localStorage.setItem('budget_active_book', n);
  selectedEntryIds.clear();
  renderBooks();
  resetForm();
  render();
}

function renameBook() {
  if (activeBook === books[0]) {
    alert(`"${books[0]}" is the primary book and cannot be renamed.`);
    return;
  }
  const n = (prompt(`Rename "${activeBook}" to:`, activeBook) || '').trim();
  if (!n || n === activeBook) return;
  if (books.some(b => b.toLowerCase() === n.toLowerCase())) {
    alert('A book with that name already exists.');
    return;
  }
  recordHistory();
  const oldName = activeBook;
  books = books.map(b => (b === oldName ? n : b));
  entries = entries.map(e => ((e.book || 'Main') === oldName ? { ...e, book: n } : e));
  activeBook = n;
  localStorage.setItem(BOOKS_KEY, JSON.stringify(books));
  localStorage.setItem('budget_active_book', n);
  localStorage.setItem('budget_entries', JSON.stringify(entries));
  renderBooks();
  render();
}

function deleteBook() {
  if (activeBook === books[0]) {
    alert(`"${books[0]}" is the primary book and cannot be deleted.`);
    return;
  }
  const count = entries.filter(e => (e.book || 'Main') === activeBook).length;
  if (!confirm(`Delete book "${activeBook}" and its ${count} entries from this browser?`)) return;
  recordHistory();
  const oldName = activeBook;
  books = books.filter(b => b !== oldName);
  entries = entries.filter(e => (e.book || 'Main') !== oldName);
  activeBook = books[0];
  selectedEntryIds.clear();
  localStorage.setItem(BOOKS_KEY, JSON.stringify(books));
  localStorage.setItem('budget_active_book', activeBook);
  localStorage.setItem('budget_entries', JSON.stringify(entries));
  renderBooks();
  resetForm();
  render();
}

// ==========================================================
// CATEGORIES & FORM CRUD
// ==========================================================
function saveCats() {
  localStorage.setItem('budget_categories', JSON.stringify(categories));
}

function renderCategories(selectValue) {
  const s = document.getElementById('entryCategory');
  const cur = selectValue || s.value;
  const opt = c => `<option value="${esc(c.name)}|${c.type}">${esc(c.name)}</option>`;
  const isLoan = c => /loan|emi|credit card/i.test(c.name);
  const grp = (label, list) => list.length ? `<optgroup label="${label}">${list.map(opt).join('')}</optgroup>` : '';
  s.innerHTML =
    grp('Income Streams', categories.filter(c => c.type === 'income')) +
    grp('Loans & EMIs', categories.filter(c => c.type === 'expense' && isLoan(c))) +
    grp('Living & Other Expenses', categories.filter(c => c.type === 'expense' && !isLoan(c)));
  if ([...s.options].some(o => o.value === cur)) s.value = cur;
}

function addCategory() {
  const name = (prompt('New category name:') || '').replace(/\|/g, '').trim();
  if (!name) return;
  if (categories.some(c => c.name.toLowerCase() === name.toLowerCase())) {
    alert('That category already exists.');
    return;
  }
  const type = confirm(`Is "${name}" an INCOME category?\n\nOK = Income, Cancel = Expense`) ? 'income' : 'expense';
  recordHistory();
  categories.push({ name, type });
  saveCats();
  renderCategories(`${name}|${type}`);
  autoSuggestAlways();
}

function deleteCategory() {
  const [name] = document.getElementById('entryCategory').value.split('|');
  if (categories.length <= 1 || !confirm(`Remove category "${name}"?\nExisting entries keep their category label.`)) return;
  recordHistory();
  categories = categories.filter(c => c.name !== name);
  saveCats();
  renderCategories();
}

function autoSuggestAlways() {
  if (editingId !== null) return;
  const [category] = document.getElementById('entryCategory').value.split('|');
  if (/loan|emi/i.test(category)) {
    document.getElementById('entryIsAlways').checked = true;
  }
}

function setDefaultDate() {
  const today = todayStr();
  document.getElementById('entryDate').value = today.startsWith(selectedMonth) ? today : `${selectedMonth}-01`;
}

function handleFormSubmit(e) {
  e.preventDefault();

  const title = document.getElementById('entryTitle').value.trim();
  const amount = parseFloat(document.getElementById('entryAmount').value);
  const [category, type] = document.getElementById('entryCategory').value.split('|');
  const endMonth = normalizeToYearMonth(document.getElementById('entryEndMonth').value) || '';
  const isAlways = document.getElementById('entryIsAlways').checked;
  const date = document.getElementById('entryDate').value || `${selectedMonth}-01`;
  const mode = document.getElementById('entryMode').value;
  const remarks = document.getElementById('entryRemarks').value.trim();
  const entryMonth = date.slice(0, 7);

  if (!title || isNaN(amount) || amount <= 0) return;

  recordHistory();

  if (editingId !== null) {
    const index = entries.findIndex(item => item.id === editingId);
    if (index !== -1) {
      entries[index] = {
        ...entries[index],
        title, amount, category, type, endMonth, isAlways, date, mode, remarks, month: entryMonth
      };
    }
    resetForm();
  } else {
    entries.push({
      id: Date.now(),
      month: entryMonth,
      title, amount, category, type, endMonth, isAlways,
      book: activeBook, date, mode, remarks
    });
    resetForm();
  }

  localStorage.setItem('budget_entries', JSON.stringify(entries));
  if (entryMonth !== selectedMonth) {
    changeSelectedMonth(entryMonth);
  } else {
    render();
  }
  autoSyncToGoogleSheet(false);
}

function startEdit(id) {
  const item = entries.find(e => e.id === id);
  if (!item) return;

  editingId = id;
  document.getElementById('entryTitle').value = item.title;
  document.getElementById('entryAmount').value = item.amount;
  document.getElementById('entryEndMonth').value = item.endMonth || '';
  document.getElementById('entryDate').value = item.date || `${selectedMonth}-01`;
  document.getElementById('entryMode').value = item.mode || 'UPI';
  document.getElementById('entryRemarks').value = item.remarks || '';
  document.getElementById('entryIsAlways').checked = Boolean(item.isAlways);

  const select = document.getElementById('entryCategory');
  const targetValue = `${item.category}|${item.type}`;
  if ([...select.options].some(o => o.value === targetValue)) {
    select.value = targetValue;
  } else {
    select.value = item.type === 'income' ? 'Other Income|income' : 'Other Expense|expense';
  }

  document.getElementById('formTitle').textContent = `Edit Entry (${selectedMonth})`;
  document.getElementById('submitBtn').textContent = 'Save Changes';
  document.getElementById('cancelBtn').style.display = 'inline-block';

  window.scrollTo({ top: document.querySelector('.section-box').offsetTop - 20, behavior: 'smooth' });
}

function resetForm() {
  editingId = null;
  document.getElementById('entryForm').reset();
  setDefaultDate();
  document.getElementById('formTitle').textContent = 'Add Entry';
  document.getElementById('submitBtn').textContent = 'Add Entry';
  document.getElementById('cancelBtn').style.display = 'none';
}

function deleteEntry(id) {
  if (!confirm('Delete this entry?')) return;
  recordHistory();
  if (editingId === id) resetForm();
  selectedEntryIds.delete(id);
  entries = entries.filter(item => item.id !== id);
  localStorage.setItem('budget_entries', JSON.stringify(entries));
  render();
  autoSyncToGoogleSheet(false, true);
}

// ==========================================================
// COPY RECURRING & PERSISTENT UNDO
// ==========================================================
function copyMonthData() {
  const [year, month] = selectedMonth.split('-').map(Number);
  const prevDate = new Date(year, month - 2, 1);
  const prevMonthStr = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;

  const pastCandidates = entries.filter(item => {
    if (item.month !== prevMonthStr || (item.book || 'Main') !== activeBook) return false;
    if (item.endMonth && item.endMonth < selectedMonth) return false;
    return item.isAlways || item.endMonth;
  });

  if (pastCandidates.length === 0) {
    alert(`No recurring commitments found in ${prevMonthStr}.`);
    return;
  }

  recordHistory();
  const batchId = `copy_${Date.now()}`;
  let addedCount = 0;

  pastCandidates.forEach(cand => {
    const exists = entries.some(
      e => e.month === selectedMonth && (e.book || 'Main') === activeBook && e.title === cand.title
    );
    if (!exists) {
      entries.push({
        ...cand,
        id: Date.now() + Math.random(),
        month: selectedMonth,
        date: `${selectedMonth}-${(cand.date || '').slice(8, 10) || '01'}`,
        copiedFrom: prevMonthStr,
        copiedBatchId: batchId
      });
      addedCount++;
    }
  });

  if (addedCount === 0) {
    undoStack.pop();
    updateUndoRedoButtons();
    alert(`All recurring items from ${prevMonthStr} already exist in ${selectedMonth}.`);
    return;
  }

  localStorage.setItem('budget_entries', JSON.stringify(entries));
  render();
  autoSyncToGoogleSheet(false);
  alert(`Copied ${addedCount} recurring item(s) from ${prevMonthStr} to ${selectedMonth}.`);
}

function undoCopiedRecurring() {
  const copied = entries.filter(
    e => e.month === selectedMonth && (e.book || 'Main') === activeBook && e.copiedFrom
  );

  if (copied.length === 0) {
    alert(`No copied recurring entries found in ${selectedMonth} to remove.`);
    return;
  }

  if (!confirm(`Remove all ${copied.length} copied recurring item(s) from ${selectedMonth}?\nManually added entries will not be touched.`)) {
    return;
  }

  recordHistory();
  copied.forEach(c => selectedEntryIds.delete(c.id));
  entries = entries.filter(
    e => !(e.month === selectedMonth && (e.book || 'Main') === activeBook && e.copiedFrom)
  );

  localStorage.setItem('budget_entries', JSON.stringify(entries));
  render();
  autoSyncToGoogleSheet(false, true);
  alert(`Removed ${copied.length} copied recurring item(s) from ${selectedMonth}.`);
}

function calculateMonthsRemaining(endMonthStr, currentMonthStr) {
  if (!endMonthStr) return null;
  const [ey, em] = endMonthStr.split('-').map(Number);
  const [cy, cm] = currentMonthStr.split('-').map(Number);
  return (ey - cy) * 12 + (em - cm);
}

function setFilter(filterType, buttonEl) {
  currentFilter = filterType;
  document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active', 'active-always'));
  buttonEl.classList.add(filterType === 'always' ? 'active-always' : 'active');
  render();
}

// ==========================================================
// IMPORT / EXPORT / BACKUP
// ==========================================================
function exportCsvForSheet() {
  const monthData = monthEntries();
  if (monthData.length === 0) {
    alert('No records available in this month to export.');
    return;
  }

  let csvContent = 'data:text/csv;charset=utf-8,';
  csvContent += 'Month,Date,Description,Type,Category,Mode,Amount,Is Always,End Month,Remarks\r\n';

  monthData.forEach(item => {
    const row = [
      `"${item.month}"`,
      `"${item.date || ''}"`,
      `"${item.title.replace(/"/g, '""')}"`,
      `"${item.type}"`,
      `"${item.category}"`,
      `"${item.mode || 'UPI'}"`,
      item.amount,
      item.isAlways ? 'YES' : 'NO',
      `"${item.endMonth || ''}"`,
      `"${(item.remarks || '').replace(/"/g, '""')}"`
    ];
    csvContent += row.join(',') + '\r\n';
  });

  const encodedUri = encodeURI(csvContent);
  const link = document.createElement('a');
  link.setAttribute('href', encodedUri);
  link.setAttribute('download', `Budget_${activeBook}_${selectedMonth}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function handleExcelImport(event) {
  const file = event.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = function (e) {
    try {
      const data = new Uint8Array(e.target.result);
      const workbook = XLSX.read(data, { type: 'array', cellDates: true });
      const sheetName = workbook.SheetNames.includes(selectedMonth) ? selectedMonth : workbook.SheetNames[0];
      const rows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { defval: '' });

      if (!rows || rows.length === 0) {
        alert('The selected file contains no readable data rows.');
        return;
      }

      const forceCurrentMonth = confirm(
        `Import items into currently active month (${selectedMonth})?\n\n` +
        `• Click OK to import all items into ${selectedMonth}.\n` +
        `• Click Cancel to read dates from the file columns.`
      );

      recordHistory();
      let importedCount = 0;
      let detectedMonths = new Set();

      rows.forEach((row) => {
        const keys = Object.keys(row);
        const findVal = (keyNames) => {
          const match = keys.find(k => keyNames.includes(k.trim().toLowerCase()));
          return match ? row[match] : null;
        };

        const title = findVal(['description', 'title', 'name', 'item', 'particulars', 'narration', 'details']) || '';
        const rawAmount = findVal(['amount', 'amount (inr)', 'cost', 'value', 'price', 'debit', 'credit']);
        const amount = parseFloat(String(rawAmount).replace(/[^0-9.-]+/g, ''));
        const rawType = (findVal(['type', 'transaction type']) || '').toLowerCase();
        const category = findVal(['category', 'head', 'expense type']) || 'Other Expense';
        const rawAlways = (findVal(['is always', 'always commitment', 'always', 'fixed']) || '').toString().toLowerCase();

        let finalMonth = selectedMonth;
        if (!forceCurrentMonth) {
          const rawMonth = findVal(['month', 'date', 'txn date', 'transaction date', 'posting date']);
          const parsedMonth = normalizeToYearMonth(rawMonth);
          if (parsedMonth) finalMonth = parsedMonth;
        }
        detectedMonths.add(finalMonth);

        const rawEndMonth = findVal(['end month', 'endmonth', 'end date', 'end']);
        const normalizedEndMonth = normalizeToYearMonth(rawEndMonth) || '';

        if (title && !isNaN(amount) && amount > 0) {
          const type = (rawType.includes('income') || rawType.includes('credit') || /salary/i.test(category)) ? 'income' : 'expense';
          const isAlways = ['yes', 'true', '1'].includes(rawAlways) || /emi|loan/i.test(category);

          entries.push({
            id: Date.now() + Math.random(),
            month: finalMonth,
            date: `${finalMonth}-01`,
            book: activeBook,
            mode: findVal(['mode', 'payment mode']) || 'UPI',
            remarks: findVal(['remarks', 'note']) || '',
            title: String(title).trim(),
            amount, category, type,
            endMonth: normalizedEndMonth,
            isAlways: Boolean(isAlways)
          });
          importedCount++;
        }
      });

      localStorage.setItem('budget_entries', JSON.stringify(entries));

      if (!forceCurrentMonth && detectedMonths.size === 1 && !detectedMonths.has(selectedMonth)) {
        selectedMonth = [...detectedMonths][0];
        document.getElementById('currentMonthPicker').value = selectedMonth;
        document.getElementById('tableHeading').textContent = `Records for ${selectedMonth}`;
      }

      render();
      autoSyncToGoogleSheet(false);
      alert(`Successfully imported ${importedCount} items into ${activeBook} (${selectedMonth}).`);
      event.target.value = '';
    } catch (err) {
      console.error(err);
      alert('Error reading file. Ensure it is a valid .xlsx, .xls, or .csv file.');
    }
  };
  reader.readAsArrayBuffer(file);
}

function backupData() {
  const blob = new Blob([JSON.stringify({ version: 2, books, categories, entries }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `budget_backup_${todayStr()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function restoreData(ev) {
  const f = ev.target.files[0];
  if (!f) return;
  const r = new FileReader();
  r.onload = () => {
    try {
      const d = JSON.parse(r.result);
      if (!Array.isArray(d.entries)) throw new Error('Invalid');
      if (!confirm(`Replace current data with ${d.entries.length} entries from this backup?`)) return;
      recordHistory();
      entries = d.entries;
      books = Array.isArray(d.books) && d.books.length ? d.books : ['Main'];
      if (Array.isArray(d.categories) && d.categories.length) {
        categories = d.categories.map(c => ({ ...c, type: String(c.type || 'expense').trim() }));
        saveCats();
        renderCategories();
      }
      if (!books.includes(activeBook)) activeBook = books[0];
      selectedEntryIds.clear();
      localStorage.setItem('budget_entries', JSON.stringify(entries));
      localStorage.setItem(BOOKS_KEY, JSON.stringify(books));
      renderBooks();
      render();
    } catch (e) {
      alert('Not a valid backup file.');
    }
    ev.target.value = '';
  };
  r.readAsText(f);
}

// ==========================================================
// MULTI-PERIOD ANALYTICS, QUARTERS, FY & DATE RANGE ENGINE
// ==========================================================
function getIndianFY(ym) {
  const [y, m] = ym.split('-').map(Number);
  return m >= 4 ? y : y - 1;
}

function getIndianQuarterInfo(ym) {
  const [y, m] = ym.split('-').map(Number);
  const fyStart = m >= 4 ? y : y - 1;
  let q = 4;
  if (m >= 4 && m <= 6) q = 1;
  else if (m >= 7 && m <= 9) q = 2;
  else if (m >= 10 && m <= 12) q = 3;
  return {
    key: `FY${String(fyStart).slice(2)}-Q${q}`,
    label: `Q${q} FY ${fyStart}-${String(fyStart + 1).slice(2)} (${['Apr–Jun', 'Jul–Sep', 'Oct–Dec', 'Jan–Mar'][q - 1]})`,
    fyStart,
    q
  };
}

function populateAnalyticsSelectors() {
  const bookEntries = entries.filter(e => (e.book || 'Main') === activeBook);
  const monthsSet = new Set([selectedMonth, ...bookEntries.map(e => e.month).filter(Boolean)]);
  const sortedMonths = [...monthsSet].sort();

  // Quarters
  const quarterMap = new Map();
  sortedMonths.forEach(ym => {
    const info = getIndianQuarterInfo(ym);
    quarterMap.set(info.key, info.label);
  });
  const qSel = document.getElementById('quarterSelect');
  const prevQ = qSel.value;
  qSel.innerHTML = [...quarterMap.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([k, lbl]) => `<option value="${k}">${lbl}</option>`).join('');
  if ([...qSel.options].some(o => o.value === prevQ)) qSel.value = prevQ;

  // Financial Years
  const fySet = new Set(sortedMonths.map(getIndianFY));
  const fySel = document.getElementById('fySelect');
  const prevFY = fySel.value;
  fySel.innerHTML = [...fySet].sort((a, b) => b - a)
    .map(y => `<option value="${y}">FY ${y}-${String(y + 1).slice(2)} (Apr ${y} – Mar ${y + 1})</option>`).join('');
  if ([...fySel.options].some(o => o.value === prevFY)) fySel.value = prevFY;

  // Calendar Years
  const cySet = new Set(sortedMonths.map(ym => Number(ym.split('-')[0])));
  const cySel = document.getElementById('cySelect');
  const prevCY = cySel.value;
  cySel.innerHTML = [...cySet].sort((a, b) => b - a)
    .map(y => `<option value="${y}">Calendar Year ${y}</option>`).join('');
  if ([...cySel.options].some(o => o.value === prevCY)) cySel.value = prevCY;

  // Custom Date A to B defaults
  const startInp = document.getElementById('customStartDate');
  const endInp = document.getElementById('customEndDate');
  if (!startInp.value) startInp.value = `${sortedMonths[0]}-01`;
  if (!endInp.value) endInp.value = `${selectedMonth}-31`;
}

function setAnalyticsPeriod(period, btnEl) {
  analyticsPeriod = period;
  document.querySelectorAll('.preset-btn').forEach(b => b.classList.remove('active'));
  btnEl.classList.add('active');

  document.getElementById('ctrlQuarter').style.display = period === 'quarter' ? 'block' : 'none';
  document.getElementById('ctrlFY').style.display = period === 'fy' ? 'block' : 'none';
  document.getElementById('ctrlCY').style.display = period === 'cy' ? 'block' : 'none';
  document.getElementById('ctrlCustom').style.display = period === 'custom' ? 'flex' : 'none';

  renderAnalyticsCharts();
}

function setCatChartType(type) {
  catChartType = type;
  document.getElementById('catTypeExp').classList.toggle('active', type === 'expense');
  document.getElementById('catTypeInc').classList.toggle('active', type === 'income');
  document.getElementById('catTableTitle').textContent = type === 'expense' ? 'Top Categories by Spend' : 'Top Income Sources';
  renderAnalyticsCharts();
}

function getFilteredAnalyticsData() {
  const bookEntries = entries.filter(e => (e.book || 'Main') === activeBook);
  let filtered = [];
  let rangeLabel = '';

  if (analyticsPeriod === 'month') {
    filtered = bookEntries.filter(e => e.month === selectedMonth);
    rangeLabel = `Month: ${selectedMonth}`;
  } else if (analyticsPeriod === 'quarter') {
    const targetQ = document.getElementById('quarterSelect').value;
    filtered = bookEntries.filter(e => getIndianQuarterInfo(e.month).key === targetQ);
    rangeLabel = `Quarter: ${targetQ}`;
  } else if (analyticsPeriod === 'fy') {
    const targetFY = Number(document.getElementById('fySelect').value);
    filtered = bookEntries.filter(e => getIndianFY(e.month) === targetFY);
    rangeLabel = `FY ${targetFY}-${String(targetFY + 1).slice(2)}`;
  } else if (analyticsPeriod === 'cy') {
    const targetCY = Number(document.getElementById('cySelect').value);
    filtered = bookEntries.filter(e => Number(e.month.split('-')[0]) === targetCY);
    rangeLabel = `Year ${targetCY}`;
  } else if (analyticsPeriod === '2yr') {
    const [y, m] = selectedMonth.split('-').map(Number);
    const cutoffDate = new Date(y, m - 24, 1);
    const cutoffYm = `${cutoffDate.getFullYear()}-${String(cutoffDate.getMonth() + 1).padStart(2, '0')}`;
    filtered = bookEntries.filter(e => e.month >= cutoffYm && e.month <= selectedMonth);
    rangeLabel = `${cutoffYm} to ${selectedMonth}`;
  } else if (analyticsPeriod === 'custom') {
    const dA = document.getElementById('customStartDate').value || '0000-01-01';
    const dB = document.getElementById('customEndDate').value || '9999-12-31';
    filtered = bookEntries.filter(e => {
      const itemDate = e.date || `${e.month}-01`;
      return itemDate >= dA && itemDate <= dB;
    });
    rangeLabel = `${dA} → ${dB}`;
  }

  return { filtered, rangeLabel };
}

function renderAnalyticsCharts() {
  const { filtered, rangeLabel } = getFilteredAnalyticsData();
  document.getElementById('analyticsRangeBadge').textContent = `Showing: ${rangeLabel}`;

  const totalIncome = filtered.filter(i => i.type === 'income').reduce((s, i) => s + i.amount, 0);
  const totalExpense = filtered.filter(i => i.type === 'expense').reduce((s, i) => s + i.amount, 0);
  const netFlow = totalIncome - totalExpense;

  const uniqueMonths = new Set(filtered.map(i => i.month));
  const monthCount = Math.max(1, uniqueMonths.size);
  const avgMonthlySpend = totalExpense / monthCount;

  document.getElementById('anIncome').textContent = formatCurrency(totalIncome);
  document.getElementById('anExpense').textContent = formatCurrency(totalExpense);
  const netEl = document.getElementById('anNet');
  netEl.textContent = formatCurrency(netFlow);
  netEl.className = `kpi-val ${netFlow >= 0 ? 'text-primary' : 'text-danger'}`;
  document.getElementById('anAvgSpend').textContent = formatCurrency(avgMonthlySpend);

  ['chartTrend', 'chartCategories', 'chartCommitments', 'chartModes'].forEach(id => {
    if (chartInstances[id]) chartInstances[id].destroy();
  });

  // 1. Timeline Trend Chart
  const timelineMonths = [...uniqueMonths].sort();
  if (timelineMonths.length === 0) timelineMonths.push(selectedMonth);

  const incSeries = timelineMonths.map(m =>
    filtered.filter(i => i.month === m && i.type === 'income').reduce((s, i) => s + i.amount, 0)
  );
  const expSeries = timelineMonths.map(m =>
    filtered.filter(i => i.month === m && i.type === 'expense').reduce((s, i) => s + i.amount, 0)
  );
  const netSeries = timelineMonths.map((_, idx) => incSeries[idx] - expSeries[idx]);

  chartInstances['chartTrend'] = new Chart(document.getElementById('chartTrend').getContext('2d'), {
    type: 'bar',
    data: {
      labels: timelineMonths,
      datasets: [
        { label: 'Income', data: incSeries, backgroundColor: '#34d399', borderRadius: 6 },
        { label: 'Expenses & EMIs', data: expSeries, backgroundColor: '#f87171', borderRadius: 6 },
        {
          label: 'Net Savings',
          data: netSeries,
          type: 'line',
          borderColor: '#38bdf8',
          backgroundColor: '#38bdf8',
          tension: 0.3,
          borderWidth: 2.5,
          pointRadius: 4
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { labels: { color: '#e5e7eb' } },
        tooltip: { callbacks: { label: ctx => ` ${ctx.dataset.label}: ₹${Number(ctx.raw).toLocaleString('en-IN')}` } }
      },
      scales: {
        y: { grid: { color: '#1f2937' }, ticks: { color: '#9ca3af', callback: v => '₹' + (v / 1000) + 'k' } },
        x: { grid: { display: false }, ticks: { color: '#f3f4f6' } }
      }
    }
  });

  // 2. Category Breakdown Doughnut + Ranked Progress List
  const catMap = {};
  filtered.filter(i => i.type === catChartType).forEach(i => {
    catMap[i.category] = (catMap[i.category] || 0) + i.amount;
  });
  const sortedCats = Object.entries(catMap).sort((a, b) => b[1] - a[1]);
  const catLabels = sortedCats.map(c => c[0]);
  const catValues = sortedCats.map(c => c[1]);
  const catSum = catValues.reduce((s, v) => s + v, 0);

  document.getElementById('catTotalLabel').textContent = `Total: ${formatCurrency(catSum)}`;

  chartInstances['chartCategories'] = new Chart(document.getElementById('chartCategories').getContext('2d'), {
    type: 'doughnut',
    data: {
      labels: catLabels.length ? catLabels : ['No Data'],
      datasets: [{
        data: catValues.length ? catValues : [1],
        backgroundColor: catLabels.length ? catLabels.map((_, idx) => PALETTE[idx % PALETTE.length]) : ['#374151'],
        borderWidth: 2,
        borderColor: '#111827'
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: 'right', labels: { color: '#e5e7eb', font: { size: 11 } } },
        tooltip: {
          callbacks: {
            label: ctx => {
              if (!catLabels.length) return ' No entries in period';
              const pct = catSum > 0 ? ((ctx.raw / catSum) * 100).toFixed(1) : 0;
              return ` ${ctx.label}: ₹${Number(ctx.raw).toLocaleString('en-IN')} (${pct}%)`;
            }
          }
        }
      }
    }
  });

  const listEl = document.getElementById('categoryBreakdownList');
  if (sortedCats.length === 0) {
    listEl.innerHTML = `<div class="empty-state">No ${catChartType} entries in this timeframe.</div>`;
  } else {
    listEl.innerHTML = sortedCats.map(([name, val], idx) => {
      const pct = catSum > 0 ? ((val / catSum) * 100).toFixed(1) : 0;
      const color = PALETTE[idx % PALETTE.length];
      return `
        <div class="cat-progress-item">
          <div class="cat-progress-top">
            <span class="cat-progress-name"><span class="cat-dot" style="background:${color}"></span>${esc(name)}</span>
            <span><strong>${formatCurrency(val)}</strong> <small style="color:var(--text-muted)">(${pct}%)</small></span>
          </div>
          <div class="cat-progress-bar-bg">
            <div class="cat-progress-bar-fill" style="width:${pct}%; background:${color}"></div>
          </div>
        </div>
      `;
    }).join('');
  }

  // 3. Fixed ("Always") vs Discretionary Spend
  const alwaysTotal = filtered.filter(i => i.type === 'expense' && i.isAlways).reduce((s, i) => s + i.amount, 0);
  const flexTotal = Math.max(0, totalExpense - alwaysTotal);

  chartInstances['chartCommitments'] = new Chart(document.getElementById('chartCommitments').getContext('2d'), {
    type: 'pie',
    data: {
      labels: ['Fixed ("Always" EMIs/Bills)', 'Flexible / Discretionary'],
      datasets: [{
        data: (alwaysTotal + flexTotal) > 0 ? [alwaysTotal, flexTotal] : [1, 0],
        backgroundColor: ['#a855f7', '#38bdf8'],
        borderWidth: 2,
        borderColor: '#111827'
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: 'bottom', labels: { color: '#e5e7eb' } },
        tooltip: { callbacks: { label: ctx => ` ${ctx.label}: ₹${Number(ctx.raw).toLocaleString('en-IN')}` } }
      }
    }
  });

  // 4. Payment Mode Breakdown
  const modeMap = {};
  filtered.filter(i => i.type === 'expense').forEach(i => {
    const m = i.mode || 'Other';
    modeMap[m] = (modeMap[m] || 0) + i.amount;
  });
  const modeLabels = Object.keys(modeMap);
  const modeVals = Object.values(modeMap);

  chartInstances['chartModes'] = new Chart(document.getElementById('chartModes').getContext('2d'), {
    type: 'bar',
    data: {
      labels: modeLabels.length ? modeLabels : ['No Spend'],
      datasets: [{
        label: 'Outflow (₹)',
        data: modeVals.length ? modeVals : [0],
        backgroundColor: '#f59e0b',
        borderRadius: 6
      }]
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: ctx => ` ₹${Number(ctx.raw).toLocaleString('en-IN')}` } }
      },
      scales: {
        x: { grid: { color: '#1f2937' }, ticks: { color: '#9ca3af', callback: v => '₹' + (v / 1000) + 'k' } },
        y: { grid: { display: false }, ticks: { color: '#f3f4f6' } }
      }
    }
  });

  renderEmiPayoffTimeline();
}

function renderEmiPayoffTimeline() {
  const activeMonthItems = monthEntries().filter(i => i.type === 'expense' && i.endMonth);
  const container = document.getElementById('emiTimelineContainer');

  if (activeMonthItems.length === 0) {
    container.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">No EMIs or time-bound expenses with an End Month in ${selectedMonth}.</div>`;
    return;
  }

  let totalRemainingLiability = 0;
  container.innerHTML = activeMonthItems
    .sort((a, b) => a.endMonth.localeCompare(b.endMonth))
    .map(item => {
      const left = Math.max(0, calculateMonthsRemaining(item.endMonth, selectedMonth));
      const remLiability = item.amount * (left + 1);
      totalRemainingLiability += remLiability;
      return `
        <div class="emi-card">
          <div class="emi-card-top">
            <span class="emi-card-title">${esc(item.title)}</span>
            <span class="emi-card-amt">${formatCurrency(item.amount)}/mo</span>
          </div>
          <div class="emi-card-meta">
            <span>Ends: <strong>${item.endMonth}</strong> (${left} mo left)</span>
            <span>Est. Left: <strong>${formatCurrency(remLiability)}</strong></span>
          </div>
        </div>
      `;
    }).join('');

  document.getElementById('emiSummaryHint').textContent =
    `Total remaining payoff across ${activeMonthItems.length} EMI(s): ${formatCurrency(totalRemainingLiability)}`;
}

// ==========================================================
// MAIN RENDER LOOP
// ==========================================================
function render() {
  const monthData = monthEntries();

  // Show/hide persistent Remove Copied button
  const copiedCount = monthData.filter(i => i.copiedFrom).length;
  const undoCopyBtn = document.getElementById('btnUndoCopy');
  if (undoCopyBtn) {
    undoCopyBtn.style.display = copiedCount > 0 ? 'inline-flex' : 'none';
    undoCopyBtn.textContent = `✕ Remove Copied (${copiedCount})`;
  }

  const totalIncome = monthData.filter(i => i.type === 'income').reduce((s, i) => s + i.amount, 0);
  const totalExpense = monthData.filter(i => i.type === 'expense').reduce((s, i) => s + i.amount, 0);
  const remaining = totalIncome - totalExpense;

  const alwaysItems = monthData.filter(i => i.isAlways && i.type === 'expense');
  const alwaysSum = alwaysItems.reduce((s, i) => s + i.amount, 0);

  document.getElementById('dispIncome').textContent = formatCurrency(totalIncome);
  document.getElementById('dispExpense').textContent = formatCurrency(totalExpense);
  document.getElementById('dispAlways').textContent = `${alwaysItems.length} items (${formatCurrency(alwaysSum)})`;

  const savingsPct = totalIncome > 0 ? Math.round((remaining / totalIncome) * 100) : 0;
  document.getElementById('dispSavingsRate').textContent = totalIncome > 0 ? `${savingsPct}% of income saved` : 'Add income to see savings %';

  const alwaysPct = totalIncome > 0 ? Math.round((alwaysSum / totalIncome) * 100) : 0;
  document.getElementById('dispAlwaysShare').textContent = totalIncome > 0 ? `${alwaysPct}% of monthly income` : 'Fixed monthly load';

  const remElem = document.getElementById('dispRemaining');
  remElem.textContent = formatCurrency(remaining);
  remElem.className = remaining < 0 ? 'value negative' : 'value positive';

  const visibleEntries = getVisibleEntries();
  const tbody = document.getElementById('transactionBody');
  const emptyNotice = document.getElementById('emptyNotice');
  tbody.innerHTML = '';

  if (visibleEntries.length === 0) {
    emptyNotice.style.display = 'block';
  } else {
    emptyNotice.style.display = 'none';
    visibleEntries.forEach(item => {
      const tr = document.createElement('tr');
      const isChecked = selectedEntryIds.has(item.id);
      if (isChecked) tr.classList.add('row-selected');

      let badgeClass = 'regular';
      if (item.type === 'income') badgeClass = 'income';
      else if (/loan|emi|credit card/i.test(item.category)) badgeClass = 'emi';

      const amountClass = item.type === 'income' ? 'amount-income' : 'amount-expense';
      const sign = item.type === 'income' ? '+ ' : '- ';
      const alwaysTagHtml = item.isAlways ? `<span class="tag-always">Always</span>` : '';

      let durationDisplay = '<span style="color:var(--text-muted); font-size:0.8rem;">Ongoing</span>';
      if (item.endMonth) {
        const diff = calculateMonthsRemaining(item.endMonth, selectedMonth);
        if (diff > 0) {
          durationDisplay = `<div class="end-date-tag"><span>${diff} month${diff > 1 ? 's' : ''} left</span><small>Ends ${item.endMonth}</small></div>`;
        } else if (diff === 0) {
          durationDisplay = `<div class="end-date-tag"><span style="color:var(--danger);">Final Month</span><small>Ends ${item.endMonth}</small></div>`;
        } else {
          durationDisplay = `<div class="end-date-tag"><span style="color:var(--text-muted);">Completed (${item.endMonth})</span></div>`;
        }
      }

      tr.innerHTML = `
        <td class="col-check">
          <input type="checkbox" ${isChecked ? 'checked' : ''} onchange="toggleEntrySelection(${item.id}, this.checked)" />
        </td>
        <td class="date-cell">${esc(fmtDate(item.date))}</td>
        <td>
          <strong>${esc(item.title)}</strong>${alwaysTagHtml}
          ${item.remarks ? `<small class="remark">${esc(item.remarks)}</small>` : ''}
        </td>
                <td class="col-actions" style="text-align: right;">
          <div class="actions-cell">
            <button class="btn-action btn-edit" onclick="startEdit(${item.id})">Edit</button>
            <button class="btn-action btn-delete" onclick="deleteEntry(${item.id})">Delete</button>
          </div>
        </td>
        <td>
          <span class="badge ${badgeClass}">${esc(item.category)}</span>
          <small class="remark">${esc(item.mode || '')}</small>
        </td>
        <td>${durationDisplay}</td>
        <td class="${amountClass}">${sign}${formatCurrency(item.amount)}</td>
        <td style="text-align: right;">
          <div class="actions-cell">
            <button class="btn-action btn-edit" onclick="startEdit(${item.id})">Edit</button>
            <button class="btn-action btn-delete" onclick="deleteEntry(${item.id})">Delete</button>
          </div>
        </td>
        
      `;
      tbody.appendChild(tr);
    });
  }

  updateBulkActionUI(visibleEntries);

  if (document.getElementById('viewAnalyticsContainer').style.display !== 'none') {
    populateAnalyticsSelectors();
    renderAnalyticsCharts();
  }
}

window.addEventListener('load', () => {
  renderBooks();
  renderCategories();
  setDefaultDate();
  refreshSheetDisplay();
  updateUndoRedoButtons();
  render();

  if (monthEntries().length === 0 && sheetUrl && !localStorage.getItem(`cleared_${getSyncTabName()}`)) {
    pullDataFromGoogleSheet(false);
  }
});
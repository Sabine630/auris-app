// ── 聊天室訊息視窗（P144）────────────────────────────────────────────────────
// 記憶體裡仍是完整訊息陣列（AI 上下文、總結、匯出、搜尋都照舊），畫面只畫其中一段。
// 視窗＝{ start, end }；end 為 null 代表「跟著最尾端」，新訊息會直接出現。

export const WINDOW_SIZE = 100; // 進房時畫最近幾則
export const PAGE_SIZE = 50;    // 往上／往下每次多畫幾則
export const WINDOW_MAX = 300;  // 畫面上最多幾則，超過就收掉另一端

export function tailWindow(total) {
  return { start: Math.max(0, total - WINDOW_SIZE), end: null };
}

// 換算成實際的 [start, end)；陣列變短（刪除、清空）時自動收斂。
export function windowBounds(win, total) {
  const end = win.end == null ? total : Math.min(win.end, total);
  let start = Math.max(0, win.start);
  if (start >= end) start = Math.max(0, end - WINDOW_SIZE);
  return { start, end };
}

const make = (start, end, total) => ({ start, end: end >= total ? null : end });

export function olderWindow(win, total) {
  const b = windowBounds(win, total);
  const start = Math.max(0, b.start - PAGE_SIZE);
  return make(start, Math.min(b.end, start + WINDOW_MAX), total);
}

export function newerWindow(win, total) {
  const b = windowBounds(win, total);
  const end = Math.min(total, b.end + PAGE_SIZE);
  return make(Math.max(b.start, end - WINDOW_MAX), end, total);
}

// 跳到第 index 則：前後各留一段看得到上下文
export function windowAround(index, total) {
  const start = Math.max(0, index - PAGE_SIZE);
  if (start + WINDOW_SIZE >= total) return tailWindow(total);
  return { start, end: start + WINDOW_SIZE };
}

// 訊息陣列整批換掉（背景訊息重撈、匯入）後，盡量停在原本那一段
export function rebaseWindow(win, oldList, newList) {
  const total = newList.length;
  if (!oldList.length) return make(0, Math.min(total, WINDOW_SIZE), total);
  const b = windowBounds(win, oldList.length);
  const anchorId = oldList[b.start]?.id;
  const start = newList.findIndex(m => m.id === anchorId);
  if (start < 0) return tailWindow(total);
  if (win.end == null && total - start <= WINDOW_MAX) return { start, end: null };
  return make(start, Math.min(total, start + Math.min(WINDOW_MAX, b.end - b.start)), total);
}

// ── 每一列要顯示什麼：一律用完整陣列判斷，視窗邊界上的分組與日期才不會變 ──

export function isContinuation(list, i) {
  if (i === 0) return false;
  const m = list[i];
  const prev = list[i - 1];
  if (!m || !prev) return false;
  if (m.type === 'hv' || prev.type === 'hv') return false;
  if (m.type === 'touch' || prev.type === 'touch') return false; // 動作行是置中系統行，不參與連續分組
  return prev.role === m.role && (m.createdAt - prev.createdAt) < 120000;
}

export function needsDateSep(list, i) {
  const m = list[i];
  if (!m?.createdAt || m.type === 'hv') return false;
  if (i === 0) return true;
  const prev = list[i - 1];
  if (!prev?.createdAt) return false;
  return new Date(m.createdAt).toDateString() !== new Date(prev.createdAt).toDateString();
}

// 已讀顯示（P96）：只標「最後一則使用者文字訊息」（LINE 式）。
// 條件：有 readAt（busy/正常流程標記）或其後已有 assistant 訊息（舊資料免遷移）。
export function readMarkIndex(list) {
  let replied = false;
  for (let i = list.length - 1; i >= 0; i--) {
    const x = list[i];
    if (x.role === 'user' && x.type !== 'touch') return (x.readAt || replied) ? i : -1;
    if (x.role === 'assistant') replied = true;
  }
  return -1;
}

export function buildRows(list, win) {
  const { start, end } = windowBounds(win, list.length);
  const readAt = readMarkIndex(list);
  const rows = [];
  for (let i = start; i < end; i++) {
    rows.push({
      m: list[i],
      cont: isContinuation(list, i),
      last: i === list.length - 1 || !isContinuation(list, i + 1),
      sep: needsDateSep(list, i),
      read: i === readAt,
    });
  }
  return rows;
}

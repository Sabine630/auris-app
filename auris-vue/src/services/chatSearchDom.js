// P140：搜尋命中處的標示與定位（瀏覽器端）。
// 用 CSS Custom Highlight API 標關鍵字：不改 DOM、不經 innerHTML，沒有注入面；
// 關閉搜尋時清掉 highlight 就完全還原。不支援的瀏覽器只是不標色，仍會捲到該則。
import { findOffsets } from './chatSearch.js';

const HL_NAME = 'chat-search-hit';

export function highlightSupported() {
  return typeof CSS !== 'undefined' && !!CSS.highlights && typeof Highlight !== 'undefined';
}

export function clearHighlight() {
  if (highlightSupported()) CSS.highlights.delete(HL_NAME);
}

// 在泡泡「畫面上的文字」中找第 nth 個命中並回傳 Range（formatContent 會改標記，所以不能用原始字串的位置）。
export function rangeForQuery(el, query, nth = 0) {
  if (!el || !query) return null;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const nodes = [];
  let full = '';
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    nodes.push({ node: n, start: full.length });
    full += n.nodeValue;
  }
  const hit = findOffsets(full, query, nth);
  if (!hit) return null;
  const locate = (pos, isEnd) => {
    for (let i = nodes.length - 1; i >= 0; i--) {
      const { node, start } = nodes[i];
      if (pos > start || (!isEnd && pos === start)) {
        const off = Math.min(pos - start, node.nodeValue.length);
        if (isEnd || off < node.nodeValue.length || i === nodes.length - 1) return [node, off];
      }
    }
    return null;
  };
  const a = locate(hit.start, false);
  const b = locate(hit.end, true);
  if (!a || !b) return null;
  const range = document.createRange();
  try { range.setStart(a[0], a[1]); range.setEnd(b[0], b[1]); } catch { return null; }
  return range;
}

export function applyHighlight(range) {
  clearHighlight();
  if (!range || !highlightSupported()) return;
  CSS.highlights.set(HL_NAME, new Highlight(range));
}

// 直接定位（不做長距離 smooth 捲動）：把 target 的中心放到捲動容器中央。
export function centerInScroller(scroller, target) {
  const sr = scroller.getBoundingClientRect();
  const tr = target.getBoundingClientRect();
  const top = scroller.scrollTop + (tr.top - sr.top) - (sr.height / 2) + (tr.height / 2);
  scroller.scrollTo({ top: Math.max(0, top), behavior: 'auto' });
}

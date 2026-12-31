import { describe, expect, it } from 'vitest';
import {
  tailWindow, windowBounds, olderWindow, newerWindow, windowAround, rebaseWindow,
  buildRows, readMarkIndex, needsDateSep, isContinuation, WINDOW_SIZE, WINDOW_MAX, PAGE_SIZE,
} from '../chatWindow.js';

const list = (n, extra = () => ({})) => Array.from({ length: n }, (_, i) => ({
  id: 'm' + i, role: i % 2 ? 'assistant' : 'user', content: 'x', createdAt: 1e12 + i * 200000, ...extra(i),
}));
const ids = (l, w) => { const { start, end } = windowBounds(w, l.length); return l.slice(start, end).map(m => m.id); };

describe('視窗範圍', () => {
  it('進房畫最後一段；訊息少就全畫', () => {
    expect(windowBounds(tailWindow(10000), 10000)).toEqual({ start: 10000 - WINDOW_SIZE, end: 10000 });
    expect(windowBounds(tailWindow(3), 3)).toEqual({ start: 0, end: 3 });
    expect(windowBounds(tailWindow(0), 0)).toEqual({ start: 0, end: 0 });
  });

  it('跟著尾端時新訊息直接進視窗；停在舊訊息時不進', () => {
    expect(windowBounds(tailWindow(500), 501).end).toBe(501);
    expect(windowBounds(windowAround(10, 500), 501).end).toBe(WINDOW_SIZE);
  });

  it('一路往上到最舊再往下回來：每則都經過、相鄰視窗重疊、不超過上限', () => {
    const n = 2137;
    const seen = new Set();
    const walk = (w, next, stop) => {
      for (let guard = 0; guard < 200; guard++) {
        const b = windowBounds(w, n);
        expect(b.end - b.start).toBeLessThanOrEqual(WINDOW_MAX);
        for (let i = b.start; i < b.end; i++) seen.add(i);
        if (stop(b)) return w;
        const nw = next(w, n);
        const c = windowBounds(nw, n);
        expect(c.start < b.end && c.end > b.start).toBe(true);
        w = nw;
      }
      throw new Error('沒有走到底');
    };
    const top = walk(tailWindow(n), olderWindow, b => b.start === 0);
    expect(seen.size).toBe(n);
    expect(olderWindow(top, n)).toEqual(top); // 到最舊後不再變
    seen.clear();
    const bottom = walk(top, newerWindow, b => b.end === n);
    expect(bottom.end).toBeNull();
    expect(seen.size).toBe(n);
  });

  it('跳轉：目標前後都有上下文；接近尾端就直接跟著尾端', () => {
    expect(windowAround(5000, 10000)).toEqual({ start: 5000 - PAGE_SIZE, end: 5000 - PAGE_SIZE + WINDOW_SIZE });
    expect(windowAround(0, 10000)).toEqual({ start: 0, end: WINDOW_SIZE });
    expect(windowAround(9999, 10000)).toEqual(tailWindow(10000));
  });

  it('尾段被刪掉（重新生成、編輯重傳）後仍有內容', () => {
    expect(windowBounds({ start: 450, end: null }, 400)).toEqual({ start: 300, end: 400 });
    expect(windowBounds({ start: 0, end: 500 }, 400)).toEqual({ start: 0, end: 400 });
  });

  it('整批重撈／匯入後停在同一段', () => {
    const before = list(1000);
    const after = [{ id: 'older', createdAt: 1 }, ...before, { id: 'newer', createdAt: 2e12 }];
    const mid = windowAround(500, before.length);
    expect(ids(after, rebaseWindow(mid, before, after))).toEqual(ids(before, mid));
    const tail = rebaseWindow(tailWindow(1000), before, after);
    expect(tail.end).toBeNull();
    expect(ids(after, tail).at(-1)).toBe('newer');
    expect(ids(after, rebaseWindow(tailWindow(0), [], after))[0]).toBe('older');
  });
});

describe('每一列的顯示判斷用完整陣列', () => {
  it('視窗邊界上的分組、日期分隔與完整畫出時相同', () => {
    const l = list(600, i => ({ role: Math.floor(i / 3) % 2 ? 'assistant' : 'user', createdAt: 1e12 + Math.floor(i / 3) * 3600000 * 5 + i }));
    const full = buildRows(l, { start: 0, end: null });
    for (const start of [1, 2, 99, 301]) {
      const part = buildRows(l, { start, end: start + 100 });
      expect(part).toEqual(full.slice(start, start + 100));
    }
    expect(full[1].cont).toBe(true);
    expect(isContinuation(l, 3)).toBe(false);
    expect(needsDateSep(l, 0)).toBe(true);
  });

  it('已讀只標最後一則使用者文字訊息', () => {
    const u = (extra) => ({ role: 'user', ...extra });
    const a = { role: 'assistant' };
    expect(readMarkIndex([u(), a, u(), a])).toBe(2);
    expect(readMarkIndex([u(), a, u()])).toBe(-1);
    expect(readMarkIndex([u({ readAt: 1 })])).toBe(0);
    expect(readMarkIndex([u(), u({ type: 'touch' }), a])).toBe(0);
    expect(readMarkIndex([a])).toBe(-1);
  });
});

// P140：聊天室搜尋——比對、摘要、組字防抖、超長訊息。
import { describe, expect, it, vi } from 'vitest';
import {
  createSearchScheduler, findOffsets, searchEnterAction, foldQuery, foldText, foldWithMap, isSearchable, makeSnippet, searchMessages,
} from '../chatSearch.js';

describe('寬鬆比對', () => {
  it('全形半形、大小寫、連續空白視為相同', () => {
    expect(foldText('ＡＢＣ１２３')).toBe('abc123');
    expect(foldText('Hello   World\n\nOK')).toBe('hello world ok');
    expect(foldQuery('  ＬＯＶＥ  ')).toBe('love');
  });

  it('搜「love」找得到全形「ＬＯＶＥ」與大小寫不同的訊息', () => {
    const msgs = [
      { id: 'a', role: 'user', content: 'I ＬＯＶＥ you', createdAt: 1 },
      { id: 'b', role: 'assistant', content: 'Love is here', createdAt: 2 },
      { id: 'c', role: 'user', content: '沒有', createdAt: 3 },
    ];
    expect(searchMessages(msgs, 'love').map(r => r.id)).toEqual(['b', 'a']); // 新到舊
  });

  it('查詢中的空白與內容的換行視為相同', () => {
    const msgs = [{ id: 'a', role: 'user', content: '今天\n天氣  很好', createdAt: 1 }];
    expect(searchMessages(msgs, '今天 天氣 很好')).toHaveLength(1);
  });

  it('空查詢回空陣列；心聲與輕觸動作行不列入', () => {
    const msgs = [
      { id: 'a', role: 'user', content: '嗨', createdAt: 1 },
      { id: 'b', type: 'hv', role: 'assistant', content: '嗨嗨', createdAt: 2 },
      { id: 'c', type: 'touch', role: 'user', content: '嗨（摸頭）', createdAt: 3 },
    ];
    expect(searchMessages(msgs, '')).toEqual([]);
    expect(searchMessages(msgs, '嗨').map(r => r.id)).toEqual(['a']);
    expect(isSearchable(msgs[1])).toBe(false);
  });

  it('快取：內容改了就重新比對', () => {
    const cache = new Map();
    const m = { id: 'a', role: 'user', content: '蘋果', createdAt: 1 };
    expect(searchMessages([m], '蘋果', cache)).toHaveLength(1);
    m.content = '香蕉';
    expect(searchMessages([m], '蘋果', cache)).toHaveLength(0);
  });
});

describe('位置與摘要', () => {
  it('對照表把折疊後位置換回原文位置（全形字不影響偏移）', () => {
    const r = findOffsets('ＡＢ 蘋果派 ＣＤ', '蘋果');
    expect('ＡＢ 蘋果派 ＣＤ'.slice(r.start, r.end)).toBe('蘋果');
    expect(foldWithMap('a  b').folded).toBe('a b');
  });

  it('第 n 個命中', () => {
    const t = '好 好 好';
    expect(findOffsets(t, '好', 2).start).toBe(4);
    expect(findOffsets(t, '好', 3)).toBeNull();
  });

  it('摘要：前後各取一小段並以刪節號標示被截斷處', () => {
    const content = '前面很長很長很長很長很長很長很長很長的字，這裡有蘋果派，後面也很長很長很長很長很長很長很長很長的字';
    const s = makeSnippet(content, '蘋果派', 6);
    expect(s.hit).toBe('蘋果派');
    expect(s.pre.startsWith('…')).toBe(true);
    expect(s.post.endsWith('…')).toBe(true);
    expect(s.pre.length).toBeLessThanOrEqual(7);
  });

  it('摘要不經 HTML：標籤字元原樣留在文字裡', () => {
    const s = makeSnippet('<img src=x onerror=alert(1)> 蘋果', '蘋果', 60);
    expect(s.pre + s.hit + s.post).toContain('<img');
    expect(s.hit).toBe('蘋果');
  });
});

describe('超長訊息', () => {
  const common = '我們今天的事情真的很多，謝謝你。';
  const long = common.repeat(300) + '獨一無二';
  const msgs = [
    { id: 'long-old', role: 'user', content: long, createdAt: 1 },
    { id: 'short', role: 'assistant', content: '晚安，明天見', createdAt: 2 },
    { id: 'long-new', role: 'user', content: common.repeat(300), createdAt: 3 },
  ];

  it('常用詞在超長訊息命中，但清單同時列出所有命中，不會只剩最新一則', () => {
    const r = searchMessages(msgs, '我們');
    expect(r.map(x => x.id)).toEqual(['long-new', 'long-old']);
    expect(r[0].count).toBeGreaterThan(100);
  });

  it('只在超長訊息尾端出現的詞，摘要取到那一段而不是開頭', () => {
    const [hit] = searchMessages(msgs, '獨一無二');
    expect(hit.id).toBe('long-old');
    const s = makeSnippet(long, '獨一無二');
    expect(s.hit).toBe('獨一無二');
    expect(s.pre.length).toBeLessThan(25);
  });

  it('6000 則訊息的比對在合理時間內完成', () => {
    const many = Array.from({ length: 6000 }, (_, i) => ({ id: 'm' + i, role: 'user', content: `第${i}則的內容 蘋果`, createdAt: i }));
    const t = performance.now();
    const r = searchMessages(many, '蘋果');
    expect(r).toHaveLength(6000);
    expect(performance.now() - t).toBeLessThan(1500);
  });
});

describe('組字與防抖', () => {
  function setup() {
    vi.useFakeTimers();
    const run = vi.fn();
    const s = createSearchScheduler(run, 200);
    return { run, s };
  }

  it('打完停 200ms 才搜，連續輸入只搜最後一次', () => {
    const { run, s } = setup();
    s.input('蘋'); vi.advanceTimersByTime(100);
    s.input('蘋果'); vi.advanceTimersByTime(100);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith('蘋果', { composing: false });
    vi.useRealTimers();
  });

  it('組字中不搜；組字結束後用最終文字搜', () => {
    const { run, s } = setup();
    s.input('晚安');
    vi.advanceTimersByTime(250);
    expect(run).toHaveBeenLastCalledWith('晚安', { composing: false });
    s.compositionStart();
    s.input('晚安ㄎ', true);
    s.input('晚安咖', true);
    vi.advanceTimersByTime(499);
    expect(run).toHaveBeenCalledTimes(1); // 組字中 500ms 內不搜、也不用舊字搜
    s.compositionEnd('晚安咖啡');
    vi.advanceTimersByTime(200);
    expect(run).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenLastCalledWith('晚安咖啡', { composing: false });
    vi.useRealTimers();
  });

  it('組字開始時取消尚未觸發的搜尋；cancel 後不再觸發', () => {
    const { run, s } = setup();
    s.input('abc'); s.compositionStart();
    vi.advanceTimersByTime(500);
    expect(run).not.toHaveBeenCalled();
    s.compositionEnd('abc好'); s.cancel();
    vi.advanceTimersByTime(500);
    expect(run).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});

describe('Enter／搜尋鍵（使用者回報：剛送出「沒事」立刻搜，卻跳到舊訊息）', () => {
  it('一般 Enter／搜尋鍵 → 只收鍵盤（dismiss），不是「跳到上一則」', () => {
    expect(searchEnterAction({ key: 'Enter', isComposing: false, keyCode: 13 })).toBe('dismiss');
  });

  it('輸入法確認選字的 Enter（isComposing 或 keyCode 229）完全不處理', () => {
    expect(searchEnterAction({ key: 'Enter', isComposing: true, keyCode: 13 })).toBe('ignore');
    expect(searchEnterAction({ key: 'Enter', isComposing: false, keyCode: 229 })).toBe('ignore');
    expect(searchEnterAction({ key: 'Process', isComposing: true, keyCode: 229 })).toBe('ignore');
  });

  it('其他按鍵忽略', () => {
    expect(searchEnterAction({ key: 'a' })).toBe('ignore');
    expect(searchEnterAction(null)).toBe('ignore');
  });

  it('commit：Enter／失焦時不等防抖立刻搜，防抖計時被取消', () => {
    vi.useFakeTimers();
    const run = vi.fn();
    const s = createSearchScheduler(run, 200);
    s.input('沒事');
    s.commit('沒事');
    expect(run).toHaveBeenCalledWith('沒事', { composing: false });
    vi.advanceTimersByTime(500);
    expect(run).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});

describe('組字卡住（Android 鍵盤不送 compositionend）', () => {
  const setup = () => { vi.useFakeTimers(); const run = vi.fn(() => true); return { run, s: createSearchScheduler(run, 200) }; };

  it('組字中停住 500ms → 用當下文字搜一次（不是舊字）', () => {
    const { run, s } = setup();
    s.input('晚安'); vi.advanceTimersByTime(200);
    s.compositionStart();
    s.input('咖啡', true); // 此時輸入框文字已是新字
    vi.advanceTimersByTime(499);
    expect(run).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenLastCalledWith('咖啡', { composing: true });
    vi.useRealTimers();
  });

  it('組字中持續輸入會重新計時（打字中不搜）', () => {
    const { run, s } = setup();
    s.compositionStart();
    s.input('a', true); vi.advanceTimersByTime(400);
    s.input('ab', true); vi.advanceTimersByTime(400);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(run).toHaveBeenCalledWith('ab', { composing: true });
    vi.useRealTimers();
  });

  it('沒有 compositionend 直接失焦 → commit 立刻用當下文字搜', () => {
    const { run, s } = setup();
    s.compositionStart(); s.input('蘋果派', true);
    s.commit('蘋果派');
    expect(run).toHaveBeenCalledWith('蘋果派', { composing: false });
    expect(s.composing).toBe(false);
    vi.advanceTimersByTime(2000);
    expect(run).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('compositionend 遲到：同樣文字不重複搜，只讓呼叫端收尾（不重設已點開的那一筆）', () => {
    const { run, s } = setup();
    s.compositionStart(); s.input('蘋果', true);
    vi.advanceTimersByTime(500); // 組字中停住 → 已搜
    expect(run).toHaveBeenCalledTimes(1);
    s.compositionEnd('蘋果'); vi.advanceTimersByTime(200);
    expect(run).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenLastCalledWith('蘋果', { composing: false, skipped: true });
    vi.useRealTimers();
  });

  it('compositionend 遲到且文字已變：用新字搜，不會被先前的舊字蓋掉', () => {
    const { run, s } = setup();
    s.compositionStart(); s.input('蘋', true);
    vi.advanceTimersByTime(500);
    s.input('蘋果', true);
    s.compositionEnd('蘋果'); vi.advanceTimersByTime(200);
    expect(run.mock.calls.map(c => c[0])).toEqual(['蘋', '蘋果']);
    vi.useRealTimers();
  });

  it('組字中搜不到（run 回 false）不記為已搜；之後正式搜仍會執行', () => {
    vi.useFakeTimers();
    const run = vi.fn((v, info) => (info.composing ? false : true));
    const s = createSearchScheduler(run, 200);
    s.compositionStart(); s.input('ㄎㄚ', true);
    vi.advanceTimersByTime(500);
    expect(run).toHaveBeenLastCalledWith('ㄎㄚ', { composing: true });
    s.commit('ㄎㄚ');
    expect(run).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenLastCalledWith('ㄎㄚ', { composing: false });
    vi.useRealTimers();
  });

  it('輸入事件明說已不在組字（isComposing=false）→ 以事件為準，走一般防抖', () => {
    const { run, s } = setup();
    s.compositionStart(); // compositionend 沒來
    s.input('abc', false);
    vi.advanceTimersByTime(200);
    expect(run).toHaveBeenCalledWith('abc', { composing: false });
    vi.useRealTimers();
  });
});

describe('最新的訊息一定排第一筆', () => {
  it('剛送出的「沒事」排在舊的「沒事」之前', () => {
    const msgs = [
      { id: 'old1', role: 'user', content: '沒事啦', createdAt: 100 },
      { id: 'old2', role: 'assistant', content: '真的沒事嗎', createdAt: 200 },
      { id: 'other', role: 'user', content: '晚安', createdAt: 300 },
      { id: 'new', role: 'user', content: '沒事', createdAt: 400 },
    ];
    expect(searchMessages(msgs, '沒事').map(r => r.id)).toEqual(['new', 'old2', 'old1']);
  });
});

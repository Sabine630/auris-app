import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  settings: {}, chars: [], diaries: [], moments: [], calls: [], diary: 'ok', post: 'ok', toasts: [],
}));

vi.mock('../db.js', () => ({
  dbAll: async () => state.chars,
  dbIdx: async (store, _i, id) => state.moments.filter(p => p.charId === id),
  getSetting: async (k) => (k in state.settings ? structuredClone(state.settings[k]) : null),
  setSetting: async (k, v) => { state.settings[k] = structuredClone(v); },
}));

vi.mock('../contentEngine.js', () => {
  const make = (kind) => async (charId) => {
    state.calls.push(`${kind}:${charId}`);
    const mode = state[kind];
    if (mode === 'error') throw new Error('boom');
    if (mode === 'empty') return null;
    if (kind === 'diary') state.diaries.push({ charId, date: yesterday() });
    else state.moments.push({ charId, createdAt: Date.now() });
    return { entry: {} };
  };
  const yesterday = () => {
    const d = new Date(); d.setDate(d.getDate() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  return {
    generateDiary: make('diary'),
    generatePost: make('post'),
    resolveDiaryTarget: async (charId) => ({
      dateKey: yesterday(),
      blocked: state.diaries.some(d => d.charId === charId && d.date === yesterday()),
    }),
  };
});

import { runDailyAutoGen, RETRY_GAP_MS } from '../dailyAutoGen.js';

const later = (ms) => vi.setSystemTime(Date.now() + ms);
const COLD = RETRY_GAP_MS.cold + 1000;
const calls = (kind) => state.calls.filter(c => c.startsWith(kind)).length;
const run = (trigger = 'cold') => runDailyAutoGen({ trigger });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 30, 10, 0));
  Object.assign(state, {
    settings: { api_key: 'k' },
    chars: [{ id: 'c1', autoDiary: true, autoPost: true }],
    diaries: [], moments: [], calls: [], diary: 'ok', post: 'ok', toasts: [],
  });
  globalThis.window = { toast_: (m) => state.toasts.push(m) };
});
afterEach(() => { vi.useRealTimers(); delete globalThis.window; });

describe('失敗重試', () => {
  it.each(['error', 'empty'])('日記 %s、貼文成功：之後補寫，貼文只發一次', async (mode) => {
    state.diary = mode;
    await run();
    expect(state.toasts).toEqual(['昨天的日記沒寫成']);
    state.diary = 'ok';
    later(COLD);
    await run();
    expect(state.diaries).toHaveLength(1);
    expect(calls('post')).toBe(1);
  });

  it('一天最多 3 次，提示只跳一次', async () => {
    state.diary = 'error';
    for (let i = 0; i < 6; i++) { await run(); later(COLD); }
    expect(calls('diary')).toBe(3);
    expect(calls('post')).toBe(1);
    expect(state.toasts).toHaveLength(1);
  });

  it('切回前景要隔 30 分鐘才再試', async () => {
    state.diary = 'error';
    await run();
    later(COLD);
    await run('resume');
    expect(calls('diary')).toBe(1);
    later(RETRY_GAP_MS.resume);
    await run('resume');
    expect(calls('diary')).toBe(2);
  });

  it('貼文失敗也只補貼文', async () => {
    state.post = 'error';
    await run();
    state.post = 'ok';
    later(COLD);
    await run();
    expect(calls('diary')).toBe(1);
    expect(state.moments).toHaveLength(1);
  });
});

describe('換日、鎖與跳過', () => {
  it('跨日只切回前景會執行新的一天', async () => {
    await run();
    later(24 * 3600 * 1000);
    await run('resume');
    expect(calls('diary')).toBe(2);
    expect(calls('post')).toBe(2);
  });

  it('冷啟動與切回前景同時發生只寫一次', async () => {
    await Promise.all([run('cold'), run('resume')]);
    expect(calls('diary')).toBe(1);
    expect(calls('post')).toBe(1);
  });

  it('昨天已有日記：跳過日記、貼文照發', async () => {
    state.diaries.push({ charId: 'c1', date: '2026-12-29' });
    await run();
    expect(calls('diary')).toBe(0);
    expect(calls('post')).toBe(1);
  });

  it('當天第一輪之後才打開開關，明天才開始', async () => {
    state.chars = [{ id: 'c1' }];
    await run();
    state.chars = [{ id: 'c1', autoPost: true }];
    later(COLD);
    await run();
    expect(calls('post')).toBe(0);
  });

  it('沒有金鑰不記次數', async () => {
    state.settings = {};
    await run();
    expect(state.settings).toEqual({});
  });
});

describe('銜接舊版與中斷', () => {
  it('更新當天舊旗標是今天：貼文不重發，缺的日記仍可補', async () => {
    state.settings.last_auto_gen_date = '2026-12-30';
    await run();
    expect(calls('post')).toBe(0);
    expect(calls('diary')).toBe(1);
  });

  it('舊旗標是昨天：照常執行', async () => {
    state.settings.last_auto_gen_date = '2026-12-29';
    await run();
    expect(calls('post')).toBe(1);
  });

  it('貼文已落庫但狀態停在 pending：不重發', async () => {
    const at = Date.now();
    state.moments.push({ charId: 'c1', createdAt: at + 5 });
    state.settings.auto_gen_state = {
      date: '2026-12-30', firstPassDone: false, chars: { c1: { post: { status: 'pending', tries: 1, lastTryAt: at } } },
    };
    later(COLD);
    await run();
    expect(calls('post')).toBe(0);
  });
});

describe('角色 id 是特殊鍵（匯入的備份可能帶來）', () => {
  it.each(['__proto__', 'constructor', 'toString'])('id=%s：不污染 Object.prototype、照常生成且狀態記得住', async (id) => {
    state.chars = [{ id, autoDiary: true, autoPost: true }];
    await run();
    expect(Object.prototype.diary).toBeUndefined();
    expect(Object.prototype.post).toBeUndefined();
    expect(({}).diary).toBeUndefined();
    expect(Object.hasOwn(state.settings.auto_gen_state.chars, id)).toBe(true);
    later(COLD);
    await run();
    expect(calls('diary')).toBe(1);
    expect(calls('post')).toBe(1);
  });

  it('P143 寫下的 auto_gen_state 照樣讀得到：已完成的不重做、失敗的會補', async () => {
    state.chars = [{ id: 'c1', autoDiary: true, autoPost: true }];
    state.settings.auto_gen_state = {
      date: '2026-12-30', firstPassDone: true, postsDone: false, notified: true,
      chars: { c1: { post: { status: 'done', tries: 1, lastTryAt: 1 }, diary: { status: 'failed', tries: 1, lastTryAt: 1 } } },
    };
    await run();
    expect(state.calls).toEqual(['diary:c1']);
    expect(state.settings.auto_gen_state.chars.c1.diary).toMatchObject({ status: 'done', tries: 2 });
  });
});

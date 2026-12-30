import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ stores: {}, reply: '', fail: false, config: null, gate: null }));
const OLD = { id: 'd1', charId: 'c1', date: '2026-12-29', content: '舊標題\n舊內文', mood: '🙂', createdAt: 5 };

vi.mock('../db.js', () => ({
  getSetting: async (k) => (k === 'api_key' ? 'k' : null),
  dbGet: async (s, id) => structuredClone((state.stores[s] || []).find(r => r.id === id) || null),
  dbIdx: async (s, i, v) => (state.stores[s] || []).filter(r => r[i] === v),
  dbPut: async (s, v) => { state.stores[s] = [...(state.stores[s] || []).filter(r => r.id !== v.id), v]; },
}));
vi.mock('../api.js', () => ({
  sendLLMRequest: async (_m, config) => {
    state.config = config;
    if (state.gate) await state.gate;
    if (state.fail) throw new Error('boom');
    return state.reply;
  },
}));
vi.mock('../chatEngine.js', () => ({
  timeAnchorLine: () => '',
  isRefusalReply: (t) => t.startsWith('抱歉，我無法'),
}));

import { rewriteDiary } from '../contentEngine.js';

const stored = () => state.stores.diary.find(d => d.id === 'd1');

beforeEach(() => {
  Object.assign(state, {
    reply: '新標題\n\n新內文\n\n😊', fail: false, gate: null, config: null,
    stores: {
      characters: [{ id: 'c1', name: '角色' }],
      messages: [{ id: 'm1', charId: 'c1', role: 'user', content: '晚上聊天', createdAt: new Date(2026, 11, 29, 21).getTime() }],
      diary: [{ ...OLD }],
    },
  });
});

describe('rewriteDiary', () => {
  it('成功才覆蓋，保留 id、日期與排序時間', async () => {
    const res = await rewriteDiary('d1');
    expect(res.status).toBe('ok');
    expect(stored()).toMatchObject({ date: OLD.date, createdAt: 5, mood: '😊' });
    expect(stored().content).toContain('新內文');
    expect(state.stores.diary).toHaveLength(1);
    expect(state.config.requireComplete).toBe(true);
  });

  it('失敗（含截斷）舊日記不變', async () => {
    state.fail = true;
    await expect(rewriteDiary('d1')).rejects.toThrow('boom');
    expect(stored()).toEqual(OLD);
  });

  it.each(['', '   \n ', '📔', '抱歉，我無法撰寫這段內容。'])('回覆 %j 舊日記不變', async (reply) => {
    state.reply = reply;
    expect((await rewriteDiary('d1')).status).toBe('empty');
    expect(stored()).toEqual(OLD);
  });

  it('中途離開不覆蓋', async () => {
    let left = false;
    let open;
    state.gate = new Promise(r => { open = r; });
    const p = rewriteDiary('d1', { shouldCommit: () => !left });
    left = true;
    open();
    expect((await p).status).toBe('cancelled');
    expect(stored()).toEqual(OLD);
  });

  it('那天沒有聊天紀錄：不呼叫 AI', async () => {
    state.stores.messages = [];
    expect((await rewriteDiary('d1')).status).toBe('no_chat');
    expect(state.config).toBeNull();
    expect(stored()).toEqual(OLD);
  });

  it('同一篇不可同時重寫兩次', async () => {
    const [a, b] = await Promise.all([rewriteDiary('d1'), rewriteDiary('d1')]);
    expect([a.status, b.status].sort()).toEqual(['busy', 'ok']);
  });
});

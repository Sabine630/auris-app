// P139：generateCapsuleLetter 回歸測試。
// 病灶：函式尾端用了沒解構的 `c`（c.lang／c.name），ReferenceError 被 catch 吞掉 → 永遠回 null。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ calls: [], reply: '', callError: null, errors: [] }));

vi.mock('../db.js', () => ({
  dbGet: vi.fn(async (store) => (store === 'characters'
    ? { id: 'c1', name: '璃月', lang: 'zh-tw', memory: 20, stories: [], examples: [], bonds: [], maxMsg: 2, minMsg: 1 }
    : undefined)),
  dbPut: vi.fn(async () => undefined),
  dbPutAll: vi.fn(async () => 0),
  dbIdx: vi.fn(async (store) => (store === 'messages'
    ? [{ id: 'm1', charId: 'c1', role: 'user', content: '今天好累', createdAt: 1784900000000 }]
    : [])),
  dbAll: vi.fn(async () => []),
  dbLatestByChar: vi.fn(async () => []),
  getSetting: vi.fn(async (key) => {
    if (key === 'api_key') return 'sk-demo-test';
    if (key === 'me_settings') return { name: '小晴' };
    if (key === 'capsules') return [];
    return null;
  }),
  setSetting: vi.fn(async () => undefined),
}));
vi.mock('../api.js', () => ({ sendLLMRequest: vi.fn() }));
vi.mock('../llm.js', () => ({
  resolveLLMConfig: vi.fn(async () => ({
    provider: 'openai', model: 'demo-model', base: 'https://example.test', apiKey: 'sk-demo-test',
  })),
  callLLM: vi.fn(async (request) => {
    state.calls.push(request);
    if (state.callError) throw state.callError;
    return { fullText: state.reply, truncated: false };
  }),
}));
vi.mock('../weather.js', () => ({ getWeatherCtx: vi.fn(async () => '') }));
vi.mock('../mood.js', () => ({
  getTodayMood: vi.fn(async () => null),
  moodContext: vi.fn(() => ''),
}));
vi.mock('../demoMode.js', () => ({ isDemo: () => false }));
vi.mock('../diag.js', () => ({
  logError: vi.fn((...args) => { state.errors.push(args); }),
}));

import { generateCapsuleLetter } from '../chatEngine.js';

const OPEN_AT = new Date('2027-03-28T00:00:00').getTime();

beforeEach(() => {
  state.calls = [];
  state.reply = '親愛的未來的你：\n希望你那天過得很好。';
  state.callError = null;
  state.errors = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('generateCapsuleLetter', () => {
  it('模型回傳正常文字時，回傳那封信', async () => {
    const letter = await generateCapsuleLetter('c1', OPEN_AT);
    expect(letter).toContain('希望你那天過得很好');
    expect(state.errors).toEqual([]);
  });

  it('maxTokens 留足思考型模型的額度（2000）', async () => {
    await generateCapsuleLetter('c1', OPEN_AT);
    expect(state.calls[0].maxTokens).toBe(2000);
  });

  it('LLM 丟錯時回 null，並寫進診斷（不含信的內容與金鑰）', async () => {
    state.callError = new Error('HTTP 503 overloaded sk-demo-test');
    const letter = await generateCapsuleLetter('c1', OPEN_AT);
    expect(letter).toBeNull();
    expect(state.errors).toHaveLength(1);
    const [src, , meta] = state.errors[0];
    expect(src).toBe('capsule');
    expect(meta).toEqual({ provider: 'openai', model: 'demo-model', phase: 'letter' });
  });

  it('回傳空白時回 null', async () => {
    state.reply = '   ';
    expect(await generateCapsuleLetter('c1', OPEN_AT)).toBeNull();
  });
});

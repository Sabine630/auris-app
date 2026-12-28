import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  settings: {},
  stores: {},
  request: null,
  reply: '她的拳頭比我的掌心還小一圈\n\n今天被打了一拳。那一瞬間我失去了控制，但那不是她的，是我的。\n\n🐹',
}));

vi.mock('../db.js', () => ({
  getSetting: async (key) => state.settings[key] ?? null,
  dbGet: async (store, id) => (state.stores[store] || []).find(row => row.id === id) || null,
  dbIdx: async (store, index, value) => (state.stores[store] || []).filter(row => row[index] === value),
  dbPut: async (store, value) => {
    const rows = state.stores[store] = state.stores[store] || [];
    const index = rows.findIndex(row => row.id === value.id);
    if (index >= 0) rows[index] = value;
    else rows.push(value);
  },
}));

vi.mock('../api.js', () => ({
  sendLLMRequest: async (messages, config) => {
    state.request = { messages, config };
    return state.reply;
  },
}));

vi.mock('../chatEngine.js', () => ({
  timeAnchorLine: () => '7/17（星期五）下午 17:56',
}));

import { diaryLanguageRule, extractPostTags, generateDiary, resolveDiaryTarget } from '../contentEngine.js';

beforeEach(() => {
  state.settings = {
    api_key: 'test-api-key',
    me_settings: { name: '小晴' },
  };
  state.stores = {
    characters: [{ id: 'c1', name: '何思年', persona: '克制、溫柔', lang: 'zh-tw' }],
    messages: [],
  };
  state.request = null;
});

describe('diaryLanguageRule', () => {
  it('繁體中文禁止無設定依據的中英夾雜，但保留必要例外', () => {
    const rule = diaryLanguageRule('zh-tw');
    expect(rule).toContain('全篇必須使用自然的繁體中文');
    expect(rule).toContain('角色設定明確要求多語混用');
    expect(rule).toContain('專有名詞');
    expect(rule).toContain('不得為了強調、文藝感、旁白感或內心戲自行插入英文');
  });

  it.each([
    ['zh-cn', '全篇必須使用自然的簡體中文'],
    ['ja', '全篇必須使用自然的日文'],
    ['ko', '全篇必須使用自然的韓文'],
    ['en', 'Write the entire diary in natural English'],
  ])('角色輸出語言 %s 有對應日記規則', (lang, expected) => {
    expect(diaryLanguageRule(lang)).toContain(expected);
  });

  it('舊角色缺少語言欄位時安全回退繁體中文', () => {
    expect(diaryLanguageRule()).toContain('繁體中文');
    expect(diaryLanguageRule('unknown')).toContain('繁體中文');
  });
});

describe('generateDiary 語言接線', () => {
  it('把角色語言的強制規則送進 system prompt', async () => {
    await generateDiary('c1');
    const systemPrompt = state.request.messages.find(message => message.role === 'system').content;

    expect(systemPrompt).toContain('【輸出語言】');
    expect(systemPrompt).toContain('全篇必須使用自然的繁體中文');
    expect(systemPrompt).toContain('不得為了強調、文藝感、旁白感或內心戲自行插入英文');
  });

  it('角色選日文時不再被日記寫死為繁體中文', async () => {
    state.stores.characters[0].lang = 'ja';
    await generateDiary('c1');
    const systemPrompt = state.request.messages.find(message => message.role === 'system').content;

    expect(systemPrompt).toContain('全篇必須使用自然的日文');
    expect(systemPrompt).not.toContain('用繁體中文寫今天的日記');
  });

  it('補充角色設定會進入 prompt，明確多語角色仍能走例外', async () => {
    state.stores.characters[0].extra = '習慣自然地中英夾雜。';
    await generateDiary('c1');
    const systemPrompt = state.request.messages.find(message => message.role === 'system').content;

    expect(systemPrompt).toContain('補充角色設定：習慣自然地中英夾雜。');
    expect(systemPrompt).toContain('只有角色設定明確要求多語混用');
  });
});

describe('generateDiary 寫「那一天」（P142）', () => {
  const NOW = new Date(2026, 6, 17, 9, 0);
  const m = (d, h, role, content, i = 0) => ({ id: `m${d}${h}${i}`, charId: 'c1', role, content, createdAt: new Date(2026, 6, d, h, i).getTime() });
  const sys = () => state.request.messages.find(x => x.role === 'system').content;

  it('自動：日期、星期、對話都是昨天，不含今天與更早的對話；存成昨天的日期', async () => {
    state.stores.messages = [m(15, 20, 'user', '前天的話'), m(16, 9, 'user', '昨天早上'), m(16, 22, 'assistant', '昨天晚上'), m(17, 8, 'user', '今天早上')];
    const r = await generateDiary('c1', { mode: 'auto', now: NOW });
    const p = sys();
    expect(p).toContain('2026年7月16日，星期四');
    expect(p).toContain('昨天和對方的對話內容');
    expect(p).toContain('小晴：昨天早上');
    expect(p).toContain('何思年：昨天晚上');
    expect(p).not.toContain('前天的話');
    expect(p).not.toContain('今天早上');
    expect(p).toContain('寫昨天的日記');
    expect(r.entry.date).toBe('2026-07-16');
    expect(state.stores.notifications[0].text).toBe('寫了昨天的日記');
  });

  it('手動：寫今天，整天的對話都看得到（不只最後幾則）', async () => {
    state.stores.messages = Array.from({ length: 30 }, (_, i) => m(17, 1 + (i % 20), i % 2 ? 'assistant' : 'user', `第${i}句`, i));
    const r = await generateDiary('c1', { mode: 'manual', now: NOW });
    const p = sys();
    expect(p).toContain('2026年7月17日，星期五');
    expect(p).toContain('第0句');
    expect(p).toContain('第29句');
    expect(r.entry.date).toBe('2026-07-17');
    expect(r.total).toBe(30); expect(r.picked).toBe(30);
    expect(state.stores.notifications[0].text).toBe('寫了今天的日記');
  });

  it('手動：今天沒聊、昨天有聊沒日記 → 寫昨天', async () => {
    state.stores.messages = [m(16, 22, 'user', '昨晚的事')];
    const t = await resolveDiaryTarget('c1', 'manual', NOW);
    expect(t).toMatchObject({ dateKey: '2026-07-16', switched: true });
    const r = await generateDiary('c1', { mode: 'manual', now: NOW });
    expect(r.entry.date).toBe('2026-07-16');
    expect(sys()).toContain('昨晚的事');
  });

  it('當天沒對話：不把舊對話當當天內容，prompt 明說沒聊、不可編造', async () => {
    state.stores.messages = [m(10, 22, 'user', '十天前的秘密')];
    await generateDiary('c1', { mode: 'manual', now: NOW });
    const p = sys();
    expect(p).not.toContain('十天前的秘密');
    expect(p).toContain('今天你和對方沒有聊天');
    expect(p).toContain('不可以編造對話');
  });

  it('自動去重：昨天已有日記 → resolveDiaryTarget 回 blocked', async () => {
    state.stores.diary = [{ id: 'd1', charId: 'c1', date: '2026-07-16' }];
    expect((await resolveDiaryTarget('c1', 'auto', NOW)).blocked).toBe(true);
    state.stores.diary = [{ id: 'd1', charId: 'c1', date: '2026-07-17' }];
    expect((await resolveDiaryTarget('c1', 'auto', NOW)).blocked).toBe(false);
  });

  it('超長對話：送出的字數有上限、頭尾都在', async () => {
    state.stores.messages = Array.from({ length: 500 }, (_, i) => m(17, 0, i % 2 ? 'assistant' : 'user', `#${String(i).padStart(3, '0')}` + '話'.repeat(150), i % 60));
    state.stores.messages.forEach((x, i) => { x.createdAt = new Date(2026, 6, 17, 0, 0).getTime() + i * 1000; });
    const r = await generateDiary('c1', { mode: 'manual', now: NOW });
    expect(r.chars).toBeLessThanOrEqual(6000);
    expect(r.picked).toBeLessThan(500);
    expect(sys()).toContain('#000');
    expect(sys()).toContain('#499');
    expect(sys()).toContain('均勻挑選');
  });
});

describe('extractPostTags（P128 ReDoS 修復）', () => {
  // 注意：\w 只含 ASCII——中文 hashtag 從舊版起就不會被抽出或刪除，此為既有行為
  it('抽出 hashtag 並移除結尾 tag 行（含其間空行）', () => {
    expect(extractPostTags('今天的天空很好看。\n#daily \n\n#rain')).toEqual({
      content: '今天的天空很好看。',
      tags: ['daily', 'rain'],
    });
  });

  it('內文中間的 tag 行會被抽 tag 但不刪內容；同一行多 tag 只抽行首那個、行保留（沿用舊行為）', () => {
    expect(extractPostTags('#head\n中間內容\n#tag1 #tag2')).toEqual({
      content: '#head\n中間內容\n#tag1 #tag2',
      tags: ['head', 'tag1'],
    });
  });

  it('沒有 tag／只有中文 hashtag 時內容原樣返回', () => {
    expect(extractPostTags('純內容，沒有標籤。')).toEqual({ content: '純內容，沒有標籤。', tags: [] });
    expect(extractPostTags('內容\n#日常')).toEqual({ content: '內容\n#日常', tags: [] });
  });

  it('惡意構造的長輸入必須在毫秒級完成（舊 regex 在此輸入上會歧義性回溯卡死）', () => {
    const evil = '內文\n' + '#a'.padEnd(3, 'a') + ' \n'.repeat(2) + '#b \n' + ' '.repeat(50000) + '#c' + '!'.repeat(10);
    const start = performance.now();
    extractPostTags(evil);
    expect(performance.now() - start).toBeLessThan(200);
  });
});

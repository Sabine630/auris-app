// P142：日記讀「那一天」的整段對話——純函式測試
import { describe, expect, it } from 'vitest';
import {
  chooseDiaryTarget, clipText, formatDayChat, messagesOfDay, pickDayChat, yesterdayKey,
} from '../diaryDay.js';

const at = (d, h, mi = 0) => new Date(2026, 6, d, h, mi).getTime(); // 2026-07-d 本地時間
const msg = (d, h, text, role = 'user', extra = {}) => ({ id: `${d}-${h}-${text}`, role, content: text, createdAt: at(d, h), ...extra });
const NOW = new Date(2026, 6, 17, 9, 0); // 7/17 早上 9 點

describe('messagesOfDay 跨日邊界（本地時區）', () => {
  it('23:59 算前一天、00:00 算當天；不看 UTC', () => {
    const msgs = [
      { role: 'user', content: '前一天最後', createdAt: new Date(2026, 6, 16, 23, 59, 59).getTime() },
      { role: 'user', content: '當天最早', createdAt: new Date(2026, 6, 17, 0, 0, 0).getTime() },
      { role: 'assistant', content: '當天最晚', createdAt: new Date(2026, 6, 17, 23, 59, 59).getTime() },
      { role: 'user', content: '隔天', createdAt: new Date(2026, 6, 18, 0, 0, 1).getTime() },
    ];
    expect(messagesOfDay(msgs, '2026-07-17').map(m => m.text)).toEqual(['當天最早', '當天最晚']);
    expect(messagesOfDay(msgs, '2026-07-16').map(m => m.text)).toEqual(['前一天最後']);
  });

  it('依時間先後排序（輸入亂序也行）', () => {
    const msgs = [msg(17, 20, '晚'), msg(17, 8, '早'), msg(17, 12, '中')];
    expect(messagesOfDay(msgs, '2026-07-17').map(m => m.text)).toEqual(['早', '中', '晚']);
  });

  it('圖片／空白／特殊訊息不會出錯也不會進來', () => {
    const msgs = [
      msg(17, 8, '   '), msg(17, 9, ''), msg(17, 10, '摸頭', 'user', { type: 'touch' }),
      { role: 'user', content: null, createdAt: at(17, 11), image: 'data:...' },
      { role: 'user', createdAt: at(17, 11) },
      { role: 'system', content: '系統', createdAt: at(17, 12) },
      null, undefined,
      { role: 'user', content: '壞時間', createdAt: 'x' },
      msg(17, 13, '正常'),
    ];
    expect(messagesOfDay(msgs, '2026-07-17').map(m => m.text)).toEqual(['正常']);
    expect(messagesOfDay(undefined, '2026-07-17')).toEqual([]);
  });

  it('角色回覆的思考外洩會被清掉', () => {
    const leak = 'thought (System hint):現在時間：2026/7/17\n\n我必須完全融入角色「他」\n\n真正的回覆';
    const out = messagesOfDay([msg(17, 9, leak, 'assistant')], '2026-07-17');
    expect(out).toHaveLength(1);
    expect(out[0].text).not.toContain('thought');
    expect(out[0].text).toContain('真正的回覆');
  });
});

describe('clipText', () => {
  it('以字元計、不切壞 emoji', () => {
    const t = '😀'.repeat(10);
    const c = clipText(t, 3);
    expect(c).toBe('😀😀😀…');
    expect(c).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });
  it('未超過不動', () => { expect(clipText('你好', 5)).toBe('你好'); });
});

describe('pickDayChat 長對話均勻挑選', () => {
  const longDay = () => Array.from({ length: 400 }, (_, i) => msg(17, 0, `第${String(i).padStart(3, '0')}則`.padEnd(100, '字'), i % 2 ? 'assistant' : 'user'))
    .map((m, i) => ({ ...m, createdAt: at(17, 0) + i * 1000 }));

  it('不超過上限就全部送', () => {
    const r = pickDayChat([msg(17, 9, '早'), msg(17, 10, '午')], '2026-07-17');
    expect(r.picked).toBe(2); expect(r.total).toBe(2);
  });

  it('超過上限：總字數不超過、有頭有尾、依序、分布平均', () => {
    const r = pickDayChat(longDay(), '2026-07-17');
    expect(r.total).toBe(400);
    expect(r.chars).toBeLessThanOrEqual(6000);
    expect(r.picked).toBeLessThan(400);
    expect(r.picked).toBeGreaterThan(40);
    expect(r.items[0].text.startsWith('第000則')).toBe(true);
    expect(r.items[r.items.length - 1].text.startsWith('第399則')).toBe(true);
    const idx = r.items.map(m => Number(m.text.slice(1, 4)));
    expect(idx).toEqual([...idx].sort((a, b) => a - b));
    const gaps = idx.slice(1).map((v, i) => v - idx[i]);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(2); // 間距幾乎一致
  });

  it('單則超長會被截到每則上限', () => {
    const r = pickDayChat([msg(17, 9, '啊'.repeat(1000))], '2026-07-17');
    expect(Array.from(r.items[0].text).length).toBeLessThanOrEqual(201);
  });

  it('當天沒訊息 → 空', () => {
    const r = pickDayChat([msg(16, 9, '昨天的')], '2026-07-17');
    expect(r).toMatchObject({ items: [], total: 0, picked: 0 });
  });
});

describe('formatDayChat', () => {
  it('標明說話者', () => {
    expect(formatDayChat([{ role: 'user', text: '嗨' }, { role: 'assistant', text: '早' }], '他', '小晴')).toBe('小晴：嗨\n他：早');
  });
});

describe('chooseDiaryTarget', () => {
  it('yesterdayKey 跨月跨年', () => {
    expect(yesterdayKey(new Date(2026, 7, 1, 1))).toBe('2026-07-31');
    expect(yesterdayKey(new Date(2027, 0, 1, 0, 5))).toBe('2026-12-31');
  });

  it('自動：寫昨天；昨天已有日記就不寫；今天有日記不影響', () => {
    expect(chooseDiaryTarget({ mode: 'auto', msgs: [], diaryDates: [], now: NOW })).toMatchObject({ dateKey: '2026-07-16', kind: 'yesterday', blocked: false });
    expect(chooseDiaryTarget({ mode: 'auto', msgs: [], diaryDates: ['2026-07-16'], now: NOW }).blocked).toBe(true);
    expect(chooseDiaryTarget({ mode: 'auto', msgs: [], diaryDates: ['2026-07-17'], now: NOW }).blocked).toBe(false);
  });

  it('手動：今天有對話 → 寫今天', () => {
    const msgs = [msg(17, 8, '早'), msg(16, 22, '昨晚')];
    expect(chooseDiaryTarget({ mode: 'manual', msgs, diaryDates: [], now: NOW })).toMatchObject({ dateKey: '2026-07-17', kind: 'today', blocked: false });
  });

  it('手動：今天沒聊、昨天有聊且昨天沒日記 → 改寫昨天', () => {
    const r = chooseDiaryTarget({ mode: 'manual', msgs: [msg(16, 22, '昨晚')], diaryDates: [], now: NOW });
    expect(r).toMatchObject({ dateKey: '2026-07-16', kind: 'yesterday', blocked: false, switched: true });
  });

  it('手動：昨天已有日記 → 不改寫昨天，仍寫今天', () => {
    const r = chooseDiaryTarget({ mode: 'manual', msgs: [msg(16, 22, '昨晚')], diaryDates: ['2026-07-16'], now: NOW });
    expect(r).toMatchObject({ dateKey: '2026-07-17', kind: 'today', blocked: false });
  });

  it('手動：昨天也沒聊 → 寫今天（prompt 會說沒聊）', () => {
    const r = chooseDiaryTarget({ mode: 'manual', msgs: [msg(10, 22, '很久以前')], diaryDates: [], now: NOW });
    expect(r).toMatchObject({ dateKey: '2026-07-17', kind: 'today', blocked: false });
  });

  it('手動：今天已有日記 → 擋下（維持原提示），不會跳去昨天', () => {
    const r = chooseDiaryTarget({ mode: 'manual', msgs: [msg(16, 22, '昨晚')], diaryDates: ['2026-07-17'], now: NOW });
    expect(r).toMatchObject({ dateKey: '2026-07-17', blocked: true });
  });
});

describe('P143：有沒有聊只算使用者的話', () => {
  const now = new Date(2026, 11, 29, 16);
  const mon = { role: 'user', content: '週一聊', createdAt: new Date(2026, 11, 28, 21).getTime() };
  const proactive = { role: 'assistant', content: '在幹嘛', createdAt: new Date(2026, 11, 29, 9).getTime() };
  const pick = (msgs, diaryDates = []) => chooseDiaryTarget({ mode: 'manual', msgs, diaryDates, now });

  it('今天只有角色主動訊息、昨天沒日記：改寫昨天', () => {
    expect(pick([mon, proactive])).toMatchObject({ dateKey: '2026-12-28', switched: true });
  });
  it('昨天已有日記：要先確認', () => {
    expect(pick([mon, proactive], ['2026-12-28'])).toMatchObject({ dateKey: '2026-12-29', needsConfirm: true });
  });
  it('昨天只有角色訊息：不算昨天有聊', () => {
    const y = { ...proactive, createdAt: mon.createdAt };
    expect(pick([y, proactive])).toMatchObject({ dateKey: '2026-12-29' });
    expect(pick([y, proactive]).switched).toBeUndefined();
  });
  it('今天只傳圖片算有聊', () => {
    const img = { role: 'user', content: '', image: 'data:image/png;base64,x', createdAt: proactive.createdAt };
    expect(pick([mon, img]).needsConfirm).toBeUndefined();
    expect(pick([mon, img]).dateKey).toBe('2026-12-29');
  });
});

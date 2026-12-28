// P139：群組「重新回覆」——回覆流程抽出後的行為測試。
import { describe, expect, it, vi } from 'vitest';
import {
  findPendingReplyTargets, isTransientError, pickReplyTargets, retryNoticeText, runGroupReplyRound,
} from '../groupReply.js';

const A = { id: 'a', name: '小明' };
const B = { id: 'b', name: '小華' };
const C = { id: 'c', name: '阿志' };
const members = [A, B, C];

function setup(generate) {
  const messages = { value: [{ id: 'u1', charId: 'user', content: '大家好', createdAt: 1 }] };
  const typing = [];
  const run = (targets, extra = {}) => runGroupReplyRound({
    targets, groupId: 'g1', messages, generate,
    setTyping: (id) => typing.push(id), sleep: async () => {}, gap: () => 0, ...extra,
  });
  return { messages, typing, run };
}
const reply = (charId) => ({ id: `r_${charId}`, groupId: 'g1', charId, content: `${charId}說話`, createdAt: 2 });

describe('失敗後出現提示（回傳失敗成員）', () => {
  it('某位失敗、其他成功 → 只回傳失敗的那位', async () => {
    const generate = vi.fn(async (id) => {
      if (id === 'b') throw new Error('HTTP 401 invalid key');
      return reply(id);
    });
    const { run, messages } = setup(generate);
    const failed = await run(members);
    expect(failed.map(f => f.id)).toEqual(['b']);
    expect(messages.value.map(m => m.charId)).toEqual(['user', 'a', 'c']);
  });

  it('多人失敗合成一列文字', async () => {
    expect(retryNoticeText(['小明', '小華'])).toBe('小明、小華沒有回覆成功');
    expect(retryNoticeText(['小明'], 'pending')).toBe('這則訊息還沒有人回覆');
  });

  it('串流到一半中斷 → 半截氣泡移除、記為失敗', async () => {
    const generate = vi.fn(async (id, hooks) => {
      hooks.onStart(); hooks.onChunk('說到一半');
      throw new Error('network error');
    });
    const { run, messages } = setup(generate);
    const failed = await run([A]);
    expect(failed).toEqual([A]);
    expect(messages.value).toHaveLength(1); // 只剩使用者訊息
  });

  it('回傳空訊息（null）也算沒回覆成功', async () => {
    const { run } = setup(async () => null);
    expect(await run([A])).toEqual([A]);
  });
});

describe('只重跑失敗的人、不重複存使用者訊息', () => {
  it('重新回覆只呼叫失敗角色的 generate，且 messages 裡使用者訊息仍只有一則', async () => {
    let bFails = true;
    const generate = vi.fn(async (id) => {
      if (id === 'b' && bFails) throw new Error('HTTP 400 bad request');
      return reply(id);
    });
    const { run, messages } = setup(generate);
    const failed = await run(members);
    expect(generate.mock.calls.map(c => c[0])).toEqual(['a', 'b', 'c']);

    generate.mockClear();
    bFails = false;
    const failed2 = await run(failed);
    expect(generate.mock.calls.map(c => c[0])).toEqual(['b']);
    expect(failed2).toEqual([]);
    expect(messages.value.filter(m => m.charId === 'user')).toHaveLength(1);
    expect(messages.value.map(m => m.charId)).toEqual(['user', 'a', 'c', 'b']);
  });
});

describe('自動重試規則', () => {
  it('暫時性錯誤（503）自動重試，第二次成功就不算失敗', async () => {
    let n = 0;
    const generate = vi.fn(async (id) => { if (n++ === 0) throw new Error('HTTP 503 overloaded'); return reply(id); });
    const { run } = setup(generate);
    expect(await run([A])).toEqual([]);
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it('"Failed to fetch" 不自動重試（省額度），直接列為失敗', async () => {
    const generate = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    const { run } = setup(generate);
    expect(await run([A])).toEqual([A]);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(isTransientError(new Error('Failed to fetch'))).toBe(false);
    expect(isTransientError(new Error('HTTP 429'))).toBe(true);
  });
});

describe('重新進入群組的判斷', () => {
  const user = (content) => ({ id: 'u', charId: 'user', content, createdAt: 1 });
  const ai = (charId) => ({ id: 'r', charId, content: '嗨', createdAt: 2 });

  it('最後一則是使用者且沒人回 → 全員（無點名）', () => {
    const t = findPendingReplyTargets([user('大家好')], members, () => 0.5);
    expect(t.map(x => x.id).sort()).toEqual(['a', 'b', 'c']);
  });

  it('有點名只讓點名的人回', () => {
    const t = findPendingReplyTargets([user('@小華 你在嗎')], members);
    expect(t).toEqual([B]);
    expect(pickReplyTargets('小明和阿志', members).map(x => x.id).sort()).toEqual(['a', 'c']);
  });

  it('最後一則是角色回覆 → 不顯示', () => {
    expect(findPendingReplyTargets([user('大家好'), ai('a')], members)).toBeNull();
  });

  it('空對話、沒有成員 → 不顯示', () => {
    expect(findPendingReplyTargets([], members)).toBeNull();
    expect(findPendingReplyTargets([user('hi')], [])).toBeNull();
  });
});

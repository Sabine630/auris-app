// P142：日記「那一天」的對話挑選與日期決策。純函式，不碰資料庫與 Vue，方便測試。
import { localDateKey } from './date.js';
import { stripMetaLeak } from './metaLeakFilter.js';

export const DIARY_PER_MSG_MAX = 200;   // 每則最多字數（以字元＝code point 計，不切壞 emoji）
export const DIARY_TOTAL_MAX = 6000;    // 整段對話總字數上限

// 以 code point 截斷，避免把 emoji／補充平面字切成亂碼。
export function clipText(text, max) {
  const chars = Array.from(String(text));
  return chars.length <= max ? chars.join('') : chars.slice(0, max).join('') + '…';
}

// 本地時區「昨天」的日期 key
export function yesterdayKey(now = new Date()) {
  return localDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
}

// 取出某本地日曆日、可讀的文字訊息（依時間先後）。略過觸碰動作、圖片或空白訊息；
// 角色回覆套用思考外洩清理。
export function messagesOfDay(msgs, dateKey) {
  const out = [];
  for (const m of msgs || []) {
    if (!m || typeof m.content !== 'string' || !Number.isFinite(m.createdAt)) continue;
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    if (m.type === 'touch') continue;
    if (localDateKey(new Date(m.createdAt)) !== dateKey) continue;
    let text = m.content;
    if (m.role === 'assistant') text = stripMetaLeak(text);
    text = String(text || '').trim();
    if (!text) continue;
    out.push({ role: m.role, text, createdAt: m.createdAt });
  }
  return out.sort((a, b) => a.createdAt - b.createdAt);
}

// P143：使用者自己那天有沒有開口。角色主動傳的訊息（想你、每日一問、定時提醒…）不算；
// 只傳圖片算開口，輕觸動作不算。只用來決定寫哪一天，日記內容仍讀得到角色的訊息。
export function userSpokeOn(msgs, dateKey) {
  return (msgs || []).some(m => m && m.role === 'user' && m.type !== 'touch'
    && Number.isFinite(m.createdAt)
    && (String(m.content || '').trim() || m.image)
    && localDateKey(new Date(m.createdAt)) === dateKey);
}

// 挑出要送給 AI 的對話。總字數超過上限時從早到晚「均勻」挑，頭尾一定保留。
// 回傳 { items:[{role,text}], total（當天可用則數）, picked, chars }
export function pickDayChat(msgs, dateKey, { perMsgMax = DIARY_PER_MSG_MAX, totalMax = DIARY_TOTAL_MAX } = {}) {
  const all = messagesOfDay(msgs, dateKey).map(m => ({ role: m.role, text: clipText(m.text, perMsgMax) }));
  const len = (m) => Array.from(m.text).length;
  const sum = (arr) => arr.reduce((s, m) => s + len(m), 0);
  const n = all.length;
  if (sum(all) <= totalMax) return { items: all, total: n, picked: n, chars: sum(all) };
  const take = (k) => Array.from({ length: k }, (_, i) => all[Math.round(i * (n - 1) / (k - 1))]);
  let k = n;
  let items = all;
  while (k > 2 && sum(items) > totalMax) {
    k = Math.min(k - 1, Math.floor(k * 0.97));
    items = take(Math.max(k, 2));
  }
  // 逐步逼近：上面一次降 3%，可能略少於上限，不影響「均勻且頭尾都在」
  return { items, total: n, picked: items.length, chars: sum(items) };
}

export function formatDayChat(items, charName, userLabel) {
  return items.map(m => `${m.role === 'user' ? userLabel : charName}：${m.text}`).join('\n');
}

// 決定要寫哪一天。
//  mode 'auto'：永遠寫昨天；昨天已有日記 → blocked。
//  mode 'manual'：寫今天；今天已有日記 → blocked（維持原提示）；
//    今天使用者還沒開口：昨天已有日記 → needsConfirm（先問要不要仍寫今天）；
//    昨天使用者有開口且沒日記 → 改寫昨天（過了午夜才按的人）。
export function chooseDiaryTarget({ mode, msgs, diaryDates, now = new Date() }) {
  const todayK = localDateKey(now);
  const yK = yesterdayKey(now);
  const has = (k) => (diaryDates || []).includes(k);
  if (mode === 'auto') {
    return { dateKey: yK, kind: 'yesterday', blocked: has(yK) };
  }
  if (has(todayK)) return { dateKey: todayK, kind: 'today', blocked: true };
  if (!userSpokeOn(msgs, todayK)) {
    if (has(yK)) return { dateKey: todayK, kind: 'today', blocked: false, needsConfirm: true };
    if (userSpokeOn(msgs, yK)) return { dateKey: yK, kind: 'yesterday', blocked: false, switched: true };
  }
  return { dateKey: todayK, kind: 'today', blocked: false };
}

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
export function describeDateKey(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return `${y}年${m}月${d}日，星期${WEEKDAYS[dt.getDay()]}`;
}

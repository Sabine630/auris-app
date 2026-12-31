// ── 每日自動日記／貼文（P143 由 App.vue 移出）─────────────────────────────
// 每個角色、日記與貼文各自記當天結果：沒寫成（錯誤或 AI 回空白）會再試，一天最多 3 次；
// 成功的當天不再重做。狀態只存在 settings（auto_gen_state），不改資料庫結構。
import { dbAll, dbIdx, getSetting, setSetting } from './db.js';
import { generateDiary, generatePost, resolveDiaryTarget } from './contentEngine.js';
import { localDateKey } from './date.js';

export const MAX_TRIES = 3;
// 兩次嘗試的最短間隔：重新打開 App 是明確動作，隔 2 分鐘即可；切回前景很頻繁，隔 30 分鐘。
export const RETRY_GAP_MS = { cold: 2 * 60 * 1000, resume: 30 * 60 * 1000 };
const STATE_KEY = 'auto_gen_state';
const KINDS = [['diary', 'autoDiary'], ['post', 'autoPost']];

let running = null;

// 冷啟動與切回前景共用一把鎖：同一時間只跑一份。navigator.locks 另擋多分頁。
export function runDailyAutoGen({ trigger = 'cold' } = {}) {
  if (running) return running;
  const job = () => run(trigger);
  const locks = globalThis.navigator?.locks;
  running = (locks?.request ? locks.request('auris-auto-gen', job) : job())
    .catch(() => {})
    .finally(() => { running = null; });
  return running;
}

async function loadState(today) {
  const stored = await getSetting(STATE_KEY);
  if (stored?.date === today) return stored;
  // 舊版只有 last_auto_gen_date：更新當天已跑過 → 貼文一律視為發過；
  // 日記有「該日已有日記就跳過」的天然去重，照常檢查。
  const legacyRan = (await getSetting('last_auto_gen_date')) === today;
  return { date: today, firstPassDone: false, postsDone: legacyRan, notified: false, chars: {} };
}

// 角色 id 可能來自匯入的備份：只認自己的屬性，__proto__ 這類鍵也不會寫到 Object.prototype
function charEntry(chars, id) {
  if (!Object.hasOwn(chars, id)) {
    Object.defineProperty(chars, id, { value: {}, enumerable: true, writable: true, configurable: true });
  }
  return chars[id];
}

async function run(trigger) {
  // 沒設金鑰：不嘗試也不記次數，設好後下次照常跑
  if (!await getSetting('api_key')) return;

  const now = new Date();
  const today = localDateKey(now);
  const state = await loadState(today);
  const save = () => setSetting(STATE_KEY, state);
  const gap = RETRY_GAP_MS[trigger] ?? RETRY_GAP_MS.resume;

  let count = 0;
  let diaryFailed = false;
  for (const c of await dbAll('characters')) {
    for (const [kind, flag] of KINDS) {
      if (!c[flag] || (kind === 'post' && state.postsDone)) continue;
      const entry = charEntry(state.chars, c.id);
      let rec = entry[kind];
      if (rec?.status === 'done') continue;
      // 當天第一輪跑完後只補沒成功的；中途才打開開關的角色照舊從明天開始
      if (!rec && state.firstPassDone) continue;
      if (rec && (rec.tries >= MAX_TRIES || Date.now() - rec.lastTryAt < gap)) continue;

      // 貼文發到一半 App 被關掉：已經落庫就不可再發
      if (kind === 'post' && rec?.status === 'pending'
        && (await dbIdx('moments', 'charId', c.id)).some(p => p.createdAt >= rec.lastTryAt)) {
        rec.status = 'done';
        await save();
        continue;
      }

      let ok = false;
      try {
        let target = null;
        if (kind === 'diary') {
          // 自動日記寫「昨天」；昨天已有日記（不分手動自動）就跳過、不覆蓋
          target = await resolveDiaryTarget(c.id, 'auto', now);
          if (target.blocked) {
            entry[kind] = { status: 'done', tries: rec?.tries || 0, lastTryAt: rec?.lastTryAt || 0 };
            await save();
            continue;
          }
        }
        rec = entry[kind] = { status: 'pending', tries: (rec?.tries || 0) + 1, lastTryAt: Date.now() };
        await save(); // 先記次數再呼叫：中途被關掉也不會無限重試
        ok = !!(kind === 'diary'
          ? await generateDiary(c.id, { mode: 'auto', target, now })
          : await generatePost(c.id));
      } catch (_) {
        rec = entry[kind] ||= { tries: 1, lastTryAt: Date.now() };
      }
      rec.status = ok ? 'done' : 'failed';
      if (ok) count++;
      else if (kind === 'diary') diaryFailed = true;
      await save();
    }
  }

  state.firstPassDone = true;
  const tellFailure = diaryFailed && !state.notified;
  if (tellFailure) state.notified = true;
  await save();
  // 保留舊旗標：萬一退回舊版，當天不會重發
  await setSetting('last_auto_gen_date', today);

  if (tellFailure) window.toast_?.('昨天的日記沒寫成');
  else if (count > 0) window.toast_?.(`已自動生成今日內容（${count} 則）`);
}

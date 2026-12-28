// P140：聊天室搜尋的純邏輯（比對、摘要、組字／防抖）。不碰 Vue／DOM，方便測試。
//
// 比對規則（全部「視為相同」）：全形半形（NFKC）、大小寫、連續空白（含換行）。
// 簡繁轉換刻意不做：opencc 字典要 12 MB 以上、只能在 Worker 裡轉，對 6000 則訊息逐則轉換會拖慢手機。

// 快速折疊（只用在「有沒有命中」的判斷，整串一次處理）。
export function foldText(str) {
  return String(str ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');
}

export function foldQuery(q) {
  return foldText(q).trim();
}

// 帶對照表的折疊：folded[i] 對應原字串 [starts[i], ends[i]) 這一段，用來把命中位置換回原文位置。
// 只對「命中的少數幾則」或「單一泡泡的文字」使用。
export function foldWithMap(str) {
  const s = String(str ?? '');
  let folded = '';
  const starts = [];
  const ends = [];
  let i = 0;
  let prevSpace = false;
  while (i < s.length) {
    const cp = s.codePointAt(i);
    const ch = String.fromCodePoint(cp);
    const len = ch.length;
    const f = ch.normalize('NFKC').toLowerCase();
    for (const unit of f) {
      if (/\s/.test(unit)) {
        if (prevSpace) continue; // 連續空白只留一個（對照到第一個空白）
        prevSpace = true;
        folded += ' ';
        starts.push(i); ends.push(i + len);
      } else {
        prevSpace = false;
        for (let k = 0; k < unit.length; k++) { folded += unit[k]; starts.push(i); ends.push(i + len); }
      }
    }
    // 折疊後為空（如零寬字元被正規化掉）就不產生對照
    i += len;
  }
  return { folded, starts, ends };
}

// 在文字中找第 nth 個命中，回傳原文的 [start, end)；找不到回 null。
export function findOffsets(text, query, nth = 0) {
  const q = foldQuery(query);
  if (!q) return null;
  const { folded, starts, ends } = foldWithMap(text);
  let from = 0;
  let idx = -1;
  for (let n = 0; n <= nth; n++) {
    idx = folded.indexOf(q, from);
    if (idx === -1) return null;
    from = idx + Math.max(1, q.length);
  }
  return { start: starts[idx], end: ends[idx + q.length - 1] };
}

// 可被搜尋、且畫面上有對應泡泡（data-msg-id）的訊息：一般使用者／角色文字訊息。
// 心聲（hv）與輕觸動作行（touch）沒有泡泡，捲不過去，排除。
export function isSearchable(m) {
  return Boolean(m && m.content && m.type !== 'hv' && m.type !== 'touch');
}

// 搜尋全部訊息，回傳新到舊的結果（以畫面上由下往上的順序為準：畫面最底下的那一則一定是第一筆）。cache 是 Map(id → {src, folded})，避免每次重新折疊 6000 則。
export function searchMessages(messages, query, cache = new Map()) {
  const q = foldQuery(query);
  if (!q) return [];
  const out = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!isSearchable(m)) continue;
    let c = cache.get(m.id);
    if (!c || c.src !== m.content) {
      c = { src: m.content, folded: foldText(m.content) };
      cache.set(m.id, c);
    }
    const first = c.folded.indexOf(q);
    if (first === -1) continue;
    let count = 0;
    for (let at = first; at !== -1 && count < 999; at = c.folded.indexOf(q, at + q.length)) count++;
    out.push({ id: m.id, role: m.role, createdAt: m.createdAt, count });
  }
  return out;
}

// 結果列的摘要：關鍵字前後各取一小段。回傳三段文字（前、命中、後），模板用文字節點渲染，不經 v-html。
export function makeSnippet(content, query, radius = 18) {
  const text = String(content ?? '').replace(/\s+/g, ' ');
  const hit = findOffsets(text, query, 0);
  if (!hit) {
    const head = text.slice(0, radius * 2);
    return { pre: head + (text.length > head.length ? '…' : ''), hit: '', post: '' };
  }
  const a = Math.max(0, hit.start - radius);
  const b = Math.min(text.length, hit.end + radius);
  return {
    pre: (a > 0 ? '…' : '') + text.slice(a, hit.start),
    hit: text.slice(hit.start, hit.end),
    post: text.slice(hit.end, b) + (b < text.length ? '…' : ''),
  };
}

// 輸入排程：
// - 一般輸入：打完停 delay 毫秒才搜。
// - 組字中（IME composing）：不用舊字、也不等 compositionend——有些 Android 鍵盤（Gboard、三星鍵盤打英文、
//   選字後還留底線）會一直停在組字狀態到空白／收鍵盤／失焦才送 compositionend，所以組字中停住
//   composingIdle 毫秒就用「當下輸入框的文字」搜一次（run 第二參數 { composing: true }，呼叫端據此不顯示「找不到」）。
// - commit(value)：失焦、Enter／搜尋鍵時立刻用當下文字搜，不論有沒有收到 compositionend。
// - 相同文字不重複搜（compositionend 遲到、失焦又跟著觸發時，不會重設使用者已點開的那一筆）。
// run(value, info) 的 info.skipped 為真時表示結果已是最新（不要重設位置）。run 回傳 false 表示「沒套用」（例如組字中搜不到），此時不記為已搜過。
export function createSearchScheduler(run, delay = 200, timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id) }, composingIdle = 500) {
  let timer = null;
  let composing = false;
  let latest = '';
  let lastRun = null;
  const clearTimer = () => { if (timer != null) { timers.clear(timer); timer = null; } };
  const exec = (isComposing) => {
    timer = null;
    const key = foldQuery(latest);
    if (key === lastRun) { run(latest, { composing: isComposing, skipped: true }); return; } // 相同文字：只讓呼叫端收尾，不重搜
    const applied = run(latest, { composing: isComposing });
    if (applied !== false) lastRun = key;
  };
  const arm = (ms, isComposing) => { clearTimer(); timer = timers.set(() => exec(isComposing), ms); };
  return {
    input(value, isComposing = false) {
      latest = value;
      if (!isComposing) composing = false; // 事件明說已不在組字：以事件為準（compositionend 可能不會來）
      if (isComposing || composing) arm(composingIdle, true);
      else arm(delay, false);
    },
    compositionStart() { composing = true; clearTimer(); },
    compositionEnd(value) { composing = false; latest = value; arm(delay, false); },
    // 失焦／Enter／搜尋鍵：立刻用當下文字搜
    commit(value) { composing = false; latest = value; clearTimer(); exec(false); },
    // 輸入框被清空時呼叫，下次相同文字才會重新搜
    reset() { clearTimer(); lastRun = null; },
    cancel() { clearTimer(); composing = false; lastRun = null; },
    get composing() { return composing; },
  };
}

// 搜尋框按 Enter／鍵盤的搜尋鍵：只收起鍵盤並立刻出結果，不會跳到任何一則。
// 輸入法用 Enter 確認選字時（isComposing 或 keyCode 229）完全不處理。
export function searchEnterAction(e) {
  if (!e || e.key !== 'Enter') return 'ignore';
  if (e.isComposing || e.keyCode === 229) return 'ignore';
  return 'dismiss';
}

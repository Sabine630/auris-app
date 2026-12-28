// P139：群組回覆流程（從 GroupRoomView.sendMsg 抽出，讓「重新回覆」與正常送出走同一套）。
// 純邏輯、不碰 Vue／DOM／資料庫：所有副作用（畫面、打 API、休眠）由呼叫端注入，方便測試。

// 暫時性錯誤（伺服器過載/逾時/限流）才值得自動重試；金鑰錯、參數錯、
// "Failed to fetch" 這類斷線重試也沒用還多花額度——只交給使用者手動「重新回覆」。
export function isTransientError(err) {
  const m = (err?.message || '').toLowerCase();
  return /request_timeout|timeout|429|500|502|503|504|overload|rate.?limit|temporarily|unavailable/.test(m);
}

// 誰要回：訊息有點名成員名字就只讓點名的人回，沒有就全員（打亂順序）。
export function pickReplyTargets(content, members, rand = Math.random) {
  const text = String(content || '');
  const mentioned = members.filter(m => m.name && text.includes(m.name));
  if (mentioned.length) return mentioned;
  return [...members].sort(() => rand() - 0.5);
}

// 重新進群組時：最後一則是使用者的訊息、後面沒有任何角色回覆 → 回傳該回覆的角色；否則 null。
// messages 需已按時間排序（loadMessages 會排）。
export function findPendingReplyTargets(messages, members, rand = Math.random) {
  if (!messages?.length || !members?.length) return null;
  const last = messages[messages.length - 1];
  if (!last || last.charId !== 'user' || !last.content) return null;
  return pickReplyTargets(last.content, members, rand);
}

// 跑一輪回覆。回傳「沒回成功」的成員陣列（全成功為空陣列）。
// deps：
//   generate(charId, onHooks)  → Promise<msg|null>（包 generateGroupAIResponseStream）
//   getMessages() / setMessages(fn) 由 messages ref 包裝：這裡只用 push／splice 操作同一個陣列
//   setTyping(charId|null)、scrollToBottom()、isNearBottom()、sleep(ms)
export async function runGroupReplyRound({
  targets, groupId, messages, generate, setTyping,
  scrollToBottom = () => {}, isNearBottom = () => false,
  sleep = (ms) => new Promise(r => setTimeout(r, ms)),
  gap = () => 800 + Math.random() * 1200,
  disableStreamDom = false, maxAttempts = 3, onError = () => {},
}) {
  const failed = [];
  for (let i = 0; i < targets.length; i++) {
    const targetChar = targets[i];
    if (i > 0) await sleep(gap());

    setTyping(targetChar.id);
    scrollToBottom();

    let streamIdx = -1;
    let streamStarted = false;
    let ok = false;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const msg = await generate(targetChar.id, {
          onStart() {
            streamStarted = true;
            if (disableStreamDom) return;
            messages.value.push({ id: 'streaming_' + Date.now(), groupId, charId: targetChar.id, content: '', createdAt: Date.now(), isStreaming: true });
            streamIdx = messages.value.length - 1;
            setTyping(null);
            scrollToBottom();
          },
          onChunk(text) {
            if (disableStreamDom) return;
            if (streamIdx !== -1) {
              messages.value[streamIdx].content += text;
              if (isNearBottom()) scrollToBottom();
            }
          },
        });
        if (streamIdx !== -1) {
          if (msg) messages.value.splice(streamIdx, 1, msg);
          else messages.value.splice(streamIdx, 1);
        } else if (msg) {
          setTyping(null);
          messages.value.push(msg);
          scrollToBottom();
        }
        ok = Boolean(msg);
        break;
      } catch (err) {
        const startedStreaming = streamStarted;
        if (streamIdx !== -1) { messages.value.splice(streamIdx, 1); streamIdx = -1; }
        // 還沒開始串流 + 暫時性錯誤 + 還有次數 → 退避後自動重試（維持「正在輸入」）
        if (!startedStreaming && attempt < maxAttempts && isTransientError(err)) {
          onError(err, { attempt, willRetry: true });
          setTyping(targetChar.id);
          await sleep(1000 * attempt);
          continue;
        }
        onError(err, { attempt, willRetry: false });
        break;
      }
    }
    setTyping(null);
    if (!ok) failed.push(targetChar);
  }
  return failed;
}

// 提示列文字（台灣用語）。kind：'failed' 回覆失敗；'pending' 重新進入時發現沒人回。
export function retryNoticeText(names, kind = 'failed') {
  const list = names.join('、');
  if (kind === 'pending') return '這則訊息還沒有人回覆';
  return `${list}沒有回覆成功`;
}

// P141：進行中的回覆輪次登記（模組層級，離開群組頁面後仍存在）。
// 離開頁面不會中斷那一輪（中斷會丟掉還沒回完的訊息），所以重新進入同一群組時要知道「還在跑」，
// 此時不能顯示「重新回覆」（否則會跟背景那輪對同一角色重複回覆、重複花錢）。
const activeRounds = new Map();

// 登記一輪（promise 解析為「沒回成功的成員陣列」）。結束後自動除名；回傳原 promise。
export function trackRound(groupId, promise) {
  const safe = Promise.resolve(promise).catch(() => []);
  activeRounds.set(groupId, safe);
  safe.then(() => { if (activeRounds.get(groupId) === safe) activeRounds.delete(groupId); });
  return promise;
}

// 該群組目前進行中的輪次（沒有則 null）；解析值＝那一輪沒回成功的成員陣列。
export function getActiveRound(groupId) {
  return activeRounds.get(groupId) || null;
}

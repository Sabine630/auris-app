<template>
  <!-- 搜尋列 -->
  <div class="chat-search">
    <svg class="chat-search-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.5" y2="16.5"/>
    </svg>
    <input class="chat-search-in" ref="inputEl" :value="query" @input="onInput"
      @compositionstart="onCompStart" @compositionend="onCompEnd" @focus="onFocus"
      @keydown="onKeydown" @blur="onBlur" placeholder="搜尋這段對話…" enterkeyhint="search" />
    <span class="chat-search-count" data-testid="search-count">{{ countText }}</span>
    <template v-if="view === 'view'">
      <div class="chat-search-nav" :class="{ dis: idx >= results.length - 1 }" @click="older" title="較舊一則" data-testid="search-older">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"/></svg>
      </div>
      <div class="chat-search-nav" :class="{ dis: idx <= 0 }" @click="newer" title="較新一則" data-testid="search-newer">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
      </div>
      <div class="chat-search-btn" @click="backToList" data-testid="search-back-list">清單</div>
    </template>
    <div class="chat-search-btn" @click="$emit('close')" data-testid="search-close">取消</div>
  </div>

  <!-- 結果清單：蓋在對話上方，點一筆才跳過去 -->
  <div class="search-results" v-if="showList" data-testid="search-results">
    <div v-if="pending" class="search-empty">搜尋中…</div>
    <div v-else-if="!results.length" class="search-empty">找不到「{{ query.trim() }}」</div>
    <template v-else>
      <div v-for="(r, i) in rows" :key="r.id" class="search-row" @click="openResult(i)" data-testid="search-row">
        <div class="search-row-meta">
          <span class="search-row-who">{{ r.who }}</span>
          <span class="search-row-date">{{ r.date }}</span>
          <span v-if="r.count > 1" class="search-row-n">此則 {{ r.count }} 處</span>
        </div>
        <div class="search-row-text">{{ r.snip.pre }}<mark class="search-mark">{{ r.snip.hit }}</mark>{{ r.snip.post }}</div>
      </div>
      <div v-if="results.length > shown" class="search-more" @click="shown += 50" data-testid="search-more">
        再顯示 50 筆（還有 {{ results.length - shown }} 筆）
      </div>
    </template>
  </div>
</template>

<script setup>
// P140：聊天室搜尋。獨立成元件：打字、結果清單的狀態變動只重繪這裡，不會讓上千則訊息的對話列表跟著重繪。
// 純邏輯在 services/chatSearch.js，標色與定位在 services/chatSearchDom.js。
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import {
  searchMessages, makeSnippet, createSearchScheduler, searchEnterAction,
} from '../services/chatSearch.js';
import { rangeForQuery, applyHighlight, clearHighlight, centerInScroller } from '../services/chatSearchDom.js';

const props = defineProps({
  messages: { type: Array, required: true },
  charName: { type: String, default: '' },
  scrollEl: { type: Object, default: null },
  reveal: { type: Function, default: null }, // P144：目標不在畫面上時，先請父層把那一段畫出來
});
defineEmits(['close']);

const query = ref('');
const results = ref([]);   // 新 → 舊，每則訊息一筆；第 0 筆是畫面最底下那一則
const idx = ref(0);        // 目前看的是第幾筆（0 = 最新）
const view = ref('list');  // 'list' 結果清單｜'view' 已跳到對話中
const pending = ref(false);
const shown = ref(30);
const inputEl = ref(null);
const foldCache = new Map();

const showList = computed(() => view.value === 'list' && !!query.value.trim());

// 清單蓋住對話時把對話捲動區收成 0 高度（不卸載，捲動位置保留）；直接動 class 以免牽動父元件重繪。
watch(showList, (v) => { props.scrollEl?.classList.toggle('search-collapsed', v); }, { flush: 'sync' });

const countText = computed(() => {
  if (!query.value.trim() || pending.value) return '';
  const n = results.value.length;
  if (!n) return '0';
  return view.value === 'view' ? `${idx.value + 1}/${n}` : `共 ${n} 則`;
});

function fmtDate(ts) {
  const d = new Date(ts);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}

const rows = computed(() => {
  const byId = new Map();
  const wanted = new Set(results.value.slice(0, shown.value).map(r => r.id));
  for (const m of props.messages) if (wanted.has(m.id)) byId.set(m.id, m);
  return results.value.slice(0, shown.value).map(r => ({
    id: r.id, count: r.count,
    who: r.role === 'user' ? '我' : props.charName,
    date: fmtDate(r.createdAt),
    snip: makeSnippet(byId.get(r.id)?.content || '', query.value),
  }));
});

// ── 輸入：組字中不搜、打完停 200ms 才搜 ──
const scheduler = createSearchScheduler(runSearch, 200);

function runSearch(value, info = {}) {
  if (info.skipped) { query.value = value; pending.value = false; return true; } // 結果已是最新：不重搜、不重設已點開的那一筆
  const found = searchMessages(props.messages, value, foldCache);
  // 組字中（半成品如注音）搜不到：維持原本畫面，不顯示「找不到」
  if (info.composing && !found.length) return false;
  query.value = value;
  results.value = found;
  idx.value = 0;
  shown.value = 30;
  pending.value = false;
  return true;
}

function onInput(e) {
  if (e.isComposing) { scheduler.input(e.target.value, true); return; } // 組字中：不動畫面，停住 500ms 才用當下文字搜
  query.value = e.target.value;
  view.value = 'list';
  pending.value = !!e.target.value.trim();
  if (!pending.value) { results.value = []; scheduler.reset(); return; }
  scheduler.input(e.target.value, false);
}
function onCompStart() { scheduler.compositionStart(); }
function onCompEnd(e) { // 可能遲到或沒來；相同文字不會重複搜
  scheduler.compositionEnd(e.target.value);
}
function onFocus() { if (view.value === 'view') backToList(); }
// 失焦：不論有沒有收到 compositionend，立刻用當下文字搜
function onBlur(e) {
  const v = e.target.value;
  if (!v.trim()) return;
  scheduler.commit(v);
}

// Enter／鍵盤搜尋鍵：只收鍵盤、立刻出清單，不跳到任何一則；輸入法確認選字的 Enter 不處理（不收鍵盤）。
function onKeydown(e) {
  if (searchEnterAction(e) !== 'dismiss') return;
  e.preventDefault();
  inputEl.value?.blur(); // 失焦會觸發 onBlur → 立刻搜
}

// ── 跳到某一筆：直接定位（不 smooth）、標色；鍵盤收起後再校正一次 ──
let jumpTimer = null;

function openResult(i) {
  idx.value = i;
  view.value = 'view';
  inputEl.value?.blur();
  jump(true);
}

function jump(retry = false) {
  clearTimeout(jumpTimer);
  const target = results.value[idx.value];
  if (target) props.reveal?.(target.id);
  nextTick(() => requestAnimationFrame(() => {
    const r = results.value[idx.value];
    const scroller = props.scrollEl;
    if (!r || !scroller) return;
    const el = scroller.querySelector(`[data-msg-id="${CSS.escape(String(r.id))}"]`);
    if (!el) return;
    const range = rangeForQuery(el, query.value, 0);
    applyHighlight(range);
    if (range) {
      const rect = range.getBoundingClientRect();
      const sr = scroller.getBoundingClientRect();
      scroller.scrollTo({ top: Math.max(0, scroller.scrollTop + (rect.top - sr.top) - sr.height / 2 + rect.height / 2), behavior: 'auto' });
    } else {
      centerInScroller(scroller, el);
    }
    if (retry) jumpTimer = setTimeout(() => jump(false), 320);
  }));
}

// 對話由上往下、舊到新：往上＝較舊一則（計數增加），往下＝較新一則（計數減少）
function older() { if (idx.value < results.value.length - 1) { idx.value++; jump(); } }
function newer() { if (idx.value > 0) { idx.value--; jump(); } }

function backToList() {
  clearTimeout(jumpTimer);
  clearHighlight();
  view.value = 'list';
}

onMounted(() => nextTick(() => inputEl.value?.focus()));
onBeforeUnmount(() => {
  scheduler.cancel();
  clearTimeout(jumpTimer);
  clearHighlight();
  props.scrollEl?.classList.remove('search-collapsed');
  foldCache.clear();
});
</script>

<style scoped>
.chat-search {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 2px 12px;
  background: var(--surface);
  border-bottom: .5px solid var(--border);
}
.chat-search-ic { width: 16px; height: 16px; color: var(--text-3); flex-shrink: 0; margin-right: 4px; }
.chat-search-in {
  flex: 1;
  min-width: 0;
  min-height: 44px;
  border: none;
  background: transparent;
  outline: none;
  font-size: 14px;
  color: var(--text);
}
.chat-search-count { font-size: 12px; color: var(--text-3); flex-shrink: 0; min-width: 24px; text-align: right; }
.chat-search-nav {
  width: 44px;
  height: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  color: var(--text);
  flex-shrink: 0;
}
.chat-search-nav svg { width: 18px; height: 18px; }
.chat-search-nav.dis { color: var(--text-3); opacity: .35; pointer-events: none; }
.chat-search-btn {
  font-size: 13px; color: var(--rose); cursor: pointer; flex-shrink: 0;
  min-height: 44px; min-width: 44px; display: flex; align-items: center; justify-content: center; padding: 0 6px;
}
.search-results { flex: 1; min-height: 0; overflow-y: auto; background: var(--bg); -webkit-overflow-scrolling: touch; }
.search-empty { padding: 32px 20px; text-align: center; font-size: 13px; color: var(--text-3); }
.search-row { padding: 10px 16px; min-height: 44px; border-bottom: .5px solid var(--border); cursor: pointer; }
.search-row:active { background: var(--surface2); }
.search-row-meta { display: flex; gap: 8px; align-items: baseline; font-size: 11px; color: var(--text-3); margin-bottom: 3px; }
.search-row-who { color: var(--rose-deep); font-weight: 500; }
.search-row-n { margin-left: auto; }
.search-row-text { font-size: 14px; line-height: 1.45; color: var(--text); word-break: break-all; }
.search-mark { background: #ffd54f; color: #2a2420; border-radius: 3px; padding: 0 1px; }
.search-more { padding: 0 16px; min-height: 48px; display: flex; align-items: center; justify-content: center; color: var(--rose); font-size: 13px; cursor: pointer; }
</style>

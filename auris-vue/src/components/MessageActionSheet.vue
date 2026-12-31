<template>
  <!-- P143：長按選單。狀態留在元件內，開關時父層的訊息列表不重繪。
       armed：選單彈出時手指還按著，放開後瀏覽器補發的 click 會落在遮罩或選項上；
       只接受「選單出現後重新按下」的點擊（detail 0＝鍵盤／程式觸發）。 -->
  <div v-if="msg" style="display:contents" @pointerdown.capture="armed = true" @click.capture="guard">
    <div class="msg-sheet-mask show" @click="close"></div>
    <div class="msg-sheet show">
      <div class="msg-react-bar">
        <div v-for="e in REACTIONS" :key="e" class="msg-react-opt" :class="{ sel: msg.reaction === e }" @click="pick('react', e)">{{ e }}</div>
      </div>
      <div class="msg-sheet-item" @click="pick('copy')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v8a2 2 0 002 2h2"/></svg>
        <span>複製</span>
      </div>
      <div class="msg-sheet-item" v-if="msg.content" @click="pick('keepsake')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
        <span>收藏成回憶</span>
      </div>
      <div class="msg-sheet-item" v-if="msg.content" @click="pick('share')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>
        <span>分享成卡片</span>
      </div>
      <div class="msg-sheet-item" v-if="isLatestOfRole('user')" @click="pick('edit-resend')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 013 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
        <span>編輯並重傳</span>
      </div>
      <div class="msg-sheet-item" v-if="isLatestOfRole('assistant')" @click="pick('regenerate')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 12a9 9 0 019-9 9.75 9.75 0 016.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 01-9 9 9.75 9.75 0 01-6.74-2.74L3 16"/><path d="M3 21v-5h5"/></svg>
        <span>重新生成回覆</span>
      </div>
      <div class="msg-sheet-item" v-if="msg.role === 'assistant' && msg.type !== 'hv' && msg.content" @click="pick('edit-content')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
        <span>編輯內容</span>
      </div>
      <div class="msg-sheet-cancel" @click="close">取消</div>
    </div>
  </div>
</template>

<script setup>
import { ref } from 'vue';

const props = defineProps({ messages: { type: Array, required: true } });
const emit = defineEmits(['react', 'copy', 'keepsake', 'share', 'edit-resend', 'regenerate', 'edit-content']);

const REACTIONS = ['❤️', '😂', '👍', '😮', '😢', '🙏'];
const msg = ref(null);
let armed = false;

function open(m) { armed = false; msg.value = m; }
function close() { msg.value = null; }

function guard(e) {
  if (armed || e.detail === 0) return;
  e.stopPropagation();
  e.preventDefault();
}

function isLatestOfRole(role) {
  if (msg.value.role !== role) return false;
  for (let i = props.messages.length - 1; i >= 0; i--) {
    if (props.messages[i].role === role) return props.messages[i].id === msg.value.id;
  }
  return false;
}

// 先收起選單再交給父層（與搬出來之前的順序一致）
function pick(action, arg) {
  const m = msg.value;
  close();
  emit(action, m, arg);
}

defineExpose({ open, close });
</script>

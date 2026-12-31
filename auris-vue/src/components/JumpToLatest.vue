<template>
  <!-- P144：「回到最新」。零高度錨點排在訊息區與輸入列之間，按鈕浮在訊息區右下角，鍵盤開合跟著版面走 -->
  <div class="jump-anchor">
    <button v-show="visible" type="button" class="jump-latest" data-testid="jump-latest"
      aria-label="回到最新" title="回到最新" @touchend.prevent="onTouchEnd" @mousedown.prevent @click="$emit('jump')">
      <svg viewBox="0 0 24 24" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><polyline points="6 13 12 19 18 13"/></svg>
      <span v-if="unread" class="jump-dot" data-testid="jump-latest-dot"></span>
    </button>
  </div>
</template>

<script setup>
// 狀態放在這裡而不是聊天室：顯示、隱藏、亮點只重繪這顆按鈕，不重繪訊息列表。
import { ref } from 'vue';

const emit = defineEmits(['jump']);
const visible = ref(false);
const unread = ref(false);

// 觸控走 touchend：App.vue 為擋 iOS 邊緣滑動返回，會吃掉離螢幕邊 20px 內的 touchstart，
// 只靠 click 的話按鈕右側會按不到；preventDefault 也讓輸入框不失焦、鍵盤不收。
function onTouchEnd(e) {
  const p = e.changedTouches[0];
  const r = e.currentTarget.getBoundingClientRect();
  if (p.clientX >= r.left && p.clientX <= r.right && p.clientY >= r.top && p.clientY <= r.bottom) emit('jump');
}

defineExpose({
  setVisible(v) { visible.value = v; },
  markNew() { unread.value = true; },
  clearNew() { unread.value = false; }, // 回到最底部附近才算看過
});
</script>

<style scoped>
.jump-anchor{position:relative;height:0;flex-shrink:0;z-index:5}
/* right:4px：落在自己頭像那一欄，不蓋到訊息泡泡與時間 */
.jump-latest{position:absolute;right:4px;bottom:8px;width:44px;height:44px;padding:0;border-radius:50%;background:var(--surface);color:var(--rose);border:.5px solid var(--border-2);box-shadow:0 2px 10px rgba(0,0,0,.16);display:flex;align-items:center;justify-content:center;cursor:pointer;-webkit-tap-highlight-color:transparent}
.jump-latest:active{transform:scale(.92)}
.jump-latest svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.jump-dot{position:absolute;top:2px;right:2px;width:10px;height:10px;border-radius:50%;background:var(--rose);border:2px solid var(--surface)}
/* 搜尋結果清單開著時訊息區收起，按鈕一起藏 */
.search-collapsed + .jump-anchor{display:none}
</style>

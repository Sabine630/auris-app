<template>
  <!-- Date Separator -->
  <div v-if="sep" class="chat-date-sep">{{ fmtDateSep(m.createdAt) }}</div>

  <!-- Heart Voice Insert -->
  <div v-if="m.type === 'hv'" class="hv-inline">
    <div class="hv-label">heart voice</div>
    <div class="hv-text">{{ m.content }}</div>
  </div>

  <!-- 輕觸互動動作行（P96）：置中系統式短行 -->
  <div v-else-if="m.type === 'touch'" class="touch-line">{{ touchLineText(m) }}</div>

  <!-- User Message -->
  <div v-else-if="m.role === 'user'" class="msg-with-av me-side">
    <div v-if="!cont" class="msg-av">
      <img v-if="meAvatar && meAvatar.startsWith('data:')" :src="meAvatar" style="width:100%;height:100%;object-fit:cover;border-radius:8px">
      <span v-else>{{ meAvatar || '🙂' }}</span>
    </div>
    <div v-else class="msg-av-spacer"></div>
    <div class="msg me">
      <img v-if="m.image" :src="m.image" class="msg-image msg-image-me" @click="viewImage(m.image)" />
      <div class="msg-bubble" :data-msg-id="m.id" data-role="user" v-html="m.content ? formatContent(m.content, globalStore.chatFormatStyle) : ''" @touchstart="startPress($event, m)" @touchmove="cancelPress" @touchend="cancelPress" @touchcancel="cancelPress" @mousedown="startPress($event, m)" @mousemove="cancelPress" @mouseup="cancelPress" @mouseleave="cancelPress" @contextmenu.prevent v-show="!!m.content"></div>
      <div v-if="m.reaction" class="msg-reaction" @click="removeReaction(m)">{{ m.reaction }}</div>
      <div v-if="last" class="msg-time"><span v-if="read" class="msg-read">已讀</span>{{ fmtT(m.createdAt) }}</div>
    </div>
  </div>

  <!-- AI Message -->
  <template v-else>
    <div v-if="!cont" class="msg-with-av">
      <div class="msg-av" @touchstart="startAvatarPress" @touchmove="cancelAvatarPress" @touchend="cancelAvatarPress" @touchcancel="cancelAvatarPress" @mousedown="startAvatarPress" @mousemove="cancelAvatarPress" @mouseup="cancelAvatarPress" @mouseleave="cancelAvatarPress" @contextmenu.prevent>
        <img v-if="cAvatar && cAvatar.startsWith('data:')" :src="cAvatar" style="width:100%;height:100%;object-fit:cover;border-radius:8px">
        <span v-else>{{ cAvatar || '🌸' }}</span>
      </div>
      <div class="msg them">
        <div class="msg-bubble" :class="{ streaming: m.isStreaming }" :data-msg-id="m.id" data-role="assistant" v-html="formatContent(m.content, globalStore.chatFormatStyle)" @touchstart="startPress($event, m)" @touchmove="cancelPress" @touchend="cancelPress" @touchcancel="cancelPress" @mousedown="startPress($event, m)" @mousemove="cancelPress" @mouseup="cancelPress" @mouseleave="cancelPress" @contextmenu.prevent></div>
        <div v-if="m.reaction" class="msg-reaction" @click="removeReaction(m)">{{ m.reaction }}</div>
        <div v-if="last" class="msg-time">{{ fmtT(m.createdAt) }}</div>
      </div>
    </div>
    <div v-else class="msg-cont them">
      <div class="msg-bubble" :class="{ streaming: m.isStreaming }" :data-msg-id="m.id" data-role="assistant" v-html="formatContent(m.content, globalStore.chatFormatStyle)" @touchstart="startPress($event, m)" @touchmove="cancelPress" @touchend="cancelPress" @touchcancel="cancelPress" @mousedown="startPress($event, m)" @mousemove="cancelPress" @mouseup="cancelPress" @mouseleave="cancelPress" @contextmenu.prevent></div>
      <div v-if="m.reaction" class="msg-reaction msg-reaction-cont" @click="removeReaction(m)">{{ m.reaction }}</div>
      <div v-if="last" class="msg-time">{{ fmtT(m.createdAt) }}</div>
    </div>
  </template>
</template>

<script setup>
// P144：單則訊息。獨立成元件後，輸入框打字、別則串流或編輯時，這一則不會重繪。
import { inject } from 'vue';
import { formatContent } from '../services/format.js';
import { globalStore } from '../store/index.js';

defineProps({
  m: { type: Object, required: true },
  cont: Boolean,  // 接在同一人上一則後面（不重畫頭像）
  last: Boolean,  // 同組最後一則（掛時間）
  sep: Boolean,   // 前面要日期分隔
  read: Boolean,  // 掛「已讀」
  meAvatar: { type: String, default: '' },
  cAvatar: { type: String, default: '' },
});

const { startPress, cancelPress, startAvatarPress, cancelAvatarPress, touchLineText, viewImage, removeReaction } = inject('chatRowActions');

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
function fmtDateSep(ts) {
  const d = new Date(ts);
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日　星期${WEEKDAYS[d.getDay()]}`;
}
function fmtT(ts) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
}
</script>

<style scoped>
/* ── Date Separator ── */
.chat-date-sep {
  text-align: center;
  font-size: 11px;
  font-weight: 300;
  color: var(--text-3);
  padding: 12px 0 4px;
  letter-spacing: .04em;
}

/* 頭像要接長按手勢：擋掉 iOS 長按 <img> 的原生圖片預覽與選取/拖曳 */
.msg-av {
  -webkit-touch-callout: none;
  -webkit-user-select: none;
  user-select: none;
}
.msg-av img {
  pointer-events: none;
  -webkit-user-drag: none;
}
.touch-line {
  text-align: center;
  font-size: 11.5px;
  font-weight: 300;
  color: var(--text-3);
  padding: 8px 0 2px;
  letter-spacing: .04em;
}
/* ── 已讀指示（P96）── */
.msg-read { margin-right: 5px; color: var(--text-3); }

.msg-image {
  display: block;
  max-width: 200px;
  max-height: 200px;
  border-radius: 10px;
  object-fit: cover;
  cursor: zoom-in;
  margin-bottom: 4px;
  border: .5px solid rgba(0,0,0,.08);
}
.msg-image-me { margin-left: auto; }

.msg-bubble.streaming::after {
  content: '▍';
  display: inline-block;
  margin-left: 1px;
  color: var(--text-3);
  font-size: .85em;
  vertical-align: baseline;
  opacity: .7;
}

.msg-bubble.search-hit {
  animation: search-flash 1.6s ease;
}
@keyframes search-flash {
  0%, 100% { box-shadow: 0 0 0 0 transparent; }
  20%, 60% { box-shadow: 0 0 0 2px var(--rose); }
}
</style>

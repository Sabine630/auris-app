<template>
  <div class="page active" id="pg-diary-detail">
    <div class="ph">
      <div class="ph-back" @click="$router.back()"><svg viewBox="0 0 8 14"><path d="M7 1L1 7L7 13"/></svg>返回</div>
      <div class="ph-title">日記</div>
      <div></div>
    </div>
    <div v-if="diary" id="diary-detail-content">
      <div class="diary-detail-header">
        <div class="diary-detail-av-row">
          <div class="diary-detail-av">
            <img v-if="avatar && avatar.startsWith('data:')" :src="avatar" style="width:100%;height:100%;object-fit:cover;border-radius:10px">
            <span v-else>{{ avatar || '🌸' }}</span>
          </div>
          <div>
            <div class="diary-detail-name">{{ charName }}</div>
            <div class="diary-detail-date">{{ fmtDate(diary.date) }}</div>
          </div>
          <span style="margin-left:auto;font-size:22px">{{ diary.mood || '📔' }}</span>
        </div>
        <div class="diary-detail-title">{{ title }}</div>
      </div>
      <div class="diary-detail-body" v-html="bodyHtml"></div>
      <button class="diary-gen-btn diary-rewrite-btn" @click="doRewrite" :disabled="isRewriting" :style="isRewriting ? 'opacity:.6' : ''">
        <svg viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
        <span>{{ isRewriting ? '重寫中…' : '重寫這篇' }}</span>
      </button>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { dbGet } from '../services/db.js';
import { formatContent } from '../services/format.js';
import { rewriteDiary } from '../services/contentEngine.js';
import { messagesOfDay } from '../services/diaryDay.js';
import { dbIdx } from '../services/db.js';

const route = useRoute();
const router = useRouter();
const diaryId = route.params.id;

const diary = ref(null);
const charName = ref('');
const avatar = ref('');

onMounted(async () => {
  const d = await dbGet('diary', diaryId);
  if (!d) { router.push('/diary'); return; }
  diary.value = d;
  const c = await dbGet('characters', d.charId);
  if (c) { charName.value = c.name; avatar.value = c.avatar; }
});

// P143：重寫這篇。離開頁面後就算 AI 回來了也不覆蓋。
const isRewriting = ref(false);
let isAsking = false;
let left = false;
onUnmounted(() => { left = true; });

const NO_CHAT_MSG = '那天的聊天紀錄已經不在了，沒有內容可以重寫，原本的日記保留';

async function doRewrite() {
  if (isRewriting.value || isAsking) return;
  isAsking = true;
  try {
    const msgs = await dbIdx('messages', 'charId', diary.value.charId);
    if (!messagesOfDay(msgs, diary.value.date).length) { window.toast_(NO_CHAT_MSG); return; }
    const ok = await window.confirm_('重寫這篇日記？新的內容會取代目前這一篇，並使用一次 AI 額度。');
    if (!ok || left) return;
  } finally {
    isAsking = false;
  }

  isRewriting.value = true;
  try {
    const res = await rewriteDiary(diaryId, { shouldCommit: () => !left });
    if (res.status === 'ok') { diary.value = res.entry; window.toast_('日記已重寫'); }
    else if (res.status === 'no_chat') window.toast_(NO_CHAT_MSG);
    else if (res.status === 'empty') window.toast_('沒有寫成，原本的日記保留');
    else if (res.status === 'busy') window.toast_('上一次的重寫還在進行，請稍候');
  } catch (err) {
    window.toast_('重寫失敗，原本的日記保留：' + err.message);
  } finally {
    isRewriting.value = false;
  }
}

const title = computed(() => {
  if (!diary.value) return '';
  const lines = diary.value.content.split('\n').filter(l => l.trim());
  return (lines[0] || '日記').replace(/\*\*/g, '').replace(/\*/g, '').replace(/^#+\s*/, '');
});

const bodyHtml = computed(() => {
  if (!diary.value) return '';
  const lines = diary.value.content.split('\n').filter(l => l.trim());
  const body = lines.slice(1).join('\n').trim();
  return formatContent(body);
});

function fmtDate(dateStr) {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-');
  const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
  const dt = new Date(+y, +m - 1, +d);
  return `${y} 年 ${+m} 月 ${+d} 日　星期${weekdays[dt.getDay()]}`;
}
</script>

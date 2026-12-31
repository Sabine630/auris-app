<template>
  <!-- 角色回覆就地編輯（P136）：只給角色訊息用，使用者側維持「編輯並重傳」不動。
       P143 拆成元件：草稿留在這裡，打字不會讓整個訊息列表重繪。 -->
  <template v-if="msg">
    <div class="menu-overlay" @click="close"></div>
    <div class="bottom-menu">
      <div style="padding:20px 16px 8px;text-align:center">
        <div style="font-weight:500;font-size:15px;margin-bottom:6px">編輯內容</div>
        <div style="font-size:12px;color:var(--text-3);font-weight:300;line-height:1.6">
          只改這則訊息的文字，不會觸發重新生成，也不影響其他訊息。
        </div>
      </div>
      <div style="padding:0 16px 8px">
        <textarea class="edit-content-ta" v-model="text" rows="5"></textarea>
      </div>
      <div style="display:flex;gap:10px;padding:12px 16px 20px">
        <button @click="close"
          style="flex:1;padding:12px;border-radius:12px;background:var(--surface);color:var(--text);border:.5px solid var(--border);font-size:14px;font-weight:400;cursor:pointer">取消</button>
        <button @click="submit" :disabled="!text.trim()"
          style="flex:1;padding:12px;border-radius:12px;background:var(--rose);color:#fff;border:none;font-size:14px;font-weight:500;cursor:pointer">儲存</button>
      </div>
    </div>
  </template>
</template>

<script setup>
import { ref, shallowRef } from 'vue';

// save(msg, text) → Promise<boolean>；false 代表沒存成，彈窗與草稿保留
const props = defineProps({ save: { type: Function, required: true } });

const msg = shallowRef(null);
const text = ref('');
let saving = false;

function open(m) { text.value = m.content; msg.value = m; }
function close() { msg.value = null; text.value = ''; }

async function submit() {
  if (saving || !msg.value) return;
  saving = true;
  try {
    const target = msg.value;
    if (await props.save(target, text.value) && msg.value === target) close();
  } finally {
    saving = false;
  }
}

defineExpose({ open, close });
</script>

<style scoped>
.edit-content-ta {
  width: 100%;
  box-sizing: border-box;
  font-family: var(--font);
  font-size: 12px;
  font-weight: 300;
  color: var(--text);
  background: var(--surface);
  border: .5px solid var(--border-2);
  border-radius: 8px;
  padding: 7px 10px;
  outline: none;
  resize: none;
  line-height: 1.5;
  -webkit-user-select: text;
  user-select: text;
}
</style>

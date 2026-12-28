// 模型清單 composable（P138；P141 改為「不自動送金鑰」）：API 設定頁與 Onboarding 共用。
//
// 金鑰只會在兩種情況送出：
//   (a) 頁面載入完成時，用「已儲存」的 provider＋base＋key 抓一次（與聊天用的目的地相同）—— loadSaved
//   (b) 使用者按「更新清單」—— refresh
// 切換服務商、打金鑰、改位址只做一件事：作廢進行中的請求、清掉舊清單、退回內建清單，絕不自動發請求
// （否則舊金鑰會被送到別家、打到一半的自訂位址也會收到金鑰）。
import { ref, computed, watch, nextTick, onBeforeUnmount } from 'vue';
import {
  getBuiltinModels, mergeModelList, fetchProviderModels, hasPlausibleKey, looksLikeJsonKey, describeModelListTarget,
} from '../services/modelCatalog.js';

// getters：{ provider, apiKey, apiBase?, selected? } 皆為 () => value
export function useModelList({ provider, apiKey, apiBase = () => '', selected = () => '' }) {
  const fetched = ref(null);
  const loading = ref(false);
  const failed = ref(false);   // 最近一次「按更新清單」是否失敗（畫面提示用）
  let seq = 0;
  let version = 0;             // 任一欄被改動就 +1：loadSaved 用來判斷「讀取途中使用者動過」
  let ctrl = null;

  const models = computed(() => mergeModelList(getBuiltinModels(provider()), fetched.value, selected()));

  // 能不能按「更新清單」：非 Vertex、金鑰夠長、金鑰不像 JSON。
  const canRefresh = computed(() => provider() !== 'vertex' && hasPlausibleKey(apiKey()) && !looksLikeJsonKey(apiKey()));
  // 按下去金鑰會送到哪個網域（給按鈕下方的小字）
  const targetHost = computed(() => describeModelListTarget(provider(), apiBase()));

  function invalidate() {
    version++; seq++;
    ctrl?.abort(); ctrl = null;
    loading.value = false;
    failed.value = false;
    fetched.value = null;
  }

  async function fetchWith({ provider: p, apiKey: k, apiBase: b }, { manual }) {
    const mySeq = ++seq;
    ctrl?.abort();
    ctrl = new AbortController();
    loading.value = true;
    failed.value = false;
    const list = await fetchProviderModels({ provider: p, apiKey: k, apiBase: b, signal: ctrl.signal });
    if (mySeq !== seq) return null; // 已被改動作廢：舊回應不寫回
    loading.value = false;
    fetched.value = list;
    if (manual && !list) failed.value = true;
    return list;
  }

  // 使用者按「更新清單」
  function refresh() {
    if (!canRefresh.value) return Promise.resolve(null);
    return fetchWith({ provider: provider(), apiKey: apiKey(), apiBase: apiBase() }, { manual: true });
  }

  // 頁面載入：read() 一次讀齊三個值；讀取途中使用者動過任何一欄就不套用也不抓。
  // apply(saved) 由呼叫端把值放進畫面的欄位。回傳是否有抓。
  async function loadSaved(read, apply) {
    const v0 = version;
    const saved = await read();
    if (version !== v0) return false;
    apply(saved);
    await nextTick(); // 等 apply 觸發的作廢（watch）跑完，再用已儲存的組合抓
    if (!saved || saved.provider === 'vertex' || !hasPlausibleKey(saved.apiKey) || looksLikeJsonKey(saved.apiKey)) return false;
    await fetchWith(saved, { manual: false });
    return true;
  }

  watch([provider, apiKey, apiBase], invalidate);
  onBeforeUnmount(() => { ctrl?.abort(); seq++; });

  return { models, loading, failed, canRefresh, targetHost, refresh, loadSaved };
}

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, nextTick } from 'vue';

// useModelList（P141）：金鑰只在「載入時用已儲存組合抓一次」與「使用者按更新清單」兩種情況送出。
// 切換服務商、打金鑰、改位址只作廢進行中的請求並退回內建，絕不自動發請求。

vi.mock('../demoMode.js', () => ({ isDemo: () => false }));
vi.mock('../db.js', () => ({ getSetting: vi.fn() }));
vi.mock('../diag.js', () => ({ logError: vi.fn(), sanitizeCode: (s) => s }));

const { useModelList } = await import('../../composables/useModelList.js');
const { clearModelListCache } = await import('../modelCatalog.js');

const FULL = 'sk-test-0123456789abcdefghij';
const SA_JSON = JSON.stringify({ type: 'service_account', project_id: 'p', private_key: '-----BEGIN PRIVATE KEY-----\nMIIE...\n-----END PRIVATE KEY-----\n' });

beforeEach(() => { vi.useFakeTimers(); clearModelListCache(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

function setup({ provider: p = 'openai', key = '', base = '' } = {}) {
  const provider = ref(p);
  const apiKey = ref(key);
  const apiBase = ref(base);
  const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: [{ id: 'gpt-9-new' }] }) }));
  vi.stubGlobal('fetch', fetchMock);
  const api = useModelList({ provider: () => provider.value, apiKey: () => apiKey.value, apiBase: () => apiBase.value, selected: () => 'gpt-5.4-mini' });
  return { provider, apiKey, apiBase, fetchMock, ...api };
}
const settle = async (ms = 3000) => { await nextTick(); await vi.advanceTimersByTimeAsync(ms); };

describe('不會自動送出金鑰', () => {
  it('換服務商：舊金鑰不會被送到另一家', async () => {
    const { provider, fetchMock } = setup({ key: FULL });
    for (const p of ['anthropic', 'google', 'openrouter', 'openai']) { provider.value = p; await settle(); }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('改自訂位址（逐字輸入）：不送', async () => {
    const { apiBase, fetchMock } = setup({ key: FULL });
    for (const ch of 'https://evil.example/v1') { apiBase.value += ch; await settle(100); }
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('逐字打金鑰、貼上完整金鑰：不送', async () => {
    const { apiKey, fetchMock } = setup();
    for (const n of [1, 5, 10, 19, 28]) { apiKey.value = FULL.slice(0, n); await settle(900); }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('從 Vertex 切到別家：整份 service account JSON 不會被當成 Bearer 送出', async () => {
    const { provider, fetchMock } = setup({ provider: 'vertex', key: SA_JSON });
    provider.value = 'openai'; await settle();
    provider.value = 'anthropic'; await settle();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('改動會作廢進行中的請求並退回內建清單（舊回應不會寫回來）', async () => {
    const { provider, models, refresh, fetchMock } = setup({ key: FULL });
    let release;
    fetchMock.mockImplementationOnce(() => new Promise((res) => { release = () => res({ ok: true, status: 200, json: async () => ({ data: [{ id: 'old-provider-model' }] }) }); }));
    const p = refresh();
    await nextTick();
    provider.value = 'anthropic'; await nextTick();
    release(); await p; await settle(10);
    expect(models.value.map(m => m.id)).not.toContain('old-provider-model');
  });
});

describe('載入已儲存設定時抓一次', () => {
  it('用「已儲存」的同一組 provider＋base＋key 抓，只抓一次，目的地正確', async () => {
    const { provider, apiKey, apiBase, fetchMock, loadSaved, models } = setup();
    const ok = await loadSaved(async () => ({ provider: 'anthropic', apiKey: FULL, apiBase: 'https://proxy.test/v1' }),
      (s) => { provider.value = s.provider; apiKey.value = s.apiKey; apiBase.value = s.apiBase; });
    await settle();
    expect(ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://proxy.test/v1/models?limit=1000');
    expect(fetchMock.mock.calls[0][1].headers['x-api-key']).toBe(FULL);
    expect(models.value.map(m => m.id)).toContain('gpt-9-new');
  });

  it('讀取途中使用者動過任何一欄：不抓、也不覆蓋使用者輸入', async () => {
    const { provider, apiKey, fetchMock, loadSaved } = setup();
    let finishRead;
    const pending = loadSaved(() => new Promise(res => { finishRead = () => res({ provider: 'openai', apiKey: FULL, apiBase: '' }); }),
      (s) => { provider.value = s.provider; apiKey.value = s.apiKey; });
    apiKey.value = 'typing'; await nextTick(); // 使用者在讀取途中打字
    finishRead();
    expect(await pending).toBe(false);
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(apiKey.value).toBe('typing');
  });

  it('已儲存的是 Vertex：不抓', async () => {
    const { provider, apiKey, fetchMock, loadSaved } = setup();
    await loadSaved(async () => ({ provider: 'vertex', apiKey: SA_JSON, apiBase: '' }), (s) => { provider.value = s.provider; apiKey.value = s.apiKey; });
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('按「更新清單」才抓', () => {
  it('按下去只抓一次，目的地與金鑰是目前畫面上的組合', async () => {
    const { fetchMock, refresh, models, loading, failed } = setup({ provider: 'openrouter', key: FULL, base: 'https://or.proxy.test/api/v1' });
    const p = refresh();
    expect(loading.value).toBe(true);
    await p;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://or.proxy.test/api/v1/models');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${FULL}`);
    expect(loading.value).toBe(false);
    expect(failed.value).toBe(false);
    expect(models.value.map(m => m.id)).toContain('gpt-9-new');
  });

  it('失敗：failed 為真、清單維持內建；金鑰看起來是 JSON 的非 Vertex 不送', async () => {
    const a = setup({ key: FULL });
    a.fetchMock.mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}) });
    await a.refresh();
    expect(a.failed.value).toBe(true);
    const b = setup({ provider: 'openai', key: SA_JSON });
    expect(b.canRefresh.value).toBe(false);
    await b.refresh();
    expect(b.fetchMock).not.toHaveBeenCalled();
  });

  it('Vertex 或沒金鑰：不能按', () => {
    expect(setup({ provider: 'vertex', key: SA_JSON }).canRefresh.value).toBe(false);
    expect(setup({ key: '' }).canRefresh.value).toBe(false);
    expect(setup({ key: FULL }).canRefresh.value).toBe(true);
  });
});

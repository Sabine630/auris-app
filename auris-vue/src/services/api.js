import { callLLM, resolveLLMConfig } from './llm.js';

export async function fetchWithTimeout(url, opts = {}, timeoutMs = 90000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  // 合併呼叫端自帶的 signal（例如可手動中斷的主動訊息串流）：逾時或外部 abort 任一觸發都中斷請求。
  const ext = opts.signal;
  if (ext) {
    if (ext.aborted) controller.abort();
    else ext.addEventListener('abort', () => controller.abort(), { once: true });
  }
  const { signal: _ext, ...rest } = opts;
  return fetch(url, { ...rest, signal: controller.signal })
    .finally(() => clearTimeout(timer))
    .catch((e) => {
      if (e.name === 'AbortError') {
        // 外部主動中斷 → 保留 AbortError 讓上層辨識（auto-interrupt）；逾時 → request_timeout
        if (ext && ext.aborted) throw e;
        throw new Error('request_timeout');
      }
      throw e;
    });
}

// Vertex AI: OAuth2 token cache。cache 必須綁定 service account 身分；否則使用者
// 切換帳號後，可能在舊 token 到期前把請求送成上一個帳號。
let _vtok = null, _vtokExp = 0, _vtokIdentity = null;
const VERTEX_TOKEN_SKEW_MS = 60_000;

function _b64url(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let str = '';
  for (const b of bytes) str += String.fromCharCode(b);
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

async function _vertexCredentialIdentity(saObj) {
  const projectId = String(saObj?.project_id || '');
  const email = String(saObj?.client_email || '');
  const privateKey = String(saObj?.private_key || '').replace(/\r\n/g, '\n').trim();
  if (!projectId || !email || !privateKey) throw new Error('Vertex service account 格式不完整');

  // 只在記憶體保存不可逆指紋，不把私鑰原文放進 cache key／log。
  const source = new TextEncoder().encode(`${projectId}\0${email}\0${privateKey}`);
  return _b64url(await crypto.subtle.digest('SHA-256', source));
}

export async function getVertexToken(sa) {
  const saObj = typeof sa === 'string' ? JSON.parse(sa) : sa;
  const identity = await _vertexCredentialIdentity(saObj);
  if (_vtok && identity === _vtokIdentity && Date.now() < _vtokExp) return _vtok;

  const now = Math.floor(Date.now() / 1000);
  const header = _b64url(new TextEncoder().encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const payload = _b64url(new TextEncoder().encode(JSON.stringify({
    iss: saObj.client_email,
    sub: saObj.client_email,
    aud: 'https://oauth2.googleapis.com/token',
    scope: 'https://www.googleapis.com/auth/cloud-platform',
    iat: now, exp: now + 3600
  })));

  const pemKey = saObj.private_key.replace(/-----[^-]+-----/g, '').replace(/\s/g, '');
  const keyBytes = Uint8Array.from(atob(pemKey), c => c.charCodeAt(0));
  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8', keyBytes.buffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false, ['sign']
  );

  const sigInput = `${header}.${payload}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', cryptoKey, new TextEncoder().encode(sigInput));
  const jwt = `${sigInput}.${_b64url(sig)}`;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${jwt}`
  });
  const data = await res.json();
  if (!data.access_token) {
    const code = typeof data.error === 'string' ? data.error : `HTTP ${res.status}`;
    throw new Error(`Vertex token 取得失敗（${code}）`);
  }

  _vtok = data.access_token;
  _vtokIdentity = identity;
  const expiresMs = Number(data.expires_in) * 1000;
  const lifetimeMs = Number.isFinite(expiresMs) && expiresMs > 0 ? expiresMs : 3_600_000;
  const safetyMs = Math.min(VERTEX_TOKEN_SKEW_MS, lifetimeMs * 0.1);
  _vtokExp = Date.now() + Math.max(0, lifetimeMs - safetyMs);
  return _vtok;
}

// 各 provider 未設定 api_model 時的預設款（僅在 onboarding/設定頁未寫入時作為保底）。
// 皆為當下該家「中階主力、非 preview」的現行模型；provider 值：openai/anthropic/google/openrouter/vertex。
export function getDefModel(provider) {
  if (provider === 'anthropic') return 'claude-sonnet-5';
  if (provider === 'google') return 'gemini-3.5-flash';
  if (provider === 'vertex') return 'gemini-2.5-flash';   // Vertex 上以 2.5 為穩定可用款
  if (provider === 'openrouter') return 'openai/gpt-4o-mini';
  return 'gpt-5.4-mini';
}

// GPT-5 系列與 o 系列是「推理型」模型：只接受 temperature 預設值(1)，並會拒絕 frequency/presence_penalty。
// 對這些模型一律不送取樣參數（送了會 400）。用模型名判斷即可，跨 provider 通用（含 openrouter 的 openai/ 前綴）。
// P138：模型清單改為動態後會遇到沒見過的新命名，所以不只認 gpt-5，而是 gpt-5 以後所有世代
// （gpt-6、gpt-10…，gpt-4／gpt-4o／gpt-3.5 不算）與 o 系列（o1、o3、o10…）。
// 未知命名一律走「有送取樣參數」的舊路徑——一般聊天模型都接受；只有確認屬推理型才省略。
export function isReasoningModel(model) {
  const m = String(model || '');
  if (/(?:^|\/)o[1-9]\d*(?![a-z\d])/i.test(m)) return true;
  const gpt = /(?:^|\/)gpt-(\d+)(?!\d)/i.exec(m);
  if (!gpt) return false;
  const major = Number(gpt[1]);
  return major >= 5 && major <= 20; // 上限排除 Azure 的 gpt-35-turbo 這類「3.5」寫法
}

// 非串流一次性請求的薄包裝（貼文/日記/心聲/摘要/背景主動訊息等走這裡）。
// provider 分支已全數收斂進 llm.js 的 callLLM；此處只負責拆 system 訊息與帶入預設取樣參數。
export async function sendLLMRequest(messages, customConfig = {}) {
  const config = await resolveLLMConfig();
  if (!config.apiKey) throw new Error('API 金鑰未設定');

  const sysMsg = messages.find(m => m.role === 'system');
  const chatMsgs = messages.filter(m => m.role !== 'system');

  const { fullText, truncated } = await callLLM({
    ...config,
    system: sysMsg?.content || '',
    messages: chatMsgs,
    maxTokens: customConfig.max_tokens ?? 800,
    temperature: customConfig.temperature ?? 0.8,
    stream: false,
    // openai 非推理型沿用固定 penalty 預設（callLLM 內只在 provider==='openai' 時帶上）
    extra: {
      frequency_penalty: customConfig.frequency_penalty ?? 0.5,
      presence_penalty: customConfig.presence_penalty ?? 0.2,
    },
  });
  // P143：覆蓋既有內容的呼叫端（日記重寫）不接受被截斷的半篇
  if (customConfig.requireComplete && truncated) throw new Error('回覆被截斷，請再試一次');
  return fullText;
}

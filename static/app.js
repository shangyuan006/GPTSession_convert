const samples = {
  session: '{\n  "type": "codex",\n  "access_token": "demo-openai-access",\n  "refresh_token": "demo-openai-refresh",\n  "id_token": "demo-openai-id",\n  "email": "demo@example.com",\n  "account_id": "acct_demo"\n}',
  cpa: '{\n  "api_key": "sk-demo-session-key",\n  "model": "gpt-4o-mini",\n  "base_url": "https://api.openai.com/v1",\n  "note": "demo account"\n}',
  sub2cpa: '{\n  "exported_at": "2026-07-18T08:00:00.000Z",\n  "proxies": [],\n  "accounts": [{\n    "name": "demo-account",\n    "platform": "codex",\n    "type": "oauth",\n    "concurrency": 10,\n    "priority": 1,\n    "credentials": {\n      "access_token": "eyJhbGciOi...demo-access",\n      "id_token": "eyJhbGciOi...demo-id",\n      "refresh_token": "demo-refresh-token",\n      "email": "demo@example.com"\n    },\n    "extra": { "email": "demo@example.com" }\n  }]\n}',
  codex: '{\n  "id": "codex-demo",\n  "access_token": "sk-codex-demo",\n  "email": "demo@example.com",\n  "base_url": "https://api.openai.com/v1"\n}',
  axonhub: '{\n  "name": "axon-demo",\n  "token": "sk-axon-demo",\n  "endpoint": "https://api.openai.com/v1",\n  "model": "gpt-4o"\n}',
  router9: '{\n  "key": "sk-router-demo",\n  "url": "https://9router.com/v1",\n  "model": "gpt-4o-mini"\n}',
  cockpit: '{\n  "provider": "openai",\n  "apiKey": "sk-cockpit-demo",\n  "baseURL": "https://api.openai.com/v1",\n  "defaultModel": "gpt-4o"\n}',
};
const state = { mode: 'session', result: null, history: [], batchOutputs: [], batchAccounts: [], verifications: [] };
let resultGenerationV2 = 0;
let oauthResultV2 = '';
let verificationViewV2 = null;
let verificationFilterV2 = 'all';
let verificationPageV2 = 0;
const VERIFICATION_PAGE_SIZE_V2 = 100;
const MAX_INPUT_FILE_BYTES_V2 = 50 * 1024 * 1024;
const MAX_SELECTED_BYTES_V2 = 100 * 1024 * 1024;
const MAX_INPUT_FILES_V2 = 100;
const MAX_IMPORTED_RECORDS_V2 = SessionForgeCredentials.maxRecords;
const MAX_ZIP_ENTRY_BYTES_V2 = 20 * 1024 * 1024;
const MAX_ZIP_TOTAL_BYTES_V2 = 50 * 1024 * 1024;
const $ = id => document.getElementById(id);
function showToast(message) { const t = $('toast'); t.textContent = message; t.classList.add('show'); clearTimeout(showToast.timer); showToast.timer = setTimeout(() => t.classList.remove('show'), 2200); }
async function copyText(value) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try { await navigator.clipboard.writeText(value); return; } catch (_) {}
  }
  const input = document.createElement('textarea');
  input.value = value;
  input.setAttribute('readonly', '');
  input.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
  document.body.appendChild(input);
  input.select();
  const copied = typeof document.execCommand === 'function' && document.execCommand('copy');
  input.remove();
  if (!copied) throw new Error('clipboard_unavailable');
}
async function copyWithToast(value, successMessage) {
  try { await copyText(value); showToast(successMessage); }
  catch (_) { showToast('复制失败，请手动选择文本复制'); }
}
function clean(obj) { if (Array.isArray(obj)) return obj.map(clean); if (!obj || typeof obj !== 'object') return obj; const out = {}; Object.entries(obj).forEach(([k,v]) => { const nv = clean(v); if (!$('stripCheck').checked || (nv !== null && nv !== '')) out[k] = nv; }); return out; }
function first(obj, keys, fallback = '') { for (const key of keys) { const parts = key.split('.'); let value = obj; for (const part of parts) value = value && value[part]; if (value !== undefined && value !== null && value !== '') return value; } return fallback; }
function scalar(value, fallback = '') { return ['string', 'number', 'boolean'].includes(typeof value) ? value : fallback; }
const formatNames = { session: 'OpenAI / Grok OAuth', cpa: 'CPA', sub2api: 'Sub2API', codexmanager: 'Codex-Manager', codex: 'Codex CLI', codex2api: 'Codex2API', grok: 'Grok CLI', grok2api: 'Grok2API', axonhub: 'AxonHub', router9: '9router', cockpit: 'Cockpit' };
const formatProviders = { cpa: ['openai','xai'], sub2api: ['openai','xai'], codexmanager: ['openai'], codex: ['openai'], codex2api: ['openai'], grok: ['xai'], grok2api: ['xai'], axonhub: ['openai','xai'], router9: ['openai','xai'], cockpit: ['openai','xai'] };
function invalidateResultV2({ status = 'IDLE', resetVerification = true } = {}) {
  resultGenerationV2 += 1;
  state.result = null;
  state.resultRoute = null;
  state.batchOutputs = [];
  state.batchAccounts = [];
  state.verifications = [];
  $('copyBtn').disabled = true;
  $('downloadBtn').disabled = true;
  $('oauthCopyBtn').disabled = true;
  $('oauthResultBtn').disabled = true;
  if (oauthResultV2) {
    oauthResultV2 = '';
    setOauthStageV2('stale', '输入或选项已改变，原 OAuth 配置已清除。请重新转换或登录。');
  }
  $('outputBox').innerHTML = '<div class="output-empty"><strong>等待转换</strong>结果会显示在这里</div>';
  $('lineCount').textContent = '—';
  $('byteCount').textContent = '—';
  $('statusText').textContent = status;
  $('outputBox').setAttribute('aria-busy', String(status === 'VERIFY' || status === 'IMPORT'));
  $('conversionError').hidden = true;
  $('conversionError').textContent = '';
  if (resetVerification && typeof resetVerificationV2 === 'function') resetVerificationV2();
}
function storeResultStateV2(result, outputs = [], accounts = []) {
  state.result = result;
  state.resultRoute = { source: state.source, target: state.target };
  state.batchOutputs = outputs;
  state.batchAccounts = accounts;
  state.verifications = [];
  $('copyBtn').disabled = !result;
  $('downloadBtn').disabled = !result;
}
function setRoute(source, target) {
  $('inputText').value = '';
  const nextTarget = refreshTargetOptions(source, target);
  state.source = source;
  state.target = nextTarget;
  state.mode = source === 'sub2api' ? 'sub2cpa' : source;
  $('sourceFormat').textContent = formatNames[source];
  $('sessionFetchBtn').hidden = source !== 'session';
  $('inputTitle').textContent = source === 'session' ? '粘贴 OpenAI / Grok OAuth JSON / JSONL' : '粘贴 ' + formatNames[source] + ' 内容';
  $('inputMeta').textContent = source === 'session' ? 'INPUT / OAUTH JSON' : 'INPUT / ' + source.toUpperCase();
  $('outputTitle').textContent = formatNames[nextTarget] + ' 配置';
  invalidateResultV2();
}
function setMode(mode) { const presets = { session: ['session','cpa'], cpa: ['cpa','sub2api'], sub2cpa: ['sub2api','cpa'], codexmanager: ['codexmanager','cpa'], codex: ['codex','cpa'], codex2api: ['codex2api','cpa'], grok: ['grok','grok2api'], grok2api: ['grok2api','grok'], axonhub: ['axonhub','cpa'], router9: ['router9','cpa'], cockpit: ['cockpit','cpa'] }; const pair = presets[mode] || ['session','cpa']; document.querySelectorAll('.mode-tab').forEach(t => { const selected = t.dataset.mode === mode; t.classList.toggle('active', selected); t.setAttribute('aria-selected', String(selected)); t.tabIndex = selected ? 0 : -1; }); setRoute(pair[0], pair[1]); }
function addHistory(text, route) { state.history.unshift({ ...route, bytes: new Blob([text]).size, time: new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'}) }); state.history = state.history.slice(0,4); $('historyList').innerHTML = state.history.map((h,i) => `<div class="history-row"><div class="history-main"><div class="file-icon">JS</div><div><div class="history-name">转换结果 ${String(state.history.length-i).padStart(2,'0')}.json</div><div class="history-detail">${h.bytes} bytes · 本地生成</div></div></div><div class="history-mode">${formatNames[h.source]} → ${formatNames[h.target]}</div><div class="history-time">今天 ${h.time}</div><div class="status">DONE</div></div>`).join(''); }
function jwtPayload(token) { try { const part = String(token || '').split('.')[1]; if (!part) return {}; const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(base64urlBytesV2(part))); return payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {}; } catch (_) { return {}; } }
function parseInput(raw) {
  const text = String(raw || '').trim();
  if (!text) throw new Error('请输入内容后再转换');
  try { return JSON.parse(text); } catch (_) {}

  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (lines.length > 1) {
    try { return lines.map(line => JSON.parse(line)); }
    catch (_) {
      if (lines.some(line => /^[\[{]/.test(line))) throw new Error('JSONL 格式错误，请检查失败行');
    }
  }
  if (/^[\[{]/.test(text)) throw new Error('JSON 格式错误，请检查括号、引号和逗号');

  if (text.includes('=')) {
    const pairs = text.split(/[\n,;]+/).map(pair => pair.trim()).filter(Boolean);
    if (pairs.some(pair => pair.indexOf('=') <= 0)) throw new Error('键值格式错误，应使用 key=value');
    const out = {};
    for (const pair of pairs) {
      const index = pair.indexOf('=');
      const key = pair.slice(0, index).trim();
      const value = pair.slice(index + 1).trim();
      if (!key || !value) throw new Error('键值格式错误，不允许空键或空值');
      out[key] = value;
    }
    return out;
  }
  if (/\s/.test(text)) throw new Error('无法识别输入格式；裸 token 不能包含空白字符');
  return { token: text };
}
function renderTarget(c, target) {
  const xai = c.provider === 'xai';
  if (target === 'cpa') return clean(xai ? { type:'xai', access_token:c.access_token, refresh_token:c.refresh_token, id_token:c.id_token, token_type:c.token_type, expires_in:c.expires_in, expired:c.expired, last_refresh:c.last_refresh, email:c.email, sub:c.user_id || c.principal_id, base_url:c.base_url, token_endpoint:c.token_endpoint, redirect_uri:c.redirect_uri } : { type:'codex', email:c.email, account_id:c.account_id || '', plan_type:c.plan_type || '', id_token:c.id_token || '', access_token:c.access_token || '', refresh_token:c.refresh_token || '', session_token:c.session_token, expired:c.expired || '', last_refresh:c.last_refresh || new Date().toISOString(), disabled:false });
  if (target === 'sub2api') return { type:'sub2api-data', version:1, exported_at:new Date().toISOString(), proxies:[], accounts:[{ name:c.name || c.email || c.account_id || c.user_id || 'authconv-account', platform:xai?'grok':'openai', type:'oauth', credentials:clean({access_token:c.access_token,refresh_token:c.refresh_token,session_token:xai?undefined:c.session_token,id_token:c.id_token,expires_at:c.expired,email:c.email,chatgpt_account_id:xai?undefined:c.account_id,chatgpt_user_id:xai?undefined:c.user_id,plan_type:xai?undefined:c.plan_type,user_id:xai?c.user_id:undefined,client_id:xai?c.client_id:undefined,base_url:xai?c.base_url:undefined}), extra:{import_source:'authconv'}, priority:50, concurrency:3, auto_pause_on_expired:true}] };
  if (target === 'codexmanager') return clean({tokens:{access_token:c.access_token,refresh_token:c.refresh_token,id_token:c.id_token,account_id:c.account_id,chatgpt_account_id:c.account_id},meta:{label:c.name || c.email || c.account_id,issuer:c.issuer || 'https://auth.openai.com',workspace_id:c.workspace_id,chatgpt_account_id:c.account_id,tags:['authconv']}});
  if (target === 'codex2api') return [clean({name:c.name || c.email || c.account_id,email:c.email,refresh_token:c.refresh_token,session_token:c.session_token,access_token:c.access_token,id_token:c.id_token,account_id:c.account_id,chatgpt_account_id:c.account_id,plan_type:c.plan_type,expires_at:c.expired})];
  if (target === 'codex') return {auth_mode:'chatgpt',OPENAI_API_KEY:null,tokens:{id_token:c.id_token || '',access_token:c.access_token || '',refresh_token:c.refresh_token || '',account_id:c.account_id || ''},last_refresh:c.last_refresh || new Date().toISOString()};
  if (target === 'grok' || target === 'grok2api') {
    const key = `${c.issuer || 'https://auth.x.ai'}::${c.user_id || c.principal_id || c.client_id || 'authconv-account'}`;
    return {[key]:clean({key:c.access_token,auth_mode:'oidc',create_time:c.last_refresh,user_id:c.user_id || c.principal_id,email:c.email,principal_type:c.principal_type || 'User',principal_id:c.principal_id || c.user_id,refresh_token:c.refresh_token,expires_at:c.expired,oidc_issuer:c.issuer || 'https://auth.x.ai',oidc_client_id:c.client_id || 'b1a00492-073a-47ea-816f-4c329264a828'})};
  }
  if (target === 'axonhub') return clean({provider:xai?'xai':'openai',name:c.name || c.email || 'converted-account',email:c.email,access_token:c.access_token,refresh_token:c.refresh_token,base_url:c.base_url,model:c.model || (xai ? undefined : 'gpt-4o')});
  if (target === 'router9') return clean({accessToken:c.access_token,refreshToken:c.refresh_token,expiresAt:c.expired,testStatus:'active',providerSpecificData:{chatgptAccountId:c.account_id,chatgptPlanType:c.plan_type},id:c.account_id || c.user_id,provider:xai?'grok':'codex',authType:'oauth',name:c.name || c.email,email:c.email,priority:9,isActive:true,createdAt:c.last_refresh,updatedAt:c.last_refresh});
  if (target === 'cockpit') return clean({type:xai?'xai':'codex',email:c.email,name:c.name || c.email,account_id:c.account_id,plan_type:c.plan_type,id_token:c.id_token,access_token:c.access_token,refresh_token:c.refresh_token,session_token:c.session_token,last_refresh:c.last_refresh,expired:c.expired});
  return clean(c);
}
Object.assign(samples, { codexmanager:'{"tokens":{"access_token":"demo-access","refresh_token":"demo-refresh","id_token":"demo-id","account_id":"acct_demo"},"meta":{"label":"demo@example.com","issuer":"https://auth.openai.com","tags":["authconv"]}}', codex:'{"auth_mode":"chatgpt","OPENAI_API_KEY":null,"tokens":{"id_token":"demo-id","access_token":"demo-access","refresh_token":"demo-refresh","account_id":"acct_demo"},"last_refresh":"2026-07-19T00:00:00.000Z"}', codex2api:'[{"name":"demo@example.com","email":"demo@example.com","access_token":"demo-access","refresh_token":"demo-refresh","id_token":"demo-id","account_id":"acct_demo"}]', grok:'{"https://auth.x.ai::demo-user":{"key":"demo-xai-access","auth_mode":"oidc","user_id":"demo-user","email":"demo@example.com","principal_type":"User","principal_id":"demo-user","refresh_token":"demo-xai-refresh","oidc_issuer":"https://auth.x.ai","oidc_client_id":"b1a00492-073a-47ea-816f-4c329264a828"}}', grok2api:'{"https://auth.x.ai::demo-user":{"key":"demo-xai-access","auth_mode":"oidc","user_id":"demo-user","email":"demo@example.com","principal_type":"User","principal_id":"demo-user","refresh_token":"demo-xai-refresh","oidc_issuer":"https://auth.x.ai","oidc_client_id":"b1a00492-073a-47ea-816f-4c329264a828"}}' });
// Conversion and download handlers are attached by the phase-two pipeline below.
$('sampleBtn').addEventListener('click', () => { $('inputText').value = samples[state.mode]; invalidateResultV2(); refreshTargetFromInputV2(); showToast('已载入示例数据'); });
$('clearBtn').addEventListener('click', () => { $('inputText').value = ''; invalidateResultV2(); refreshTargetFromInputV2(); showToast('输入已清空'); });
$('copyBtn').addEventListener('click', () => { if (!state.result) return showToast('暂无可复制的结果'); copyWithToast(state.result, '已复制到剪贴板'); });
$('clearHistoryBtn').addEventListener('click', () => { state.history = []; $('historyList').innerHTML = '<div class="history-row"><div class="history-main"><div class="file-icon">JS</div><div><div class="history-name">等待第一次转换</div><div class="history-detail">本地记录会出现在这里</div></div></div><div class="history-mode">—</div><div class="history-time">—</div><div class="status">READY</div></div>'; showToast('记录已清除'); });
const modeTabsV2 = Array.from(document.querySelectorAll('.mode-tab'));
document.querySelector('.mode-tabs').setAttribute('aria-label', '源格式');
$('inputText').setAttribute('aria-label', '待转换的凭据');
$('statusText').setAttribute('role', 'status');
modeTabsV2.forEach((tab, index) => {
  tab.setAttribute('role', 'tab');
  tab.setAttribute('id', 'mode-' + tab.dataset.mode);
  tab.setAttribute('aria-controls', 'convertView');
  tab.setAttribute('aria-selected', String(index === 0));
  tab.tabIndex = index === 0 ? 0 : -1;
  tab.addEventListener('click', () => {
    setMode(tab.dataset.mode);
    $('convertView').setAttribute('aria-labelledby', 'mode-' + tab.dataset.mode);
  });
  tab.addEventListener('keydown', event => {
    let next;
    if (event.key === 'ArrowRight') next = (index + 1) % modeTabsV2.length;
    else if (event.key === 'ArrowLeft') next = (index + modeTabsV2.length - 1) % modeTabsV2.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = modeTabsV2.length - 1;
    else return;
    event.preventDefault();
    modeTabsV2[next].focus();
    modeTabsV2[next].click();
  });
});
document.querySelectorAll('[data-nav]').forEach(n => n.addEventListener('click', () => showView(n.dataset.nav)));
$('themeBtn').addEventListener('click', () => { document.body.classList.toggle('dark'); showToast('显示模式已切换'); });
function showView(view) {
  const targets = { convert: 'convertView', validate: 'verificationBar', history: 'historyView', oauth: 'oauthView' };
  const target = $(targets[view] || targets.convert);
  document.querySelectorAll('[data-nav]').forEach(button => {
    const active = button.dataset.nav === view;
    button.classList.toggle('active', active);
    button.setAttribute('aria-current', active ? 'location' : 'false');
  });
  if (view === 'oauth') target.open = true;
  const reducedMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  target.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
  target.focus?.({ preventScroll: true });
}
function isLoopbackOriginV2(origin) {
  try {
    const hostname = new URL(origin).hostname.toLowerCase();
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]';
  } catch (_) {
    return false;
  }
}
const oauthLocalCandidate = location.protocol === 'file:' || ((location.protocol === 'http:' || location.protocol === 'https:') && isLoopbackOriginV2(location.origin));
const oauthServer = location.protocol === 'file:' ? 'http://localhost:1455' : (oauthLocalCandidate ? location.origin : '');
const oauthConfig = {
  clientId: 'app_EMoamEEZ73f0CkXaXp7hrann',
  redirectUri: 'http://localhost:1455/auth/callback',
  scope: 'openid profile email offline_access',
  authorizationUrl: 'https://auth.openai.com/oauth/authorize',
  tokenUrl: 'https://auth.openai.com/oauth/token',
  deviceUserCodeUrl: 'https://auth.openai.com/api/accounts/deviceauth/usercode',
  deviceTokenUrl: 'https://auth.openai.com/api/accounts/deviceauth/token',
  deviceVerificationUrl: 'https://auth.openai.com/codex/device',
  deviceRedirectUri: 'https://auth.openai.com/deviceauth/callback',
  stateTtlMs: 600000,
  deviceTtlMs: 900000,
  minDevicePollIntervalMs: 5000,
  directTimeoutMs: 15000
};
const oauthTransport = { mode: oauthLocalCandidate ? 'local' : 'direct', uiMode: 'device' };
const oauthState = { verifier: '', challenge: '', state: '', nonce: '', link: '', stage: 'idle', pollTimer: null, pollGeneration: 0 };
const oauthDeviceState = { deviceAuthId: '', userCode: '', verificationUrl: oauthConfig.deviceVerificationUrl, intervalMs: 5000, expiresAt: 0, pollTimer: null, pollGeneration: 0, active: false };
function syncOauthTransportUiV2() {
  const direct = oauthTransport.mode === 'direct';
  const showDevice = direct && oauthTransport.uiMode === 'device';
  $('oauthModeSwitch').hidden = !direct;
  $('oauthDeviceSection').hidden = !showDevice;
  $('oauthPkceSection').hidden = showDevice;
  $('oauthDeviceModeBtn').classList.toggle('active', showDevice);
  $('oauthDeviceModeBtn').setAttribute('aria-selected', String(showDevice));
  $('oauthPkceModeBtn').classList.toggle('active', direct && !showDevice);
  $('oauthPkceModeBtn').setAttribute('aria-selected', String(direct && !showDevice));
  $('oauthCode').placeholder = direct
    ? '登录后页面跳转到 localhost:1455 提示无法访问，请复制地址栏完整回调 URL 粘贴到这里'
    : '登录完成后自动填入，也可以粘贴回调 URL 或 code';
  if (direct) {
    $('oauthEnvironment').textContent = '浏览器直连模式：OAuth 请求直接发往 OpenAI，不经过第三方服务器。推荐用「设备码登录」（免复制回调）；如账号未开启设备码权限，可切换「PKCE 手动回调」。';
  }
}
function setOauthUiModeV2(mode) {
  oauthTransport.uiMode = mode === 'pkce' ? 'pkce' : 'device';
  syncOauthTransportUiV2();
  syncOauthButtonsV2();
}
function syncOauthButtonsV2() {
  const busy = oauthState.stage === 'generating' || oauthState.stage === 'exchanging';
  const hasDeviceCode = Boolean(oauthDeviceState.userCode);
  const deviceWaiting = Boolean(oauthDeviceState.pollTimer) || oauthDeviceState.active;
  $('oauthUrlBtn').disabled = busy;
  $('oauthOpenBtn').disabled = busy || !oauthState.link;
  $('oauthExchangeBtn').disabled = busy || !oauthState.verifier || !$('oauthCode').value.trim();
  $('oauthDeviceStartBtn').disabled = busy;
  $('oauthDeviceCancelBtn').disabled = busy || (!deviceWaiting && !hasDeviceCode);
  $('oauthDeviceCopyBtn').disabled = !hasDeviceCode;
  $('oauthDeviceOpenBtn').disabled = !hasDeviceCode;
  $('oauthCopyBtn').disabled = !oauthResultV2 || state.result !== oauthResultV2;
  $('oauthResultBtn').disabled = $('oauthCopyBtn').disabled;
}
function setOauthStageV2(stage, message, expand = false) {
  const labels = { idle: '未开始', generating: '生成中', waiting: '等待登录', callback: '已收到回调', exchanging: '正在兑换', complete: '已完成', stale: '结果已清除', error: '需要重试', expired: '已过期' };
  oauthState.stage = stage;
  $('oauthStatus').textContent = labels[stage] || stage;
  if (message) $('oauthOutput').textContent = message;
  if (expand) $('oauthView').open = true;
  syncOauthButtonsV2();
}
syncOauthTransportUiV2();
const oauthConfigReady = (async () => {
  if (!oauthLocalCandidate || !oauthServer) {
    oauthTransport.mode = 'direct';
    syncOauthTransportUiV2();
    return oauthConfig;
  }
  try {
    const response = await fetch(`${oauthServer}/oauth-config`);
    if (!response.ok) throw new Error('service_unavailable');
    const config = await response.json();
    if (config && typeof config === 'object') Object.assign(oauthConfig, config);
    oauthTransport.mode = 'local';
    $('oauthEnvironment').textContent = '本地 OAuth 服务已连接。登录和凭据兑换会连接 OpenAI；格式转换仍在浏览器内完成。';
    syncOauthTransportUiV2();
  } catch (_) {
    oauthTransport.mode = 'direct';
    stopCallbackPolling();
    syncOauthTransportUiV2();
    syncOauthButtonsV2();
  }
  return oauthConfig;
})();
function randomString(length = 64) {
  const webCrypto = globalThis.crypto;
  if (!webCrypto || typeof webCrypto.getRandomValues !== 'function') throw new Error('浏览器不支持安全随机数');
  const bytes = new Uint8Array(length);
  webCrypto.getRandomValues(bytes);
  return Array.from(bytes, byte => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~'[byte % 66]).join('');
}
async function sha256Base64Url(input) {
  const webCrypto = globalThis.crypto;
  if (!webCrypto || !webCrypto.subtle) throw new Error('浏览器不支持 WebCrypto');
  const data = new TextEncoder().encode(input);
  const digest = await webCrypto.subtle.digest('SHA-256', data);
  let binary = '';
  new Uint8Array(digest).forEach(byte => binary += String.fromCharCode(byte));
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
function extractOauthCode(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  if (!/^https?:\/\//i.test(text)) return text;
  const url = new URL(text);
  const returnedState = url.searchParams.get('state') || '';
  const oauthError = url.searchParams.get('error_description') || url.searchParams.get('error') || '';
  if (oauthError) throw new Error(oauthError);
  if (returnedState && oauthState.state && returnedState !== oauthState.state) throw new Error('OAuth state 不匹配');
  return url.searchParams.get('code') || '';
}
function extractOauthErrorV2(data, status) {
  if (data && typeof data === 'object') {
    if (typeof data.error_description === 'string' && data.error_description) return data.error_description;
    if (data.error && typeof data.error === 'object' && typeof data.error.message === 'string' && data.error.message) return data.error.message;
    if (typeof data.error === 'string' && data.error) return data.error;
    if (typeof data.message === 'string' && data.message) return data.message;
  }
  return `HTTP ${status}`;
}
async function fetchWithTimeoutV2(url, options = {}, timeoutMs = oauthConfig.directTimeoutMs) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetch(url, controller ? Object.assign({}, options, { signal: controller.signal }) : options);
  } catch (error) {
    if (error && error.name === 'AbortError') throw new Error('请求超时，请检查网络连接后重试');
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
function persistOauth() {
  try {
    sessionStorage.setItem('session-forge.oauth', JSON.stringify({
      flow: 'pkce',
      verifier: oauthState.verifier,
      challenge: oauthState.challenge,
      state: oauthState.state,
      nonce: oauthState.nonce,
      link: oauthState.link
    }));
  } catch (_) {}
}
function persistDeviceOauthV2() {
  try {
    sessionStorage.setItem('session-forge.oauth', JSON.stringify({
      flow: 'device',
      deviceAuthId: oauthDeviceState.deviceAuthId,
      userCode: oauthDeviceState.userCode,
      verificationUrl: oauthDeviceState.verificationUrl,
      intervalMs: oauthDeviceState.intervalMs,
      expiresAt: oauthDeviceState.expiresAt
    }));
  } catch (_) {}
}
function clearPersistedOauth() {
  try { sessionStorage.removeItem('session-forge.oauth'); } catch (_) {}
}
function stopCallbackPolling() {
  clearTimeout(oauthState.pollTimer);
  oauthState.pollTimer = null;
  oauthState.pollGeneration += 1;
}
function stopDevicePollingV2() {
  clearTimeout(oauthDeviceState.pollTimer);
  oauthDeviceState.pollTimer = null;
  oauthDeviceState.pollGeneration += 1;
  oauthDeviceState.active = false;
}
function resetDeviceOauthV2() {
  stopDevicePollingV2();
  oauthDeviceState.deviceAuthId = '';
  oauthDeviceState.userCode = '';
  oauthDeviceState.expiresAt = 0;
  $('oauthDeviceCode').value = '';
}
function resetPkceOauthV2() {
  stopCallbackPolling();
  oauthState.verifier = '';
  oauthState.challenge = '';
  oauthState.state = '';
  oauthState.nonce = '';
  oauthState.link = '';
  $('oauthLink').value = '';
  $('oauthCode').value = '';
}
function expireOauthV2(message) {
  resetPkceOauthV2();
  resetDeviceOauthV2();
  clearPersistedOauth();
  setOauthStageV2('expired', message);
}
async function registerOauthState() {
  const response = await fetch(`${oauthServer}/oauth-state`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state: oauthState.state })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
}
async function exchangeOauthTokenDirectV2({ code, verifier, redirectUri }) {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: oauthConfig.clientId,
    code,
    code_verifier: verifier,
    redirect_uri: redirectUri
  });
  const response = await fetchWithTimeoutV2(oauthConfig.tokenUrl, {
    method: 'POST',
    headers: {
      'Accept': 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(extractOauthErrorV2(data, response.status));
  return data;
}
function resolveOauthConversionOptionsV2() {
  const options = conversionOptionsV2('session');
  const supported = formatProviders[options.target];
  let autoSwitchedFrom = '';
  if (supported && !supported.includes('openai')) {
    autoSwitchedFrom = options.target;
    const fallback = state.source === 'cpa' ? 'sub2api' : 'cpa';
    options.target = fallback;
    state.target = fallback;
    $('targetFormat').value = fallback;
    $('outputTitle').textContent = formatNames[fallback] + ' 配置';
  }
  return { options, autoSwitchedFrom };
}
async function finalizeOauthTokensV2(data, { expectedNonce = '', options, autoSwitchedFrom = '', isCurrent }) {
  if (data.id_token && expectedNonce && jwtPayload(data.id_token).nonce !== expectedNonce) {
    throw new Error('OAuth nonce 校验失败');
  }
  clearPersistedOauth();
  resetPkceOauthV2();
  resetDeviceOauthV2();
  if (!isCurrent()) throw new Error('输入或转换选项已变化，本次 OAuth 结果未提交，请重新登录');
  const prepared = await prepareConversionV2(data, options, isCurrent);
  if (!prepared || !isCurrent()) throw new Error('输入或转换选项已变化，本次 OAuth 结果未提交，请重新登录');
  commitConversionV2(prepared);
  oauthResultV2 = state.result;
  const switchNote = autoSwitchedFrom
    ? `原目标格式 ${formatNames[autoSwitchedFrom]} 仅支持 xAI，已自动按 ${formatNames[options.target]} 输出。`
    : '';
  setOauthStageV2('complete', data.refresh_token
    ? `${switchNote}已生成含 refresh_token 的 ${formatNames[options.target]} 配置。完整结果已显示在上方，可查看、复制或下载。`
    : `${switchNote}配置已生成，但服务未返回 refresh_token。请检查上方结果。`);
}
function startCallbackPolling() {
  stopCallbackPolling();
  const generation = oauthState.pollGeneration;
  const deadline = Date.now() + Number(oauthConfig.stateTtlMs || 600000);
  const poll = async () => {
    if (!oauthState.state || generation !== oauthState.pollGeneration) return;
    if (Date.now() >= deadline) {
      return expireOauthV2('OAuth 登录已超时，请重新生成登录链接。');
    }
    try {
      const response = await fetch(`${oauthServer}/oauth-status?state=${encodeURIComponent(oauthState.state)}`);
      const data = await response.json().catch(() => ({}));
      if (generation !== oauthState.pollGeneration) return;
      if (response.status === 404 || response.status === 410) {
        return expireOauthV2('OAuth 状态已过期，请重新生成登录链接。');
      }
      if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
      if (data.error) {
        stopCallbackPolling();
        clearPersistedOauth();
        oauthState.verifier = '';
        oauthState.link = '';
        $('oauthLink').value = '';
        return setOauthStageV2('error', 'OAuth 授权失败：' + data.error, true);
      }
      if (data.code) {
        $('oauthCode').value = data.code;
        stopCallbackPolling();
        setOauthStageV2('callback', '回调已收到，请继续第 3 步“获取并转换”。', true);
        return;
      }
    } catch (_) {}
    if (generation === oauthState.pollGeneration) oauthState.pollTimer = setTimeout(poll, 1200);
  };
  poll();
}
async function exchangeDeviceCodeV2(authorizationCode, codeVerifier) {
  let generation = resultGenerationV2;
  try {
    resetDeviceOauthV2();
    invalidateResultV2({ status: 'VERIFY' });
    generation = resultGenerationV2;
    const isCurrent = () => generation === resultGenerationV2;
    const { options, autoSwitchedFrom } = resolveOauthConversionOptionsV2();
    setOauthStageV2('exchanging', '已收到 OpenAI 设备授权，正在兑换并验证凭据…', true);
    const data = await exchangeOauthTokenDirectV2({
      code: authorizationCode,
      verifier: codeVerifier,
      redirectUri: oauthConfig.deviceRedirectUri
    });
    await finalizeOauthTokensV2(data, { options, autoSwitchedFrom, isCurrent });
  } catch (error) {
    if (generation === resultGenerationV2) showConversionErrorV2(error);
    setOauthStageV2('error', `OAuth 设备码兑换失败：${error.message}。请重新获取设备码，或切换“PKCE 手动回调”。`, true);
  } finally {
    syncOauthButtonsV2();
  }
}
function startDevicePollingV2() {
  stopDevicePollingV2();
  oauthDeviceState.active = true;
  const generation = oauthDeviceState.pollGeneration;
  let consecutiveNetworkErrors = 0;
  let intervalMs = Math.max(Number(oauthConfig.minDevicePollIntervalMs) || 0, Number(oauthDeviceState.intervalMs) || 5000);
  const scheduleNext = delayMs => {
    if (generation !== oauthDeviceState.pollGeneration || !oauthDeviceState.active) return;
    oauthDeviceState.pollTimer = setTimeout(poll, delayMs);
    syncOauthButtonsV2();
  };
  const poll = async () => {
    oauthDeviceState.pollTimer = null;
    if (!oauthDeviceState.deviceAuthId || !oauthDeviceState.userCode || generation !== oauthDeviceState.pollGeneration) return;
    if (oauthDeviceState.expiresAt && Date.now() >= oauthDeviceState.expiresAt) {
      return expireOauthV2('设备码已过期，请重新点击“获取设备码”。');
    }
    try {
      const response = await fetchWithTimeoutV2(oauthConfig.deviceTokenUrl, {
        method: 'POST',
        headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          device_auth_id: oauthDeviceState.deviceAuthId,
          user_code: oauthDeviceState.userCode
        })
      });
      const data = await response.json().catch(() => ({}));
      if (generation !== oauthDeviceState.pollGeneration) return;
      consecutiveNetworkErrors = 0;
      if (response.ok) {
        const authorizationCode = typeof data.authorization_code === 'string' ? data.authorization_code.trim() : '';
        const codeVerifier = typeof data.code_verifier === 'string' ? data.code_verifier.trim() : '';
        if (!authorizationCode || !codeVerifier) {
          resetDeviceOauthV2();
          clearPersistedOauth();
          return setOauthStageV2('error', 'OpenAI 返回的设备授权数据不完整，请重新获取设备码。', true);
        }
        stopDevicePollingV2();
        clearPersistedOauth();
        await exchangeDeviceCodeV2(authorizationCode, codeVerifier);
        return;
      }
      if (response.status === 403 || response.status === 404) {
        return scheduleNext(intervalMs);
      }
      if (response.status === 429) {
        intervalMs = Math.min(intervalMs * 2, 30000);
        return scheduleNext(intervalMs);
      }
      resetDeviceOauthV2();
      clearPersistedOauth();
      setOauthStageV2('error', `设备码授权失败：${extractOauthErrorV2(data, response.status)}。请重新获取设备码或切换“PKCE 手动回调”。`, true);
    } catch (error) {
      if (generation !== oauthDeviceState.pollGeneration) return;
      consecutiveNetworkErrors += 1;
      if (consecutiveNetworkErrors >= 3) {
        resetDeviceOauthV2();
        clearPersistedOauth();
        return setOauthStageV2('error', `设备码轮询中断：${error.message || '网络请求失败'}。如浏览器拦截跨域请求，请改用本地服务。`, true);
      }
      scheduleNext(intervalMs);
    }
  };
  scheduleNext(intervalMs);
}
$('oauthDeviceModeBtn').addEventListener('click', () => setOauthUiModeV2('device'));
$('oauthPkceModeBtn').addEventListener('click', () => setOauthUiModeV2('pkce'));
[$('oauthDeviceModeBtn'), $('oauthPkceModeBtn')].forEach((tab, index, tabs) => {
  tab.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + 1) % tabs.length;
    tabs[next].focus?.();
    tabs[next].click();
  });
});
$('oauthDeviceStartBtn').addEventListener('click', async () => {
  const button = $('oauthDeviceStartBtn');
  if (button.disabled) return;
  resetPkceOauthV2();
  resetDeviceOauthV2();
  clearPersistedOauth();
  setOauthStageV2('generating', '正在向 OpenAI 申请一次性设备码…', true);
  try {
    await oauthConfigReady;
    const response = await fetchWithTimeoutV2(oauthConfig.deviceUserCodeUrl, {
      method: 'POST',
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: oauthConfig.clientId })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(extractOauthErrorV2(data, response.status));
    const deviceAuthId = typeof data.device_auth_id === 'string' ? data.device_auth_id.trim() : '';
    const userCode = typeof (data.user_code || data.usercode) === 'string' ? String(data.user_code || data.usercode).trim() : '';
    if (!deviceAuthId || !userCode) throw new Error('OpenAI 未返回有效的设备码');
    const parsedInterval = Number(data.interval);
    const minInterval = Number(oauthConfig.minDevicePollIntervalMs) || 0;
    const intervalMs = Number.isFinite(parsedInterval) && parsedInterval > 0 ? Math.max(minInterval, parsedInterval * 1000) : Math.max(minInterval, 5000);
    const parsedExpiry = data.expires_at ? Date.parse(data.expires_at) : Number.NaN;
    oauthDeviceState.deviceAuthId = deviceAuthId;
    oauthDeviceState.userCode = userCode;
    oauthDeviceState.verificationUrl = oauthConfig.deviceVerificationUrl;
    oauthDeviceState.intervalMs = intervalMs;
    oauthDeviceState.expiresAt = Number.isFinite(parsedExpiry) && parsedExpiry > Date.now() ? parsedExpiry : (Date.now() + Number(oauthConfig.deviceTtlMs || 900000));
    $('oauthDeviceCode').value = userCode;
    persistDeviceOauthV2();
    setOauthStageV2('waiting', '设备码已生成（15 分钟内有效）。请复制设备码并打开 OpenAI 设备登录页输入授权，本页会自动轮询并生成配置。');
    startDevicePollingV2();
  } catch (error) {
    resetDeviceOauthV2();
    clearPersistedOauth();
    setOauthStageV2('error', `设备码获取失败：${error.message}。若无法直连 OpenAI，可切换“PKCE 手动回调”或使用本地服务。`, true);
  } finally {
    syncOauthButtonsV2();
  }
});
$('oauthDeviceCancelBtn').addEventListener('click', () => {
  resetDeviceOauthV2();
  clearPersistedOauth();
  setOauthStageV2('idle', '已取消设备码等待，可重新获取设备码。');
});
$('oauthDeviceCopyBtn').addEventListener('click', () => {
  if (!oauthDeviceState.userCode) return showToast('请先获取设备码');
  copyWithToast(oauthDeviceState.userCode, '设备码已复制到剪贴板');
});
$('oauthDeviceOpenBtn').addEventListener('click', () => {
  if (!oauthDeviceState.userCode) return showToast('请先获取设备码');
  window.open(oauthDeviceState.verificationUrl || oauthConfig.deviceVerificationUrl, '_blank', 'noopener,noreferrer');
  showToast('已请求打开 OpenAI 设备登录页，请粘贴设备码完成登录');
});
$('oauthUrlBtn').addEventListener('click', async () => {
  const button = $('oauthUrlBtn');
  if (button.disabled) return;
  resetDeviceOauthV2();
  stopCallbackPolling();
  $('oauthCode').value = '';
  oauthState.link = '';
  $('oauthLink').value = '';
  setOauthStageV2('generating', '正在生成本次登录链接…', true);
  try {
    await oauthConfigReady;
    oauthState.verifier = randomString(96);
    oauthState.challenge = await sha256Base64Url(oauthState.verifier);
    oauthState.state = randomString(48);
    oauthState.nonce = randomString(48);
    const url = new URL(oauthConfig.authorizationUrl);
    url.search = new URLSearchParams({ client_id: oauthConfig.clientId, redirect_uri: oauthConfig.redirectUri, response_type: 'code', scope: oauthConfig.scope, code_challenge: oauthState.challenge, code_challenge_method: 'S256', state: oauthState.state, nonce: oauthState.nonce }).toString();
    oauthState.link = url.toString();
    if (oauthTransport.mode === 'local') {
      await registerOauthState();
      $('oauthLink').value = oauthState.link;
      persistOauth();
      setOauthStageV2('waiting', '链接已生成。请打开登录页，完成登录后回调会自动填入。');
      startCallbackPolling();
    } else {
      $('oauthLink').value = oauthState.link;
      persistOauth();
      setOauthStageV2('waiting', '链接已生成。请打开登录页完成登录；页面跳转到 localhost:1455 提示无法访问后，复制地址栏完整 URL 粘贴到第 2 步。');
    }
  } catch (error) {
    clearPersistedOauth();
    oauthState.link = '';
    oauthState.verifier = '';
    $('oauthLink').value = '';
    setOauthStageV2('error', oauthTransport.mode === 'local'
      ? `链接生成失败：${error.message}。请确认 ${oauthServer} 正在运行。`
      : `链接生成失败：${error.message}。`);
  } finally {
    syncOauthButtonsV2();
  }
});
$('oauthOpenBtn').addEventListener('click', () => { if (!oauthState.link) return showToast('请先生成 OAuth 登录链接'); window.open(oauthState.link, '_blank', 'noopener,noreferrer'); showToast('已请求打开登录页；若未出现，请复制上方链接打开'); });
$('oauthExchangeBtn').addEventListener('click', async () => {
  const button = $('oauthExchangeBtn');
  if (button.disabled) return;
  button.disabled = true;
  let generation = resultGenerationV2;
  try {
    await oauthConfigReady;
    const code = extractOauthCode($('oauthCode').value);
    if (!code) throw new Error('请先完成登录或粘贴回调 URL');
    if (!oauthState.verifier) throw new Error('请先生成本次 OAuth 登录链接');
    stopCallbackPolling();
    invalidateResultV2({ status: 'VERIFY' });
    generation = resultGenerationV2;
    const isCurrent = () => generation === resultGenerationV2;
    const { options, autoSwitchedFrom } = resolveOauthConversionOptionsV2();
    setOauthStageV2('exchanging', '正在兑换并验证凭据…');
    let data;
    if (oauthTransport.mode === 'local') {
      const response = await fetch(`${oauthServer}/exchange`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, code_verifier: oauthState.verifier })
      });
      data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(extractOauthErrorV2(data, response.status));
    } else {
      data = await exchangeOauthTokenDirectV2({
        code,
        verifier: oauthState.verifier,
        redirectUri: oauthConfig.redirectUri
      });
    }
    await finalizeOauthTokensV2(data, { expectedNonce: oauthState.nonce, options, autoSwitchedFrom, isCurrent });
  } catch (error) {
    if (generation === resultGenerationV2) showConversionErrorV2(error);
    setOauthStageV2('error', `OAuth 获取失败：${error.message}。请检查登录状态或重新生成链接。`, true);
  } finally {
    syncOauthButtonsV2();
  }
});
$('oauthCode').addEventListener('input', syncOauthButtonsV2);
$('oauthCopyBtn').addEventListener('click', () => {
  if (oauthResultV2 && state.result === oauthResultV2) copyWithToast(oauthResultV2, 'OAuth 配置已复制');
});
$('oauthResultBtn').addEventListener('click', () => { if (oauthResultV2 && state.result === oauthResultV2) showView('convert'); });
$('fileBtn').addEventListener('click', () => $('fileInput').click());
$('folderBtn').addEventListener('click', () => $('folderInput').click());
$('fileInput').addEventListener('change', e => loadJsonFiles(e.target.files));
$('folderInput').addEventListener('change', e => loadJsonFiles(e.target.files));
const dz = $('dropZone'); dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('drag'); }); dz.addEventListener('dragleave', () => dz.classList.remove('drag')); dz.addEventListener('drop', e => { e.preventDefault(); dz.classList.remove('drag'); loadJsonFiles(e.dataTransfer.files); });
try {
  const saved = JSON.parse(sessionStorage.getItem('session-forge.oauth') || 'null');
  if (saved && saved.flow === 'device' && saved.deviceAuthId && saved.userCode) {
    if (saved.expiresAt && Date.now() >= saved.expiresAt) {
      clearPersistedOauth();
    } else {
      Object.assign(oauthDeviceState, {
        deviceAuthId: saved.deviceAuthId,
        userCode: saved.userCode,
        verificationUrl: saved.verificationUrl || oauthConfig.deviceVerificationUrl,
        intervalMs: Number(saved.intervalMs) || 5000,
        expiresAt: Number(saved.expiresAt) || (Date.now() + oauthConfig.deviceTtlMs)
      });
      $('oauthDeviceCode').value = oauthDeviceState.userCode;
      oauthTransport.uiMode = 'device';
      syncOauthTransportUiV2();
      setOauthStageV2('waiting', '已恢复上次设备码登录，正在继续等待 OpenAI 授权。');
      startDevicePollingV2();
    }
  } else if (saved) {
    Object.assign(oauthState, saved);
    $('oauthLink').value = oauthState.link || '';
    if (oauthState.state) {
      if (oauthTransport.mode === 'local') {
        setOauthStageV2('waiting', '已恢复上次登录，正在等待回调。');
        startCallbackPolling();
      } else {
        oauthTransport.uiMode = 'pkce';
        syncOauthTransportUiV2();
        setOauthStageV2('waiting', '已恢复上次登录链接。完成登录后请复制 localhost:1455 回调 URL 粘贴到第 2 步。');
      }
    }
  }
} catch (_) {}
syncOauthButtonsV2();

const jwksSnapshotV2 = globalThis.SESSION_FORGE_JWKS;
if (!jwksSnapshotV2) throw new Error('JWKS snapshot failed to load');
const jwksSnapshotsV2 = { openai: jwksSnapshotV2.openai, xai: jwksSnapshotV2.xai };
const JWKS_SNAPSHOT_DATE_V2 = jwksSnapshotV2.date;
const tokenContractsV2 = {
  openai: { issuer: 'https://auth.openai.com', algorithm: 'RS256', audience: 'https://api.openai.com/v1', jwks: jwksSnapshotsV2.openai },
  xai: { issuer: 'https://auth.x.ai', algorithm: 'ES256', tokenType: 'at+jwt', jwks: jwksSnapshotsV2.xai }
};
const verificationLabelsV2 = {
  signature_valid: '签名有效',
  malformed_jwt: 'JWT 结构错误',
  algorithm_rejected: '算法不允许',
  signature_failed: '签名无效',
  issuer_mismatch: '发行方不匹配',
  audience_mismatch: '受众不匹配',
  token_type_mismatch: 'Token 类型不匹配',
  missing_access_token: '缺少 access_token',
  opaque_access_token: '非 JWT Token',
  unknown_kid: '快照中无匹配密钥',
  unknown_provider: '未知 Token 提供方',
  token_expired: 'Token 已过期',
  token_not_active: 'Token 尚未生效',
  user_disabled: '验签已关闭',
  webcrypto_unavailable: '浏览器不支持 WebCrypto'
};
let crcTableV2;

function base64urlBytesV2(value) {
  if (value.length % 4 === 1 || !/^[A-Za-z0-9_-]*$/.test(value)) throw new Error('Invalid base64url');
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(normalized.padEnd(normalized.length + ((4 - normalized.length % 4) % 4), '='));
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

function parseSignedJwtV2(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return null;
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const header = JSON.parse(decoder.decode(base64urlBytesV2(parts[0])));
    const payload = JSON.parse(decoder.decode(base64urlBytesV2(parts[1])));
    if (!header || typeof header !== 'object' || Array.isArray(header) || !payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    return { header, payload, signingInput: parts[0] + '.' + parts[1], signature: base64urlBytesV2(parts[2]) };
  } catch (_) {
    return null;
  }
}

function verificationResultV2(status, reason, details) {
  return Object.assign({ status, reason, tokenField: 'access_token' }, details || {});
}

function verificationBlocksExportV2(verification) {
  if (['forged', 'expired', 'not_yet_valid'].includes(verification.status)) return true;
  return ['unknown_kid', 'unknown_provider', 'webcrypto_unavailable'].includes(verification.reason);
}

async function verifyCanonicalV2(account, enabled) {
  if (!enabled) return verificationResultV2('unchecked', 'user_disabled');
  const provider = account.provider;
  const token = account.access_token;
  if (!token) return verificationResultV2('unverifiable', 'missing_access_token');
  if (String(token).split('.').length !== 3) return verificationResultV2('unverifiable', 'opaque_access_token');
  const parsed = parseSignedJwtV2(token);
  if (!parsed) return verificationResultV2('forged', 'malformed_jwt');
  const contract = tokenContractsV2[provider];
  if (!contract) return verificationResultV2('unverifiable', 'unknown_provider');
  const algorithm = typeof parsed.header.alg === 'string' ? parsed.header.alg : '';
  const kid = typeof parsed.header.kid === 'string' ? parsed.header.kid : '';
  if (algorithm !== contract.algorithm) return verificationResultV2('forged', 'algorithm_rejected', { algorithm, kid });
  if (contract.tokenType && parsed.header.typ !== contract.tokenType) return verificationResultV2('forged', 'token_type_mismatch', { algorithm, kid });
  const jwk = contract.jwks.keys.find(key => key.kid === kid && key.alg === algorithm && (!key.use || key.use === 'sig'));
  if (!kid || !jwk) return verificationResultV2('unverifiable', 'unknown_kid', { algorithm, kid });
  const webCrypto = globalThis.crypto;
  if (!webCrypto || !webCrypto.subtle || !webCrypto.subtle.importKey || !webCrypto.subtle.verify) return verificationResultV2('unverifiable', 'webcrypto_unavailable', { algorithm, kid });
  try {
    const importAlgorithm = algorithm === 'RS256'
      ? { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
      : { name: 'ECDSA', namedCurve: 'P-256' };
    const verifyAlgorithm = algorithm === 'RS256'
      ? { name: 'RSASSA-PKCS1-v1_5' }
      : { name: 'ECDSA', hash: 'SHA-256' };
    const key = await webCrypto.subtle.importKey('jwk', jwk, importAlgorithm, false, ['verify']);
    const valid = await webCrypto.subtle.verify(verifyAlgorithm, key, parsed.signature, new TextEncoder().encode(parsed.signingInput));
    if (!valid) return verificationResultV2('forged', 'signature_failed', { algorithm, kid });
  } catch (_) {
    return verificationResultV2('unverifiable', 'webcrypto_unavailable', { algorithm, kid });
  }
  if (parsed.payload.iss !== contract.issuer) return verificationResultV2('forged', 'issuer_mismatch', { algorithm, kid });
  const audience = parsed.payload.aud;
  if (contract.audience && audience !== contract.audience && !(Array.isArray(audience) && audience.includes(contract.audience))) {
    return verificationResultV2('forged', 'audience_mismatch', { algorithm, kid });
  }
  const nowSeconds = Date.now() / 1000;
  const clockSkewSeconds = 60;
  const expiresAt = Number(parsed.payload.exp);
  if (Number.isFinite(expiresAt) && expiresAt < nowSeconds - clockSkewSeconds) {
    return verificationResultV2('expired', 'token_expired', { algorithm, kid, expiresAt });
  }
  const notBefore = Number(parsed.payload.nbf);
  if (Number.isFinite(notBefore) && notBefore > nowSeconds + clockSkewSeconds) {
    return verificationResultV2('not_yet_valid', 'token_not_active', { algorithm, kid, notBefore });
  }
  return verificationResultV2('verified', 'signature_valid', { algorithm, kid, expiresAt: Number.isFinite(expiresAt) ? expiresAt : undefined });
}

const {
  hasCredential: hasCredentialV2,
  hasDirectCredential: hasDirectCredentialV2,
  looksLikeGrokMap: looksLikeGrokMapV2,
  expandRecords: expandRecordsV2,
  dedupe: dedupeCanonicalV2,
  mapConcurrent: mapConcurrentV2
} = SessionForgeCredentials;

function canonicalize(value, source, { deriveFields = true } = {}) {
  let p = value && typeof value === 'object' ? value : { token: String(value || '') };
  if (source === 'sub2api') {
    const c = p.credentials || {};
    const e = p.extra || {};
    p = Object.assign({}, p, c, { email: e.email || c.email || p.email, type: p.platform || p.type || 'codex', last_refresh: e.last_refresh || p.last_refresh });
  } else if (source === 'codexmanager') {
    p = Object.assign({}, p, p.meta || {}, p.tokens || {});
  } else if (source === 'codex') {
    p = Object.assign({}, p, p.tokens || {});
  } else if (source === 'router9') {
    p = Object.assign({}, p, p.providerSpecificData || {});
  } else if ((source === 'grok' || source === 'grok2api' || looksLikeGrokMapV2(p)) && !hasDirectCredentialV2(p)) {
    const entry = expandRecordsV2(p, source)[0];
    if (entry) p = entry;
  }
  const access = first(p, ['access_token','accessToken','token','api_key','apiKey','key']);
  const tokenClaims = jwtPayload(access);
  const claims = deriveFields ? tokenClaims : {};
  const auth = claims['https://api.openai.com/auth'] || {};
  const profile = claims['https://api.openai.com/profile'] || {};
  const declared = String(first(p, ['type','platform','provider'], '')).toLowerCase();
  const issuer = first(p, ['issuer','oidc_issuer','iss']) || claims.iss;
  const providerLocation = [issuer, tokenClaims.iss, first(p, ['token_endpoint','tokenEndpoint']), first(p, ['base_url','baseURL','endpoint'])]
    .map(value => String(value || '').toLowerCase())
    .join(' ');
  const xai = source === 'grok' || source === 'grok2api' || declared === 'xai' || declared === 'grok' || providerLocation.includes('x.ai');
  const directEmail = first(p, ['email','account.email']);
  const email = scalar(directEmail, typeof p.account === 'string' ? p.account : '') || profile.email || claims.email;
  return {
    provider: xai ? 'xai' : 'openai',
    access_token: access,
    refresh_token: first(p, ['refresh_token','refreshToken']),
    id_token: first(p, ['id_token','idToken']),
    session_token: first(p, ['session_token','sessionToken']),
    user_id: first(p, ['user_id','userId','sub','chatgpt_user_id','chatgptUserId']) || auth.chatgpt_user_id || claims.sub,
    account_id: first(p, ['account_id','accountId','chatgpt_account_id','chatgptAccountId']) || auth.chatgpt_account_id,
    email: scalar(email),
    name: first(p, ['name','label']) || profile.name,
    plan_type: first(p, ['plan_type','planType','chatgpt_plan_type','chatgptPlanType']) || auth.chatgpt_plan_type,
    workspace_id: first(p, ['workspace_id','workspaceId']),
    issuer,
    client_id: first(p, ['client_id','clientId','oidc_client_id']),
    scopes: first(p, ['scope','scopes']),
    base_url: first(p, ['base_url','baseURL','endpoint','url'], xai ? 'https://api.x.ai/v1' : 'https://api.openai.com/v1'),
    model: first(p, ['model','defaultModel','default_model']),
    token_endpoint: first(p, ['token_endpoint','tokenEndpoint']),
    redirect_uri: first(p, ['redirect_uri','redirectUri']),
    token_type: first(p, ['token_type','tokenType']),
    expires_in: first(p, ['expires_in','expiresIn']),
    principal_id: first(p, ['principal_id','principalId']) || first(p, ['user_id','userId','sub']) || claims.sub,
    principal_type: first(p, ['principal_type','principalType'], 'User'),
    expired: first(p, ['expired','expires_at','expiresAt','expiry']) || (claims.exp ? new Date(Number(claims.exp) * 1000).toISOString() : ''),
    last_refresh: first(p, ['last_refresh','lastRefresh']) || (claims.iat ? new Date(Number(claims.iat) * 1000).toISOString() : '')
  };
}

function detectProvidersFromInputV2(source) {
  if (source === 'grok' || source === 'grok2api') return ['xai'];
  if (['codexmanager','codex','codex2api'].includes(source)) return ['openai'];
  const raw = String($('inputText').value || '').trim();
  if (!raw || (!raw.startsWith('{') && !raw.startsWith('['))) return ['openai','xai'];
  try {
    const parsed = parseInput(raw);
    const providers = new Set(expandRecordsV2(parsed, source).map(item => canonicalize(item, source).provider));
    return providers.size ? Array.from(providers) : ['openai','xai'];
  } catch (_) {
    return ['openai','xai'];
  }
}

function refreshTargetOptions(source, preferred) {
  const target = $('targetFormat');
  const providers = detectProvidersFromInputV2(source);
  const options = Object.entries(formatNames).filter(([key]) =>
    key !== 'session' &&
    key !== source &&
    (!formatProviders[key] || formatProviders[key].some(provider => providers.includes(provider)))
  );
  target.innerHTML = options.map(([key, label]) => '<option value="' + key + '">' + label + '</option>').join('');
  const next = options.some(([key]) => key === preferred) ? preferred : (options[0] && options[0][0]);
  if (next) target.value = next;
  return next || '';
}

function mergeOutputsV2(outputs, target) {
  if (outputs.length === 1) return outputs[0];
  if (target === 'sub2api') return Object.assign({}, outputs[0], { accounts: outputs.flatMap(item => item.accounts || []) });
  if (target === 'codex2api') return outputs.flatMap(item => Array.isArray(item) ? item : [item]);
  if (target === 'grok' || target === 'grok2api') {
    const merged = {};
    for (const output of outputs) {
      for (const [key, value] of Object.entries(output)) {
        if (Object.hasOwn(merged, key)) throw new Error('Grok 账号字典键重复，无法合并为单个 JSON；请将冲突账号分批转换');
        Object.defineProperty(merged, key, { value, enumerable: true, configurable: true, writable: true });
      }
    }
    return merged;
  }
  return outputs;
}

function escapeHtmlV2(value) {
  return String(value === undefined || value === null ? '' : value).replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

function renderVerificationV2(counts, meta) {
  verificationViewV2 = { counts, meta };
  const badges = ['verified','forged','expired','not_yet_valid','unverifiable','unchecked']
    .filter(status => counts[status])
    .map(status => '<span class="verification-badge ' + status + '">' + status.toUpperCase() + ' ' + counts[status] + '</span>')
    .join('');
  const detail = meta.total + ' 条输入 · 合并重复 ' + meta.merged + ' · 拦截 ' + meta.blocked;
  const conflictNote = meta.conflicts ? ' · ' + meta.conflicts + ' 个字段冲突（保留首条值）' : '';
  const accounts = (meta.accounts || []).filter(entry => {
    if (verificationFilterV2 === 'blocked') return entry.blocked;
    if (verificationFilterV2 === 'exported') return meta.exported && !entry.blocked;
    if (verificationFilterV2 === 'pending') return !meta.exported && !entry.blocked;
    if (verificationFilterV2 !== 'all') return entry.verification?.status === verificationFilterV2;
    return true;
  });
  const pageCount = Math.max(1, Math.ceil(accounts.length / VERIFICATION_PAGE_SIZE_V2));
  verificationPageV2 = Math.min(verificationPageV2, pageCount - 1);
  const rows = accounts.slice(verificationPageV2 * VERIFICATION_PAGE_SIZE_V2, (verificationPageV2 + 1) * VERIFICATION_PAGE_SIZE_V2).map(entry => {
    const account = entry.account || {};
    const verification = entry.verification || { status: 'unchecked', reason: 'user_disabled' };
    const status = ['verified','forged','expired','not_yet_valid','unverifiable','unchecked'].includes(verification.status) ? verification.status : 'unchecked';
    const email = account.email || account.name || '未提供 Email';
    const identityId = account.account_id || account.user_id || account.principal_id || '未提供 ID';
    const platform = account.provider === 'xai' ? 'xAI / Grok' : 'OpenAI';
    const plan = account.plan_type || '未提供套餐';
    const expiry = account.expired || '未提供过期时间';
    const reason = verificationLabelsV2[verification.reason] || verification.reason || '';
    const exportLabel = entry.blocked ? '已拦截' : meta.exported ? '已导出' : '未导出';
    return '<div class="verification-row">' +
      '<div class="verification-cell"><div class="verification-identity" title="' + escapeHtmlV2(email) + '">' + escapeHtmlV2(email) + '</div><div class="verification-id" title="' + escapeHtmlV2(identityId) + '">' + escapeHtmlV2(identityId) + '</div></div>' +
      '<div class="verification-cell"><div class="verification-platform">' + platform + '</div><div class="verification-plan">' + escapeHtmlV2(plan) + '</div></div>' +
      '<div class="verification-cell verification-expiry" title="' + escapeHtmlV2(expiry) + '">' + escapeHtmlV2(expiry) + '</div>' +
      '<div class="verification-cell verification-status"><div class="verification-result"><span class="verification-badge ' + status + '">' + status.toUpperCase() + '</span><span class="verification-reason" title="' + escapeHtmlV2(reason) + '">' + escapeHtmlV2(reason) + '</span></div><span class="verification-export' + (entry.blocked ? ' blocked' : '') + '">' + exportLabel + '</span></div>' +
    '</div>';
  }).join('');
  const accountTable = rows
    ? '<div class="verification-accounts"><div class="verification-row header"><span>Email / ID</span><span>平台 / 套餐</span><span>过期时间</span><span>验签状态</span></div>' + rows + '</div>'
    : '<div class="verification-accounts"><div class="verification-empty">当前筛选下没有账号</div></div>';
  const filterOptions = { all: '全部账号', blocked: '已拦截', exported: '已导出', pending: '未导出', verified: '验签通过', unverifiable: '无法验签' };
  const filter = '<label class="verification-filter">显示<select class="compact-select" id="verificationFilter">' + Object.entries(filterOptions).map(([value, label]) => '<option value="' + value + '"' + (verificationFilterV2 === value ? ' selected' : '') + '>' + label + '</option>').join('') + '</select></label>';
  const tools = '<div class="verification-tools">' + filter + '<span>' + (meta.exported ? '验签完成 · 配置已生成' : '验签完成 · 未导出配置') + ' · 当前筛选 ' + accounts.length + ' 个账号</span></div>';
  const pagination = pageCount > 1 ? '<div class="verification-pagination"><span>第 ' + (verificationPageV2 + 1) + ' / ' + pageCount + ' 页，每页最多 ' + VERIFICATION_PAGE_SIZE_V2 + ' 条</span><button class="secondary" data-verification-page="-1"' + (verificationPageV2 === 0 ? ' disabled' : '') + '>上一页</button><button class="secondary" data-verification-page="1"' + (verificationPageV2 === pageCount - 1 ? ' disabled' : '') + '>下一页</button></div>' : '';
  $('verificationBar').innerHTML = '<div class="verification-head"><div class="verification-summary"><strong>离线验签</strong>' + (badges || '<span class="verification-badge">无记录</span>') + '<span>' + detail + conflictNote + '</span></div><div class="verification-source">JWKS SNAPSHOT<br>' + escapeHtmlV2(JWKS_SNAPSHOT_DATE_V2) + '</div></div>' + tools + accountTable + pagination;
}

function renderResultV2(result, route) {
  const pretty = $('prettyCheck').checked;
  const value = result === undefined ? null : result;
  const output = pretty ? JSON.stringify(value, null, 2) : JSON.stringify(value);
  $('outputBox').textContent = output;
  $('lineCount').textContent = output.split('\n').length;
  $('byteCount').textContent = new Blob([output]).size;
  $('statusText').textContent = 'DONE';
  $('outputBox').setAttribute('aria-busy', 'false');
  state.result = output;
  $('copyBtn').disabled = false;
  $('downloadBtn').disabled = false;
  state.resultRoute = route;
  addHistory(output, route);
}

function conversionOptionsV2(source = state.source) {
  return { source, target: state.target, deriveFields: $('normalizeCheck').checked,
    verify: $('verifyCheck').checked, rejectInvalid: $('verifyCheck').checked && $('rejectForgedCheck').checked };
}

async function prepareConversionV2(parsed, options, isCurrent) {
    const records = expandRecordsV2(parsed, options.source);
    if (!records.length) throw new Error('没有找到可转换的账号记录');
    const canonical = records.map(item => canonicalize(item, options.source, options));
    const missingCredential = canonical.findIndex(account => !hasCredentialV2(account));
    if (missingCredential >= 0) throw new Error('第 ' + (missingCredential + 1) + ' 条记录缺少可用凭据字段');
    const deduped = dedupeCanonicalV2(canonical);
    const verifications = await mapConcurrentV2(deduped.accounts, account => verifyCanonicalV2(account, options.verify), isCurrent);
    if (!isCurrent()) return null;
    const counts = { verified: 0, forged: 0, expired: 0, not_yet_valid: 0, unverifiable: 0, unchecked: 0 };
    verifications.forEach(item => { counts[item.status] = (counts[item.status] || 0) + 1; });
    const accepted = deduped.accounts.filter((account, index) => !options.rejectInvalid || !verificationBlocksExportV2(verifications[index]));
    const blocked = deduped.accounts.length - accepted.length;
    const meta = {
      total: records.length, merged: deduped.merged, conflicts: deduped.conflicts, blocked,
      accounts: deduped.accounts.map((account, index) => ({
        account, verification: verifications[index],
        blocked: options.rejectInvalid && verificationBlocksExportV2(verifications[index])
      }))
    };
    try {
      if (!accepted.length) {
        const staleSnapshot = verifications.some(item => item.reason === 'unknown_kid');
        throw new Error(staleSnapshot ? 'JWKS 快照缺少 Token 使用的密钥，请先更新快照' : '所有账号均未通过离线验签，已停止导出');
      }
      if (['grok','grok2api'].includes(options.target) && accepted.some(account => account.provider !== 'xai')) {
        throw new Error('Grok CLI / Grok2API 目标只接受 xAI / Grok OAuth 账号');
      }
      if (['codexmanager','codex','codex2api'].includes(options.target) && accepted.some(account => account.provider !== 'openai')) {
        throw new Error('当前目标格式只接受 OpenAI / ChatGPT 账号');
      }
      const outputs = accepted.map(account => renderTarget(account, options.target));
      const result = mergeOutputsV2(outputs, options.target);
      meta.exported = true;
      return { outputs, accounts: accepted, verifications, counts, meta,
        route: { source: options.source, target: options.target }, result };
    } catch (error) {
      renderVerificationV2(counts, meta);
      throw error;
    }
}

function commitConversionV2(prepared) {
  state.batchAccounts = prepared.accounts;
  state.batchOutputs = prepared.outputs;
  state.verifications = prepared.verifications;
  renderResultV2(prepared.result, prepared.route);
  renderVerificationV2(prepared.counts, prepared.meta);
}

function showConversionErrorV2(error) {
  invalidateResultV2({ status: 'ERROR', resetVerification: false });
  const message = error.message || String(error);
  $('conversionError').textContent = message;
  $('conversionError').hidden = false;
  clearTimeout(showToast.timer);
  $('toast').classList.remove('show');
}

async function runConversion() {
  const button = $('convertBtn');
  if (button.disabled) return;
  button.disabled = true;
  let generation = resultGenerationV2;
  const isCurrent = () => generation === resultGenerationV2;
  try {
    const text = $('inputText').value;
    if (new Blob([text]).size > MAX_INPUT_FILE_BYTES_V2) throw new Error('输入内容超过 50 MB 限制');
    clearTimeout(targetRefreshTimerV2);
    refreshTargetFromInputV2();
    invalidateResultV2({ status: 'VERIFY' });
    // Refresh may change an incompatible target; capture the final route and generation together.
    generation = resultGenerationV2;
    const options = conversionOptionsV2();
    const prepared = await prepareConversionV2(parseInput(text), options, isCurrent);
    if (!prepared || !isCurrent()) return;
    commitConversionV2(prepared);
    showToast('转换完成：' + prepared.accounts.length + ' 个账号，合并 ' + prepared.meta.merged + ' 个重复项' +
      (prepared.meta.blocked ? '，拦截 ' + prepared.meta.blocked + ' 个' : ''));
  } catch (error) {
    if (isCurrent()) showConversionErrorV2(error);
  } finally {
    button.disabled = false;
  }
}

function crc32V2(bytes) {
  if (!crcTableV2) {
    crcTableV2 = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTableV2[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTableV2[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

async function inflateRawV2(bytes, maxOutputBytes) {
  if (typeof DecompressionStream === 'undefined') throw new Error('当前浏览器不支持 Deflate ZIP 解压');
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxOutputBytes) {
        await reader.cancel('decompressed_size_limit');
        throw new Error('ZIP 条目实际解压大小超过限制');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return concatBytesV2(chunks);
}

async function unzipEntriesV2(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length < 22) throw new Error('ZIP 文件不完整');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minimum = Math.max(0, bytes.length - 65557);
  let eocd = -1;
  for (let offset = bytes.length - 22; offset >= minimum; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) { eocd = offset; break; }
  }
  if (eocd < 0) throw new Error('未找到 ZIP 中央目录');
  const count = view.getUint16(eocd + 10, true);
  const diskNumber = view.getUint16(eocd + 4, true);
  const centralDisk = view.getUint16(eocd + 6, true);
  const diskCount = view.getUint16(eocd + 8, true);
  const centralSize = view.getUint32(eocd + 12, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  if (diskNumber !== 0 || centralDisk !== 0 || diskCount !== count) throw new Error('暂不支持多卷 ZIP 文件');
  if (count === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) throw new Error('暂不支持 ZIP64 文件');
  if (count > 1000 || centralOffset + centralSize > bytes.length) throw new Error('ZIP 条目过多或目录已损坏');
  const centralEnd = centralOffset + centralSize;
  const decoder = new TextDecoder('utf-8');
  const entries = [];
  let totalSize = 0;
  let offset = centralOffset;
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > centralEnd || view.getUint32(offset, true) !== 0x02014b50) throw new Error('ZIP 中央目录条目损坏');
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const expectedCrc = view.getUint32(offset + 16, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const nameEnd = offset + 46 + nameLength;
    if (nameEnd + extraLength + commentLength > centralEnd) throw new Error('ZIP 文件名或扩展字段已损坏');
    const name = decoder.decode(bytes.subarray(offset + 46, nameEnd)).replace(/\\/g, '/');
    offset = nameEnd + extraLength + commentLength;
    if (!name || name.endsWith('/') || name.split('/').includes('..') || name.startsWith('/') || name.startsWith('__MACOSX/')) continue;
    if (flags & 1) throw new Error(name + ' 是加密 ZIP 条目，无法读取');
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff) throw new Error(name + ' 使用 ZIP64，暂不支持');
    if (uncompressedSize > MAX_ZIP_ENTRY_BYTES_V2 || totalSize + uncompressedSize > MAX_ZIP_TOTAL_BYTES_V2) throw new Error('ZIP 解压后内容超过 50 MB 限制');
    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) throw new Error(name + ' 的本地头损坏');
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    if (dataOffset + compressedSize > bytes.length) throw new Error(name + ' 的数据已截断');
    const compressed = bytes.slice(dataOffset, dataOffset + compressedSize);
    let data;
    if (method === 0) data = compressed;
    else if (method === 8) data = await inflateRawV2(compressed, Math.min(uncompressedSize, MAX_ZIP_TOTAL_BYTES_V2 - totalSize));
    else throw new Error(name + ' 使用不支持的 ZIP 压缩方法 ' + method);
    if (data.length !== uncompressedSize || crc32V2(data) !== expectedCrc) throw new Error(name + ' 未通过 ZIP 完整性校验');
    totalSize += data.length;
    entries.push({ name, data });
  }
  return entries;
}

function write16V2(view, offset, value) { view.setUint16(offset, value, true); }
function write32V2(view, offset, value) { view.setUint32(offset, value >>> 0, true); }

function concatBytesV2(parts) {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(length);
  let offset = 0;
  parts.forEach(part => { output.set(part, offset); offset += part.length; });
  return output;
}

function zipStoreV2(files) {
  if (files.length > 65535) throw new Error('ZIP 文件数量超过限制');
  const encoder = new TextEncoder();
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((Math.max(1980, now.getFullYear()) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const locals = [];
  const centrals = [];
  let localOffset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = typeof file.text === 'string' ? encoder.encode(file.text) : file.data;
    const crc = crc32V2(data);
    const local = new Uint8Array(30 + name.length + data.length);
    const localView = new DataView(local.buffer);
    write32V2(localView, 0, 0x04034b50);
    write16V2(localView, 4, 20);
    write16V2(localView, 6, 0x0800);
    write16V2(localView, 8, 0);
    write16V2(localView, 10, dosTime);
    write16V2(localView, 12, dosDate);
    write32V2(localView, 14, crc);
    write32V2(localView, 18, data.length);
    write32V2(localView, 22, data.length);
    write16V2(localView, 26, name.length);
    local.set(name, 30);
    local.set(data, 30 + name.length);
    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    write32V2(centralView, 0, 0x02014b50);
    write16V2(centralView, 4, 20);
    write16V2(centralView, 6, 20);
    write16V2(centralView, 8, 0x0800);
    write16V2(centralView, 10, 0);
    write16V2(centralView, 12, dosTime);
    write16V2(centralView, 14, dosDate);
    write32V2(centralView, 16, crc);
    write32V2(centralView, 20, data.length);
    write32V2(centralView, 24, data.length);
    write16V2(centralView, 28, name.length);
    write32V2(centralView, 42, localOffset);
    central.set(name, 46);
    locals.push(local);
    centrals.push(central);
    localOffset += local.length;
  }
  const centralSize = centrals.reduce((sum, entry) => sum + entry.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  write32V2(endView, 0, 0x06054b50);
  write16V2(endView, 8, files.length);
  write16V2(endView, 10, files.length);
  write32V2(endView, 12, centralSize);
  write32V2(endView, 16, localOffset);
  return concatBytesV2(locals.concat(centrals, [end]));
}

function safeFilePartV2(value, fallback) {
  const safe = String(value || '').trim().replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  return safe || fallback;
}

function batchNameV2(account, index) {
  return String(index + 1).padStart(3, '0') + '-' + safeFilePartV2(account && (account.email || account.account_id || account.user_id || account.name), 'account') + '-' + (state.resultRoute?.target || state.target) + '.json';
}

function outputLineV2(output) {
  return Array.isArray(output) && output.length === 1 ? output[0] : output;
}

function triggerDownloadV2(blob, name) {
  const anchor = document.createElement('a');
  anchor.href = URL.createObjectURL(blob);
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
}

function downloadCurrent() {
  if (!state.result) return showToast('暂无可下载的结果');
  const mode = $('exportMode').value;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const route = state.resultRoute || { source: state.source, target: state.target };
  const filename = 'session-' + route.source + '-to-' + route.target + '-' + stamp;
  if (mode === 'json') {
    triggerDownloadV2(new Blob([state.result], { type: 'application/json' }), filename + '.json');
  } else if (mode === 'jsonl') {
    const outputs = state.batchOutputs && state.batchOutputs.length ? state.batchOutputs : [JSON.parse(state.result)];
    const text = outputs.map(item => JSON.stringify(outputLineV2(item))).join('\n') + '\n';
    triggerDownloadV2(new Blob([text], { type: 'application/x-ndjson' }), filename + '.jsonl');
  } else {
    const outputs = state.batchOutputs && state.batchOutputs.length ? state.batchOutputs : [JSON.parse(state.result)];
    const accounts = state.batchAccounts || [];
    const files = outputs.map((item, index) => ({
      name: batchNameV2(accounts[index], index),
      text: JSON.stringify(outputLineV2(item), null, 2)
    }));
    triggerDownloadV2(new Blob([zipStoreV2(files)], { type: 'application/zip' }), filename + '.zip');
  }
  showToast(mode.toUpperCase() + ' 文件已开始下载');
}

function parseCredentialTextV2(raw) {
  return parseInput(raw);
}

async function loadJsonFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return showToast('没有选择文件');
  if (files.length > MAX_INPUT_FILES_V2) return showToast('一次最多选择 ' + MAX_INPUT_FILES_V2 + ' 个文件');
  const selectedBytes = files.reduce((sum, file) => sum + Number(file.size || 0), 0);
  if (selectedBytes > MAX_SELECTED_BYTES_V2) return showToast('所选文件总大小不能超过 100 MB');
  const records = [];
  const errors = [];
  invalidateResultV2({ status: 'IMPORT' });
  const generation = resultGenerationV2;
  $('importErrors').hidden = true;
  $('importErrorList').textContent = '';
  let archiveEntries = 0;
  let accountCount = 0;
  let unpackedBytes = 0;
  const appendParsed = parsed => {
    const nextRecords = expandRecordsV2(parsed, state.source, MAX_IMPORTED_RECORDS_V2 - accountCount);
    // Keep container metadata in the input; counting expansion must not destroy source-specific parsing.
    const values = Array.isArray(parsed) ? parsed : [parsed];
    records.push(...values);
    accountCount += nextRecords.length;
  };
  for (const file of files) {
    try {
      if (file.size > MAX_INPUT_FILE_BYTES_V2) throw new Error('文件超过 50 MB');
      const buffer = new Uint8Array(await file.arrayBuffer());
      if (generation !== resultGenerationV2) return;
      const isZip = /\.zip$/i.test(file.name) || (buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04);
      if (isZip) {
        const entries = await unzipEntriesV2(buffer);
        if (generation !== resultGenerationV2) return;
        unpackedBytes += entries.reduce((sum, entry) => sum + entry.data.length, 0);
        if (unpackedBytes > MAX_SELECTED_BYTES_V2) throw new Error('ZIP 与文件展开后总内容超过 100 MB 限制');
        archiveEntries += entries.length;
        for (const entry of entries) {
          try {
            const parsed = parseCredentialTextV2(new TextDecoder().decode(entry.data));
            appendParsed(parsed);
          } catch (error) {
            errors.push(file.name + '::' + entry.name + '：' + importErrorMessageV2(error));
          }
        }
      } else {
        unpackedBytes += buffer.length;
        if (unpackedBytes > MAX_SELECTED_BYTES_V2) throw new Error('ZIP 与文件展开后总内容超过 100 MB 限制');
        const parsed = parseCredentialTextV2(new TextDecoder().decode(buffer));
        appendParsed(parsed);
      }
    } catch (error) {
      errors.push(file.name + '：' + importErrorMessageV2(error));
    }
  }
  if (generation !== resultGenerationV2) return;
  if (records.length) {
    $('inputText').value = JSON.stringify(records.length === 1 ? records[0] : records, null, 2);
    invalidateResultV2();
    refreshTargetFromInputV2();
  } else {
    invalidateResultV2();
  }
  $('importErrorList').textContent = errors.join('\n');
  $('importErrors').hidden = !errors.length;
  const archiveText = archiveEntries ? '（ZIP 内 ' + archiveEntries + ' 个文件）' : '';
  showToast('已载入 ' + accountCount + ' 条记录' + archiveText + (errors.length ? '，' + errors.length + ' 个条目失败，可展开查看原因' : ''));
  $('fileInput').value = '';
  $('folderInput').value = '';
}

function importErrorMessageV2(error) {
  const message = error.message || '';
  // Parser and browser errors may contain raw credential text. Show only known, safe diagnostics.
  if (/^(导入记录超过|文件超过|输入内容超过|ZIP|暂不支持|未找到 ZIP|JSON 格式错误|JSONL 格式错误|无法识别输入格式|键值格式错误|Grok 字典键)/.test(message)) return message;
  return '读取失败，或文件不是支持的凭据格式 / ZIP';
}

$('convertBtn').addEventListener('click', runConversion);
$('downloadBtn').addEventListener('click', downloadCurrent);
const sessionFetchButton = $('sessionFetchBtn');
if (sessionFetchButton) sessionFetchButton.addEventListener('click', () => {
  window.open('https://chatgpt.com/api/auth/session', '_blank', 'noopener,noreferrer');
  showToast('已请求打开 ChatGPT Session 页面；若未出现，请允许弹窗后重试');
});
let targetRefreshTimerV2;
function refreshTargetFromInputV2() {
  const preferred = $('targetFormat').value;
  const next = refreshTargetOptions(state.source, preferred);
  if (state.target !== next) invalidateResultV2();
  state.target = next;
  if (next) $('outputTitle').textContent = formatNames[next] + ' 配置';
}
$('inputText').addEventListener('input', () => {
  invalidateResultV2();
  clearTimeout(targetRefreshTimerV2);
  targetRefreshTimerV2 = setTimeout(refreshTargetFromInputV2, 180);
});
setRoute('session', 'cpa');
function resetVerificationV2() {
  verificationViewV2 = null;
  verificationFilterV2 = 'all';
  verificationPageV2 = 0;
  $('verificationBar').innerHTML = '<div class="verification-head"><div class="verification-summary"><strong>离线验签</strong><span class="verification-badge">等待转换</span><span>转换后显示账号身份与验签状态</span></div><div class="verification-source">JWKS SNAPSHOT<br>' + escapeHtmlV2(JWKS_SNAPSHOT_DATE_V2) + '</div></div><div class="verification-accounts"><div class="verification-empty">转换后将在这里显示 Email / ID、平台 / 套餐和过期时间</div></div>';
}
resetVerificationV2();
$('verificationBar').addEventListener('change', event => {
  if (event.target.id !== 'verificationFilter' || !verificationViewV2) return;
  verificationFilterV2 = event.target.value;
  verificationPageV2 = 0;
  renderVerificationV2(verificationViewV2.counts, verificationViewV2.meta);
  $('verificationFilter').focus?.();
});
$('verificationBar').addEventListener('click', event => {
  const step = Number(event.target.dataset?.verificationPage);
  if (!verificationViewV2 || ![-1, 1].includes(step)) return;
  verificationPageV2 = Math.max(0, verificationPageV2 + step);
  renderVerificationV2(verificationViewV2.counts, verificationViewV2.meta);
  $('verificationBar').scrollIntoView({ block: 'nearest' });
  $('verificationBar').focus?.({ preventScroll: true });
});
$('targetFormat').addEventListener('change', e => {
  state.target = e.target.value;
  $('outputTitle').textContent = formatNames[state.target] + ' 配置';
  invalidateResultV2();
});
['normalizeCheck', 'verifyCheck', 'rejectForgedCheck', 'stripCheck', 'prettyCheck'].forEach(id => {
  $(id).addEventListener('change', () => {
    $('rejectForgedCheck').disabled = !$('verifyCheck').checked;
    $('rejectForgedCheck').title = $('verifyCheck').checked ? '' : '先开启离线验证 JWT，才能拦截无效 Token';
    invalidateResultV2();
  });
});

globalThis.SessionForgeCore = Object.freeze({
  canonicalize,
  hasCredentialV2,
  inflateRawV2,
  invalidateResultV2,
  parseInput,
  parseSignedJwtV2,
  renderTarget,
  storeResultStateV2,
  unzipEntriesV2,
  verificationBlocksExportV2,
  verifyCanonicalV2,
  zipStoreV2,
  getState: () => state
});

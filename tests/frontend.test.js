const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const zlib = require('node:zlib');
const path = require('node:path');
const projectRoot = path.join(__dirname, '..');

function createHarness({ savedOauth, fetchImpl, location: customLocation } = {}) {
  const elements = new Map();
  const defaults = new Set(['prettyCheck', 'normalizeCheck', 'verifyCheck', 'rejectForgedCheck']);
  const createElement = id => ({
    id,
    value: '',
    checked: defaults.has(id),
    textContent: '',
    innerHTML: '',
    hidden: false,
    style: {},
    dataset: {},
    listeners: {},
    attributes: {},
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener(type, handler) { this.listeners[type] = handler; },
    click() { return this.listeners.click?.({ target: this }); },
    scrollIntoView() {},
    setAttribute(name, value) { this.attributes[name] = value; },
    select() {},
    remove() {}
  });
  const getElement = id => {
    if (!elements.has(id)) elements.set(id, createElement(id));
    return elements.get(id);
  };
  const document = {
    body: { classList: { add() {}, remove() {}, toggle() {} }, appendChild() {} },
    createElement: () => createElement('created'),
    getElementById: getElement,
    querySelector: () => createElement('query'),
    querySelectorAll: () => []
  };
  const storage = new Map();
  if (savedOauth) storage.set('session-forge.oauth', JSON.stringify(savedOauth));
  const context = {
    console,
    document,
    location: customLocation || { protocol: 'http:', origin: 'http://localhost:1455' },
    navigator: {},
    window: { open: () => ({}) },
    sessionStorage: {
      getItem: key => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key)
    },
    fetch: fetchImpl || (async () => ({ ok: true, status: 200, json: async () => ({}) })),
    crypto: crypto.webcrypto,
    Blob,
    Response,
    DecompressionStream,
    TextEncoder,
    TextDecoder,
    URL,
    URLSearchParams,
    atob,
    btoa,
    setTimeout,
    clearTimeout,
    clearInterval,
    setInterval
  };
  context.globalThis = context;
  const vmContext = vm.createContext(context);
  const html = fs.readFileSync(path.join(projectRoot, 'index.html'), 'utf8');
  const scriptFiles = Array.from(html.matchAll(/<script src="([^"]+)"/g), match => match[1]);
  scriptFiles.forEach(file => vm.runInContext(fs.readFileSync(path.join(projectRoot, file), 'utf8'), vmContext, { filename: file }));
  return { context: vmContext, core: vmContext.SessionForgeCore, getElement };
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function base64url(value) {
  return Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
}

async function signedRs256Token(key, kid, payload) {
  const header = base64url({ alg: 'RS256', kid, typ: 'JWT' });
  const body = base64url(payload);
  const input = `${header}.${body}`;
  const signature = await crypto.webcrypto.subtle.sign('RSASSA-PKCS1-v1_5', key, Buffer.from(input));
  return `${input}.${Buffer.from(signature).toString('base64url')}`;
}

test('disabling derived fields still converts to the selected target format', async () => {
  const harness = createHarness();
  harness.getElement('inputText').value = '{"access_token":"opaque-access","refresh_token":"opaque-refresh"}';
  harness.getElement('normalizeCheck').checked = false;
  await harness.context.runConversion();

  assert.equal(harness.getElement('statusText').textContent, 'DONE');
  assert.match(harness.getElement('outputBox').textContent, /opaque-access/);
  assert.equal(JSON.parse(harness.core.getState().result).type, 'codex');
  assert.equal(harness.core.getState().batchAccounts.length, 1);
});

test('strict input parsing rejects damaged structured data but permits a bare token', () => {
  const { core } = createHarness();
  assert.throws(() => core.parseInput('{"access_token":'), /JSON 格式错误/);
  assert.throws(() => core.parseInput('{"token":"one"}\nnot-json'), /JSONL 格式错误/);
  assert.throws(() => core.parseInput('token with spaces'), /无法识别输入格式/);
  assert.deepEqual(plain(core.parseInput('opaque-token')), { token: 'opaque-token' });
  assert.deepEqual(plain(core.parseInput('access_token=one;refresh_token=two')), { access_token: 'one', refresh_token: 'two' });
});

test('normalization keeps scalar email and xAI provider through an AxonHub round trip', () => {
  const { core } = createHarness();
  const canonical = core.canonicalize({
    account: { email: 'xai@example.com' },
    token: 'opaque-xai-token',
    base_url: 'https://api.x.ai/v1'
  }, 'axonhub');
  assert.equal(canonical.provider, 'xai');
  assert.equal(canonical.email, 'xai@example.com');

  const output = core.renderTarget(canonical, 'axonhub');
  assert.equal(output.provider, 'xai');
  assert.equal(core.canonicalize(output, 'axonhub').provider, 'xai');
});

test('target changes and failed conversions invalidate every cached result', async () => {
  const harness = createHarness();
  harness.core.storeResultStateV2('{"old":true}', [{ old: true }], [{ access_token: 'old' }]);
  harness.getElement('targetFormat').listeners.change({ target: { value: 'sub2api' } });
  assert.equal(harness.core.getState().result, null);
  assert.equal(harness.core.getState().batchOutputs.length, 0);

  harness.core.storeResultStateV2('{"old":true}', [{ old: true }], [{ access_token: 'old' }]);
  harness.getElement('inputText').value = '{"broken":';
  await harness.context.runConversion();
  assert.equal(harness.getElement('statusText').textContent, 'ERROR');
  assert.equal(harness.core.getState().result, null);
});

test('OAuth success replaces stale batch output used by JSONL and ZIP downloads', async () => {
  const harness = createHarness();
  harness.context.setRoute('codexmanager', 'cpa');
  harness.core.storeResultStateV2('{"old":true}', [{ old: true }], [{ access_token: 'old' }]);
  vm.runInContext("oauthState.verifier = 'V'.repeat(96); oauthState.nonce = '';", harness.context);
  harness.getElement('oauthCode').value = 'demo-code';
  harness.getElement('oauthCode').listeners.input();
  harness.context.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ access_token: 'new-access', refresh_token: 'new-refresh' })
  });
  await harness.getElement('oauthExchangeBtn').listeners.click();

  const state = harness.core.getState();
  assert.equal(state.batchOutputs.length, 1);
  assert.equal(state.batchOutputs[0].access_token, 'new-access');
  assert.equal(state.batchAccounts[0].access_token, 'new-access');
  assert.equal(harness.getElement('outputBox').textContent, state.result);
  assert.match(harness.getElement('oauthOutput').textContent, /已生成含 refresh_token/);
  assert.doesNotMatch(harness.getElement('oauthOutput').textContent, /new-access/);
  assert.equal(harness.getElement('oauthCopyBtn').disabled, false);
  let copied;
  harness.context.navigator.clipboard = { writeText: async value => { copied = value; } };
  await harness.getElement('oauthCopyBtn').click();
  assert.equal(copied, state.result);
  assert.equal(harness.getElement('statusText').textContent, 'DONE');
  assert.equal(harness.getElement('byteCount').textContent, new Blob([state.result]).size);
  assert.match(harness.getElement('verificationBar').innerHTML, /非 JWT Token/);
  assert.deepEqual(plain(state.resultRoute), { source: 'session', target: 'cpa' });
  assert.equal(state.history[0].source, 'session');
});

test('disabling field completion never bypasses JWT verification or export blocking', async () => {
  const harness = createHarness();
  harness.getElement('normalizeCheck').checked = false;
  const token = `${base64url({ alg: 'RS256', kid: 'missing' })}.${base64url({ exp: 1 })}.c2ln`;
  harness.getElement('inputText').value = JSON.stringify({ access_token: token });
  await harness.context.runConversion();
  assert.equal(harness.core.getState().result, null);
  assert.equal(harness.getElement('statusText').textContent, 'ERROR');
  assert.match(harness.getElement('conversionError').textContent, /JWKS/);
  assert.match(harness.getElement('verificationBar').innerHTML, /UNVERIFIABLE/);
});

test('claim completion respects its switch and decodes Unicode metadata correctly', () => {
  const { core } = createHarness();
  const token = `${base64url({})}.${base64url({ email: '测试@example.com', exp: 2000000000 })}.c2ln`;
  const completed = core.canonicalize({ access_token: token }, 'session');
  const explicitOnly = core.canonicalize({ access_token: token, email: 'explicit@example.com' }, 'session', { deriveFields: false });
  assert.equal(completed.email, '测试@example.com');
  assert.equal(completed.expired, new Date(2000000000000).toISOString());
  assert.equal(explicitOnly.email, 'explicit@example.com');
  assert.equal(explicitOnly.expired, '');
});

test('distinct Grok accounts survive batch conversion and conflicting keys block export', async () => {
  const harness = createHarness();
  harness.context.setRoute('grok', 'grok2api');
  const accounts = [
    { access_token: 'xai-first', user_id: 'one' },
    { access_token: 'xai-second', user_id: 'two' }
  ];
  harness.getElement('inputText').value = JSON.stringify(accounts);
  await harness.context.runConversion();
  const result = JSON.parse(harness.core.getState().result);
  assert.equal(Object.keys(result).length, 2);
  assert.equal(result['https://auth.x.ai::one'].key, 'xai-first');
  assert.equal(result['https://auth.x.ai::two'].key, 'xai-second');

  accounts[1].user_id = 'one';
  harness.getElement('inputText').value = JSON.stringify(accounts);
  await harness.context.runConversion();
  assert.equal(harness.core.getState().result, null);
  assert.equal(harness.core.getState().batchOutputs.length, 0);
  assert.match(harness.getElement('conversionError').textContent, /字典键重复/);
  assert.match(harness.getElement('verificationBar').innerHTML, /验签完成 · 未导出配置/);
  assert.doesNotMatch(harness.getElement('verificationBar').innerHTML, /等待转换/);
});

test('Grok map identity survives expansion and contradictory identity is rejected', () => {
  const harness = createHarness();
  const helpers = harness.context.SessionForgeCredentials;
  const map = { 'https://auth.x.ai::map-user': { key: 'xai-token' } };
  const [expanded] = helpers.expandRecords(map, 'grok');
  const account = harness.core.canonicalize(expanded, 'grok');
  assert.equal(account.user_id, 'map-user');
  assert.equal(account.issuer, 'https://auth.x.ai');
  assert.deepEqual(Object.keys(harness.core.renderTarget(account, 'grok')), Object.keys(map));
  assert.throws(() => helpers.expandRecords({ 'https://auth.x.ai::one': { key: 'token', user_id: 'two' } }, 'grok'), /身份不一致/);
});

test('indexed dedupe preserves credential conflicts, enriches compatible records and reports metadata conflicts', () => {
  const { context } = createHarness();
  const result = context.SessionForgeCredentials.dedupe([
    { provider: 'openai', access_token: 'a', email: 'first@example.com' },
    { provider: 'openai', access_token: 'a', refresh_token: 'r', email: 'other@example.com' },
    { provider: 'openai', refresh_token: 'r', account_id: 'acct' },
    { provider: 'openai', access_token: 'different', refresh_token: 'r' },
    { provider: 'xai', access_token: 'a' }
  ]);
  assert.equal(result.accounts.length, 3);
  assert.equal(result.merged, 2);
  assert.equal(result.conflicts, 1);
  assert.equal(result.accounts[0].email, 'first@example.com');
  assert.equal(result.accounts[0].account_id, 'acct');
  assert.equal(result.accounts[1].access_token, 'different');
});

test('nested and pasted records cannot bypass the expanded record limit', async () => {
  const harness = createHarness();
  harness.context.setRoute('sub2api', 'cpa');
  const input = { accounts: Array.from({ length: 10001 }, () => ({ credentials: { access_token: 'opaque' } })) };
  harness.getElement('inputText').value = JSON.stringify(input);
  await harness.context.runConversion();
  assert.equal(harness.core.getState().result, null);
  assert.match(harness.getElement('conversionError').textContent, /10000/);
  assert.throws(() => harness.context.SessionForgeCredentials.expandRecords(input.accounts, 'session'), /10000/);
});

test('conversion completion cannot restore results after clearing, routing or option changes', async () => {
  for (const change of ['clear', 'target', 'option']) {
    const harness = createHarness();
    let finishVerification;
    harness.context.verificationGate = new Promise(resolve => { finishVerification = resolve; });
    vm.runInContext("verifyCanonicalV2 = async () => { await verificationGate; return { status: 'verified', reason: 'signature_valid' }; };", harness.context);
    harness.getElement('inputText').value = '{"access_token":"old-access"}';
    const conversion = harness.context.runConversion();
    if (change === 'clear') harness.getElement('clearBtn').click();
    if (change === 'target') harness.getElement('targetFormat').listeners.change({ target: { value: 'sub2api' } });
    if (change === 'option') harness.getElement('normalizeCheck').listeners.change();
    finishVerification();
    await conversion;
    assert.equal(harness.core.getState().result, null, change);
    assert.equal(harness.getElement('statusText').textContent, 'IDLE', change);
    assert.equal(harness.core.getState().history.length, 0, change);
  }
});

test('batch verification limits concurrent work and stops queuing after invalidation', async () => {
  const { context } = createHarness();
  let active = 0;
  let peak = 0;
  let current = true;
  let started = 0;
  const result = await context.SessionForgeCredentials.mapConcurrent(Array.from({ length: 100 }, (_, i) => i), async value => {
    active += 1;
    started += 1;
    peak = Math.max(peak, active);
    await Promise.resolve();
    current = false;
    active -= 1;
    return value;
  }, () => current);
  assert.equal(peak, 8);
  assert.equal(started, 8);
  assert.deepEqual(Array.from(result.slice(0, 8)), [0, 1, 2, 3, 4, 5, 6, 7]);
});

test('file import counts nested accounts and preserves safe failure details without changing newer input', async () => {
  const harness = createHarness();
  harness.context.setRoute('sub2api', 'cpa');
  const file = (name, data) => ({ name, size: data.length, arrayBuffer: async () => new TextEncoder().encode(data).buffer });
  const tooMany = JSON.stringify({ accounts: Array.from({ length: 10001 }, () => ({ access_token: 'a' })) });
  await harness.context.loadJsonFiles([file('large.json', tooMany), file('valid.json', '{"accounts":[{"credentials":{"access_token":"ok"}}]}')]);
  assert.match(harness.getElement('importErrorList').textContent, /large.json.*10000/);
  assert.equal(harness.getElement('importErrors').hidden, false);
  assert.match(harness.getElement('inputText').value, /"ok"/);

  let finishRead;
  const importing = harness.context.loadJsonFiles([{ name: 'slow.json', size: 1, arrayBuffer: () => new Promise(resolve => { finishRead = resolve; }) }]);
  harness.getElement('inputText').value = 'new-input';
  harness.getElement('inputText').listeners.input();
  finishRead(new TextEncoder().encode('{"access_token":"old"}').buffer);
  await importing;
  assert.equal(harness.getElement('inputText').value, 'new-input');
});

test('noopener null window handles are not reported as blocked popups', () => {
  const harness = createHarness();
  harness.context.window.open = () => null;
  harness.getElement('sessionFetchBtn').click();
  assert.doesNotMatch(harness.getElement('toast').textContent, /被浏览器拦截/);
});

test('JWT verification accepts a valid signature and blocks expired or unknown-key JWTs', async () => {
  const harness = createHarness();
  const keyPair = await crypto.webcrypto.subtle.generateKey({
    name: 'RSASSA-PKCS1-v1_5',
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: 'SHA-256'
  }, true, ['sign', 'verify']);
  const publicJwk = await crypto.webcrypto.subtle.exportKey('jwk', keyPair.publicKey);
  Object.assign(publicJwk, { kid: 'test-key', alg: 'RS256', use: 'sig' });
  harness.context.testJwks = { keys: [publicJwk] };
  vm.runInContext('tokenContractsV2.openai.jwks = testJwks', harness.context);

  const baseClaims = { iss: 'https://auth.openai.com', aud: 'https://api.openai.com/v1', exp: Math.floor(Date.now() / 1000) + 300 };
  const valid = await harness.core.verifyCanonicalV2({ provider: 'openai', access_token: await signedRs256Token(keyPair.privateKey, 'test-key', baseClaims) }, true);
  assert.equal(valid.status, 'verified');

  const expired = await harness.core.verifyCanonicalV2({ provider: 'openai', access_token: await signedRs256Token(keyPair.privateKey, 'test-key', { ...baseClaims, exp: Math.floor(Date.now() / 1000) - 300 }) }, true);
  assert.equal(expired.status, 'expired');
  assert.equal(harness.core.verificationBlocksExportV2(expired), true);

  const unknown = await harness.core.verifyCanonicalV2({ provider: 'openai', access_token: await signedRs256Token(keyPair.privateKey, 'unknown-key', baseClaims) }, true);
  assert.equal(unknown.reason, 'unknown_kid');
  assert.equal(harness.core.verificationBlocksExportV2(unknown), true);
});

test('xAI ES256 tokens require the at+jwt type and a valid signature', async () => {
  const harness = createHarness();
  const pair = await crypto.webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const key = await crypto.webcrypto.subtle.exportKey('jwk', pair.publicKey);
  Object.assign(key, { kid: 'xai-test', alg: 'ES256', use: 'sig' });
  harness.context.testXaiJwks = { keys: [key] };
  vm.runInContext('tokenContractsV2.xai.jwks = testXaiJwks', harness.context);
  const sign = async (typ, payload = {}) => {
    const input = `${base64url({ alg: 'ES256', kid: 'xai-test', typ })}.${base64url({ iss: 'https://auth.x.ai', exp: Math.floor(Date.now() / 1000) + 300, ...payload })}`;
    const signature = await crypto.webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, Buffer.from(input));
    return `${input}.${Buffer.from(signature).toString('base64url')}`;
  };
  const valid = await sign('at+jwt');
  const verify = access_token => harness.core.verifyCanonicalV2({ provider: 'xai', access_token }, true);
  assert.equal((await verify(valid)).status, 'verified');
  assert.equal((await verify(await sign('JWT'))).reason, 'token_type_mismatch');
  assert.equal((await verify(await sign('at+jwt', { nbf: Math.floor(Date.now() / 1000) + 300 }))).status, 'not_yet_valid');
  const parts = valid.split('.');
  parts[1] = base64url({ iss: 'https://auth.x.ai', email: 'tampered@example.com' });
  assert.equal((await verify(parts.join('.'))).reason, 'signature_failed');
});

test('OAuth also blocks unknown-key JWTs when field completion is disabled', async () => {
  const harness = createHarness();
  harness.getElement('normalizeCheck').checked = false;
  vm.runInContext("oauthState.verifier = 'V'.repeat(96); oauthState.nonce = '';", harness.context);
  harness.getElement('oauthCode').value = 'mock-code';
  harness.getElement('oauthCode').listeners.input();
  harness.context.fetch = async () => new Response(JSON.stringify({
    access_token: `${base64url({ alg: 'RS256', kid: 'absent' })}.${base64url({})}.c2ln`
  }));
  await harness.getElement('oauthExchangeBtn').listeners.click();
  assert.equal(harness.core.getState().result, null);
  assert.equal(harness.getElement('statusText').textContent, 'ERROR');
  assert.match(harness.getElement('oauthOutput').textContent, /JWKS/);
});

test('structured OpenAI and xAI formats preserve their supported identity and credential fields on round trips', () => {
  const { core, context } = createHarness();
  for (const [provider, targets] of Object.entries({ openai: ['cpa', 'codex', 'codexmanager', 'codex2api', 'sub2api'], xai: ['grok', 'grok2api', 'sub2api'] })) {
    const account = { provider, access_token: provider + '-access', refresh_token: provider + '-refresh',
      id_token: provider + '-id', account_id: 'acct', user_id: 'user', issuer: provider === 'xai' ? 'https://auth.x.ai' : 'https://auth.openai.com' };
    for (const target of targets) {
      const output = core.renderTarget(account, target);
      const [record] = context.SessionForgeCredentials.expandRecords(output, target);
      const restored = core.canonicalize(record, target);
      assert.equal(restored.provider, provider, target);
      assert.equal(restored.access_token, account.access_token, target);
      assert.equal(restored.refresh_token, account.refresh_token, target);
      if (provider === 'openai') assert.equal(restored.account_id, account.account_id, target);
      if (provider === 'xai') assert.equal(restored.user_id, account.user_id, target);
    }
  }
});

test('supported target renderers retain credentials for both providers', () => {
  const { core } = createHarness();
  const accounts = {
    openai: { provider: 'openai', access_token: 'openai-access', refresh_token: 'openai-refresh', email: 'openai@example.com', account_id: 'acct' },
    xai: { provider: 'xai', access_token: 'xai-access', refresh_token: 'xai-refresh', email: 'xai@example.com', user_id: 'user', issuer: 'https://auth.x.ai', base_url: 'https://api.x.ai/v1' }
  };
  const targets = {
    openai: ['cpa', 'sub2api', 'codexmanager', 'codex', 'codex2api', 'axonhub', 'router9', 'cockpit'],
    xai: ['cpa', 'sub2api', 'grok', 'grok2api', 'axonhub', 'router9', 'cockpit']
  };
  for (const [provider, providerTargets] of Object.entries(targets)) {
    for (const target of providerTargets) {
      assert.match(JSON.stringify(core.renderTarget(accounts[provider], target)), new RegExp(`${provider}-access`), `${provider} -> ${target}`);
    }
  }
});

test('ZIP store round trips and raw inflate aborts once actual output exceeds its limit', async () => {
  const { core } = createHarness();
  const archive = core.zipStoreV2([{ name: 'account.json', text: '{"access_token":"one"}' }]);
  const entries = await core.unzipEntriesV2(archive);
  assert.equal(entries.length, 1);
  assert.equal(new TextDecoder().decode(entries[0].data), '{"access_token":"one"}');

  const compressed = zlib.deflateRawSync(Buffer.alloc(4096, 65));
  await assert.rejects(() => core.inflateRawV2(compressed, 128), /实际解压大小超过限制/);
});

test('navigation targets real sections and ChatGPT entry follows the source format', () => {
  const harness = createHarness();
  const visited = [];
  for (const id of ['convertView', 'verificationBar', 'historyView', 'oauthView']) {
    harness.getElement(id).scrollIntoView = () => visited.push(id);
  }
  for (const name of ['convert', 'validate', 'history', 'oauth']) harness.context.showView(name);
  assert.deepEqual(visited, ['convertView', 'verificationBar', 'historyView', 'oauthView']);
  assert.equal(harness.getElement('oauthView').open, true);
  harness.context.setMode('grok');
  assert.equal(harness.getElement('sessionFetchBtn').hidden, true);
  assert.equal(harness.getElement('sourceFormat').textContent, 'Grok CLI');
  harness.context.setMode('session');
  assert.equal(harness.getElement('sessionFetchBtn').hidden, false);
});

test('OAuth steps unlock on callback and expose progress when the panel is collapsed', async () => {
  let deliverCallback;
  const harness = createHarness({ fetchImpl: async url => {
    if (url.includes('/oauth-status')) return new Promise(resolve => { deliverCallback = resolve; });
    return new Response('{}');
  } });
  assert.equal(harness.getElement('oauthOpenBtn').disabled, true);
  assert.equal(harness.getElement('oauthExchangeBtn').disabled, true);
  await harness.getElement('oauthUrlBtn').click();
  assert.equal(harness.getElement('oauthStatus').textContent, '等待登录');
  assert.equal(harness.getElement('oauthOpenBtn').disabled, false);
  assert.equal(harness.getElement('oauthExchangeBtn').disabled, true);
  harness.getElement('oauthView').open = false;
  deliverCallback(new Response('{"code":"synthetic-callback"}'));
  await new Promise(setImmediate);
  assert.equal(harness.getElement('oauthView').open, true);
  assert.equal(harness.getElement('oauthStatus').textContent, '已收到回调');
  assert.equal(harness.getElement('oauthExchangeBtn').disabled, false);
});

test('restored OAuth progress is visible and expired states cannot be exchanged', async () => {
  const savedOauth = { verifier: 'V'.repeat(96), state: 'S'.repeat(48), link: 'https://example.invalid/login' };
  const harness = createHarness({ savedOauth, fetchImpl: async url => url.includes('/oauth-status')
    ? new Response('{}', { status: 410 }) : new Response('{}') });
  await new Promise(setImmediate);
  assert.equal(harness.getElement('oauthStatus').textContent, '已过期');
  assert.equal(harness.getElement('oauthOpenBtn').disabled, true);
  assert.equal(harness.getElement('oauthExchangeBtn').disabled, true);
  assert.equal(harness.context.sessionStorage.getItem('session-forge.oauth'), null);
});

test('changing inputs invalidates main and OAuth copy actions together', async () => {
  const harness = createHarness();
  vm.runInContext("oauthState.verifier = 'V'.repeat(96);", harness.context);
  harness.getElement('oauthCode').value = 'code';
  harness.getElement('oauthCode').listeners.input();
  harness.context.fetch = async () => new Response('{"access_token":"synthetic-access"}');
  await harness.getElement('oauthExchangeBtn').click();
  assert.equal(harness.getElement('copyBtn').disabled, false);
  assert.equal(harness.getElement('oauthCopyBtn').disabled, false);
  harness.getElement('inputText').listeners.input();
  assert.equal(harness.getElement('copyBtn').disabled, true);
  assert.equal(harness.getElement('downloadBtn').disabled, true);
  assert.equal(harness.getElement('oauthCopyBtn').disabled, true);
  assert.match(harness.getElement('oauthOutput').textContent, /原 OAuth 配置已清除/);
  assert.equal(harness.getElement('oauthStatus').textContent, '结果已清除');
});

test('export blocking controls reflect whether signature verification is enabled', () => {
  const harness = createHarness();
  harness.getElement('verifyCheck').checked = false;
  harness.getElement('verifyCheck').listeners.change();
  assert.equal(harness.getElement('rejectForgedCheck').disabled, true);
  assert.equal(harness.getElement('rejectForgedCheck').checked, true);
  harness.getElement('verifyCheck').checked = true;
  harness.getElement('verifyCheck').listeners.change();
  assert.equal(harness.getElement('rejectForgedCheck').disabled, false);
});

test('verification rows identify blocked and exported accounts and filters retain the full output', async () => {
  const harness = createHarness();
  vm.runInContext("verifyCanonicalV2 = async account => ({status: account.access_token === 'bad' ? 'forged' : 'verified', reason: 'signature_valid'});", harness.context);
  harness.getElement('inputText').value = JSON.stringify([{ access_token: 'good', email: 'good@example.com' }, { access_token: 'bad', email: 'bad@example.com' }]);
  await harness.context.runConversion();
  assert.match(harness.getElement('verificationBar').innerHTML, /已拦截/);
  assert.match(harness.getElement('verificationBar').innerHTML, /已导出/);
  harness.getElement('verificationBar').listeners.change({ target: { id: 'verificationFilter', value: 'blocked' } });
  assert.match(harness.getElement('verificationBar').innerHTML, /bad@example.com/);
  assert.doesNotMatch(harness.getElement('verificationBar').innerHTML, /good@example.com/);
  assert.equal(harness.core.getState().batchAccounts.length, 1);
  assert.equal(harness.core.getState().batchAccounts[0].email, 'good@example.com');
});

test('large verification batches paginate without truncating exported accounts', async () => {
  const harness = createHarness();
  harness.getElement('inputText').value = JSON.stringify(Array.from({ length: 105 }, (_, i) => ({ access_token: 'token-' + i, email: 'account-' + i + '@example.com' })));
  await harness.context.runConversion();
  assert.equal(harness.core.getState().batchAccounts.length, 105);
  assert.match(harness.getElement('verificationBar').innerHTML, /account-99@example.com/);
  assert.doesNotMatch(harness.getElement('verificationBar').innerHTML, /account-100@example.com/);
  harness.getElement('verificationBar').listeners.click({ target: { dataset: { verificationPage: '1' } } });
  assert.match(harness.getElement('verificationBar').innerHTML, /account-104@example.com/);
  assert.doesNotMatch(harness.getElement('verificationBar').innerHTML, /account-99@example.com/);
  assert.equal(harness.core.getState().batchOutputs.length, 105);
});

test('static public origins enter browser-direct OAuth mode without probing /oauth-config', async () => {
  const requests = [];
  const harness = createHarness({
    location: { protocol: 'https:', origin: 'https://example.github.io' },
    fetchImpl: async url => {
      requests.push(String(url));
      return new Response('{}');
    }
  });
  await vm.runInContext('oauthConfigReady', harness.context);
  assert.deepEqual(requests, []);
  assert.equal(harness.getElement('oauthModeSwitch').hidden, false);
  assert.equal(harness.getElement('oauthDeviceSection').hidden, false);
  assert.equal(harness.getElement('oauthPkceSection').hidden, true);
  assert.match(harness.getElement('oauthEnvironment').textContent, /浏览器直连模式/);
});

test('browser-direct device code auth polls OpenAI, exchanges tokens, and converts into main output', async () => {
  const requests = [];
  let tokenPollCount = 0;
  const harness = createHarness({
    location: { protocol: 'https:', origin: 'https://example.github.io' },
    fetchImpl: async (url, options = {}) => {
      const target = String(url);
      requests.push({ url: target, method: options.method || 'GET', body: options.body });
      if (target === 'https://auth.openai.com/api/accounts/deviceauth/usercode') {
        return new Response(JSON.stringify({
          device_auth_id: 'dev-auth-id-123',
          user_code: 'ABCD-EFGH',
          interval: '0.01',
          expires_at: new Date(Date.now() + 60000).toISOString()
        }), { status: 200 });
      }
      if (target === 'https://auth.openai.com/api/accounts/deviceauth/token') {
        tokenPollCount += 1;
        if (tokenPollCount === 1) {
          return new Response(JSON.stringify({ error: { code: 'deviceauth_authorization_pending' } }), { status: 403 });
        }
        return new Response(JSON.stringify({
          authorization_code: 'device-auth-code',
          code_verifier: 'V'.repeat(64),
          code_challenge: 'challenge'
        }), { status: 200 });
      }
      if (target === 'https://auth.openai.com/oauth/token') {
        return new Response(JSON.stringify({
          access_token: 'device-direct-access',
          refresh_token: 'device-direct-refresh'
        }), { status: 200 });
      }
      throw new Error('Unexpected fetch: ' + target);
    }
  });
  vm.runInContext('oauthConfig.minDevicePollIntervalMs = 5;', harness.context);
  await harness.getElement('oauthDeviceStartBtn').click();
  assert.equal(harness.getElement('oauthDeviceCode').value, 'ABCD-EFGH');
  assert.equal(harness.getElement('oauthStatus').textContent, '等待登录');
  assert.equal(harness.getElement('oauthDeviceOpenBtn').disabled, false);

  const deadline = Date.now() + 2000;
  while (harness.getElement('oauthStatus').textContent !== '已完成' && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(harness.getElement('oauthStatus').textContent, '已完成');
  assert.equal(tokenPollCount, 2);
  const exchangeCall = requests.find(item => item.url === 'https://auth.openai.com/oauth/token');
  assert.ok(exchangeCall);
  assert.equal(exchangeCall.body.get('redirect_uri'), 'https://auth.openai.com/deviceauth/callback');
  assert.equal(exchangeCall.body.get('code'), 'device-auth-code');
  assert.equal(JSON.parse(harness.core.getState().result).refresh_token, 'device-direct-refresh');
  assert.equal(harness.getElement('oauthCopyBtn').disabled, false);
});

test('browser-direct PKCE mode generates links without /oauth-state and exchanges directly against OpenAI', async () => {
  const requests = [];
  const harness = createHarness({
    location: { protocol: 'https:', origin: 'https://example.github.io' },
    fetchImpl: async (url, options = {}) => {
      requests.push({ url: String(url), body: options.body });
      if (String(url) === 'https://auth.openai.com/oauth/token') {
        return new Response(JSON.stringify({
          access_token: 'pkce-direct-access',
          refresh_token: 'pkce-direct-refresh'
        }), { status: 200 });
      }
      throw new Error('Unexpected fetch: ' + url);
    }
  });
  harness.getElement('oauthPkceModeBtn').click();
  assert.equal(harness.getElement('oauthPkceSection').hidden, false);
  await harness.getElement('oauthUrlBtn').click();
  assert.deepEqual(requests, []);
  const generated = new URL(harness.getElement('oauthLink').value);
  const stateParam = generated.searchParams.get('state');
  assert.ok(stateParam);
  assert.equal(harness.getElement('oauthStatus').textContent, '等待登录');

  harness.getElement('oauthCode').value = `http://localhost:1455/auth/callback?code=direct-code&state=${stateParam}`;
  harness.getElement('oauthCode').listeners.input();
  assert.equal(harness.getElement('oauthExchangeBtn').disabled, false);
  await harness.getElement('oauthExchangeBtn').click();

  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://auth.openai.com/oauth/token');
  assert.equal(requests[0].body.get('code'), 'direct-code');
  assert.equal(requests[0].body.get('redirect_uri'), 'http://localhost:1455/auth/callback');
  assert.equal(harness.getElement('oauthStatus').textContent, '已完成');
  assert.equal(JSON.parse(harness.core.getState().result).refresh_token, 'pkce-direct-refresh');
});

test('loopback origins fall back to browser-direct mode when local OAuth service is unavailable', async () => {
  const harness = createHarness({
    location: { protocol: 'http:', origin: 'http://localhost:8080' },
    fetchImpl: async () => new Response('not found', { status: 404 })
  });
  await vm.runInContext('oauthConfigReady', harness.context);
  assert.equal(harness.getElement('oauthModeSwitch').hidden, false);
  assert.equal(harness.getElement('oauthDeviceSection').hidden, false);
  assert.equal(harness.getElement('oauthPkceSection').hidden, true);
});

test('OpenAI OAuth falls back to CPA instead of dropping tokens when a Grok-only target is selected', async () => {
  const harness = createHarness();
  harness.context.setMode('grok');
  assert.equal(harness.core.getState().target, 'grok2api');
  vm.runInContext("oauthState.verifier = 'V'.repeat(96); oauthState.nonce = '';", harness.context);
  harness.getElement('oauthCode').value = 'grok-target-code';
  harness.getElement('oauthCode').listeners.input();
  harness.context.fetch = async () => new Response(JSON.stringify({
    access_token: 'openai-access-after-grok',
    refresh_token: 'openai-refresh-preserved'
  }));
  await harness.getElement('oauthExchangeBtn').click();

  assert.equal(harness.getElement('oauthStatus').textContent, '已完成');
  assert.equal(harness.core.getState().target, 'cpa');
  assert.equal(harness.getElement('targetFormat').value, 'cpa');
  assert.equal(JSON.parse(harness.core.getState().result).refresh_token, 'openai-refresh-preserved');
  assert.match(harness.getElement('oauthOutput').textContent, /已自动按 CPA 输出/);
});

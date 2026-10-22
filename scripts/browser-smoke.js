// Optional integration check using an already-installed Chrome or Edge. Never downloads a browser.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { createServer } = require('../server');

async function main() {
  const executable = [process.env.BROWSER_EXECUTABLE,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/chromium', '/usr/bin/google-chrome'
  ].find(candidate => candidate && fs.existsSync(candidate));
  if (!executable) throw new Error('No installed browser found; set BROWSER_EXECUTABLE. No browser will be installed.');

  const artifacts = fs.mkdtempSync(path.join(os.tmpdir(), 'session-forge-browser-'));
  const profile = path.join(artifacts, 'profile');
  const server = createServer();
  const pending = new Map();
  const pageErrors = [];
  let browser;
  let socket;
  let commandId = 0;
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++commandId;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout: ' + method)); }, 10000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    browser = spawn(executable, ['--headless=new', '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1',
      '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check', '--disable-extensions',
      '--disable-background-networking', '--disable-component-update', 'about:blank'], { stdio: 'ignore' });
    let launchError;
    browser.once('error', error => { launchError = error; });
    const portFile = path.join(profile, 'DevToolsActivePort');
    const deadline = Date.now() + 15000;
    while (!fs.existsSync(portFile)) {
      if (launchError) throw launchError;
      if (browser.exitCode !== null || Date.now() > deadline) throw new Error('Browser did not start its local debugging endpoint');
      await delay(100);
    }
    const [port, endpoint] = fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/);
    socket = new WebSocket(`ws://127.0.0.1:${port}${endpoint}`);
    await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.method === 'Runtime.exceptionThrown') pageErrors.push(message.params.exceptionDetails.text);
      const item = pending.get(message.id);
      if (!item) return;
      pending.delete(message.id);
      clearTimeout(item.timer);
      if (message.error) item.reject(new Error(message.error.message)); else item.resolve(message.result);
    });
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const page = (method, params) => send(method, params, sessionId);
    await page('Runtime.enable');
    await page('Page.enable');
    const evaluate = async expression => {
      const result = await page('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    };
    const waitFor = async (expression, message) => {
      const deadline = Date.now() + 10000;
      while (!await evaluate(expression)) {
        if (Date.now() > deadline) throw new Error(message);
        await delay(50);
      }
    };
    const navigate = async url => {
      await page('Page.navigate', { url });
      const until = Date.now() + 10000;
      while (!await evaluate('location.href === ' + JSON.stringify(url) + ' && document.readyState === "complete" && Boolean(globalThis.SessionForgeCore)')) {
        if (Date.now() > until) throw new Error('App did not initialize: ' + url);
        await delay(50);
      }
    };
    const capture = async name => {
      const { cssContentSize } = await page('Page.getLayoutMetrics');
      const { data } = await page('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true,
        clip: { x: 0, y: 0, width: cssContentSize.width, height: cssContentSize.height, scale: 1 } });
      const filename = path.join(artifacts, name + '.png');
      fs.writeFileSync(filename, Buffer.from(data, 'base64'));
      assert.ok(fs.statSync(filename).size > 0);
    };
    await page('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    await page('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await navigate(`http://127.0.0.1:${server.address().port}/`);
    assert.equal(await evaluate("!document.getElementById('oauthView').open && document.getElementById('copyBtn').disabled && document.getElementById('oauthExchangeBtn').disabled"), true);
    await capture('empty-desktop');
    assert.equal(await evaluate(`(async () => {
      document.getElementById('inputText').value = '{"access_token":"synthetic-access","email":"demo@example.com"}';
      document.getElementById('normalizeCheck').checked = false;
      await runConversion();
      return document.getElementById('outputBox').textContent === SessionForgeCore.getState().result &&
        JSON.parse(SessionForgeCore.getState().result).type === 'codex';
    })()`), true);
    await capture('desktop');
    await evaluate("document.querySelector('[role=tab]').focus()");
    await page('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight' });
    await page('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight' });
    assert.deepEqual(await evaluate(`({ selected: document.activeElement.dataset.mode,
      aria: document.activeElement.getAttribute('aria-selected'), source: SessionForgeCore.getState().source })`),
    { selected: 'cpa', aria: 'true', source: 'cpa' });
    assert.equal(await evaluate(`(async () => {
      setMode('grok');
      document.getElementById('inputText').value = JSON.stringify([{ key: 'synthetic-one' }, { key: 'synthetic-two' }]);
      await runConversion();
      return !document.getElementById('conversionError').hidden && SessionForgeCore.getState().result === null &&
        document.getElementById('sessionFetchBtn').hidden && document.getElementById('verificationBar').textContent.includes('未导出配置');
    })()`), true);
    await capture('grok-conflict');
    await evaluate(`(async () => {
      setMode('session');
      document.getElementById('inputText').value = JSON.stringify({access_token:'synthetic-layout-token', email:'long-synthetic-account@example.com', account_id:'synthetic-account-for-layout'});
      await runConversion();
      document.getElementById('themeBtn').click();
    })()`);
    await capture('desktop-dark');
    const contrast = (foreground, background) => {
      const luminance = color => {
        const channels = color.match(/[\d.]+/g).slice(0, 3).map(Number).map(value => value / 255)
          .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
        return .2126 * channels[0] + .7152 * channels[1] + .0722 * channels[2];
      };
      const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
      return (values[0] + .05) / (values[1] + .05);
    };
    for (const selector of ['#convertBtn', '.mode-tab.active', '#toast', '#oauthStatus']) {
      const colors = await evaluate(`(() => { const s = getComputedStyle(document.querySelector(${JSON.stringify(selector)})); return [s.color, s.backgroundColor]; })()`);
      assert.ok(contrast(...colors) >= 4.5, 'dark text contrast: ' + selector);
    }
    for (const width of [390, 768, 930]) {
      await page('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width <= 700 });
      await evaluate('window.scrollTo(0, 0)');
      assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true, 'horizontal overflow at ' + width);
      assert.equal(await evaluate("getComputedStyle(document.getElementById('convertView')).gridTemplateColumns.split(' ').length === 1"), true, 'single column at ' + width);
      assert.equal(await evaluate("document.querySelector('.options').getBoundingClientRect().bottom < document.getElementById('convertView').getBoundingClientRect().top"), true);
      if (width === 390) {
        assert.equal(await evaluate("getComputedStyle(document.querySelector('.nav-short')).display !== 'none'"), true);
        const bottom = await evaluate("document.getElementById('convertBtn').getBoundingClientRect().bottom");
        console.log('390px conversion button bottom: ' + Math.round(bottom) + 'px');
        assert.ok(bottom <= 900, 'mobile conversion button is below the first viewport');
      }
      await capture('responsive-' + width);
    }
    await evaluate("document.querySelector('[data-nav=validate]').click()");
    assert.equal(await evaluate("document.activeElement.id === 'verificationBar' && document.querySelector('[data-nav=validate]').getAttribute('aria-current') === 'location'"), true);
    await evaluate("document.querySelector('[data-nav=oauth]').click()");
    assert.equal(await evaluate("document.getElementById('oauthView').open"), true);
    // Mock only the local OAuth responses: no provider login or real token exchange.
    await evaluate(`(() => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async (url, options) => {
        if (String(url).includes('/oauth-state')) return new Response('{}');
        if (String(url).includes('/oauth-status')) return new Response(JSON.stringify({code:'synthetic-code'}));
        if (String(url).includes('/exchange')) return new Response(JSON.stringify({access_token:'synthetic-oauth-access',refresh_token:'synthetic-refresh'}));
        return originalFetch(url, options);
      };
      document.getElementById('oauthUrlBtn').click();
    })()`);
    await waitFor("document.getElementById('oauthStatus').textContent === '已收到回调'", 'OAuth callback progress did not update');
    assert.equal(await evaluate("!document.getElementById('oauthExchangeBtn').disabled"), true);
    await evaluate("document.getElementById('oauthExchangeBtn').click()");
    await waitFor("document.getElementById('oauthStatus').textContent === '已完成'", 'OAuth conversion did not complete');
    assert.equal(await evaluate("document.getElementById('outputBox').textContent.includes('synthetic-oauth-access') && !document.getElementById('oauthOutput').textContent.includes('synthetic-oauth-access') && !document.getElementById('oauthCopyBtn').disabled"), true);
    await capture('oauth-expanded');
    await evaluate(`(async () => {
      setMode('session');
      document.getElementById('inputText').value = JSON.stringify(Array.from({length:105}, (_,i)=>({access_token:'synthetic-batch-'+i,email:'account-'+i+'@example.com'})));
      await runConversion();
      document.getElementById('oauthView').open = false;
    })()`);
    assert.equal(await evaluate("document.querySelectorAll('.verification-row:not(.header)').length"), 100);
    await evaluate("document.querySelector('[data-verification-page=\"1\"]').click()");
    assert.equal(await evaluate("document.querySelectorAll('.verification-row:not(.header)').length"), 5);
    await evaluate("const filter = document.getElementById('verificationFilter'); filter.value='exported'; filter.dispatchEvent(new Event('change', {bubbles:true}))");
    assert.equal(await evaluate("SessionForgeCore.getState().batchOutputs.length"), 105);
    await capture('batch-results');
    await navigate(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
    assert.equal(await evaluate(`(async () => {
      document.getElementById('inputText').value = '{"access_token":"synthetic-file-access"}';
      await runConversion();
      return JSON.parse(SessionForgeCore.getState().result).access_token === 'synthetic-file-access';
    })()`), true);
    assert.deepEqual(pageErrors, []);
    console.log('PASS: HTTP/file:// conversion, error states, keyboard/navigation, dark contrast, OAuth steps (mocked), batch pagination and 390/768/930/1440px layouts.');
    console.log('Screenshots: ' + artifacts);
  } finally {
    if (socket?.readyState === WebSocket.OPEN) {
      await send('Browser.close').catch(() => {});
      socket.close();
    }
    for (const item of pending.values()) { clearTimeout(item.timer); item.reject(new Error('Browser closed')); }
    browser?.kill();
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
    // The isolated profile contains only synthetic local input; remove it after browser shutdown.
    if (browser && browser.exitCode === null) await Promise.race([new Promise(resolve => browser.once('exit', resolve)), delay(3000)]);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });

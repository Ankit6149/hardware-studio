// CDP probe: real Edge, public routes only. Waits for hydrated text, screenshots.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = 'http://localhost:3200';
const OUT = process.env.TEMP;
const BOM = path.join(OUT, 'hs-e2e-bom.csv');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const profile = path.join(OUT, 'hs-edge-profile');
  const edge = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--no-first-run',
    '--remote-debugging-port=9223', `--user-data-dir=${profile}`,
    '--window-size=1440,1000', 'about:blank',
  ], { stdio: 'ignore' });
  try {
    let wsUrl = null;
    for (let i = 0; i < 40 && !wsUrl; i++) {
      await sleep(500);
      try {
        const list = await (await fetch('http://127.0.0.1:9223/json/list')).json();
        const page = list.find((t) => t.type === 'page');
        if (page) wsUrl = page.webSocketDebuggerUrl;
      } catch { /* retry */ }
    }
    if (!wsUrl) throw new Error('CDP endpoint never appeared');

    const ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let id = 0;
    const pending = new Map();
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    };
    const send = (method, params = {}) => new Promise((res) => {
      const myId = ++id; pending.set(myId, res);
      ws.send(JSON.stringify({ id: myId, method, params }));
    });
    const evalText = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
      return r.result && r.result.result ? r.result.result.value : undefined;
    };
    const waitText = async (needle, label, ms = 45000) => {
      const start = Date.now();
      while (Date.now() - start < ms) {
        const t = await evalText('document.body ? document.body.innerText : ""');
        if (typeof t === 'string' && t.includes(needle)) {
          console.log(`FOUND[${label}]: ${needle}`);
          return t;
        }
        await sleep(750);
      }
      const tail = await evalText('document.body ? document.body.innerText.slice(0,400) : "no-body"');
      throw new Error(`TIMEOUT[${label}] waiting "${needle}". Body starts: ${tail}`);
    };
    const shot = async (name) => {
      const r = await send('Page.captureScreenshot', { format: 'png' });
      const file = path.join(OUT, name);
      fs.writeFileSync(file, Buffer.from(r.result.data, 'base64'));
      console.log(`SHOT: ${file} ${fs.statSync(file).size}b`);
    };

    await send('Page.enable');
    await send('Runtime.enable');
    await send('DOM.enable');

    // 1) Import & Freeze route hydrates.
    await send('Page.navigate', { url: `${BASE}/studio/import` });
    await waitText('Import & Freeze', 'import-route');
    await shot('hs-studio-import.png');

    // 2) Upload a real BOM through the public file input; parsed rows must appear.
    const doc = await send('DOM.getDocument');
    const q = await send('DOM.querySelector', {
      nodeId: doc.result.root.nodeId, selector: 'input[type="file"]',
    });
    if (!q.result || !q.result.nodeId) throw new Error('no file input on import route');
    await send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files: [BOM] });
    await waitText('BOM OK', 'bom-ok');
    const linesText = await waitText('placements', 'bom-counts');
    const m = linesText.match(/(\d+) lines[^\d]*(\d+) placements/);
    console.log(`BOM-COUNTS: ${m ? `${m[1]} lines, ${m[2]} placements` : 'unparsed'}`);
    await shot('hs-studio-import-bom.png');

    // 2b) Freeze the revision through the public button.
    const freezeState = await evalText(`(() => {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('Freeze revision'));
      return b ? 'disabled=' + b.disabled : 'missing';
    })()`);
    console.log(`FREEZE-BUTTON: ${freezeState}`);
    if (freezeState === 'disabled=false') {
      await evalText(`[...document.querySelectorAll('button')].find((x) => x.textContent.includes('Freeze revision')).click(); true`);
      await waitText('1 frozen', 'frozen-rail');
      await shot('hs-studio-frozen.png');
    }

    // 2c) Create front door: pick the USB light template, operation is audited.
    await send('Page.navigate', { url: `${BASE}/studio/create` });
    await waitText('Create a product', 'create-route');
    await evalText("[...document.querySelectorAll('button')].find((x) => x.textContent.includes('USB light')).click(); true");
    await waitText('Loaded template (4 blocks', 'create-template-audit');
    await shot('hs-studio-create.png');

    // 2d) MCP approval loop: propose (as MCP client) -> human approve -> apply.
    const clickByText = (text) => evalText(`(() => {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '${text}');
      if (!b) return 'missing:${text}';
      b.click();
      return 'clicked:${text}';
    })()`);
    console.log(`MCP-PROPOSE: ${await clickByText('Propose as MCP client')}`);
    await waitText('pending human approval', 'mcp-proposal-pending');
    console.log(`MCP-APPROVE: ${await clickByText('Approve')}`);
    await sleep(500);
    console.log(`MCP-APPLY: ${await clickByText('Apply')}`);
    await waitText('Applied proposal-', 'mcp-proposal-applied');

    // 3) Builder route hydrates with compose + firmware status.
    await send('Page.navigate', { url: `${BASE}/studio/builder` });
    await waitText('Builder Mode', 'builder-route');
    await waitText('Firmware', 'builder-firmware-badge');
    await shot('hs-studio-builder.png');

    // 3b) Visual wiring: click two real pins on the canvas, wire must connect.
    const clickPin = (pattern) => evalText(`(() => {
      const opts = [...document.querySelectorAll('#builder-endpoints option')].map((o) => o.value);
      const ep = opts.find((v) => ${pattern}.test(v));
      if (!ep) return 'endpoint-missing';
      const el = [...document.querySelectorAll('circle[role="button"]')]
        .find((c) => (c.getAttribute('aria-label') || '').includes(ep));
      if (!el) return 'pin-missing:' + ep;
      el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return ep;
    })()`);
    const fromPin = await clickPin('/^U\\d+\\.9$/');
    await sleep(700);
    const toPin = await clickPin('/^R\\d+\\.1$/');
    console.log(`VISUAL-WIRE: clicked:${fromPin}->${toPin}`);
    await waitText('wire(s) connected', 'visual-wire-connected');
    await shot('hs-studio-wired.png');

    // 4) Lifecycle rail + inspector are present in the shell.
    const body = await evalText('document.body.innerText');
    for (const k of ['Freeze', 'Flash', 'Release', 'Record']) {
      console.log(`SHELL-HAS ${k}: ${body.includes(k)}`);
    }
    ws.close();
    console.log('CDP_PROBE_PASS');
  } finally {
    edge.kill();
  }
}

main().catch((e) => { console.error('CDP_PROBE_FAIL', e.message); process.exit(1); });

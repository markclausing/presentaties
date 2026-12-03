// Gameplay opnemen zonder dat iemand hoeft te spelen, en zonder haperingen.
//
// Een headless Chrome draait de game, maar de klok van de pagina is van ons:
// requestAnimationFrame, performance.now en Date.now worden vervangen door een
// nepklok die alleen vooruit gaat als wij dat zeggen. Per videoframe zetten we
// de tijd 1/30 seconde verder, laten de game één frame tekenen en maken een
// screenshot. Hoe traag de (software-)GPU ook is: de video loopt vloeiend.
//
// Geen dependencies: het DevTools-protocol is JSON over een WebSocket.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CHROME = process.env.CHROME || [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
].find((p) => existsSync(p));

export const FPS = 30;

/** Wordt vóór elk script op de pagina uitgevoerd. */
const FAKE_CLOCK = `(() => {
  let now = 0;
  const base = Date.now();
  const queue = new Map();
  let id = 0;
  performance.now = () => now;
  Date.now = () => base + now;
  window.requestAnimationFrame = (cb) => { queue.set(++id, cb); return id; };
  window.cancelAnimationFrame = (i) => queue.delete(i);
  // Met ?nep-timers lopen ook setTimeout/setInterval op deze klok, zodat alles wat
  // het spel met timers doet (beurten, animaties) in de pas loopt met de frames.
  const timers = new Map();
  let tid = 0;
  if (new URLSearchParams(location.search).has('nep-timers')) {
    window.setTimeout = (fn, ms = 0, ...a) => { timers.set(++tid, { at: now + Math.max(0, ms), fn, a }); return tid; };
    window.setInterval = (fn, ms = 0, ...a) => { timers.set(++tid, { at: now + Math.max(1, ms), fn, a, every: Math.max(1, ms) }); return tid; };
    window.clearTimeout = window.clearInterval = (i) => timers.delete(i);
  }
  const runTimers = () => {
    for (let guard = 0; guard < 1000; guard++) {
      let next = null;
      for (const [i, t] of timers) if (t.at <= now && (!next || t.at < next[1].at)) next = [i, t];
      if (!next) return;
      const [i, t] = next;
      if (t.every) t.at += t.every; else timers.delete(i);
      try { typeof t.fn === 'function' ? t.fn(...t.a) : eval(t.fn); } catch (e) { console.error(e); }
    }
  };
  window.__clock = {
    tick(ms) {
      now += ms;
      runTimers();
      const cbs = [...queue.values()];
      queue.clear();
      for (const cb of cbs) { try { cb(now); } catch (e) { console.error(e); } }
      return cbs.length;
    },
    /** Snel vooruit zonder op te nemen; stopt eerder als until() waar wordt. */
    forward(frames, until) {
      for (let i = 0; i < frames; i++) {
        this.tick(1000 / ${FPS});
        if (until && until()) return i;
      }
      return frames;
    },
    get now() { return now; },
  };
})();`;

/**
 * Een zichtbare muiscursor. Een screenshot laat de echte cursor niet zien, dus tekenen
 * we er zelf een die de muisevents volgt. De vorm volgt de CSS-cursor onder de muis
 * (pijl, zwaard of vizier), en een klik geeft een korte kring.
 */
const CURSOR = `(() => {
  if (window.__cursor) return 1;
  const svg = (w, h, vb, body) => '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="' + vb + '">' + body + '</svg>';
  const SHAPES = {
    arrow: { hx: 2, hy: 2, html: svg(24, 36, '0 0 16 24', '<path d="M1.2 1.2v17.6l4.3-4.1 2.9 6.9 3-1.3-2.9-6.8h6.1z" fill="#fff" stroke="#111" stroke-width="1.2" stroke-linejoin="round"/>') },
    sword: { hx: 4, hy: 4, html: svg(32, 32, '0 0 24 24', '<path d="M3 3l8 2-3 3 10 10-2 2L6 10l-3 3z" fill="#ff5a46" stroke="#300" stroke-width="1.1" stroke-linejoin="round"/>') },
    cross: { hx: 16, hy: 16, html: svg(32, 32, '0 0 32 32', '<g fill="none" stroke-linecap="round"><circle cx="16" cy="16" r="9" stroke="#111" stroke-width="4"/><circle cx="16" cy="16" r="9" stroke="#fff" stroke-width="2"/><path d="M16 2v8M16 22v8M2 16h8M22 16h8" stroke="#111" stroke-width="4"/><path d="M16 2v8M16 22v8M2 16h8M22 16h8" stroke="#fff" stroke-width="2"/></g>') },
  };
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;filter:drop-shadow(0 1px 2px rgba(0,0,0,.45))';
  const ring = document.createElement('div');
  ring.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483646;pointer-events:none;border-radius:50%;border:2.5px solid #fff;opacity:0';
  document.documentElement.append(ring, el);
  let x = -100, y = -100, shape = '', click = null;
  addEventListener('pointermove', (e) => { x = e.clientX; y = e.clientY; }, true);
  addEventListener('pointerdown', (e) => { x = e.clientX; y = e.clientY; click = { x, y, t: performance.now(), right: e.button === 2 }; }, true);
  const pick = () => {
    const t = document.elementFromPoint(x, y);
    const c = t ? (t.style.cursor || getComputedStyle(t).cursor) : '';
    return c.includes('url(') ? 'sword' : c === 'crosshair' ? 'cross' : 'arrow';
  };
  const draw = () => {
    requestAnimationFrame(draw);
    const s = pick();
    if (s !== shape) { shape = s; el.innerHTML = SHAPES[s].html; }
    el.style.transform = 'translate(' + (x - SHAPES[s].hx) + 'px,' + (y - SHAPES[s].hy) + 'px)';
    const k = click ? (performance.now() - click.t) / 380 : 1;
    if (k < 1) {
      const r = 7 + 17 * Math.sin(k * Math.PI / 2);
      Object.assign(ring.style, { width: 2 * r + 'px', height: 2 * r + 'px', opacity: 0.9 * (1 - k), borderColor: click.right ? '#ffd166' : '#fff' });
      ring.style.transform = 'translate(' + (click.x - r) + 'px,' + (click.y - r) + 'px)';
    } else ring.style.opacity = 0;
  };
  requestAnimationFrame(draw);
  window.__cursor = el;
  return 1;
})()`;

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

class Devtools {
  constructor(socket) {
    this.socket = socket;
    this.id = 0;
    this.waiting = new Map();
    this.logs = [];
    socket.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.method === 'Runtime.exceptionThrown') this.logs.push(msg.params.exceptionDetails?.exception?.description);
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        this.logs.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
      }
      const pending = this.waiting.get(msg.id);
      if (!pending) return;
      this.waiting.delete(msg.id);
      if (msg.error) pending.reject(new Error(`${pending.method}: ${msg.error.message} ${msg.error.data ?? ''}`));
      else pending.resolve(msg.result);
    };
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject, method: `${method} ${JSON.stringify(params).slice(0, 160)}` });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async run(expression) {
    const res = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    }
    return res.result.value;
  }
}

/**
 * Start Chrome, opent een tab met de nepklok en geeft een opnemer terug.
 *
 *   const rec = await open({ width: 1280, height: 800 });
 *   await rec.go('http://localhost:5191/');
 *   await rec.forward(90);          // drie seconden zonder op te nemen
 *   await rec.record(150, 'x');     // vijf seconden, met optionele JS per frame
 *   rec.encode('out.mp4');
 */
export async function open({ width = 1280, height = 800, port = 9444, fakeClock = true, gpu = !!process.env.GPU } = {}) {
  if (!CHROME) throw new Error('Chrome niet gevonden; zet CHROME=/pad/naar/chrome');
  const profile = path.join(tmpdir(), `rec-${process.pid}-${port}`);
  rmSync(profile, { recursive: true, force: true });
  // gpu: een zichtbaar venster op de echte GPU (WebGPU, snelle post-processing).
  // Anders headless met SwiftShader: overal te draaien, maar trager.
  const render = gpu
    ? ['--enable-unsafe-webgpu', '--window-position=40,40', '--disable-renderer-backgrounding',
      '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows']
    : ['--headless=new', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
  const chrome = spawn(CHROME, [
    ...render,
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    '--hide-scrollbars', '--mute-audio', '--no-first-run', '--disable-extensions',
    '--autoplay-policy=no-user-gesture-required',
    `--window-size=${width},${height}`,
    'about:blank',
  ], { stdio: 'ignore' });

  let target = null;
  for (let i = 0; i < 150 && !target; i++) {
    await sleep(100);
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((t) => t.type === 'page');
    } catch { /* nog niet op */ }
  }
  if (!target) { chrome.kill(); throw new Error('Chrome reageert niet'); }

  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { socket.onopen = res; socket.onerror = rej; });
  const dev = new Devtools(socket);
  await dev.send('Page.enable');
  await dev.send('Runtime.enable');
  await dev.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  if (fakeClock) await dev.send('Page.addScriptToEvaluateOnNewDocument', { source: FAKE_CLOCK });

  const frames = path.join(tmpdir(), `rec-frames-${process.pid}-${port}`);
  rmSync(frames, { recursive: true, force: true });
  mkdirSync(frames, { recursive: true });
  let n = 0;

  const rec = {
    dev,
    run: (js) => dev.run(js),
    async go(url, settle = 1500) {
      await dev.send('Page.navigate', { url });
      await sleep(settle);
      if (fakeClock) await dev.run('window.__clock.forward(10)');
    },
    /** Snel vooruit. `until` is een JS-expressie die true wordt bij genoeg actie. */
    forward: (count, until) => dev.run(`window.__clock.forward(${count}${until ? `, () => (${until})` : ''})`),
    async shot() {
      const { data } = await dev.send('Page.captureScreenshot', { format: 'jpeg', quality: 92 });
      writeFileSync(path.join(frames, `${String(n++).padStart(5, '0')}.jpg`), Buffer.from(data, 'base64'));
    },
    /** Neemt `count` frames op. `each` is optionele JS die vóór elk frame draait. */
    async record(count, each = '', { realtime = false, between = null } = {}) {
      for (let i = 0; i < count; i++) {
        const t0 = Date.now();
        if (each) await dev.run(each);
        if (between) await between(i);
        if (fakeClock) await dev.run(`window.__clock.tick(${1000 / FPS})`);
        await rec.shot();
        // Echte tijd laten meelopen voor alles wat niet aan de klok hangt (netwerk, timers)
        if (realtime) await sleep(Math.max(0, 1000 / FPS - (Date.now() - t0)));
        if (i % 30 === 29) process.stdout.write('.');
      }
      process.stdout.write('\n');
    },
    get frameCount() { return n; },
    async mouse(type, x, y, extra = {}) {
      await dev.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...extra });
    },
    async click(x, y) { for (const t of ['mouseMoved', 'mousePressed', 'mouseReleased']) await rec.mouse(t, x, y); },
    /** Tekent een muiscursor in de pagina (zie CURSOR); daarna zie je elke muisbeweging in de video. */
    cursor: () => dev.run(CURSOR),
    /** Waar de muis nu is (bijgehouden door glide, press en release). */
    pos: { x: 0, y: 0 },
    /**
     * Beweegt de muis in `frames` frames naar (x, y), versnellend en vertragend en met
     * een lichte boog, zoals een hand dat doet. Met `drag` blijft die knop ingedrukt;
     * met `wheel` draait onderweg het muiswiel (in totaal zoveel pixels, positief is uitzoomen).
     */
    async glide(x, y, frames, { drag = null, arc = 0.08, each = '', wheel = 0 } = {}) {
      const x0 = rec.pos.x, y0 = rec.pos.y, dx = x - x0, dy = y - y0;
      const buttons = drag === 'right' ? 2 : drag === 'left' ? 1 : 0;
      await rec.record(frames, each, {
        between: async (i) => {
          const t = ease((i + 1) / frames), bow = Math.sin(t * Math.PI) * arc;
          rec.pos = { x: x0 + dx * t - dy * bow, y: y0 + dy * t + dx * bow };
          await rec.mouse('mouseMoved', rec.pos.x, rec.pos.y, { button: drag || 'none', buttons });
          if (wheel) await rec.mouse('mouseWheel', rec.pos.x, rec.pos.y, { button: 'none', deltaX: 0, deltaY: wheel / frames });
        },
      });
    },
    /** Zet de muis meteen op (x, y), zonder op te nemen. */
    async jump(x, y) { rec.pos = { x, y }; await rec.mouse('mouseMoved', x, y, { button: 'none' }); },
    async press(button = 'left') { await rec.mouse('mousePressed', rec.pos.x, rec.pos.y, { button, buttons: button === 'right' ? 2 : 1 }); },
    async release(button = 'left') { await rec.mouse('mouseReleased', rec.pos.x, rec.pos.y, { button, buttons: 0 }); },
    /** Echte tijd én klok laten lopen zonder op te nemen (laden, netwerk). */
    async wait(cond, max = 90000) {
      const t0 = Date.now();
      while (Date.now() - t0 < max) {
        await dev.run('window.__clock.tick(33); 1');
        if (await dev.run(cond)) return true;
        await sleep(30);
      }
      return false;
    },
    encode(out, { crf = 23, fps = FPS } = {}) {
      mkdirSync(path.dirname(out), { recursive: true });
      const r = spawnSync('ffmpeg', [
        '-y', '-loglevel', 'error', '-framerate', String(fps), '-i', path.join(frames, '%05d.jpg'),
        '-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf), '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart', '-an', out,
      ], { stdio: 'inherit' });
      if (r.status !== 0) throw new Error('ffmpeg faalde');
      console.log(`  → ${out} (${n} frames, ${(n / fps).toFixed(1)} s)`);
    },
    async close() {
      socket.close();
      chrome.kill();
      await sleep(800);
      for (const dir of [profile, frames]) {
        try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* opgeruimd door het OS */ }
      }
    },
  };
  return rec;
}

/** Start een gameserver en wacht tot hij antwoordt. */
export async function serve(cwd, cmd, args, port, env = {}) {
  const proc = spawn(cmd, args, { cwd, env: { ...process.env, PORT: String(port), QUIET: '1', ...env }, stdio: 'ignore' });
  for (let i = 0; i < 200; i++) {
    try { if ((await fetch(`http://localhost:${port}/`)).ok) return proc; } catch { /* nog niet op */ }
    await sleep(150);
  }
  proc.kill();
  throw new Error(`server op ${port} kwam niet op`);
}

// Neemt de gameplay-video's voor de presentatie op.
//
//   node tools/record-games.mjs                 # alles
//   node tools/record-games.mjs websoccer webtype
//
// Elke game staat in ~/Development/<naam> en wordt met zijn eigen server gestart.
// De video's komen in assets/video/.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { open, serve, FPS } from './recorder.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VIDEO = path.resolve(HERE, '..', 'assets', 'video');
const DEV = path.join(process.env.HOME, 'Development');
const sec = (s) => Math.round(s * FPS);

/**
 * Spoelt vooruit tot `cond` (JS-expressie over `s`, de state) waar wordt en geeft
 * terug hoeveel frames vóór dat moment de opname moet beginnen. De wedstrijd wordt
 * daarvoor teruggezet naar een snapshot: de simulatie is deterministisch, dus wat
 * we zagen gebeurt opnieuw, nu met de camera aan.
 */
async function rewindTo(rec, cond, { chunk = sec(5), tries = 30, lead = sec(3.5) } = {}) {
  return rec.run(`(() => {
    const g = window.__game;
    let prev = null;
    const seen = (() => { const s = g.state; return ${cond.init}; })();
    for (let t = 0; t < ${tries}; t++) {
      const snap = structuredClone(g.state);
      const k = window.__clock.forward(${chunk}, () => { const s = g.state; return ${cond.test}; });
      if (k < ${chunk}) {
        // Terug naar de laatste snapshot die genoeg aanloop heeft.
        const useprev = k < ${lead} && prev;
        g.state = structuredClone(useprev ? prev : snap);
        const skip = Math.max(0, (useprev ? ${chunk} : 0) + k - ${lead});
        window.__clock.forward(skip);
        return { found: true, at: t, k, skip };
      }
      prev = snap;
    }
    return { found: false };
  })()`);
}

const SCENES = {
  /** Twee doelpunten, CPU tegen CPU. */
  async websoccer() {
    const srv = await serve(path.join(DEV, 'websoccer'), 'node', ['server/relay.js'], 5191, { SCORES_FILE: '/tmp/rec-soccer.json' });
    const rec = await open({ port: 9451 });
    try {
      await rec.go('http://localhost:5191/');
      await rec.run(`document.querySelector('[data-music=off]').click();
        document.querySelector('[data-commentary=off]').click();
        document.getElementById('start').click(); 1`);
      await rec.forward(20);
      await rec.run('window.__game.state.teams.forEach(t => t.human = false); 1');
      await rec.forward(sec(4));
      for (let goal = 0; goal < 2; goal++) {
        const r = await rewindTo(rec, { init: 's.score[0] + s.score[1]', test: 's.score[0] + s.score[1] > seen' });
        console.log('  doelpunt', r);
        await rec.record(sec(6));
      }
      rec.encode(path.join(VIDEO, 'websoccer.mp4'));
    } finally { await rec.close(); srv.kill(); }
  },

  /** Vier CPU-auto's, twee tafels: de start op de pooltafel, een gevecht op het ontbijt. */
  async webracing() {
    const srv = await serve(path.join(DEV, 'webracing'), 'node', ['server/relay.js'], 5192, { SCORES_FILE: '/tmp/rec-racing.json' });
    const rec = await open({ port: 9452 });
    const race = async (track) => {
      await rec.go('http://localhost:5192/');
      await rec.run(`const t = document.getElementById('track'); t.value = '${track}'; t.dispatchEvent(new Event('change'));
        document.querySelector('[data-sound=off]').click(); document.querySelector('[data-talk=off]').click();
        document.querySelector('[data-difficulty=hard]').click(); document.getElementById('start').click(); 1`);
      await rec.forward(5);
      await rec.run('window.__game.state.cars.forEach(c => c.human = false); 1');
    };
    try {
      await race('pool');
      // Net na de start: het hele veld op een kluitje en de camera ingezoomd.
      await rec.run(`window.__clock.forward(600, () => window.__game.state.phase !== 'countdown'); 1`);
      await rec.forward(sec(2));
      await rec.record(sec(6.5));
      await race('breakfast');
      await rec.run(`window.__clock.forward(600, () => window.__game.state.phase !== 'countdown'); 1`);
      await rec.forward(sec(9));
      await rec.record(sec(6.5));
      rec.encode(path.join(VIDEO, 'webracing.mp4'));
    } finally { await rec.close(); srv.kill(); }
  },

  /** Niet het rustige begin: stage 2, de draaiende Foundry en een baas, met volle bewapening. */
  async webtype() {
    const srv = await serve(path.join(DEV, 'webtype'), 'node', ['server/relay.js'], 5193, { SCORES_FILE: '/tmp/rec-type.json' });
    const rec = await open({ port: 9453, width: 1280, height: 720 });
    try {
      await rec.go('http://localhost:5193/');
      await rec.run("document.getElementById('start').click(); 1");
      await rec.forward(10);
      // De autopilot van het titelscherm neemt de stick over, en het schip kan niet dood.
      await rec.run(`(async () => {
        const g = window.__game;
        const { demoMask } = await import('/src/demo.js');
        const { nextStage } = await import('/src/game/state.js');
        const orig = g.transport.poll.bind(g.transport);
        g.transport.poll = (t) => {
          const i = orig(t);
          i[g.seat] = demoMask(g.state, g.seat);
          const sh = g.state.ships[g.seat];
          if (sh) sh.hull = Math.max(sh.hull, 3);
          return i;
        };
        window.__equip = (give) => {
          const sh = g.state.ships[g.seat];
          for (const w of give) g.state.drops.push({ id: g.state.nextId++, x: sh.x, y: sh.y, give: w, vy: 0, life: 60 });
        };
        window.__next = () => nextStage(g.state);
        return 1;
      })()`);
      await rec.forward(sec(4));
      await rec.run("__equip(['blue', 'blue', 'speed', 'missile']); __next(); 1");
      await rec.forward(sec(9));
      await rec.record(sec(4.5));
      await rec.run("__equip(['red', 'red', 'missile']); __next(); 1");
      await rec.forward(sec(24));
      await rec.record(sec(4));
      await rec.run("__next(); 1");
      await rec.run(`window.__clock.forward(${sec(120)}, () => window.__game.state.phase === 'boss'); 1`);
      await rec.forward(sec(1.5));
      await rec.record(sec(5.5));
      rec.encode(path.join(VIDEO, 'webtype.mp4'));
    } finally { await rec.close(); srv.kill(); }
  },

  /** De attract mode zonder menu ervoor: drie circuits, midden in het veld. */
  async webtrack() {
    const srv = await serve(path.join(DEV, 'webtrack'), 'node', ['server/board.js'], 5194, { BOARD_FILE: '/tmp/rec-track.json' });
    const rec = await open({ port: 9454 });
    const circuit = (route, dusk) => rec.run(`document.querySelector('[data-dusk=${dusk ? 'on' : 'off'}]').click();
      document.querySelector('[data-route=${route}]').click(); 1`);
    try {
      await rec.go('http://localhost:5194/');
      await rec.run(`const st = document.createElement('style');
        st.textContent = '#menu, .overlay { display: none !important; }'; document.head.append(st); 1`);
      await circuit('zandvoort', false);
      await rec.forward(sec(1.5));
      await rec.record(sec(4.5));
      await circuit('monaco', false);
      await rec.forward(sec(1.5));
      await rec.record(sec(4.5));
      await circuit('suzuka', true);
      await rec.forward(sec(1.5));
      await rec.record(sec(4.5));
      rec.encode(path.join(VIDEO, 'webtrack.mp4'));
    } finally { await rec.close(); srv.kill(); }
  },

  /**
   * Article 5: een echte verdediging neergezet, golven laten komen, en de camera
   * naar de plek met het meeste vuur. Draait op de echte GPU (zichtbaar venster):
   * bloom en post-processing zijn in software te traag.
   */
  async webTA() {
    const srv = await serve(path.join(DEV, 'webTA'), 'node', ['server/board.js'], 8091, { BOARD_FILE: '/tmp/rec-ta.json' });
    const rec = await open({ port: 9455, gpu: true });
    try {
      await rec.go('http://localhost:8091/?quality=high&noreplay', 3000);
      await rec.run(`(() => {
        const w = window.webta; w.startGame(); const s = w.sim; s.funds = 1e7;
        window.__defend = (lon, lat, kinds) => {
          for (const kind of kinds) {
            for (let i = 0; i < 16; i++) {
              const [x, y] = w.lonlat(lon + (i % 4) * 0.3 - 0.45, lat + Math.floor(i / 4) * 0.22 - 0.33);
              if (s.command({ type: 'build', kind, x, y })) break;
            }
          }
        };
        /** Waar de NAVO-eenheid staat met de meeste vijanden om zich heen. */
        window.__hotspot = () => {
          const us = s.units.filter((u) => u.side === 'nato' && u.hp > 0);
          const them = s.units.filter((u) => u.side !== 'nato' && u.hp > 0);
          let best = null, score = -1;
          for (const u of us) {
            const n = them.filter((e) => Math.hypot(e.x - u.x, e.y - u.y) < 120).length;
            if (n > score) { score = n; best = u; }
          }
          return best ? { x: best.x, y: best.y, n: score } : null;
        };
        window.__look = (dist) => { const h = __hotspot(); if (h) w.rig.flyTo(h.x, h.y, dist); return h; };
        const hint = document.createElement('style');
        hint.textContent = '.hint, #hint, .toast { display: none !important; }';
        document.head.append(hint);
        return 1;
      })()`);
      await rec.run(`__defend(27.2, 58.6, ['tank', 'tank', 'infantry', 'infantry', 'drone', 'drone', 'fighter']);
        __defend(25.4, 56.8, ['tank', 'infantry', 'drone', 'fighter']);
        __defend(23.2, 54.0, ['tank', 'tank', 'infantry', 'drone', 'fighter']);
        __defend(20.5, 55.6, ['frigate', 'frigate']); 1`);
      // Door naar golf 5, met elke pauze een nieuwe golf en wat versterking.
      for (let i = 0; i < 30; i++) {
        const st = await rec.run(`(() => { const s = webta.sim;
          if (s.state === 'between' || s.state === 'prep') { s.command({ type: 'nextWave' });
            __defend(24 + (s.wave % 4), 55 + (s.wave % 3), ['tank', 'drone', 'infantry']); }
          return [s.state, s.wave]; })()`);
        console.log('  ', st);
        if (st[1] >= 5 && st[0] === 'wave') break;
        await rec.forward(sec(5));
      }
      await rec.forward(sec(8));
      // Het testbudget hoort niet in beeld
      await rec.run('webta.sim.funds = 1872; 1');
      // 1: dichtbij, waar het vuur is
      await rec.run('__look(520); 1');
      await rec.forward(sec(1.5));
      await rec.record(sec(5), "if (Math.random() < 0.02) __look(520)");
      // 2: langzaam uitzoomen naar het hele front
      await rec.run('const h = __hotspot(); webta.rig.flyTo(h.x, h.y, 1700); 1');
      await rec.record(sec(4.5));
      // 3: verder in de oorlog, weer dichtbij
      await rec.run("webta.sim.state === 'between' && webta.sim.command({ type: 'nextWave' }); 1");
      await rec.forward(sec(10));
      await rec.run('webta.sim.funds = 2340; __look(650); 1');
      await rec.forward(sec(1.5));
      await rec.record(sec(4.5));
      rec.encode(path.join(VIDEO, 'webta.mp4'));
    } finally { await rec.close(); srv.kill(); }
  },

  /**
   * WebWar: een speler aan het werk, met de muis in beeld. Boeren delven goud en hakken hout,
   * de speler zet een boerderij neer, en dan valt een groepje van het Maanhof de houthakkers
   * aan. De speler zoomt uit, schuift de camera naar de aanval (de muis in de hoek van het
   * scherm), zoomt in en stuurt daar een paar soldaten op af.
   */
  async webwar() {
    const srv = await serve(path.join(DEV, 'webwar'), 'python3', ['-m', 'http.server', '5196'], 5196);
    const rec = await open({ port: 9458, gpu: !!process.env.GPU });
    try {
      await rec.go('http://localhost:5196/', 2500);
      await rec.run("localStorage.setItem('ww_quality', 'high'); localStorage.setItem('ww_weather', '0'); 1");
      await rec.go('http://localhost:5196/', 2500);
      await rec.run(`(async () => {
        const { Game } = await import('/js/game.js');
        const { placementCheck, snapBuilding } = await import('/js/rules.js');
        const app = window.__ww;
        app.renderer.setPixelRatio = () => {};   // de nepklok lijkt traag; niet de resolutie laten zakken
        document.getElementById('menu').classList.add('hidden');
        app.setGame(new Game(app, { mode: 'single', map: 'kroonvallei', seed: 7, quality: 'high', shadows: true, weather: false,
          seats: 2, difficulty: 'normal', names: ['Mark', 'Computer'], factions: ['koninkrijk', 'maanhof'] }));
        const g = app.game, W = g.world, S = W.map.starts[0], V = g.view;
        g.ais = [];        // de vijand doet wat wij zeggen
        W.time = 720;      // twaalf minuten in de partij, en nog ochtend
        // Een dorp: kasteel, kazerne, smidse, altaar, boerderijen en een leytoren
        W.morph(W.list.find((e) => e.owner === 0 && e.type === 'keep'), 'castle');
        const build = (type, x, z) => {
          for (let r = 0; r < 14; r++) for (let a = 0; a < 16; a++) {
            const px = Math.round(x + Math.cos(a / 16 * Math.PI * 2) * r), pz = Math.round(z + Math.sin(a / 16 * Math.PI * 2) * r);
            if (placementCheck(W.grid, type, px, pz, W.list, 0, W.map).ok && placementCheck(W.grid, 'castle', px, pz).ok) return W.spawnBuilding(type, 0, px, pz, true);
          }
        };
        for (const [t, x, z] of [['barracks', 5, -8], ['blacksmith', -2, -10], ['altar', -6, -12], ['belltower', 1, -13],
          ['farm', -6, 5], ['farm', -6, 8], ['farm', -3, 9], ['farm', 0, 9], ['farm', 3, 9], ['farm', -9, 1], ['farm', -9, 4]]) build(t, S.x + x, S.z + z);
        const node = W.map.ley.nodes.reduce((a, n) => (Math.hypot(n.x - S.x, n.z - S.z) < Math.hypot(a.x - S.x, a.z - S.z) ? n : a));
        W.spawnBuilding('leytower', 0, node.x, node.z, true);
        const spawn = (t, pid, x, z, face) => { const u = W.spawnUnit(t, pid, x, z); u.rot = face; return u; };
        // Twee extra boeren op de goudmijn, vier aan het hout aan de rand van het bos
        const mine = W.nearestMine(S.x, S.z, 30);
        for (let i = 0; i < 2; i++) W.orderGather(spawn('peasant', 0, S.x - 2 - i, S.z - 3, 0), 'gold', mine.id);
        // (niet tegelijk begonnen, anders hakken ze in de pas; en ze hakken door tot de aanval voorbij is,
        // zodat het Maanhof ze bij het bos aanvalt en niet achter een boer met hout aan naar het kasteel rent)
        const hakkers = new Set();
        [[31.4, 78.8], [31.6, 80.4], [29, 79.4], [27, 80.4]].forEach(([x, z], i) => {
          const u = spawn('peasant', 0, x, z, Math.PI / 2);
          hakkers.add(u.id);
          W.issue(0, { c: 'gather', ids: [u.id], tree: W.findTreeNear(32, 78.6 + i * 0.9, u.x, u.z) });
        });
        const doGather = W.doGather.bind(W);
        W.doGather = (u, o, dt) => { if (hakkers.has(u.id) && o.phase === 'chop') o.t = Math.max(o.t, 1); return doGather(u, o, dt); };
        // De boer die zo gaat bouwen
        window.__boer = spawn('peasant', 0, 20.5, 84.5, 0.4).id;
        // De Kampioen en een paar soldaten bij de kazerne, ver genoeg van de houthakkers om niet uit
        // zichzelf te hulp te schieten (dat doen ze binnen zes stappen); ze wachten op een bevel
        const face = Math.atan2(6, 8);
        const hero = W.list.find((e) => e.owner === 0 && e.type === 'champion');
        window.__mine = ['knight', 'knight', 'swordsman', 'swordsman', 'hero', 'swordsman', 'bowman', 'bowman'].map((t, i) => {
          const x = 21.6 + (i % 4) * 1.15, z = 74.4 + Math.floor(i / 4) * 1.2;
          if (t !== 'hero') return spawn(t, 0, x, z, face).id;
          Object.assign(hero, { x, px: x, z, pz: z, rot: face });
          W.resetNav(hero);
          return hero.id;
        });
        for (const id of __mine) W.entities.get(id).acqT = 600;
        // De aanvallers wachten buiten beeld, achter het bos, en vallen pas aan als wij dat zeggen
        window.__foe = ['thornknight', 'thornknight', 'thornknight', 'wisp', 'wisp'].map((t, i) => {
          const u = spawn(t, 1, 40.5 + (i % 2), 82.5 + i * 0.9, -Math.PI / 2);
          u.acqT = 600;
          return u.id;
        });
        // Waar de boerderij komt
        const spot = snapBuilding('farm', S.x + 8, S.z + 4.5, W.map);
        window.__spot = placementCheck(W.grid, 'farm', spot.x, spot.z, W.list, 0, W.map).ok ? spot : null;
        const P = W.players[0];
        Object.assign(P, { gold: 1840, lumber: 960, stardust: 85, revealT: 1e9 });   // geen fog of war: we willen de aanval zien
        Object.assign(P.stats, { trained: 24, built: 14, gold: 5120, lumber: 1940 });
        W.updFood();
        g.rig.dist = 23;
        g.rig.jump(S.x + 4.5, S.z + 2.5);
        // Waar de dingen op het scherm staan
        const scr = (e, h = 0.8) => { const p = V.toScreen(e.x, W.map.heightAt(e.x, e.z) + h, e.z); return [p.x, p.y]; };
        const ent = (id) => W.entities.get(id);
        const alive = (ids) => ids.map(ent).filter((e) => e && !e.dead && !e.removed);
        window.__where = {
          boer: () => scr(ent(__boer), 0.7),
          spot: () => scr({ x: __spot.x, z: __spot.z }, 0),
          box: () => {
            const ps = alive(__mine).map((e) => scr(e));
            const c = (v, max) => Math.max(20, Math.min(max - 20, v));   // niet tegen de rand: daar schuift het spel de camera mee
            return [c(Math.min(...ps.map((p) => p[0])) - 30, innerWidth), c(Math.min(...ps.map((p) => p[1])) - 40, innerHeight),
              c(Math.max(...ps.map((p) => p[0])) + 30, innerWidth), c(Math.max(...ps.map((p) => p[1])) + 26, innerHeight)];
          },
          // de aanvaller het dichtst bij onze soldaten, en het midden van het gevecht
          foe: () => { const m = alive(__mine)[0]; const f = alive(__foe).sort((a, b) => Math.hypot(a.x - m.x, a.z - m.z) - Math.hypot(b.x - m.x, b.z - m.z))[0]; return scr(f, 0.6); },
          fight: () => { const a = alive(__foe); return scr({ x: a.reduce((s, e) => s + e.x, 0) / a.length, z: a.reduce((s, e) => s + e.z, 0) / a.length }, 0); },
        };
        window.__attack = () => { alive(__foe).forEach((u) => { u.acqT = 0; }); W.issue(1, { c: 'amove', ids: __foe, x: 31, z: 79.5 }); };
        // Het alarm ('Je wordt aangevallen!') als gebeurtenis, niet als tekst die weer verdwijnt
        const emit = W.emit.bind(W);
        W.emit = (ev) => { if (ev.type === 'alarm' && ev.p === 0) window.__alarmed = true; return emit(ev); };
        window.__alarm = () => !!window.__alarmed;
        // Na het bevel: de soldaten kiezen weer zelf doelen, en de camera volgt zacht het gevecht
        window.__go = () => { alive(__mine).forEach((u) => { u.acqT = 0; }); window.__cam = true; };
        window.__follow = () => {
          if (!window.__cam) return;
          const all = alive([...__mine, ...__foe]);
          const cx = all.reduce((a, e) => a + e.x, 0) / all.length, cz = all.reduce((a, e) => a + e.z, 0) / all.length;
          g.rig.tx += (cx - g.rig.tx) * 0.02; g.rig.tz += (cz + 1.5 - g.rig.tz) * 0.02;
        };
        return { spot: __spot };
      })()`).then((r) => console.log('  ', JSON.stringify(r)));
      await rec.forward(sec(1.5));
      await rec.cursor();
      const at = (what) => rec.run(`__where.${what}()`);
      const btn = (sel) => rec.run(`(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
      const follow = '__follow()';

      // 1 — Het dorp aan het werk; de speler klikt op een boer
      rec.pos = { x: 700, y: 790 };
      await rec.record(sec(0.7));
      const boer = await at('boer');
      await rec.glide(boer[0], boer[1], sec(0.9));
      await rec.press(); await rec.release();
      await rec.record(sec(0.35));
      // 2 — Bouwen, een boerderij, en een plek kiezen
      const bouwen = await btn('.cb[data-slot="8"]');
      await rec.glide(bouwen[0], bouwen[1], sec(0.75));
      await rec.press(); await rec.release();
      await rec.record(sec(0.25));
      const boerderij = await btn('.cb[data-slot="0"]');
      await rec.glide(boerderij[0], boerderij[1], sec(0.45));
      await rec.press(); await rec.release();
      const spot = await at('spot');
      await rec.glide(spot[0], spot[1], sec(0.85));
      await rec.record(sec(0.2));
      await rec.press(); await rec.release();
      await rec.run('__attack(); 1');
      await rec.glide(spot[0] + 90, spot[1] + 40, sec(0.6));
      // 3 — Het Maanhof komt uit het bos: tot het alarm, als de houthakkers worden aangevallen
      for (let i = 0; i < sec(6) && !(await rec.run('__alarm()')); i++) await rec.record(1);
      await rec.record(sec(0.5));
      // 4 — Uitzoomen, de muis tegen de rechterrand en dan in de hoek rechtsboven (het spel schuift de
      // camera mee zolang de muis daar is), en inzoomen op het gevecht
      await rec.glide(1258, 160, sec(0.7), { wheel: 120 });
      await rec.jump(1278, 160);
      await rec.record(2);
      await rec.jump(1278, 3);
      await rec.record(4);
      await rec.jump(1258, 22);
      const fight = await at('fight');
      await rec.glide(fight[0], fight[1], sec(0.8), { wheel: -150 });
      await rec.record(sec(0.25));
      // 5 — Een kader om de soldaten, en rechtsklik op een aanvaller
      const [x0, y0, x1, y1] = await at('box');
      await rec.glide(x0, y0, sec(0.55));
      await rec.press();
      await rec.glide(x1, y1, sec(0.6), { drag: 'left', arc: 0.02 });
      await rec.release();
      await rec.record(sec(0.2));
      const foe = await at('foe');
      await rec.glide(foe[0], foe[1], sec(0.55));
      await rec.record(sec(0.12));
      await rec.press('right'); await rec.release('right');
      await rec.run('__go(); 1');
      await rec.record(sec(0.3), follow);
      await rec.glide(foe[0] + 170, foe[1] + 110, sec(0.9), { each: follow });
      await rec.record(sec(2.6), follow);
      console.log('  log', rec.dev.logs.slice(0, 3));
      rec.encode(path.join(VIDEO, 'webwar.mp4'));
    } finally { await rec.close(); srv.kill(); }
  },

  /**
   * Prompt Machina: het titelscherm, een stukje lopen, een eindbaas en een echt
   * gesprek met Del (Gemini via de lokale Worker). Verwacht `pnpm dev` in
   * ~/Development/PHK-RPG (Vite op PHK_URL, standaard http://localhost:5174).
   */
  async phk() {
    const BASE = process.env.PHK_URL || 'http://localhost:5174/';
    // Alleen een deel opnemen, bijvoorbeeld PHK_DELEN=eindbaas (om te testen)
    const DELEN = (process.env.PHK_DELEN || 'titel,lopen,eindbaas,gesprek').split(',');
    const rec = await open({ port: 9456, gpu: true });
    const knop = (re) => rec.run(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.offsetParent && ${re}.test(b.textContent));
      b?.click(); return !!b; })()`);
    const enter = async (query) => {
      await rec.go(BASE + query, 800);
      await rec.wait("(document.querySelector('.start-knop')?.click(), !document.querySelector('.laadscherm'))");
      // Een nieuw spel vraagt eerst met wie je op pad gaat en vertelt dan het begin: allebei wegklikken
      for (let i = 0; i < 4; i++) {
        await knop('/Op pad met deze groep/');
        await knop('/^Overslaan$/');
        await rec.forward(5);
      }
      // Meldingen ('Ontdekt: ...') uit beeld houden
      await rec.run(`new MutationObserver(() => document.querySelectorAll('body *').forEach(e => {
          if (e.children.length < 4 && /^📍\\s*Ontdekt/.test(e.textContent.trim())) e.style.display = 'none';
        })).observe(document.body, { childList: true, subtree: true }); 1`);
      await rec.forward(10);
    };
    // Helder weer op dag 2 (de tijd van de spelstand wordt alleen in deze pagina overschreven)
    const middag = (uur) => rec.run(`import('/src/klok.ts').then(k => { k.koppelKlok(() => 1440 + ${uur} * 60, false); return 1; })`);
    try {
      await rec.go(BASE);
      await rec.run("localStorage.setItem('instellingen', JSON.stringify({ taal: 'nl', geluidAan: false, kwaliteit: 'hoog' })); localStorage.setItem('gevecht-tempo', '1'); 1");

      if (DELEN.includes('titel')) {
        // 1 — Het titelscherm: de helden boven Whitestone. Eerst laden in echte tijd
        // (het begint als plaat en wordt dan 3D), dan opnemen op de nepklok.
        console.log('  titel');
        await rec.go(BASE, 800);
        await rec.wait('false', 9000);
        await rec.record(sec(3));
      }

      if (DELEN.includes('lopen')) {
        // 2 — Te voet door de winkelstraat (de straat met de meeste winkels, aan de
        // zuidkant van het plein). De groep loopt door te klikken (het spel zoekt zelf
        // de weg); op het plein draait de camera in een zachte boog van 180 graden,
        // zodat je eindigt met de gezichten van de helden en de winkelstraat erachter.
        console.log('  lopen');
        await enter('?plek=whitestone&lopen&nep-timers&start=1.7,19&kijk=0,2.6,9');
        await middag(12);
        await rec.forward(30);
        await rec.click(645, 150);
        await rec.record(sec(3.5));
        await rec.click(640, 200);
        await rec.record(sec(1.2));
        const DRAAI = sec(4.8), BOOG = 400;   // 400 px slepen is een halve slag bij 800 px hoogte
        await rec.mouse('mouseMoved', 640, 520);
        await rec.mouse('mousePressed', 640, 520);
        await rec.record(DRAAI, '', {
          between: (i) => {
            const t = (i + 1) / DRAAI, zacht = (1 - Math.cos(Math.PI * t)) / 2;
            return rec.mouse('mouseMoved', 640 + BOOG * zacht, 520, { buttons: 1 });
          },
        });
        await rec.mouse('mouseReleased', 640 + BOOG, 520);
        await rec.record(sec(1));

      }

      if (DELEN.includes('eindbaas')) {
        // 3 — Een eindbaas: de Cinder King rijst op uit de krater, brult, en de camera
        // trekt terug naar het slagveld. Daarna één spreuk. Ook de timers van het spel
        // lopen op de nepklok (?nep-timers), dus elke beurt loopt vloeiend en voorspelbaar.
        console.log('  eindbaas');
        await enter('?plek=gevecht&gevecht=34&bij=cloudtop-in-brand&held=thoren&nep-timers');
        await rec.record(sec(9.5));
        const kies = () => rec.run(`(() => {
          if (!/is aan de beurt/.test(document.body.innerText)) return null;
          const btns = [...document.querySelectorAll('button')].filter(b => b.offsetParent);
          const spell = btns.find(b => /Fire Bolt|Magic Missile|Sacred Flame|Eldritch|Ray of/i.test(b.textContent));
          const atk = spell || btns.find(b => /bow|Javelin|Handaxe/i.test(b.textContent));
          const foes = [...document.querySelectorAll('body *')].filter(e => e.children.length === 0 && !e.className
            && /^(Cinder King|Brandend skelet|Volgeling)( \\d)?\\b/.test(e.textContent.trim()) && e.textContent.trim().length < 24)
            .map(e => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height + 50]; })
            .sort((a, b) => b[1] - a[1]);
          // Sinds de update zitten aanvallen en spreuken in uitklapmenu's: klap ze een voor
          // een open (niet 'Bewegen') tot er een spreuk zichtbaar is.
          const beurt = (document.body.innerText.match(/[^\\n]{0,40}is aan de beurt/) || [''])[0];
          if (window.__beurt !== beurt) { window.__beurt = beurt; window.__open = []; }
          const dicht = btns.find(b => /▾/.test(b.textContent) && !/Bewegen/.test(b.textContent) && !window.__open.includes(b.textContent));
          if (!spell && dicht) { window.__open.push(dicht.textContent); dicht.click(); return 'menu'; }
          if (!atk || !foes.length) { btns.find(b => b.textContent.includes('Beurt klaar'))?.click(); return 'klaar'; }
          atk.click();
          return { at: foes[0], spreuk: !!spell };
        })()`);
        const klaar = () => rec.run("[...document.querySelectorAll('button')].find(b => b.textContent.includes('Beurt klaar'))?.click(); 1");
        let spreuken = 0;
        for (let stap = 0; stap < 90 && spreuken < 1; stap++) {
          const k = await kies();
          if (process.env.DEBUG) console.error('   kies', JSON.stringify(k));
          if (k === 'menu') { await rec.forward(4); continue; }
          if (k && typeof k === "object" && Array.isArray(k.at)) {
            if (k.spreuk) {
              await rec.record(8);
              await rec.click(k.at[0], k.at[1]);
              await rec.record(sec(1.8));
              spreuken++;
            } else {
              await rec.forward(6);
              await rec.click(k.at[0], k.at[1]);
              await rec.forward(sec(1.5));
            }
            await klaar();
          }
          await rec.forward(sec(1));
        }

      }

      if (DELEN.includes('gesprek')) {
        // 4 — Een gesprek met Del, live door Gemini geschreven.
        console.log('  gesprek');
        await enter('?plek=herberg');
        await rec.run("document.querySelector('.npc-label').click(); 1");
        await rec.wait("/Del/.test(document.querySelector('[class*=gesprek]')?.innerText ?? '') && !!document.querySelector('[class*=gesprek] *')", 20000);
        // Del is uitgesproken als 'Zeg' weer kan
        await rec.wait("!![...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Zeg' && !b.disabled)", 30000);
        // Het spel scrolt alleen bij een nieuwe regel; het antwoord groeit daarna nog. Zacht meescrollen,
        // anders zakken vraag en antwoord onder de rand van het paneel zodra de suggesties verschijnen.
        const volg = "(() => { const g = document.getElementById('gesprek'); g.scrollTop += (g.scrollHeight - g.clientHeight - g.scrollTop) * 0.15; })()";
        const vraag = 'Goedenavond Del! Wat is het laatste nieuws in Whitestone?';
        await rec.record(vraag.length + sec(0.6), volg, {
          realtime: true,
          between: async (i) => {
            if (i < vraag.length) {
              await rec.run(`(() => { const inp = [...document.querySelectorAll('input')].find(e => /Del/.test(e.placeholder));
                inp.value = ${JSON.stringify(vraag)}.slice(0, ${i + 1}); return 1; })()`);
            }
          },
        });
        await rec.run("[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Zeg').click(); 1");
        await rec.record(sec(6.5), volg, { realtime: true });
      }

      rec.encode(path.join(VIDEO, 'prompt-machina.mp4'));
    } finally { await rec.close(); }
  },
};

const want = process.argv.slice(2);
for (const name of (want.length ? want : Object.keys(SCENES))) {
  console.log(`● ${name}`);
  const t0 = Date.now();
  await SCENES[name]();
  console.log(`  klaar in ${Math.round((Date.now() - t0) / 1000)} s`);
}

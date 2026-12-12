/* Shrinking Planet Brawl - shared game core.
   Runs the same rules in the browser (vs bots, and prediction online) and on the server (online rooms).
   No rendering or DOM here: it only moves things and reports what happened as events. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('three'));
  else root.SPBCore = factory(root.THREE);
})(typeof self !== 'undefined' ? self : this, function (THREE) {
  'use strict';
  const V = THREE.Vector3;
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const tang = (v, n) => v.addScaledVector(n, -v.dot(n));
  const rdir = () => new V(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize();
  const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const r2 = x => Math.round(x * 100) / 100;

  const R0 = 22, RMIN = 4.6, STAGES = [22, 18, 14.5, 11.5, 9, 7, 5.6, 4.6];
  const STAGE_T = 9, WARN_T = 3, SHRINK_DUR = 2.5, SUDDEN_T = 14, MET_T = 1.8, MET_R = 3.4, MAX_PLAYERS = 8;
  const NAMES = ['Bonk', 'Wobbles', 'Sir Push', 'Tofu', 'Meatball', 'Zoomer', 'Noodle', 'Pickles', 'Gizmo', 'Taco', 'Biscuit', 'Turbo', 'Waffles', 'Bloop', 'Captain Oof', 'Dumpling', 'Sprout', 'Jellybean', 'Mochi', 'Nugget'];
  const BOT_COLORS = [0xff5d8f, 0x7fd4ff, 0x9f7bff, 0xff8a3d, 0x5be3a4, 0xff6b6b, 0xc9f04a, 0x4da3ff, 0xf38bff, 0xffb3c7, 0x47e0d0, 0xb98cff];
  const BOTCFG = [
    { aggr: [0.3, 0.5], cd: [2, 2.6], speed: [7, 8], dodge: 0.12, charge: 0, recover: 0.15, react: 0.55, grab: 0.08 },
    { aggr: [0.55, 0.85], cd: [1.4, 2], speed: [7.8, 9], dodge: 0.3, charge: 0.35, recover: 0.45, react: 0.35, grab: 0.22 },
    { aggr: [0.8, 1], cd: [1, 1.45], speed: [8.6, 9.6], dodge: 0.5, charge: 0.6, recover: 0.8, react: 0.2, grab: 0.45 }
  ];
  const PU_TYPES = ['mega', 'shield', 'turbo', 'heal'];
  const THEMES = {
    meadow: { name: 'Meadow Planet', tip: 'Classic grass. Meteors start falling at stage 2.', grav: 1, fric: 10, speed: 1, ko: 0, hazard: 'meteor' },
    frost: { name: 'Frost Planet', tip: 'Slippery ice! Stopping takes time.', grav: 1, fric: 4.5, speed: 1.08, ko: 0, hazard: 'meteor' },
    moon: { name: 'Moon Planet', tip: 'Low gravity. Huge jumps, huge launches.', grav: 0.62, fric: 10, speed: 1, ko: 5, hazard: 'meteor' },
    lava: { name: 'Lava Planet', tip: 'Lava geysers burst out of the ground!', grav: 1, fric: 10, speed: 1, ko: 0, hazard: 'geyser' }
  };
  const THEME_IDS = Object.keys(THEMES);
  const PLAYER_DASH_CD = 0.85;
  const CHAOS = ['lowgrav', 'frenzy', 'giant', 'coinrain', 'bouncy'];
  const CHAOS_T = 8, BOMB_T = 6, BOMB_R = 4.6;

  function makeAI(cfg) {
    return { think: 0, target: null, pu: null, dodgeT: 0, dodgeDir: new V(), chargeT: 0, aggr: rand(cfg.aggr[0], cfg.aggr[1]), cd: rand(cfg.cd[0], cfg.cd[1]), cfg, wander: rdir(), strafe: Math.random() < 0.5 ? 1 : -1 };
  }

  class Game {
    constructor(opts) {
      opts = opts || {};
      this.diff = opts.diff != null ? opts.diff : 1;
      this.endWhenNoHumans = !!opts.endWhenNoHumans;
      this.events = [];
      this.ents = [];
      this.pu = [];
      this.mets = [];
      this.R = R0;
      this.state = 'idle';
      this.nextId = 1;
      this.setTheme('meadow');
      this.resetTimers();
      this._a = new V(); this._b = new V(); this._c = new V(); this._d = new V();
    }
    resetTimers() {
      this.stage = 0; this.stageT = 0; this.shrinkAnim = 0; this.shrinkFrom = R0; this.shrinkTo = R0;
      this.suddenT = 0; this.suddenTick = 0; this.sudden = false; this.warn = false;
      this.roundT = 0; this.stateT = 0; this.overT = 0; this.puTimer = 4; this.metTimer = 7; this.winner = null;
      this.ce = null; this.ceTimer = 5; this.ceLast = ''; this.coinTimer = 2; this.coins = []; this.pads = [];
    }
    setTheme(id) { this.theme = THEMES[id] ? id : 'meadow'; this.T = THEMES[this.theme]; }
    emit(ev) { this.events.push(ev); }
    drain() { const e = this.events; this.events = []; return e; }
    grav() { return (9 + 21 * (this.R - RMIN) / (R0 - RMIN)) * this.T.grav * (this.ceIs('lowgrav') ? 0.55 : 1); }
    ceIs(t) { return !!(this.ce && this.ce.type === t); }
    sizeOf(e) { return (e.megaT > 0 ? 1.45 : 1) * (this.ceIs('giant') ? 1.35 : 1); }
    koH() { return 9 + this.R * 0.25 + this.T.ko; }
    jumpV() { return Math.sqrt(2 * this.grav() * 2.4); }
    alive() { return this.ents.filter(e => e.alive); }
    byId(id) { for (const e of this.ents) if (e.id === id) return e; return null; }

    makeEnt(name, skin, human, cfg) {
      return {
        id: this.nextId++, name, skin, color: skin.color, human, key: null,
        p: new V(), v: new V(), fwd: new V(1, 0, 0), want: new V(), dashReq: null, jumpReq: false,
        grounded: true, dmg: 0, dashT: 0, dashPow: 0, dashCD: 0, stunT: 0, hitstun: 0, immune: 0, megaT: 0, shieldT: 0, turboT: 0,
        charging: false, charge: 0, airJumps: 1, airDash: 1, alive: true, lastHit: null, lastHitT: -99, kos: 0, place: 0, tumble: 0, ver: 0,
        holding: null, heldBy: null, holdT: 0, grabCD: 0, grabReq: false, mash: 0, grabImm: 0, stompImm: 0, bombT: 0, bombPass: 0, bombFrom: null, padCD: 0,
        speed: human ? 9.5 : rand(cfg.speed[0], cfg.speed[1]),
        ai: human ? null : makeAI(cfg)
      };
    }
    // players: [{name, skin, key}] humans; bots fill the rest up to 8 (fill:false for none)
    reset(players, opts) {
      opts = opts || {};
      this.ents = []; this.pu = []; this.mets = []; this.events = [];
      this.R = R0; this.resetTimers();
      this.setTheme(opts.theme && THEMES[opts.theme] ? opts.theme : THEME_IDS[Math.random() * THEME_IDS.length | 0]);
      const n = opts.count || MAX_PLAYERS, cfg = BOTCFG[this.diff];
      const names = shuffle(NAMES.slice()), cols = shuffle(BOT_COLORS.slice());
      const spots = [];
      for (let i = 0; i < n; i++) { const y = 1 - (i + 0.5) / n * 1.35, r = Math.sqrt(Math.max(0, 1 - y * y)), th = i * 2.399963; spots.push(new V(Math.cos(th) * r, y, Math.sin(th) * r)); }
      const order = shuffle(spots.map((_, i) => i).slice(1)); order.unshift(0);
      const humans = (players || []).slice(0, n);
      for (let i = 0; i < n; i++) {
        let e;
        if (i < humans.length) { e = this.makeEnt(humans[i].name, humans[i].skin, true, null); e.key = humans[i].key; }
        else if (opts.fill === false) break;
        else e = this.makeEnt(names[i % names.length], { color: cols[i % cols.length], acc: [0, 1, 2, 3, 5, 0][Math.random() * 6 | 0] }, false, cfg);
        const s = spots[order[i]];
        e.p.copy(s).multiplyScalar(this.R);
        e.fwd.copy(rdir()).cross(s).normalize();
        this.ents.push(e);
      }
      const padDirs = [new V(1, 0.25, 0.3), new V(-0.8, 0.5, -0.6), new V(0.2, -0.6, 0.9), new V(-0.3, -0.2, -1)];
      const rot = new THREE.Quaternion().setFromUnitVectors(new V(0, 1, 0), rdir());
      this.pads = padDirs.map(d => ({ id: this.nextId++, dir: d.normalize().applyQuaternion(rot) }));
      this.state = 'countdown'; this.stateT = opts.countdown != null ? opts.countdown : 3.3;
      this.emit({ k: 'round' });
    }
    info() { return this.ents.map(e => ({ id: e.id, name: e.name, human: e.human, skin: e.skin })); }

    // ---- input from a human player
    input(e, m) {
      if (!e || !e.alive) return;
      const n = this._d.copy(e.p).normalize();
      if (m.w) { e.want.set(+m.w[0] || 0, +m.w[1] || 0, +m.w[2] || 0); tang(e.want, n); if (e.want.length() > 1) e.want.normalize(); }
      e.charging = !!m.c && this.canDash(e);
      e.charge = e.charging ? clamp(+m.ch || 0, 0, 1) : 0;
      if (m.j) e.jumpReq = true;
      if (m.g) e.grabReq = true;
      if (m.d) e.dashReq = { dir: new V(+m.d[0] || 0, +m.d[1] || 0, +m.d[2] || 0), power: clamp(+m.d[3] || 0, 0, 1) };
    }

    canDash(e) { return e.dashCD <= 0 && e.hitstun <= 0 && e.dashT <= 0 && e.stunT <= 0 && (e.grounded || e.airDash > 0); }
    doDash(e, dir, power) {
      if (!this.canDash(e)) return;
      const p = clamp(power || 0, 0, 1), n = e.p.clone().normalize();
      const d = dir.clone(); tang(d, n); if (d.lengthSq() < 1e-6) d.copy(e.fwd); d.normalize();
      e.dashT = 0.22 + 0.14 * p; e.dashPow = p;
      e.dashCD = (e.human ? PLAYER_DASH_CD : e.ai.cd * rand(0.85, 1.15)) * (e.turboT > 0 ? 0.5 : 1) * (this.ceIs('frenzy') ? 0.5 : 1);
      const sp = (e.megaT > 0 ? 26 : 24) + 16 * p;
      if (e.grounded) e.v.copy(d).multiplyScalar(sp);
      else { const vr = e.v.dot(n); e.v.copy(d).multiplyScalar(sp * 0.85).addScaledVector(n, Math.max(vr * 0.3, 1.5)); e.airDash--; }
      e.fwd.copy(d); e.charging = false; e.charge = 0;
      this.emit({ k: 'dash', e: e.id, p: r2(p), g: e.grounded ? 1 : 0 });
      for (const o of this.ents) {
        if (o === e || !o.alive || !o.ai) continue;
        const to = o.p.clone().sub(e.p); const dist = to.length();
        if (dist < 7 + p * 3 && to.normalize().dot(d) > 0.72 && Math.random() < o.ai.cfg.dodge) {
          const on = o.p.clone().normalize();
          if (Math.random() < 0.4 && o.grounded) o.jumpReq = true;
          else { o.ai.dodgeT = 0.32; o.ai.dodgeDir.copy(d).cross(on).normalize(); if (Math.random() < 0.5) o.ai.dodgeDir.negate(); }
        }
      }
    }
    tryJump(e) {
      const n = e.p.clone().normalize();
      if (e.grounded) {
        if (e.stunT > 0) return;
        e.v.addScaledVector(n, this.jumpV()); e.grounded = false; e.airJumps = 1; e.airDash = 1; e.tumble = 0;
        e.p.addScaledVector(n, 0.05);
        this.emit({ k: 'jump', e: e.id, air: 0 });
      } else if (e.airJumps > 0 && e.hitstun <= 0) {
        e.airJumps--; const vr = e.v.dot(n); e.v.addScaledVector(n, -vr).multiplyScalar(0.7).addScaledVector(n, this.jumpV() * 0.8);
        e.tumble = 0;
        this.emit({ k: 'jump', e: e.id, air: 1, saved: vr > 8 ? 1 : 0 });
      }
    }
    launch(e, dirT, h, up) {
      const n = e.p.clone().normalize();
      e.v.copy(dirT).multiplyScalar(h).addScaledVector(n, up);
      e.p.addScaledVector(n, 0.06); e.grounded = false; e.dashT = 0; e.stunT = 0; e.tumble = 1; e.hitstun = 0.32;
      e.charging = false; e.charge = 0; e.airJumps = 1; e.airDash = 1; e.ver++;
      if (e.holding && e.holding.p) this.release(e.holding);
    }
    hit(a, b) {
      if (b.immune > 0) return;
      const n = b.p.clone().normalize();
      const dir = b.p.clone().sub(a.p); tang(dir, n);
      if (dir.lengthSq() < 1e-6) dir.copy(a.fwd);
      dir.normalize();
      const av = a.v.clone(); tang(av, n); if (av.lengthSq() > 1e-6) dir.multiplyScalar(0.55).addScaledVector(av.normalize(), 0.45).normalize();
      const mid = a.p.clone().add(b.p).multiplyScalar(0.5).addScaledVector(n, 1);
      const p = a.dashPow;
      a.dashT = 0; a.v.multiplyScalar(0.15); a.ver++;
      if (b.shieldT > 0) {
        a.dmg += 4; this.launch(a, dir.clone().negate(), 9, 6); a.lastHit = b; a.lastHitT = this.roundT; a.immune = 0.3;
        this.emit({ k: 'block', a: a.id, b: b.id, x: r2(mid.x), y: r2(mid.y), z: r2(mid.z) });
        return;
      }
      const k = (a.megaT > 0 ? 1.6 : 1) * (1 + 0.75 * p) * (this.ceIs('giant') ? 1.2 : 1);
      const before = b.dmg;
      b.dmg += rand(10, 15) * (a.megaT > 0 ? 1.4 : 1) * (1 + 0.6 * p);
      this.launch(b, dir, (6 + b.dmg * 0.15) * k, (5 + b.dmg * 0.17) * k);
      b.lastHit = a; b.lastHitT = this.roundT; b.immune = 0.28;
      this.emit({ k: 'hit', a: a.id, b: b.id, p: r2(p), dd: Math.round(b.dmg - before), d: Math.round(b.dmg), x: r2(mid.x), y: r2(mid.y), z: r2(mid.z) });
    }
    stomp(a, b) {
      b.dmg += 8; b.stunT = 0.7; b.stompImm = 1.6; b.v.multiplyScalar(0.2); b.dashT = 0; b.charging = false; b.charge = 0; b.lastHit = a; b.lastHitT = this.roundT; b.immune = 0.2; b.ver++;
      const an = a.p.clone().normalize(); const vr = a.v.dot(an); a.v.addScaledVector(an, -vr + this.jumpV() * 0.95);
      const off = a.p.clone().sub(b.p); tang(off, an); if (off.lengthSq() < 1e-4) off.copy(a.fwd); off.normalize(); a.v.addScaledVector(off, 5);
      a.airJumps = 1; a.airDash = 1; a.tumble = 0; a.ver++;
      const n = b.p.clone().normalize(), top = b.p.clone().addScaledVector(n, 2);
      this.emit({ k: 'stomp', a: a.id, b: b.id, x: r2(top.x), y: r2(top.y), z: r2(top.z) });
    }
    eliminate(e) {
      if (e.heldBy) this.release(e);
      if (e.holding && e.holding.p) this.release(e.holding);
      e.alive = false; e.v.multiplyScalar(1.4); e.charging = false; e.bombT = 0;
      e.place = this.alive().length + 1;
      const killer = (e.lastHit && this.roundT - e.lastHitT < 7) ? e.lastHit : null;
      if (killer) killer.kos++;
      this.emit({ k: 'ko', v: e.id, by: killer ? killer.id : 0, place: e.place, x: r2(e.p.x), y: r2(e.p.y), z: r2(e.p.z) });
      if (killer && killer.ai && killer.alive && Math.random() < 0.45) this.emote(killer, 1 + (Math.random() * 4 | 0));
    }

    // ---- grab & throw
    canGrab(e) { return e.alive && e.grounded && !e.holding && !e.heldBy && e.grabCD <= 0 && e.dashT <= 0 && e.stunT <= 0 && e.hitstun <= 0; }
    grab(e) {
      if (!this.canGrab(e)) return;
      let best = null, bd = 1e9;
      const n = e.p.clone().normalize();
      for (const o of this.ents) {
        if (o === e || !o.alive || o.heldBy || o.holding || o.shieldT > 0 || o.grabImm > 0 || (!o.grounded && o.tumble > 0)) continue;
        const to = o.p.clone().sub(e.p); const d = to.length();
        const reach = 1.9 * this.sizeOf(e);
        if (d > reach) continue;
        tang(to, n); if (to.lengthSq() > 1e-6) to.normalize();
        if (d > 1.3 && to.dot(e.fwd) < 0.2) continue;
        if (d < bd) { bd = d; best = o; }
      }
      if (!best) { e.grabCD = 0.35; this.emit({ k: 'whiff', e: e.id }); return; }
      e.holding = best; e.holdT = 0; best.heldBy = e; best.mash = 0; best.grounded = false; best.charging = false; best.charge = 0; best.dashT = 0; best.tumble = 0; best.ver++;
      this.emit({ k: 'grab', a: e.id, b: best.id });
    }
    release(o) {
      const h = o.heldBy;
      if (h) { h.holding = null; h.grabCD = 0.8; }
      o.heldBy = null; o.mash = 0; o.ver++; o.grounded = false; o.grabImm = 2;
      const n = o.p.clone().normalize(); o.v.addScaledVector(n, 4);
    }
    throwHeld(e) {
      const o = e.holding; if (!o || !o.p) { e.holding = null; return; }
      const n = e.p.clone().normalize();
      const dir = (e.want.lengthSq() > 0.04 ? e.want.clone() : e.fwd.clone()); tang(dir, n); if (dir.lengthSq() < 1e-6) dir.copy(rdir()).cross(n); dir.normalize();
      e.holding = null; o.heldBy = null; o.mash = 0; o.grabImm = 2.5; e.grabCD = 1.1; e.fwd.copy(dir);
      o.p.copy(e.p).addScaledVector(n, 1.6).addScaledVector(dir, 0.9);
      o.dmg += 9;
      this.launch(o, dir, 9 + o.dmg * 0.17, 7 + o.dmg * 0.15);
      o.lastHit = e; o.lastHitT = this.roundT; o.immune = 0.3;
      this.emit({ k: 'throw', a: e.id, b: o.id, d: Math.round(o.dmg), x: r2(o.p.x), y: r2(o.p.y), z: r2(o.p.z) });
    }
    followHolder(e, dt) {
      const h = e.heldBy;
      if (!h.alive || h.holding !== e) { this.release(e); return; }
      e.dashCD = Math.max(0, e.dashCD - dt); e.megaT = Math.max(0, e.megaT - dt); e.shieldT = Math.max(0, e.shieldT - dt); e.turboT = Math.max(0, e.turboT - dt);
      const n = h.p.clone().normalize();
      e.p.copy(h.p).addScaledVector(n, 2.1 * this.sizeOf(h)); e.v.copy(h.v); e.grounded = false; e.tumble = 0;
      e.dashReq = null; e.charging = false; e.grabReq = false;
      if (e.ai && Math.random() < e.ai.cfg.recover * dt * 7) e.jumpReq = true;
      if (e.jumpReq) {
        e.jumpReq = false; e.mash++;
        if (e.mash >= 5) {
          this.release(e); h.stunT = 0.5; h.ver++; e.immune = 0.3;
          this.emit({ k: 'escape', e: e.id, h: h.id });
        }
      }
      h.holdT += dt;
      if (h.holdT > 1.7 && h.holding === e) this.throwHeld(h);
    }

    // ---- hot potato bomb
    updBomb(dt) {
      for (const e of this.ents) {
        if (!e.alive || e.bombT <= 0) continue;
        e.bombT -= dt; e.bombPass -= dt;
        if (e.bombT <= 0) this.explode(e);
      }
    }
    explode(e) {
      const pos = e.p.clone(); e.bombT = 0;
      const victims = [];
      for (const o of this.ents) {
        if (!o.alive) continue;
        const d = o.p.distanceTo(pos);
        if (d > BOMB_R || (o.shieldT > 0 && o !== e)) continue;
        const self = o === e;
        o.dmg += self ? 30 : 22 * (1 - d / (BOMB_R + 1.5));
        const n = o.p.clone().normalize();
        const dir = self ? rdir() : o.p.clone().sub(pos); tang(dir, n); if (dir.lengthSq() < 1e-6) dir.copy(rdir()).cross(n); dir.normalize();
        this.launch(o, dir, (self ? 5 : 10) + o.dmg * 0.12, (self ? 13 : 9) + o.dmg * 0.13);
        o.lastHit = self ? e.bombFrom : e; o.lastHitT = this.roundT;
        victims.push(o.id);
      }
      this.emit({ k: 'bomb', e: e.id, x: r2(pos.x), y: r2(pos.y), z: r2(pos.z), v: victims });
    }
    passBomb(a, b) {
      b.bombT = Math.max(a.bombT, 2.5); b.bombFrom = a; b.bombPass = 0.55; a.bombT = 0; a.bombPass = 0.55;
      this.emit({ k: 'pass', a: a.id, b: b.id });
    }

    // ---- coins
    coinPos(c) { return (c.pos || (c.pos = new V())).copy(c.dir).multiplyScalar(this.R + 0.75); }
    spawnCoin(near) { const dir = near ? near.p.clone().normalize().add(rdir().multiplyScalar(rand(0.08, 0.35))).normalize() : rdir(); const c = { id: this.nextId++, dir, t: 0 }; this.coins.push(c); }
    updCoins(dt) {
      this.coinTimer -= dt;
      if (this.coinTimer <= 0) { if (this.coins.length < 6) this.spawnCoin(); this.coinTimer = rand(2.2, 3.6); }
      for (let i = this.coins.length - 1; i >= 0; i--) {
        const c = this.coins[i]; c.t += dt;
        if (c.t > 28) { this.coins.splice(i, 1); continue; }
        if (c.t < 0.5) continue;
        const pos = this.coinPos(c);
        for (const e of this.ents) {
          if (!e.alive || e.heldBy || e.p.distanceTo(pos) > 1.5 * this.sizeOf(e)) continue;
          this.coins.splice(i, 1);
          this.emit({ k: 'coin', id: c.id, by: e.id, x: r2(pos.x), y: r2(pos.y), z: r2(pos.z) });
          break;
        }
      }
    }

    // ---- chaos events
    updChaos(dt) {
      if (this.ce) {
        this.ce.t -= dt;
        if (this.ce.t <= 0) { this.emit({ k: 'ceEnd', type: this.ce.type }); this.ce = null; this.ceTimer = rand(13, 19); }
        return;
      }
      if (this.stage < 1) return;
      this.ceTimer -= dt;
      if (this.ceTimer > 0) return;
      let type; do { type = CHAOS[Math.random() * CHAOS.length | 0]; } while (type === this.ceLast);
      this.ceLast = type; this.ce = { type, t: CHAOS_T };
      if (type === 'coinrain') { const al = this.alive(); for (let i = 0; i < 16; i++) this.spawnCoin(al.length && i % 4 ? al[i % al.length] : null); }
      this.emit({ k: 'ce', type });
    }

    emote(e, n) {
      if (!e || !e.alive) return;
      n = Math.max(1, Math.min(4, n | 0));
      if (this.roundT - (e.emT != null ? e.emT : -9) < 1.2) return;
      e.emT = this.roundT;
      this.emit({ k: 'emote', e: e.id, n });
    }

    // ---- bots
    aiControl(e, dt) {
      const a = e.ai, cfg = a.cfg, n = this._a.copy(e.p).normalize();
      a.think -= dt; a.dodgeT -= dt;
      if (a.think <= 0) {
        a.think = rand(0.2, 0.5) + cfg.react * 0.3; a.pu = null;
        if (e.megaT <= 0 && e.shieldT <= 0) for (const u of this.pu) if (this.puPos(u).distanceTo(e.p) < 9 && (u.type !== 'heal' || e.dmg > 40)) { a.pu = u; break; }
        let best = null, bs = 1e9;
        for (const o of this.ents) {
          if (o === e || !o.alive) continue;
          const s = o.p.distanceTo(e.p) - o.dmg * 0.04 + (o.human ? -1 : 0) + Math.random() * 4 + (o.grounded ? 0 : 6) + (o.shieldT > 0 ? 5 : 0);
          if (s < bs) { bs = s; best = o; }
        }
        a.target = best;
        if (Math.random() < 0.15) a.strafe *= -1;
        if (Math.random() < 0.1) a.wander.copy(rdir());
        if (!e.grounded && e.hitstun <= 0 && e.airJumps > 0 && e.v.dot(n) > 5 && e.p.length() - this.R > 2 && Math.random() < cfg.recover) e.jumpReq = true;
        for (const m of this.mets) {
          if (m.dir.distanceTo(n) * this.R < MET_R + 1 && Math.random() < 0.4 + cfg.dodge) {
            a.dodgeT = 0.6; a.dodgeDir.copy(n).sub(m.dir); tang(a.dodgeDir, n);
            if (a.dodgeDir.lengthSq() < 1e-6) a.dodgeDir.copy(rdir()); a.dodgeDir.normalize();
          }
        }
      }
      e.want.set(0, 0, 0);
      if (a.dodgeT > 0) { e.want.copy(a.dodgeDir); tang(e.want, n).normalize(); return; }
      // holding someone: walk a bit, then throw
      if (e.holding) { if (a.target) { e.want.copy(a.target.p).sub(e.p); tang(e.want, n); if (e.want.lengthSq() > 1e-6) e.want.normalize(); } if (e.holdT > (a.throwAt || (a.throwAt = rand(0.5, 1.4)))) { a.throwAt = 0; e.grabReq = true; } return; }
      // hot potato: chase if you have it, run if someone near has it
      if (e.bombT > 0) {
        let near = null, nd = 1e9; for (const o of this.ents) { if (o === e || !o.alive || o.heldBy) continue; const d = o.p.distanceTo(e.p); if (d < nd) { nd = d; near = o; } }
        if (near) { e.want.copy(near.p).sub(e.p); tang(e.want, n); if (e.want.lengthSq() > 1e-6) e.want.normalize(); if (nd < 4 && this.canDash(e) && Math.random() < dt * 4) e.dashReq = { dir: e.want.clone(), power: 0 }; }
        return;
      }
      for (const o of this.ents) {
        if (o === e || !o.alive || o.bombT <= 0) continue;
        if (o.p.distanceTo(e.p) < 7) { e.want.copy(e.p).sub(o.p); tang(e.want, n); if (e.want.lengthSq() > 1e-6) e.want.normalize(); return; }
      }
      if (!a.pu && a.target && a.target.alive) {
        const d = a.target.p.distanceTo(e.p);
        if (d < 1.8 && this.canGrab(e) && !a.target.heldBy && a.target.grabImm <= 0 && a.target.stunT <= 0 && Math.random() < cfg.grab * dt * 3) { e.grabReq = true; }
        if (d > 7) { for (const c of this.coins) { if (c.t > 0.5 && this.coinPos(c).distanceTo(e.p) < 5) { e.want.copy(c.pos).sub(e.p); tang(e.want, n); if (e.want.lengthSq() > 1e-6) e.want.normalize(); return; } } }
      }
      if (a.pu && !this.pu.includes(a.pu)) a.pu = null;
      let goal = null;
      if (a.pu) goal = this.puPos(a.pu);
      else if (a.target && a.target.alive) goal = this._b.copy(a.target.p).addScaledVector(a.target.v, 0.18);
      if (goal) {
        const dir = this._c.copy(goal).sub(e.p); tang(dir, n); const dist = dir.length();
        if (dist > 1e-4) dir.multiplyScalar(1 / dist);
        e.want.copy(dir);
        if (!a.pu && a.target) {
          if (e.charging) {
            a.chargeT -= dt; e.charge = Math.min(1, e.charge + dt / 0.75);
            if (a.chargeT <= 0 || dist < 2.5) e.dashReq = { dir: dir.clone(), power: e.charge };
          } else if (dist > 4.5 && dist < 9 && this.canDash(e) && e.grounded && Math.random() < cfg.charge * dt * 1.5) { e.charging = true; e.charge = 0; a.chargeT = rand(0.35, 0.8); }
          else if (dist < 4.3 && this.canDash(e) && e.grounded && Math.random() < a.aggr * dt * 5) e.dashReq = { dir: dir.clone(), power: 0 };
          else if (dist < 3.2 && e.dashCD > 0) { const side = dir.clone().cross(n).multiplyScalar(a.strafe); e.want.multiplyScalar(-0.3).add(side).normalize(); }
          if (e.grounded && a.target.charging && dist < 6 && Math.random() < cfg.dodge * dt * 2) e.jumpReq = true;
        }
      } else { e.want.copy(a.wander); tang(e.want, n).normalize().multiplyScalar(0.6); }
      if (e.charging && (e.hitstun > 0 || (!this.canDash(e) && e.dashT <= 0 && e.dashCD > 0))) { e.charging = false; e.charge = 0; }
    }

    // ---- physics for one entity (also used by online prediction)
    physics(e, dt) {
      e.dashCD = Math.max(0, e.dashCD - dt); e.immune = Math.max(0, e.immune - dt); e.stunT = Math.max(0, e.stunT - dt); e.hitstun = Math.max(0, e.hitstun - dt);
      e.megaT = Math.max(0, e.megaT - dt); e.shieldT = Math.max(0, e.shieldT - dt); e.turboT = Math.max(0, e.turboT - dt);
      e.grabCD = Math.max(0, e.grabCD - dt); e.padCD = Math.max(0, e.padCD - dt); e.grabImm = Math.max(0, e.grabImm - dt); e.stompImm = Math.max(0, e.stompImm - dt);
      if (e.grabReq) { e.grabReq = false; if (e.holding && e.holding.p) this.throwHeld(e); else if (!e.holding) this.grab(e); }
      if (e.dashReq && e.holding && e.holding.p) { e.dashReq = null; this.throwHeld(e); }
      if (e.jumpReq) { this.tryJump(e); e.jumpReq = false; }
      if (e.dashReq) { this.doDash(e, e.dashReq.dir, e.dashReq.power); e.dashReq = null; }
      if (e.dashT > 0) e.dashT -= dt;
      const n = this._d.copy(e.p).normalize(), tmp = new V();
      if (e.grounded) {
        if (e.dashT <= 0) {
          const mul = e.stunT > 0 ? 0 : (e.charging ? 0.4 : 1) * (e.turboT > 0 ? 1.3 : 1) * (e.megaT > 0 ? 0.92 : 1) * this.T.speed * (this.ceIs('frenzy') ? 1.35 : 1) * (e.holding || e.holdingId ? 0.75 : 1);
          tmp.copy(e.want).multiplyScalar(e.speed * mul);
          const fr = this.T.fric;
          e.v.lerp(tmp, 1 - Math.exp(-dt * (e.stunT > 0 ? Math.min(3, fr) : fr)));
        }
        tang(e.v, n);
        const sp = e.v.length();
        e.p.addScaledVector(e.v, dt);
        n.copy(e.p).normalize();
        e.p.copy(n).multiplyScalar(this.R);
        tang(e.v, n); if (e.v.lengthSq() > 1e-8) e.v.setLength(sp);
        if (e.padCD <= 0) for (const pd of this.pads) {
          if (tmp.copy(pd.dir).multiplyScalar(this.R).distanceTo(e.p) > 1.35) continue;
          const vb = Math.min(this.jumpV() * 2, Math.sqrt(2 * this.grav() * this.koH() * 0.5));
          e.v.addScaledVector(n, vb); e.p.addScaledVector(n, 0.1); e.grounded = false; e.airJumps = 1; e.airDash = 1; e.tumble = 0; e.padCD = 0.6;
          this.emit({ k: 'bounce', e: e.id, pad: pd.id });
          break;
        }
      } else {
        e.v.addScaledVector(n, -this.grav() * dt);
        tmp.copy(e.want); tang(tmp, n); e.v.addScaledVector(tmp, dt * (e.hitstun > 0 ? 2 : (e.tumble > 0 ? 5 : 9)));
        if (e.tumble <= 0 && e.dashT <= 0) { tmp.copy(e.v); tang(tmp, n); const l = tmp.length(), cap = e.speed * 1.15; if (l > cap) e.v.addScaledVector(tmp, -(1 - cap / l) * Math.min(1, dt * 4)); }
        e.p.addScaledVector(e.v, dt);
        const r = e.p.length();
        if (r <= this.R) {
          e.p.setLength(this.R); n.copy(e.p).normalize();
          const vr = e.v.dot(n);
          if (this.ceIs('bouncy') && vr < -4) { e.p.setLength(this.R + 0.02); e.v.addScaledVector(n, -vr * 1.7); this.emit({ k: 'land', e: e.id, h: 0 }); return; }
          tang(e.v, n);
          const hard = e.tumble > 0;
          if (hard) { e.v.multiplyScalar(0.45); e.stunT = 0.25; }
          e.grounded = true; e.tumble = 0; e.airJumps = 1; e.airDash = 1;
          this.emit({ k: 'land', e: e.id, h: hard ? 1 : 0 });
        } else if (r > this.R + this.koH()) { this.eliminate(e); return; }
      }
      // facing direction
      n.copy(e.p).normalize(); tang(e.fwd, n);
      tmp.copy(e.v); tang(tmp, n); const sp = tmp.length();
      if (sp > 0.6 && (e.grounded || e.dashT > 0)) e.fwd.lerp(tmp.multiplyScalar(1 / sp), 1 - Math.exp(-dt * 12));
      if (e.charging && e.want.lengthSq() > 0.04) e.fwd.lerp(e.want, 1 - Math.exp(-dt * 12));
      if (e.fwd.lengthSq() < 1e-6) e.fwd.set(1, 0, 0).cross(n);
      e.fwd.normalize();
    }

    collide() {
      const ents = this.ents;
      for (let i = 0; i < ents.length; i++) {
        const a = ents[i]; if (!a.alive) continue;
        for (let j = i + 1; j < ents.length; j++) {
          const b = ents[j]; if (!b.alive) continue;
          if (a.heldBy || b.heldBy || a.holding === b || b.holding === a) continue;
          const ra = 0.78 * this.sizeOf(a), rb = 0.78 * this.sizeOf(b);
          const d = b.p.clone().sub(a.p), dist = d.length(), minD = ra + rb;
          if (dist >= minD || dist < 1e-5) continue;
          if (a.bombT > 0 && b.bombT <= 0 && a.bombPass <= 0) this.passBomb(a, b);
          else if (b.bombT > 0 && a.bombT <= 0 && b.bombPass <= 0) this.passBomb(b, a);
          d.multiplyScalar(1 / dist); const ov = minD - dist;
          const ha = a.p.length(), hb = b.p.length();
          const aOnB = !a.grounded && ha > hb + 0.9 && a.v.dot(a.p.clone().normalize()) < -2 && a.tumble <= 0;
          const bOnA = !b.grounded && hb > ha + 0.9 && b.v.dot(b.p.clone().normalize()) < -2 && b.tumble <= 0;
          if (aOnB && b.immune <= 0 && b.stompImm <= 0) { this.stomp(a, b); continue; }
          if (bOnA && a.immune <= 0 && a.stompImm <= 0) { this.stomp(b, a); continue; }
          a.p.addScaledVector(d, -ov * 0.5); b.p.addScaledVector(d, ov * 0.5);
          const aD = a.dashT > 0, bD = b.dashT > 0;
          if (aD && bD) {
            const na = a.p.clone().normalize(), nb = b.p.clone().normalize();
            const back = d.clone().negate(); tang(back, na).normalize(); const fw = d.clone(); tang(fw, nb).normalize();
            a.dmg += 5; b.dmg += 5;
            this.launch(a, back, 8 + a.dmg * 0.06, 5); this.launch(b, fw, 8 + b.dmg * 0.06, 5);
            a.lastHit = b; b.lastHit = a; a.lastHitT = b.lastHitT = this.roundT; a.immune = b.immune = 0.25;
            const mid = a.p.clone().add(b.p).multiplyScalar(0.5);
            this.emit({ k: 'clash', a: a.id, b: b.id, x: r2(mid.x), y: r2(mid.y), z: r2(mid.z) });
          } else if (aD) this.hit(a, b);
          else if (bD) this.hit(b, a);
          else if (a.grounded && b.grounded) { a.v.addScaledVector(d, -1.5); b.v.addScaledVector(d, 1.5); }
        }
      }
    }

    // ---- power-ups
    puPos(u) { return u.pos || (u.pos = new V()), u.pos.copy(u.dir).multiplyScalar(this.R + 0.95); }
    updPU(dt) {
      this.puTimer -= dt;
      if (this.puTimer <= 0) {
        if (this.pu.length < 3) {
          const bombFree = !this.ents.some(e => e.alive && e.bombT > 0) && !this.pu.some(u => u.type === 'bomb') && this.stage >= 1;
          const r = Math.random(), type = bombFree && r < 0.22 ? 'bomb' : r < 0.4 ? 'mega' : r < 0.62 ? 'shield' : r < 0.84 ? 'turbo' : 'heal';
          const u = { id: this.nextId++, type, dir: rdir() }; this.pu.push(u);
          this.emit({ k: 'pu+', id: u.id, type, dir: [r2(u.dir.x), r2(u.dir.y), r2(u.dir.z)] });
        }
        this.puTimer = rand(6, 10);
      }
      for (let i = this.pu.length - 1; i >= 0; i--) {
        const u = this.pu[i], pos = this.puPos(u);
        for (const e of this.ents) {
          if (!e.alive || e.heldBy || e.p.distanceTo(pos) >= 1.7 * this.sizeOf(e)) continue;
          if (u.type === 'mega') { e.megaT = 7; e.shieldT = 0; }
          else if (u.type === 'shield') { e.shieldT = 6; e.megaT = 0; }
          else if (u.type === 'turbo') e.turboT = 7;
          else if (u.type === 'bomb') { e.bombT = BOMB_T; e.bombFrom = null; e.bombPass = 0.4; }
          else e.dmg = Math.max(0, e.dmg - 40);
          this.pu.splice(i, 1);
          this.emit({ k: 'pu-', id: u.id, by: e.id, type: u.type, x: r2(pos.x), y: r2(pos.y), z: r2(pos.z) });
          break;
        }
      }
    }

    // ---- meteors
    updMeteors(dt) {
      if (this.stage >= 1) {
        this.metTimer -= dt;
        if (this.metTimer <= 0) {
          const al = this.alive();
          let dir;
          const humans = al.filter(e => e.human);
          if (humans.length && Math.random() < 0.4) dir = humans[Math.random() * humans.length | 0].p.clone().normalize().add(rdir().multiplyScalar(0.12)).normalize();
          else if (al.length && Math.random() < 0.6) dir = al[Math.random() * al.length | 0].p.clone().normalize().add(rdir().multiplyScalar(0.15)).normalize();
          else dir = rdir();
          const m = { id: this.nextId++, dir, t: 0 }; this.mets.push(m);
          this.emit({ k: 'met', id: m.id, dir: [r2(dir.x), r2(dir.y), r2(dir.z)] });
          this.metTimer = rand(3.5, 6.5) * (this.stage >= 4 ? 0.7 : 1);
        }
      }
      for (let i = this.mets.length - 1; i >= 0; i--) {
        const m = this.mets[i]; m.t += dt;
        if (m.t < MET_T) continue;
        const hitPos = m.dir.clone().multiplyScalar(this.R);
        const victims = [];
        for (const e of this.ents) {
          if (!e.alive || e.shieldT > 0) continue;
          if (e.p.distanceTo(hitPos) < MET_R + 0.4 && e.p.length() < this.R + 3) {
            e.dmg += 12; const dirT = e.p.clone().sub(hitPos); const n = e.p.clone().normalize(); tang(dirT, n);
            if (dirT.lengthSq() < 1e-4) dirT.copy(rdir()); dirT.normalize();
            this.launch(e, dirT, 8 + e.dmg * 0.09, 9 + e.dmg * 0.08); e.lastHit = null;
            victims.push(e.id);
          }
        }
        this.emit({ k: 'boom', id: m.id, x: r2(hitPos.x), y: r2(hitPos.y), z: r2(hitPos.z), v: victims });
        this.mets.splice(i, 1);
      }
    }

    updateShrink(dt) {
      let warn = false;
      if (this.stage < STAGES.length - 1) {
        this.stageT += dt;
        warn = STAGE_T - this.stageT < WARN_T;
        if (this.stageT >= STAGE_T) {
          this.stage++; this.stageT = 0; this.shrinkFrom = this.R; this.shrinkTo = STAGES[this.stage]; this.shrinkAnim = SHRINK_DUR;
          this.emit({ k: 'stage', s: this.stage });
        }
      } else {
        this.suddenT += dt;
        if (this.suddenT > SUDDEN_T) {
          if (!this.sudden) { this.sudden = true; this.emit({ k: 'sudden' }); }
          this.suddenTick -= dt; if (this.suddenTick <= 0) { this.suddenTick = 1; for (const e of this.alive()) e.dmg += 3; }
          warn = true;
        }
      }
      this.warn = warn;
      if (this.shrinkAnim > 0) {
        this.shrinkAnim -= dt; const k = 1 - Math.max(0, this.shrinkAnim) / SHRINK_DUR, s = k * k * (3 - 2 * k);
        this.R = this.shrinkFrom + (this.shrinkTo - this.shrinkFrom) * s;
      }
    }

    step(dt) {
      if (this.state === 'idle') return;
      if (this.state === 'countdown') {
        this.stateT -= dt;
        if (this.stateT <= 0) { this.state = 'play'; this.emit({ k: 'go' }); }
      }
      const running = this.state !== 'countdown';
      const frozen = this.state === 'over' && this.winner && this.winner.alive;
      if (running) { this.roundT += dt; if (!frozen) { this.updateShrink(dt); this.updMeteors(dt); this.updChaos(dt); } this.updPU(dt); this.updCoins(dt); }
      for (const e of this.ents) {
        if (!e.alive) { e.p.addScaledVector(e.v, dt); continue; }
        if (e.heldBy) { this.followHolder(e, dt); continue; }
        if (!running) { e.want.set(0, 0, 0); e.dashReq = null; e.jumpReq = false; e.charging = false; e.charge = 0; }
        else if (e.ai) this.aiControl(e, dt);
        this.physics(e, dt);
      }
      this.collide();
      if (running) this.updBomb(dt);
      if (this.state === 'play') {
        const al = this.alive();
        if (al.length <= 1) {
          this.state = 'over'; this.overT = 0; this.winner = al[0] || null;
          if (this.winner) this.winner.place = 1;
          this.emit({ k: 'win', e: this.winner ? this.winner.id : 0 });
          if (this.winner && this.winner.ai) { this.winner.emT = -9; this.emote(this.winner, 2); }
        } else if (this.endWhenNoHumans && this.ents.some(e => e.human) && !al.some(e => e.human)) {
          this.state = 'over'; this.overT = 0;
          al.sort((a, b) => a.dmg - b.dmg).forEach((e, i) => { e.place = i + 1; });
          this.winner = al[0]; this.emit({ k: 'win', e: this.winner.id });
        }
      } else if (this.state === 'over') this.overT += dt;
    }

    // ---- network packing
    pack(e) {
      return [e.id, r2(e.p.x), r2(e.p.y), r2(e.p.z), r2(e.v.x), r2(e.v.y), r2(e.v.z), r2(e.fwd.x), r2(e.fwd.y), r2(e.fwd.z),
        Math.round(e.dmg * 10) / 10, (e.alive ? 1 : 0) | (e.grounded ? 2 : 0) | (e.charging ? 4 : 0) | (e.tumble > 0 ? 8 : 0),
        r2(e.charge), r2(e.dashT), r2(e.dashCD), r2(e.stunT), r2(e.hitstun), r2(e.megaT), r2(e.shieldT), r2(e.turboT),
        e.airJumps, e.airDash, e.ver, r2(e.dashPow), r2(e.immune), e.kos, Math.round(e.bombT * 10) / 10, e.heldBy ? e.heldBy.id : 0, e.holding ? e.holding.id : 0];
    }
    snapshot() {
      return {
        R: Math.round(this.R * 1000) / 1000, st: this.state, sg: this.stage, sT: r2(this.stageT), sd: r2(this.suddenT), w: this.warn ? 1 : 0, cd: r2(this.stateT),
        e: this.ents.map(e => this.pack(e)),
        pu: this.pu.map(u => [u.id, u.type, r2(u.dir.x), r2(u.dir.y), r2(u.dir.z)]),
        m: this.mets.map(m => [m.id, r2(m.dir.x), r2(m.dir.y), r2(m.dir.z), r2(m.t)]),
        pd: this.pads.map(q => [q.id, r2(q.dir.x), r2(q.dir.y), r2(q.dir.z)]),
        cn: this.coins.map(c => [c.id, r2(c.dir.x), r2(c.dir.y), r2(c.dir.z), r2(c.t)]),
        ce: this.ce ? this.ce.type : '', ceT: this.ce ? r2(this.ce.t) : 0
      };
    }
  }
  function unpack(a, e) {
    e.p.set(a[1], a[2], a[3]); e.v.set(a[4], a[5], a[6]); e.fwd.set(a[7], a[8], a[9]);
    e.dmg = a[10]; e.alive = !!(a[11] & 1); e.grounded = !!(a[11] & 2); e.charging = !!(a[11] & 4); e.tumble = (a[11] & 8) ? 1 : 0;
    e.charge = a[12]; e.dashT = a[13]; e.dashCD = a[14]; e.stunT = a[15]; e.hitstun = a[16]; e.megaT = a[17]; e.shieldT = a[18]; e.turboT = a[19];
    e.airJumps = a[20]; e.airDash = a[21]; e.ver = a[22]; e.dashPow = a[23]; e.immune = a[24]; e.kos = a[25];
    e.bombT = a[26] || 0; e.heldById = a[27] || 0; e.holdingId = a[28] || 0;
  }

  return { Game, unpack, THEMES, THEME_IDS, CHAOS, CHAOS_T, BOMB_T, BOMB_R, makeAI, R0, RMIN, STAGES, STAGE_T, WARN_T, SUDDEN_T, MET_T, MET_R, MAX_PLAYERS, BOTCFG, BOT_COLORS, PU_TYPES, PLAYER_DASH_CD };
});

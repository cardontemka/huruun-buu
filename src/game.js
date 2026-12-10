// Core game: rendering, enemies, waves, shooting, scoring.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { createWorld } from './world.js';
import { BASE_GLOW, ENEMY_TYPES, buildEnemy, buildWaveQueue, waveConfig } from './enemies.js';
import { Particles, Shockwaves, Tracers } from './effects.js';

const Z_START = -66;
const Z_END = -2.4;
const PATH = Z_END - Z_START;
const EYE = new THREE.Vector3(0, 1.7, 0);
const BASE_PITCH = 0.085;
const FOV = 58;
export const MAX_LIVES = 5;
const FIRE_COOLDOWN = 0.15;
const COMBO_WINDOW = 3.2;
const BEST_KEY = 'khuruun-buu.best';

const rand = (a, b) => a + Math.random() * (b - a);
const smooth = (t) => t * t * (3 - 2 * t);
const easeOutBack = (t) => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2);
const comboMultiplier = (combo) => Math.min(1 + Math.floor(combo / 5), 5);

const SHOT_COLOR = new THREE.Color(0.5, 2.4, 3.0);
const WHITE = new THREE.Color(1, 1, 1);
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _ndc = new THREE.Vector2();
const _color = new THREE.Color();

function loadBest() {
  try {
    return Number(localStorage.getItem(BEST_KEY)) || 0;
  } catch {
    return 0;
  }
}
function saveBest(score) {
  try {
    localStorage.setItem(BEST_KEY, String(score));
  } catch { /* private mode – ignore */ }
}

function makeBlaster() {
  const group = new THREE.Group(); // lookAt() turns +Z towards the target
  const inner = new THREE.Group(); // recoil happens here
  group.add(inner);
  const dark = new THREE.MeshStandardMaterial({ color: 0x3a3566, roughness: 0.4, metalness: 0.3, flatShading: true });
  const mid = new THREE.MeshStandardMaterial({ color: 0x6a64a8, roughness: 0.45, metalness: 0.3, flatShading: true });
  const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.14, 1.0, 1.3), fog: false });
  const add = (geo, mat, x, y, z) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    inner.add(m);
    return m;
  };
  add(new THREE.BoxGeometry(0.085, 0.11, 0.36), dark, 0, 0, 0);
  add(new THREE.BoxGeometry(0.035, 0.03, 0.3), mid, 0, 0.07, 0.02);
  add(new THREE.BoxGeometry(0.089, 0.008, 0.2), glow, 0, 0.012, 0.02);
  add(new THREE.CylinderGeometry(0.026, 0.032, 0.3, 10), mid, 0, 0.008, 0.31).rotation.x = Math.PI / 2;
  const coil = new THREE.TorusGeometry(0.04, 0.005, 6, 18);
  for (const z of [0.22, 0.3, 0.38]) add(coil, glow, 0, 0.008, z);
  add(new THREE.TorusGeometry(0.034, 0.011, 6, 18), dark, 0, 0.008, 0.46);
  add(new THREE.BoxGeometry(0.06, 0.17, 0.085), dark, 0, -0.12, -0.1).rotation.x = 0.35;

  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.008, 0.48);
  inner.add(muzzle);
  const flash = new THREE.Mesh(
    new THREE.SphereGeometry(0.075, 12, 8),
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.6, 3.2, 3.6), transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }),
  );
  muzzle.add(flash);
  const light = new THREE.PointLight(0x66eaff, 0, 40, 2);
  muzzle.add(light);
  return { group, inner, muzzle, flash, light };
}

export class Game {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param ui    object with HUD callbacks (see main.js)
   * @param audio AudioFX instance
   */
  constructor(canvas, ui, audio) {
    this.ui = ui;
    this.audio = audio;

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 1800);
    this.camera.position.copy(EYE);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);

    this.world = createWorld(this.scene);
    this.particles = new Particles(this.scene);
    this.tracers = new Tracers(this.scene);
    this.shockwaves = new Shockwaves(this.scene);

    this.gun = makeBlaster();
    this.gun.group.position.set(0.3, -0.25, -0.6);
    this.gun.group.scale.setScalar(0.72);
    this.camera.add(this.gun.group);

    const target = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(2, 2), 0.5, 0.4, 0.85);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.raycaster = new THREE.Raycaster();
    this.aim = { x: 0.5, y: 0.5, active: false, assist: 0.03 };
    this.look = { yaw: 0, pitch: 0 };
    this.shake = 0;
    this.kick = 0;
    this.flash = 0;
    this.cooldown = 0;
    this.time = 0;
    this.hover = null;
    this.maxPixelRatio = 1.75;
    this.slowFrames = 0;

    this.state = 'idle'; // idle | playing | over
    this.enemies = [];
    this.best = loadBest();
    this._resetRun();

    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  _resetRun() {
    this.score = 0;
    this.lives = MAX_LIVES;
    this.wave = 0;
    this.combo = 0;
    this.comboTimer = 0;
    this.stats = { shots: 0, hits: 0, kills: 0, bestCombo: 0 };
    this.queue = [];
    this.waveTotal = 1;
    this.waveCfg = waveConfig(1);
    this.waveState = 'break';
    this.waveTimer = 1.4;
    this.spawnTimer = 0;
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const pr = Math.min(window.devicePixelRatio || 1, this.maxPixelRatio);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.viewW = w;
    this.viewH = h;
    // world-size → pixel-size factor for point sprites
    const scale = (h * pr) / (2 * Math.tan(THREE.MathUtils.degToRad(FOV) / 2));
    this.particles.material.uniforms.uScale.value = scale;
    this.world.setPointScale(scale);
  }

  // ---- run control -------------------------------------------------------
  start() {
    this._clearEnemies();
    this.particles.clear();
    this._resetRun();
    this.state = 'playing';
    this.ui.setScore(0);
    this.ui.setLives(this.lives);
    this.ui.setCombo(0, 1, 0);
    this.ui.setBoss(null);
    this.ui.setDanger(0);
    this.ui.setWave(1, 0);
    this.audio.startMusic(1);
  }

  /** Back to the attract/menu scene. */
  toIdle() {
    this._clearEnemies();
    this.state = 'idle';
    this.ui.setBoss(null);
    this.ui.setDanger(0);
    this.audio.stopMusic();
  }

  _clearEnemies() {
    for (const e of this.enemies) this._dispose(e);
    this.enemies.length = 0;
    this.hover = null;
  }

  _dispose(e) {
    e.dead = true;
    this.scene.remove(e.group);
    e.body.dispose();
  }

  _beginWave(n) {
    this.wave = n;
    this.waveCfg = waveConfig(n);
    this.queue = buildWaveQueue(n);
    this.waveTotal = this.queue.length;
    this.waveState = 'spawning';
    this.spawnTimer = 1.6;
    this.ui.setWave(n, 0);
    this.ui.banner(`ДАВАЛГАА ${n}`, this.waveCfg.boss ? 'Титан ойртож байна!' : WAVE_HINTS[n] || 'Бэлэн үү?', this.waveCfg.boss ? 'boss' : '');
    this.audio.wave();
    this.audio.setIntensity(n);
    this.world.pulse(0.8);
  }

  _waveCleared() {
    const bonus = 250 * this.wave;
    this.score += bonus;
    this.ui.setScore(this.score);
    let sub = `Урамшуулал +${bonus}`;
    if (this.wave % 3 === 0 && this.lives < MAX_LIVES) {
      this.lives++;
      this.ui.setLives(this.lives, true);
      this.audio.life();
      sub += ' · Амь +1';
    }
    this.ui.banner('ДАВАЛГААГ ДАВЛАА', sub, 'clear');
    this.audio.waveClear();
    this.waveState = 'break';
    this.waveTimer = 3.4;
  }

  _gameOver() {
    this.state = 'over';
    const isBest = this.score > this.best;
    if (isBest) {
      this.best = this.score;
      saveBest(this.best);
    }
    const { shots, hits, kills, bestCombo } = this.stats;
    this.audio.stopMusic();
    this.audio.gameOver();
    this.ui.setDanger(0);
    this.ui.setBoss(null);
    this.ui.gameOver({
      score: this.score,
      best: this.best,
      isBest,
      wave: this.wave,
      kills,
      bestCombo,
      accuracy: shots ? Math.round((hits / shots) * 100) : 0,
    });
  }

  // ---- enemies -------------------------------------------------------------
  _spawn(type) {
    const def = ENEMY_TYPES[type];
    const cfg = this.waveCfg;
    const built = buildEnemy(type);
    const spreadMax = Math.min(19, 11 * this.camera.aspect);
    const hp = type === 'brute' ? cfg.bruteHp : type === 'titan' ? cfg.titanHp : def.hp;
    const e = {
      type, def, ...built,
      hp, maxHp: hp,
      radius: def.radius,
      speed: def.speed * cfg.speedMul * rand(0.92, 1.08),
      t: 0,
      tEnd: 1 - (def.radius * 0.6) / PATH,
      age: 0,
      phase: rand(0, Math.PI * 2),
      spread: rand(-1, 1) * spreadMax,
      endX: rand(-2.2, 2.2),
      startY: 5, endY: 1.6, lift: 0, minY: def.radius + 0.2,
      pos: new THREE.Vector3(),
      flash: 0,
      punch: 0,
      dead: false,
    };
    switch (type) {
      case 'drone': e.startY = rand(3, 9); e.lift = rand(-1, 4.5); break;
      case 'darter': e.startY = 2.5; e.endY = 1.4; e.lift = rand(0, 1.5); break;
      case 'weaver': e.startY = rand(7, 11); e.endY = 1.9; e.lift = rand(3, 7); break;
      case 'brute': e.startY = e.endY = e.minY = 2.1 * def.scale; break;
      case 'titan': e.startY = 8; e.endY = 4; e.lift = 2; e.spread *= 0.35; break;
    }
    this._place(e);
    e.group.scale.setScalar(0.01);
    this.scene.add(e.group);
    this.enemies.push(e);

    if (type === 'titan') {
      this.ui.setBoss(1);
      this.ui.banner('ТИТАН ИРЛЭЭ', 'Олон удаа буудаж устга!', 'boss');
      this.audio.boss();
      this.world.pulse(1.4);
      this.shake = Math.max(this.shake, 0.5);
    }
  }

  _place(e) {
    const t = Math.min(e.t, 1);
    const shape = Math.sin(Math.PI * Math.pow(t, 0.75)); // fan out from the portal, converge on the player
    const calm = 1 - t;
    const ramp = Math.min(1, t * 6);
    let x = e.endX * t + e.spread * shape;
    let y = e.startY + (e.endY - e.startY) * smooth(t) + e.lift * shape;
    if (e.type === 'darter') {
      x += Math.sin(e.age * 3.4 + e.phase) * 3.2 * Math.sqrt(calm) * ramp;
    } else if (e.type === 'weaver') {
      x += Math.sin(e.age * 1.7 + e.phase) * 4.5 * calm * ramp;
      y += Math.cos(e.age * 2.4 + e.phase) * 1.7 * calm;
    } else if (e.type === 'drone') {
      y += Math.sin(e.age * 2.2 + e.phase) * 0.35;
    }
    e.pos.set(x, Math.max(y, e.minY), Z_START + PATH * t);
    e.group.position.copy(e.pos);
  }

  _updateEnemies(dt, moving) {
    const cam = this.camera.position;
    let danger = 0;
    for (const e of this.enemies) {
      if (e.dead) continue;
      e.age += dt;
      if (moving) e.t += (e.speed * dt) / PATH;
      this._place(e);

      if (e.type === 'brute') e.group.lookAt(cam.x, e.pos.y, cam.z);
      else e.group.lookAt(cam);
      e.animate(e.age, e);

      e.flash *= Math.exp(-dt * 9);
      e.punch *= Math.exp(-dt * 12);
      e.body.emissiveIntensity = BASE_GLOW + e.flash * 2.6;
      const grow = e.age < 0.5 ? easeOutBack(e.age / 0.5) : 1;
      e.group.scale.setScalar(Math.max(0.01, e.def.scale * grow * (1 + e.punch * 0.2)));

      if (moving) {
        danger = Math.max(danger, THREE.MathUtils.smoothstep(e.t, 0.72, 1));
        if (e.t >= e.tEnd) this._breach(e);
      }
    }
    if (this.enemies.some((e) => e.dead)) this.enemies = this.enemies.filter((e) => !e.dead);
    if (moving) this.ui.setDanger(danger);
  }

  /** Enemy reached the player. */
  _breach(e) {
    if (this.state !== 'playing') return;
    const color = _color.set(e.def.color);
    this.particles.burst(e.pos, color, 30, 12, { size: 0.3, life: 0.5 });
    this.shockwaves.spawn(e.pos, color, 5);
    if (e.type === 'titan') this.ui.setBoss(null);
    this._dispose(e);

    this.lives = Math.max(0, this.lives - e.def.damage);
    this.combo = 0;
    this.comboTimer = 0;
    this.shake = 1;
    this.ui.setCombo(0, 1, 0);
    this.ui.setLives(this.lives);
    this.ui.damage();
    this.audio.hurt();
    if (this.lives <= 0) this._gameOver();
  }

  _damage(e, point) {
    const color = _color.set(e.def.color);
    this.stats.hits++;
    e.hp--;
    e.flash = 1;
    e.punch = 1;
    this.particles.burst(point, color, 12, 9, { size: 0.26, life: 0.35, gravity: 3 });
    this.particles.burst(point, WHITE, 5, 5, { size: 0.3, life: 0.18, gravity: 0 });
    if (e.hp <= 0) {
      this._kill(e);
      return;
    }
    this.audio.hit();
    e.bar?.set(e.hp / e.maxHp);
    if (e.type === 'titan') this.ui.setBoss(e.hp / e.maxHp);
    else e.t = Math.max(0, e.t - 0.012); // small knock-back
  }

  _kill(e) {
    const def = e.def;
    const color = _color.set(def.color);
    const prevMult = comboMultiplier(this.combo);
    this.combo++;
    this.comboTimer = COMBO_WINDOW;
    this.stats.bestCombo = Math.max(this.stats.bestCombo, this.combo);
    this.stats.kills++;
    const mult = comboMultiplier(this.combo);
    if (mult > prevMult) this.audio.combo(mult);

    const far = e.t < 0.4;
    const points = Math.round(def.score * mult * (far ? 1.5 : 1));
    this.score += points;
    this.ui.setScore(this.score);
    this.ui.setCombo(this.combo, mult, 1);
    const sp = this._toScreen(e.pos);
    this.ui.popup(sp.x, sp.y, `+${points}`, far ? 'Холын буудлага ×1.5' : '', e.type === 'titan' ? 'big' : far ? 'far' : '');

    const s = def.size;
    this.particles.burst(e.pos, color, 36 + s * 150, 9 + s * 16, { size: 0.42 + s * 0.6, life: 0.75 + s * 0.9 });
    this.particles.burst(e.pos, WHITE, 10 + s * 20, 4 + s * 6, { size: 0.6 + s * 0.8, life: 0.25, gravity: 0 });
    this.shockwaves.spawn(e.pos, color, 3.5 + s * 16, 0.4 + s * 0.5);
    this.audio.explode(s);
    this.shake = Math.max(this.shake, s * 0.7);
    if (e.type === 'titan') {
      this.ui.setBoss(null);
      this.world.pulse(1.5);
    }
    this._dispose(e);
  }

  // ---- aiming & shooting ----------------------------------------------------
  /** x, y in 0..1 screen space (origin top-left). `assist` = aim tolerance in radians. */
  setAim(x, y, active, assist = 0.03) {
    this.aim.x = x;
    this.aim.y = y;
    this.aim.active = active;
    this.aim.assist = assist;
  }

  _ray(nx, ny) {
    _ndc.set(nx * 2 - 1, 1 - ny * 2);
    this.raycaster.setFromCamera(_ndc, this.camera);
    return this.raycaster.ray;
  }

  _findTarget(ray, assist) {
    let best = null;
    let bestScore = Infinity;
    for (const e of this.enemies) {
      if (e.dead || e.age < 0.12) continue;
      _v.subVectors(e.pos, ray.origin);
      const along = _v.dot(ray.direction);
      if (along <= 0) continue;
      const perp = Math.sqrt(Math.max(0, _v.lengthSq() - along * along));
      const tolerance = Math.max(e.radius * 1.15, along * assist);
      if (perp > tolerance) continue;
      // Direct hits win (nearest first); otherwise the smallest relative miss.
      const score = perp <= e.radius ? along * 1e-4 : 1 + perp / tolerance;
      if (score < bestScore) {
        bestScore = score;
        best = e;
      }
    }
    return best;
  }

  /** Fire one shot at screen position (0..1). Returns false while on cooldown. */
  shoot(nx, ny, assist = this.aim.assist) {
    if (this.cooldown > 0 || this.state === 'over') return false;
    this.cooldown = FIRE_COOLDOWN;
    const ray = this._ray(nx, ny);
    const target = this._findTarget(ray, assist);

    const end = _v2;
    let groundHit = false;
    if (target) {
      end.copy(target.pos).addScaledVector(ray.direction, -target.radius * 0.6);
    } else {
      let dist = 150;
      if (ray.direction.y < -0.01) {
        const d = -ray.origin.y / ray.direction.y;
        if (d < dist) {
          dist = d;
          groundHit = true;
        }
      }
      end.copy(ray.origin).addScaledVector(ray.direction, dist);
    }

    this.gun.muzzle.getWorldPosition(_v);
    this.tracers.fire(_v, end, SHOT_COLOR);
    this.kick = 1;
    this.flash = 1;
    this.audio.shoot();

    if (this.state === 'playing') this.stats.shots++;
    if (target) this._damage(target, end);
    else if (groundHit) this.particles.burst(end, SHOT_COLOR, 8, 5, { size: 0.2, life: 0.3, bright: 0.6 });
    return true;
  }

  _toScreen(p) {
    _v.copy(p).project(this.camera);
    return { x: (_v.x * 0.5 + 0.5) * this.viewW, y: (0.5 - _v.y * 0.5) * this.viewH };
  }

  // ---- frame ------------------------------------------------------------------
  /** Drop the render resolution a notch if the machine can't hold ~40 fps. */
  _adaptQuality(dt) {
    this.slowFrames = dt > 1 / 40 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 1);
    if (this.slowFrames > 80 && this.maxPixelRatio > 1) {
      this.maxPixelRatio = Math.max(1, this.maxPixelRatio - 0.25);
      this.slowFrames = 0;
      this.resize();
    }
  }

  update(dt) {
    this.time += dt;
    this._adaptQuality(dt);
    this.cooldown = Math.max(0, this.cooldown - dt);

    if (this.state === 'playing') {
      this._updateWave(dt);
      this._updateEnemies(dt, true);
      if (this.combo > 0) {
        this.comboTimer -= dt;
        if (this.comboTimer <= 0) this.combo = 0;
        this.ui.setCombo(this.combo, comboMultiplier(this.combo), Math.max(0, this.comboTimer / COMBO_WINDOW));
      }
    } else {
      this._updateEnemies(dt, false);
    }

    this._updateCamera(dt);
    this._updateGun(dt);
    this.world.update(dt, this.time);
    this.particles.update(dt);
    this.tracers.update(dt);
    this.shockwaves.update(dt, this.camera);
  }

  _updateWave(dt) {
    if (this.waveState === 'break') {
      this.waveTimer -= dt;
      if (this.waveTimer <= 0) this._beginWave(this.wave + 1);
      return;
    }
    if (this.waveState === 'spawning') {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0 && this.queue.length) {
        this._spawn(this.queue.shift());
        if (this.queue.length && this.queue[0] !== 'titan' && Math.random() < this.waveCfg.pairChance) {
          this._spawn(this.queue.shift());
        }
        this.spawnTimer = this.waveCfg.interval * rand(0.7, 1.3);
      }
      if (!this.queue.length) this.waveState = 'clearing';
    }
    const alive = this.enemies.length;
    this.ui.setWave(this.wave, 1 - (this.queue.length + alive) / this.waveTotal);
    if (this.waveState === 'clearing' && alive === 0 && this.state === 'playing') this._waveCleared();
  }

  _updateCamera(dt) {
    const k = 1 - Math.exp(-dt * 3.5);
    const ax = this.aim.active ? this.aim.x - 0.5 : 0;
    const ay = this.aim.active ? this.aim.y - 0.5 : 0;
    this.look.yaw += (-ax * 0.075 - this.look.yaw) * k;
    this.look.pitch += (-ay * 0.045 - this.look.pitch) * k;
    this.shake *= Math.exp(-dt * 4.5);
    const s = this.shake * this.shake;
    const cam = this.camera;
    cam.position.set(
      EYE.x + rand(-1, 1) * s * 0.18,
      EYE.y + Math.sin(this.time * 0.9) * 0.025 + rand(-1, 1) * s * 0.18,
      EYE.z,
    );
    cam.rotation.set(
      BASE_PITCH + this.look.pitch + rand(-1, 1) * s * 0.02,
      this.look.yaw + rand(-1, 1) * s * 0.02,
      rand(-1, 1) * s * 0.03,
    );
    cam.updateMatrixWorld(true);
  }

  _updateGun(dt) {
    const ray = this._ray(this.aim.x, this.aim.y);
    this.hover = this.aim.active && this.state === 'playing' ? this._findTarget(ray, this.aim.assist) : null;
    this.ui.setLock(!!this.hover);

    if (this.hover) _v.copy(this.hover.pos);
    else _v.copy(ray.origin).addScaledVector(ray.direction, 45);
    this.gun.group.lookAt(_v);

    this.kick *= Math.exp(-dt * 13);
    this.flash *= Math.exp(-dt * 26);
    this.gun.inner.position.z = -this.kick * 0.085;
    this.gun.inner.rotation.x = -this.kick * 0.2;
    this.gun.flash.material.opacity = this.flash;
    this.gun.flash.scale.setScalar(0.6 + this.flash * 1.6);
    this.gun.light.intensity = this.flash * 60;
  }

  render() {
    this.composer.render();
  }
}

const WAVE_HINTS = {
  1: 'Дайснууд хаалгаар орж ирлээ',
  2: 'Шинэ дайсан: хурдан Сум',
  3: 'Шинэ дайсан: хуягт Бух — 3 удаа буудна',
  4: 'Шинэ дайсан: нисдэг Эрвээхэй',
};

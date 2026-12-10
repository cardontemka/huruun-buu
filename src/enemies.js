// Enemy definitions, meshes (built from primitives) and wave composition.
import * as THREE from 'three';

export const ENEMY_TYPES = {
  // radius = hit sphere in world units (after `scale`); size = 0..1 explosion magnitude
  drone:  { hp: 1,  speed: 5.4, radius: 1.4,  scale: 1.35, score: 100,  damage: 1, size: 0.25, color: 0xff5a36 },
  darter: { hp: 1,  speed: 9.0, radius: 1.15, scale: 1.35, score: 150,  damage: 1, size: 0.15, color: 0xc8ff2e },
  weaver: { hp: 1,  speed: 6.2, radius: 1.35, scale: 1.35, score: 200,  damage: 1, size: 0.25, color: 0xff3df0 },
  brute:  { hp: 3,  speed: 3.3, radius: 2.4,  scale: 1.2,  score: 300,  damage: 1, size: 0.55, color: 0xffa01f },
  titan:  { hp: 10, speed: 2.1, radius: 3.8,  scale: 1.1,  score: 1500, damage: 3, size: 1.0,  color: 0xb04dff },
};

/** Faint constant self-glow so enemies never disappear into the dark. */
export const BASE_GLOW = 0.07;

const geo = {};
const glowMats = {};
function G(key, make) {
  return geo[key] || (geo[key] = make());
}
function glow(type, boost = 2.6) {
  const key = `${type}:${boost}`;
  if (!glowMats[key]) {
    const c = new THREE.Color(ENEMY_TYPES[type].color).multiplyScalar(boost);
    glowMats[key] = new THREE.MeshBasicMaterial({ color: c });
  }
  return glowMats[key];
}
function bodyMaterial(type, color) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.55,
    metalness: 0.1,
    flatShading: true,
    emissive: new THREE.Color(ENEMY_TYPES[type].color),
    emissiveIntensity: BASE_GLOW,
  });
}
function mesh(geometry, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  return m;
}

// Each builder returns { group, body (flash material), animate(t, enemy) }.
// Local +Z is the "face": the game turns it towards the player.
const builders = {
  drone() {
    const group = new THREE.Group();
    const body = bodyMaterial('drone', 0x857aa8);
    group.add(mesh(G('drone.body', () => new THREE.IcosahedronGeometry(0.85, 1)), body));
    group.add(mesh(G('drone.eye', () => new THREE.SphereGeometry(0.34, 16, 12)), glow('drone', 3), 0, 0, 0.66));
    const ring = mesh(G('drone.ring', () => new THREE.TorusGeometry(1.22, 0.065, 8, 40)), glow('drone', 1.8));
    group.add(ring);
    const finGeo = G('drone.fin', () => new THREE.BoxGeometry(0.12, 0.6, 0.12));
    group.add(mesh(finGeo, body, 0.45, 0.95, 0), mesh(finGeo, body, -0.45, 0.95, 0));
    return {
      group, body,
      animate(t, e) {
        ring.rotation.x = Math.PI / 2 + Math.sin(t * 2 + e.phase) * 0.5;
        ring.rotation.y = t * 2.4 + e.phase;
      },
    };
  },

  darter() {
    const group = new THREE.Group();
    const spin = new THREE.Group();
    const body = bodyMaterial('darter', 0x7c9478);
    const cone = mesh(G('darter.cone', () => new THREE.ConeGeometry(0.5, 2.0, 5)), body);
    cone.rotation.x = Math.PI / 2;
    const finGeo = G('darter.fin', () => new THREE.BoxGeometry(2.1, 0.07, 0.55));
    const f1 = mesh(finGeo, glow('darter', 1.7), 0, 0, -0.7);
    const f2 = mesh(finGeo, glow('darter', 1.7), 0, 0, -0.7);
    f2.rotation.z = Math.PI / 2;
    spin.add(cone, f1, f2, mesh(G('darter.tip', () => new THREE.SphereGeometry(0.2, 10, 8)), glow('darter', 3.2), 0, 0, 0.95));
    group.add(spin);
    return {
      group, body,
      animate(t, e) {
        spin.rotation.z = t * 7 + e.phase;
      },
    };
  },

  weaver() {
    const group = new THREE.Group();
    const body = bodyMaterial('weaver', 0x9068b0);
    const core = mesh(G('weaver.core', () => new THREE.OctahedronGeometry(0.85, 0)), body);
    group.add(core, mesh(G('weaver.eye', () => new THREE.SphereGeometry(0.26, 12, 10)), glow('weaver', 3), 0, 0, 0.6));
    const wingGeo = G('weaver.wing', () => {
      const shape = new THREE.Shape();
      shape.moveTo(0, 0.25);
      shape.lineTo(2.0, 0.95);
      shape.lineTo(1.55, -0.15);
      shape.lineTo(0, -0.3);
      return new THREE.ShapeGeometry(shape);
    });
    const wingMat = glow('weaver', 0.9);
    wingMat.side = THREE.DoubleSide;
    const left = mesh(wingGeo, wingMat, 0.4, 0, 0);
    const right = mesh(wingGeo, wingMat, -0.4, 0, 0);
    right.scale.x = -1;
    group.add(left, right);
    return {
      group, body,
      animate(t, e) {
        const flap = Math.sin(t * 10 + e.phase) * 0.75;
        left.rotation.y = flap;
        right.rotation.y = -flap;
        core.rotation.y = t * 1.5;
      },
    };
  },

  brute() {
    const group = new THREE.Group();
    const body = bodyMaterial('brute', 0x6b5a58);
    const box = (key, w, h, d) => G(key, () => new THREE.BoxGeometry(w, h, d));
    group.add(mesh(G('brute.torso', () => new THREE.CylinderGeometry(1.5, 1.05, 2.3, 6)), body, 0, 0.25, 0));
    group.add(mesh(box('brute.head', 1.15, 0.75, 1.05), body, 0, 1.75, 0.15));
    group.add(mesh(box('brute.visor', 0.95, 0.2, 0.12), glow('brute', 2.6), 0, 1.78, 0.68));
    group.add(mesh(G('brute.core', () => new THREE.CircleGeometry(0.5, 6)), glow('brute', 2), 0, 0.45, 1.22));
    const shoulder = G('brute.shoulder', () => new THREE.IcosahedronGeometry(0.82, 0));
    group.add(mesh(shoulder, body, 1.75, 1.05, 0), mesh(shoulder, body, -1.75, 1.05, 0));
    const fist = box('brute.fist', 0.6, 1.1, 0.7);
    group.add(mesh(fist, body, 1.95, -0.15, 0.1), mesh(fist, body, -1.95, -0.15, 0.1));
    const legGeo = G('brute.leg', () => new THREE.CylinderGeometry(0.42, 0.55, 1.2, 5));
    const legL = mesh(legGeo, body, 0.65, -1.5, 0);
    const legR = mesh(legGeo, body, -0.65, -1.5, 0);
    group.add(legL, legR);
    return {
      group, body,
      animate(t, e) {
        const s = Math.sin(t * 5 + e.phase);
        legL.position.y = -1.5 + Math.max(0, s) * 0.3;
        legR.position.y = -1.5 + Math.max(0, -s) * 0.3;
        group.rotation.z += s * 0.035;
      },
    };
  },

  titan() {
    const group = new THREE.Group();
    const body = bodyMaterial('titan', 0x7358b4);
    group.add(mesh(G('titan.core', () => new THREE.DodecahedronGeometry(3.0, 0)), body));
    group.add(mesh(G('titan.eye', () => new THREE.SphereGeometry(1.05, 20, 14)), glow('titan', 3.2), 0, 0, 2.35));
    const small = G('titan.eye2', () => new THREE.SphereGeometry(0.34, 10, 8));
    for (const [x, y] of [[1.5, 1.2], [-1.5, 1.2], [1.6, -1.1], [-1.6, -1.1]]) {
      group.add(mesh(small, glow('titan', 2.4), x, y, 2.2));
    }
    const r1 = mesh(G('titan.r1', () => new THREE.TorusGeometry(4.3, 0.13, 8, 64)), glow('titan', 1.9));
    const r2 = mesh(G('titan.r2', () => new THREE.TorusGeometry(5.0, 0.09, 8, 64)), glow('titan', 1.4));
    group.add(r1, r2);
    const spike = G('titan.spike', () => new THREE.ConeGeometry(0.55, 2.2, 5));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const s = mesh(spike, body, Math.cos(a) * 3.1, Math.sin(a) * 3.1, 0);
      s.rotation.z = a - Math.PI / 2;
      group.add(s);
    }
    return {
      group, body,
      animate(t) {
        r1.rotation.set(Math.PI / 2 + Math.sin(t * 0.7) * 0.6, t * 0.9, 0);
        r2.rotation.set(t * 0.6, Math.PI / 2 + Math.cos(t * 0.5) * 0.5, 0);
      },
    };
  },
};

const barBg = new THREE.SpriteMaterial({ color: 0x0a0616, fog: false, depthTest: false, transparent: true, opacity: 0.8 });
const barFg = {};

/** Small billboard health bar for multi-hit enemies. */
function makeHealthBar(type, width) {
  if (!barFg[type]) {
    barFg[type] = new THREE.SpriteMaterial({
      color: new THREE.Color(ENEMY_TYPES[type].color), fog: false, depthTest: false,
    });
  }
  const group = new THREE.Group();
  const bg = new THREE.Sprite(barBg);
  bg.scale.set(width + 0.12, 0.26, 1);
  const fg = new THREE.Sprite(barFg[type]);
  fg.center.set(0, 0.5);
  fg.position.x = -width / 2;
  fg.scale.set(width, 0.14, 1);
  bg.renderOrder = 20;
  fg.renderOrder = 21;
  group.add(bg, fg);
  return { group, set: (frac) => fg.scale.set(Math.max(0.001, width * frac), 0.14, 1) };
}

export function buildEnemy(type) {
  const def = ENEMY_TYPES[type];
  const built = builders[type]();
  let bar = null;
  if (def.hp > 1) {
    bar = makeHealthBar(type, type === 'titan' ? 5 : 2.4);
    bar.group.position.y = type === 'titan' ? 4.6 : 2.85;
    built.group.add(bar.group);
  }
  return { ...built, bar };
}

// ---- Difficulty curve ---------------------------------------------------

/** Everything that scales with the wave number lives here. */
export function waveConfig(n) {
  return {
    count: Math.min(7 + n * 2 + Math.floor(n / 2), 48),
    interval: Math.max(0.5, 2.3 * Math.pow(0.9, n - 1)),
    speedMul: Math.min(1 + 0.06 * (n - 1), 2.3),
    pairChance: n >= 6 ? Math.min(0.1 + (n - 6) * 0.04, 0.4) : 0,
    bruteHp: n >= 9 ? 4 : 3,
    titanHp: 10 + 5 * Math.max(0, Math.floor(n / 5) - 1),
    boss: n % 5 === 0,
  };
}

export function buildWaveQueue(n) {
  const cfg = waveConfig(n);
  const weights = {
    drone: 10,
    darter: n >= 2 ? 3 + n * 0.7 : 0,
    brute: n >= 3 ? 2 + n * 0.4 : 0,
    weaver: n >= 4 ? 2.5 + n * 0.6 : 0,
  };
  const total = Object.values(weights).reduce((a, b) => a + b, 0);
  const queue = [];
  for (let i = 0; i < cfg.count; i++) {
    let r = Math.random() * total;
    for (const [type, w] of Object.entries(weights)) {
      if ((r -= w) < 0) {
        queue.push(type);
        break;
      }
    }
  }
  // Introduce each new enemy type right at the start of the wave that unlocks it.
  if (n === 2) queue[1] = 'darter';
  if (n === 3) queue[1] = 'brute';
  if (n === 4) queue[1] = 'weaver';
  if (cfg.boss) queue.splice(Math.floor(queue.length / 2), 0, 'titan');
  return queue;
}

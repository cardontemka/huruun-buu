// Pooled visual effects: additive particles, shot tracers, shockwave rings.
import * as THREE from 'three';

const rand = (a, b) => a + Math.random() * (b - a);
const _v = new THREE.Vector3();

export class Particles {
  constructor(scene, max = 3500) {
    this.max = max;
    this.cursor = 0;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.base = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.baseSize = new Float32Array(max);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max).fill(1);
    this.gravity = new Float32Array(max);
    this.drag = new Float32Array(max);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.material = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 1 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        uniform float uScale;
        attribute float size;
        attribute vec3 color;
        varying vec3 vColor;
        void main() {
          vColor = color;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = min(size * uScale / max(-mv.z, 0.1), uScale * 0.09);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.05, d);
          gl_FragColor = vec4(vColor * a, 1.0);
        }`,
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    scene.add(this.points);
  }

  emit(x, y, z, vx, vy, vz, color, size, life, gravity = 0, drag = 1.5) {
    const i = this.cursor;
    this.cursor = (i + 1) % this.max;
    const k = i * 3;
    this.pos[k] = x; this.pos[k + 1] = y; this.pos[k + 2] = z;
    this.vel[k] = vx; this.vel[k + 1] = vy; this.vel[k + 2] = vz;
    this.base[k] = color.r; this.base[k + 1] = color.g; this.base[k + 2] = color.b;
    this.baseSize[i] = size;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.gravity[i] = gravity;
    this.drag[i] = drag;
  }

  /** Spherical burst. */
  burst(p, color, count, speed, { size = 0.35, life = 0.7, gravity = 6, drag = 1.8, bright = 2.2 } = {}) {
    const c = _c.copy(color).multiplyScalar(bright);
    for (let i = 0; i < count; i++) {
      _v.set(rand(-1, 1), rand(-1, 1), rand(-1, 1));
      if (_v.lengthSq() < 1e-4) _v.set(0, 1, 0);
      _v.normalize().multiplyScalar(speed * rand(0.25, 1));
      this.emit(p.x, p.y, p.z, _v.x, _v.y, _v.z, c, size * rand(0.5, 1.3), life * rand(0.5, 1.2), gravity, drag);
    }
  }

  update(dt) {
    const { pos, vel, base, col, size, baseSize, life, maxLife, gravity, drag } = this;
    for (let i = 0; i < this.max; i++) {
      if (life[i] <= 0) continue;
      life[i] -= dt;
      const k = i * 3;
      if (life[i] <= 0) {
        size[i] = 0;
        col[k] = col[k + 1] = col[k + 2] = 0;
        continue;
      }
      const damp = Math.exp(-drag[i] * dt);
      vel[k] *= damp;
      vel[k + 1] = vel[k + 1] * damp - gravity[i] * dt;
      vel[k + 2] *= damp;
      pos[k] += vel[k] * dt;
      pos[k + 1] += vel[k + 1] * dt;
      pos[k + 2] += vel[k + 2] * dt;
      if (pos[k + 1] < 0.05 && gravity[i] > 0) {
        pos[k + 1] = 0.05;
        vel[k + 1] *= -0.35;
      }
      const f = life[i] / maxLife[i];
      const fade = f * f;
      col[k] = base[k] * fade;
      col[k + 1] = base[k + 1] * fade;
      col[k + 2] = base[k + 2] * fade;
      size[i] = baseSize[i] * (0.4 + 0.6 * f);
    }
    const attrs = this.points.geometry.attributes;
    attrs.position.needsUpdate = true;
    attrs.color.needsUpdate = true;
    attrs.size.needsUpdate = true;
  }

  clear() {
    this.life.fill(0);
    this.size.fill(0);
    this.col.fill(0);
    this.points.geometry.attributes.size.needsUpdate = true;
    this.points.geometry.attributes.color.needsUpdate = true;
  }
}
const _c = new THREE.Color();

export class Tracers {
  constructor(scene, count = 10) {
    const geo = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
    geo.rotateX(Math.PI / 2); // length along Z
    this.pool = [];
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity: 0, depthWrite: false,
        blending: THREE.AdditiveBlending, fog: false,
      });
      const m = new THREE.Mesh(geo, mat);
      m.visible = false;
      m.frustumCulled = false;
      m.renderOrder = 6;
      scene.add(m);
      this.pool.push({ mesh: m, life: 0, maxLife: 1, width: 1 });
    }
    this.next = 0;
  }

  fire(from, to, color, width = 0.07, life = 0.11) {
    const t = this.pool[this.next];
    this.next = (this.next + 1) % this.pool.length;
    const len = from.distanceTo(to);
    t.mesh.position.copy(from).lerp(to, 0.5);
    t.mesh.lookAt(to);
    t.mesh.scale.set(width, width, len);
    t.mesh.material.color.copy(color);
    t.mesh.material.opacity = 1;
    t.mesh.visible = true;
    t.life = t.maxLife = life;
    t.width = width;
  }

  update(dt) {
    for (const t of this.pool) {
      if (t.life <= 0) continue;
      t.life -= dt;
      if (t.life <= 0) {
        t.mesh.visible = false;
        continue;
      }
      const f = t.life / t.maxLife;
      t.mesh.material.opacity = f;
      t.mesh.scale.x = t.mesh.scale.y = t.width * (0.3 + 0.7 * f);
    }
  }
}

export class Shockwaves {
  constructor(scene, count = 14) {
    const geo = new THREE.RingGeometry(0.82, 1, 48);
    this.pool = [];
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity: 0, depthWrite: false,
        blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
      });
      const m = new THREE.Mesh(geo, mat);
      m.visible = false;
      m.renderOrder = 6;
      scene.add(m);
      this.pool.push({ mesh: m, life: 0, maxLife: 1, size: 1 });
    }
    this.next = 0;
  }

  spawn(p, color, size = 4, life = 0.45) {
    const s = this.pool[this.next];
    this.next = (this.next + 1) % this.pool.length;
    s.mesh.position.copy(p);
    s.mesh.material.color.copy(color);
    s.mesh.visible = true;
    s.life = s.maxLife = life;
    s.size = size;
    s.mesh.scale.setScalar(0.01);
  }

  update(dt, camera) {
    for (const s of this.pool) {
      if (s.life <= 0) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.mesh.visible = false;
        continue;
      }
      const f = 1 - s.life / s.maxLife;
      const ease = 1 - Math.pow(1 - f, 3);
      s.mesh.scale.setScalar(Math.max(0.01, s.size * ease));
      s.mesh.material.opacity = (1 - f) * 0.9;
      s.mesh.quaternion.copy(camera.quaternion);
    }
  }
}

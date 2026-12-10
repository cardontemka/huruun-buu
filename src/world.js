// Static scenery: sky, planet, mountains, neon grid floor, pylons and the enemy portal.
import * as THREE from 'three';

export const FOG_COLOR = new THREE.Color(0x1c0a2e);
export const FOG_DENSITY = 0.0125;
export const PORTAL_POS = new THREE.Vector3(0, 6.5, -70);

const rand = (a, b) => a + Math.random() * (b - a);

function makeSky() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 top = vec3(0.006, 0.005, 0.03);
        vec3 mid = vec3(0.07, 0.022, 0.16);
        vec3 col = mix(mid, top, smoothstep(0.0, 0.5, h));
        // warm glow on the horizon, strongest behind the portal (-Z)
        float az = max(dot(normalize(d.xz + vec2(0.0, -1e-4)), vec2(0.0, -1.0)), 0.0);
        float glow = exp(-h * 8.0) * (0.22 + 0.78 * pow(az, 2.5));
        col += vec3(1.0, 0.2, 0.45) * glow * 0.5;
        col += vec3(1.0, 0.5, 0.3) * exp(-h * 30.0) * pow(az, 6.0) * 0.3;
        if (d.y < 0.0) col = mix(col, vec3(0.03, 0.008, 0.05), smoothstep(0.0, -0.06, d.y));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(700, 32, 20), mat);
  mesh.renderOrder = -10;
  return mesh;
}

function makeStars() {
  const n = 1400;
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    v.set(rand(-1, 1), rand(0.06, 1), rand(-1, 1)).normalize().multiplyScalar(650);
    pos.set([v.x, v.y, v.z], i * 3);
    const b = rand(0.35, 1.3);
    col.set([b, b * rand(0.8, 1), b * rand(0.9, 1.2)], i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mat = new THREE.PointsMaterial({
    size: 2.2, sizeAttenuation: false, vertexColors: true, fog: false, depthWrite: false,
  });
  const pts = new THREE.Points(geo, mat);
  pts.renderOrder = -9;
  return pts;
}

function makePlanet() {
  const group = new THREE.Group();
  const mat = new THREE.ShaderMaterial({
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vP;
      void main() {
        vN = normalize(mat3(modelMatrix) * normal);
        vP = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vP;
      void main() {
        vec3 n = normalize(vN);
        vec3 L = normalize(vec3(0.75, -0.15, 0.6));
        float lit = smoothstep(-0.15, 0.7, dot(n, L));
        float bands = sin(vP.y * 0.22 + sin(vP.x * 0.05) * 1.5) * 0.5 + 0.5;
        vec3 base = mix(vec3(0.5, 0.14, 0.5), vec3(1.15, 0.5, 0.55), bands);
        vec3 col = base * (0.025 + lit * 0.42);
        float rim = pow(1.0 - max(dot(n, vec3(0.0, 0.0, 1.0)), 0.0), 3.0);
        col += vec3(0.9, 0.3, 0.7) * rim * lit * 0.25;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  group.add(new THREE.Mesh(new THREE.SphereGeometry(70, 48, 32), mat));

  const ring = new THREE.Mesh(
    new THREE.RingGeometry(92, 135, 96),
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.75, 0.3, 0.55), transparent: true, opacity: 0.2,
      side: THREE.DoubleSide, fog: false, depthWrite: false,
    }),
  );
  ring.rotation.set(Math.PI / 2 - 0.32, 0.22, 0);
  group.add(ring);
  group.position.set(-210, 165, -520);
  group.rotation.z = -0.3;
  return group;
}

function makeMountains(radius, base, amp, color, seed) {
  const seg = 220;
  const pos = [];
  const idx = [];
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const phases = [rnd() * 6, rnd() * 6, rnd() * 6];
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    const ridge = Math.abs(Math.sin(a * 7 + phases[0])) * 0.55
      + Math.abs(Math.sin(a * 17 + phases[1])) * 0.3
      + Math.abs(Math.sin(a * 41 + phases[2])) * 0.15;
    const h = base + amp * ridge * (0.7 + rnd() * 0.5);
    const x = Math.sin(a) * radius, z = Math.cos(a) * radius;
    pos.push(x, -4, z, x, h, z);
    if (i < seg) {
      const k = i * 2;
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, fog: false, side: THREE.DoubleSide }));
}

function makeGround() {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uFogColor: { value: FOG_COLOR.clone() },
      uFogDensity: { value: FOG_DENSITY },
      uPulse: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform float uPulse;
      varying vec3 vWorld;

      float gridLine(vec2 p, float cell, float width) {
        vec2 c = p / cell;
        vec2 g = abs(fract(c - 0.5) - 0.5) / fwidth(c);
        return 1.0 - min(min(g.x, g.y) / width, 1.0);
      }

      void main() {
        float d = length(vWorld - cameraPosition);
        float fine = gridLine(vWorld.xz, 4.0, 1.1) * exp(-d * 0.03);
        float coarse = gridLine(vWorld.xz, 20.0, 1.6) * exp(-d * 0.011);
        // energy pulses running from the portal towards the player
        float run = pow(sin(vWorld.z * 0.09 - uTime * 2.4) * 0.5 + 0.5, 6.0);
        // approach lane down the middle
        float lane = exp(-abs(vWorld.x) * 0.09);
        vec3 base = vec3(0.007, 0.004, 0.018) + vec3(0.014, 0.003, 0.024) * lane;
        vec3 cyan = vec3(0.12, 0.85, 1.0);
        vec3 pink = vec3(1.0, 0.2, 0.75);
        vec3 lineCol = mix(cyan, pink, clamp(run * 0.7 + uPulse, 0.0, 1.0));
        vec3 col = base + lineCol * (fine * 0.3 + coarse * 0.8) * (0.45 + 0.9 * run + uPulse);
        float fog = 1.0 - exp(-pow(d * uFogDensity, 2.0));
        gl_FragColor = vec4(mix(col, uFogColor, fog), 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400), mat);
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

function makePylons() {
  const group = new THREE.Group();
  const spots = [];
  for (let z = -6; z >= -86; z -= 10) {
    for (const side of [-1, 1]) {
      spots.push({ x: side * (27 + rand(-1.5, 1.5)), z: z + rand(-1.5, 1.5), h: rand(7, 15) });
    }
  }
  const dummy = new THREE.Object3D();
  const body = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: 0x181130, roughness: 0.6, metalness: 0.2, flatShading: true }),
    spots.length,
  );
  const cap = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.12, 0.9, 1.15) }),
    spots.length * 2,
  );
  spots.forEach((s, i) => {
    dummy.position.set(s.x, s.h / 2, s.z);
    dummy.scale.set(1.3, s.h, 1.3);
    dummy.updateMatrix();
    body.setMatrixAt(i, dummy.matrix);
    dummy.position.set(s.x, s.h + 0.15, s.z);
    dummy.scale.set(1.5, 0.3, 1.5);
    dummy.updateMatrix();
    cap.setMatrixAt(i * 2, dummy.matrix);
    dummy.position.set(s.x, s.h * 0.55, s.z);
    dummy.scale.set(1.36, 0.14, 1.36);
    dummy.updateMatrix();
    cap.setMatrixAt(i * 2 + 1, dummy.matrix);
  });
  group.add(body, cap);
  return group;
}

function makePortal() {
  const group = new THREE.Group();
  group.position.copy(PORTAL_POS);

  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(11.5, 0.5, 12, 72),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(1.9, 0.28, 1.3), fog: false }),
  );
  const outer = new THREE.Mesh(
    new THREE.TorusGeometry(13.2, 0.16, 8, 72),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.15, 0.8, 1.15), fog: false }),
  );
  const discMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uPower: { value: 1 } },
    fog: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uPower;
      varying vec2 vUv;
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float a = atan(p.y, p.x);
        float s1 = sin(a * 3.0 + r * 7.0 - uTime * 2.2) * 0.5 + 0.5;
        float s2 = sin(a * 5.0 - r * 12.0 + uTime * 1.3) * 0.5 + 0.5;
        float edge = smoothstep(0.55, 1.0, r);
        vec3 col = mix(vec3(0.012, 0.002, 0.03), vec3(0.42, 0.05, 0.36), s1 * s2 * (0.25 + 0.75 * edge));
        col += vec3(0.55, 0.08, 0.42) * edge * edge * 0.6;
        gl_FragColor = vec4(col * uPower, 1.0);
      }`,
  });
  const disc = new THREE.Mesh(new THREE.CircleGeometry(11.3, 64), discMat);
  disc.position.z = -0.2;
  group.add(ring, outer, disc);
  return { group, ring, outer, discMat };
}

function makeMotes() {
  const n = 260;
  const pos = new Float32Array(n * 3);
  const seed = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    pos.set([rand(-45, 45), rand(0, 26), rand(-76, 4)], i * 3);
    seed[i] = Math.random();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uScale: { value: 1 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uScale;
      attribute float aSeed;
      varying float vFade;
      void main() {
        vec3 p = position;
        p.y = mod(p.y + uTime * (0.4 + aSeed * 0.9), 26.0);
        p.x += sin(uTime * 0.4 + aSeed * 40.0) * 1.5;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vFade = smoothstep(0.0, 3.0, p.y) * smoothstep(26.0, 20.0, p.y) * (0.4 + 0.6 * aSeed);
        gl_PointSize = uScale * (0.05 + aSeed * 0.09) / max(-mv.z, 0.1);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying float vFade;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.0, d);
        gl_FragColor = vec4(vec3(1.0, 0.5, 0.85) * a * vFade * 0.9, 1.0);
      }`,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  return pts;
}

export function createWorld(scene) {
  scene.fog = new THREE.FogExp2(FOG_COLOR, FOG_DENSITY);
  scene.background = new THREE.Color(0x020108);

  const ground = makeGround();
  const portal = makePortal();
  const motes = makeMotes();
  scene.add(
    makeSky(),
    makeStars(),
    makePlanet(),
    makeMountains(520, 10, 95, 0x0c061c, 7),
    makeMountains(380, 4, 46, 0x150a2b, 23),
    ground,
    makePylons(),
    portal.group,
    motes,
  );

  // Key light from behind the player so enemies read clearly; pink rim from the portal.
  scene.add(new THREE.HemisphereLight(0x9585ff, 0x2a1038, 1.3));
  const key = new THREE.DirectionalLight(0xffe6cc, 3.0);
  key.position.set(-14, 18, 9);
  const rim = new THREE.DirectionalLight(0xff3d9a, 2.2);
  rim.position.set(-4, 8, -30);
  scene.add(key, rim);

  let pulse = 0;
  return {
    /** Flash the floor grid and portal (wave start, boss spawn). */
    pulse(amount = 1) {
      pulse = Math.max(pulse, amount);
    },
    setPointScale(scale) {
      motes.material.uniforms.uScale.value = scale;
    },
    update(dt, time) {
      pulse = Math.max(0, pulse - dt * 1.4);
      ground.material.uniforms.uTime.value = time;
      ground.material.uniforms.uPulse.value = pulse * 0.6;
      portal.discMat.uniforms.uTime.value = time;
      portal.discMat.uniforms.uPower.value = 1 + pulse * 2.5;
      portal.outer.rotation.z = time * 0.25;
      portal.ring.scale.setScalar(1 + Math.sin(time * 2.1) * 0.012 + pulse * 0.03);
      motes.material.uniforms.uTime.value = time;
    },
  };
}

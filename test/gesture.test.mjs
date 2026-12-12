// Unit tests for the gesture logic, using synthetic hand landmarks.
// Run with: npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { GestureInterpreter, thumbMetric, thumbReach } from '../src/gesture.js';

const PALM = 0.09; // metres, wrist → middle knuckle
const ASPECT = 4 / 3;
const DEG = Math.PI / 180;

/**
 * A 21-point "finger gun" pointing at the camera, as a 4:3 webcam would report it.
 * - `yaw`, `pitch` where the finger points, in degrees, from the PLAYER's point of view:
 *                  yaw > 0 = to the player's right, pitch > 0 = upwards. 0/0 = straight at the camera
 * - `thumb`        trigger metric to produce (palm lengths): ~0.8 = cocked, ~0.3 = pressed
 * - `fingersOff`   tracker error: index and middle finger joints reported this many palm lengths
 *                  too close to the thumb (the palm and the thumb itself are right)
 * - `curl`         fingertip-to-wrist distance of the curled fingers (palm lengths)
 * - `fist`         index finger curled as well (how a finger pointing at the camera can look)
 * - `tipX/tipY`    where the index fingertip is in the (un-mirrored) camera frame, 0..1
 * - `zoom`         image size of the hand: frame heights per metre (2.8 ≈ 40 cm away)
 * - `noise`        optional function returning a small random offset, added to every image point
 */
function hand({ yaw = 0, pitch = 0, thumb = 0.8, fingersOff = 0, curl = 0.7, fist = false, tipX = null, tipY = null, handX = 0.5, handY = 0.5, zoom = 2.8, noise = null } = {}) {
  // Hand frame in camera space (x right, y down, z away from the camera). The player's right is
  // the camera's left, so a positive yaw turns the finger toward -x.
  const cy = Math.cos(yaw * DEG), sy = Math.sin(yaw * DEG), cp = Math.cos(pitch * DEG), sp = Math.sin(pitch * DEG);
  const f = { x: -sy * cp, y: -sp, z: -cy * cp }; // forward: where the finger points
  const u = { x: sy * sp, y: -cp, z: cy * sp };   // up: the thumb side of the hand
  const s = { x: cy, y: 0, z: -sy };              // sideways
  const P = (a, b, c = 0) => ({ x: a * f.x + b * u.x + c * s.x, y: a * f.y + b * u.y + c * s.y, z: a * f.z + b * u.z + c * s.z });

  const off = fingersOff * PALM;
  const world = [];
  world[0] = P(0, 0);
  world[1] = P(0.03, 0.02); world[2] = P(0.05, 0.035); world[3] = P(0.08, 0.045);
  world[5] = P(0.09, 0.02); world[6] = P(0.13, 0.02 + off);
  if (fist) { world[7] = P(0.115, 0.0 + off, 0.012); world[8] = P(0.09, -0.005, 0.012); }
  else { world[7] = P(0.155, 0.02 + off); world[8] = P(0.18, 0.02); }
  const knuckles = [[9, 0.09, 0], [13, 0.085, -0.018], [17, 0.075, -0.035]];
  knuckles.forEach(([i, a, b], k) => {
    world[i] = P(a, b);
    world[i + 1] = P(a + 0.03, b - 0.012 + (k === 0 ? off : 0));
    world[i + 2] = P(a + 0.02, b - 0.032);
    const len = curl * PALM, dirA = 0.9, dirB = -0.436; // unit vector in the f/u plane
    world[i + 3] = P(len * dirA, len * dirB, 0.004 * k);
  });
  world[4] = P(0.11, 0.02 + thumb * PALM); // straight above the index finger's base bone

  // place the hand in the picture: by its wrist, or so that the fingertip lands on tipX/tipY
  const ox = tipX === null ? handX : tipX - (world[8].x * zoom) / ASPECT;
  const oy = tipY === null ? handY : tipY - world[8].y * zoom;
  const image = world.map((p) => {
    const n = noise ? noise() : { x: 0, y: 0 };
    return { x: ox + (p.x * zoom) / ASPECT + n.x, y: oy + p.y * zoom + n.y, z: p.z };
  });
  return { image, world };
}

/** Feed a sequence of frames at 30 fps; returns every result. */
function run(gesture, frames, startMs = 0) {
  return frames.map((frame, i) => {
    const h = hand(frame);
    return gesture.update(h.image, h.world, startMs + i * 33.3, { handedness: frame.handedness });
  });
}
const repeat = (n, f) => Array.from({ length: n }, () => ({ ...f }));
const fires = (results) => results.filter((r) => r.fired).length;
/** Hold a pose long enough for the aim to settle, return the last result. */
const settle = (g, f, startMs = 0, n = 75) => run(g, repeat(n, f), startMs).at(-1);

// ---- the two readings of the thumb -----------------------------------------------------------

test('thumbMetric measures thumb-to-barrel distance in palm lengths', () => {
  assert.ok(Math.abs(thumbMetric(hand({ thumb: 0.8 }).world) - 0.8) < 1e-6);
  assert.ok(Math.abs(thumbMetric(hand({ thumb: 0.3 }).world) - 0.3) < 1e-6);
});

test('thumbReach follows the thumb and ignores where the fingers are reported', () => {
  const up = thumbReach(hand({ thumb: 0.8 }).world), down = thumbReach(hand({ thumb: 0.3 }).world);
  assert.ok(up > 0.95 && down < up * 0.6, `${up} → ${down}`);
  assert.equal(thumbReach(hand({ thumb: 0.8, fingersOff: 0.4 }).world), up);
  assert.ok(thumbMetric(hand({ thumb: 0.8, fingersOff: 0.4 }).world) < 0.6, 'while the classic reading is fooled');
});

// ---- trigger: things that must shoot ---------------------------------------------------------

test('pressing the thumb fires exactly once, and holding it does not repeat', () => {
  const g = new GestureInterpreter();
  const frames = [...repeat(20, { thumb: 0.8 }), { thumb: 0.6 }, { thumb: 0.42 }, { thumb: 0.3 }, ...repeat(60, { thumb: 0.3 })];
  assert.equal(fires(run(g, frames)), 1);
});

test('a partial press is enough – the thumb does not have to go all the way down', () => {
  const g = new GestureInterpreter();
  const frames = [...repeat(20, { thumb: 0.8 }), { thumb: 0.7 }, { thumb: 0.6 }, ...repeat(20, { thumb: 0.57 })];
  assert.equal(fires(run(g, frames)), 1);
});

test('presses register the same from every viewing angle', () => {
  for (const [yaw, pitch] of [[0, 0], [0, 45], [0, -20], [25, 0], [-25, 10], [60, 0], [85, 0]]) {
    const g = new GestureInterpreter();
    const press = [{ yaw, pitch, thumb: 0.62 }, { yaw, pitch, thumb: 0.45 }, ...repeat(5, { yaw, pitch, thumb: 0.4 })];
    const lift = [{ yaw, pitch, thumb: 0.6 }, ...repeat(8, { yaw, pitch, thumb: 0.8 })];
    const frames = [...repeat(20, { yaw, pitch, thumb: 0.8 }), ...press, ...lift, ...press];
    assert.equal(fires(run(g, frames)), 2, `yaw ${yaw}, pitch ${pitch}`);
  }
});

test('a finger pointing straight at the camera (looks curled to the tracker) can still shoot', () => {
  const g = new GestureInterpreter();
  const frames = [...repeat(20, { thumb: 0.8, fist: true }), { thumb: 0.6, fist: true }, { thumb: 0.42, fist: true }, ...repeat(10, { thumb: 0.3, fist: true })];
  assert.equal(fires(run(g, frames)), 1);
});

test('other fingers moving along with the thumb do not block the shot', () => {
  const g = new GestureInterpreter();
  const frames = [
    ...repeat(20, { thumb: 0.8, curl: 0.7 }),
    { thumb: 0.6, curl: 0.95 }, { thumb: 0.42, curl: 1.25 }, { thumb: 0.3, curl: 1.4 },
    ...repeat(10, { thumb: 0.3, curl: 1.4 }),
  ];
  assert.equal(fires(run(g, frames)), 1);
});

test('lifting the thumb re-arms, so each press is one shot', () => {
  const g = new GestureInterpreter();
  const press = [{ thumb: 0.55 }, { thumb: 0.32 }, ...repeat(4, { thumb: 0.3 })];
  const lift = [{ thumb: 0.5 }, { thumb: 0.72 }, ...repeat(5, { thumb: 0.8 })];
  const frames = [...repeat(15, { thumb: 0.8 }), ...press, ...lift, ...press, ...lift, ...press];
  assert.equal(fires(run(g, frames)), 3);
});

test('quick taps, four a second, each count', () => {
  const g = new GestureInterpreter();
  const tap = [{ thumb: 0.66 }, { thumb: 0.52 }, { thumb: 0.52 }, { thumb: 0.68 }, { thumb: 0.8 }, { thumb: 0.8 }, { thumb: 0.8 }];
  const frames = [...repeat(15, { thumb: 0.8 }), ...tap, ...tap, ...tap, ...tap];
  assert.equal(fires(run(g, frames)), 4);
});

/** Repeatable pseudo-random numbers in -0.5..0.5. */
function rng(seed) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648 - 0.5);
}

test('on a calm hand a slight twitch of the thumb is enough', () => {
  const g = new GestureInterpreter();
  // a fifth of the way down for a fifth of a second, then back up
  const frames = [...repeat(25, { thumb: 0.8 }), { thumb: 0.75 }, ...repeat(6, { thumb: 0.7 }), { thumb: 0.76 }, ...repeat(20, { thumb: 0.8 })];
  assert.equal(fires(run(g, frames)), 1);
});

test('slight presses each fire once – and nothing else does – with ordinary tracker jitter', () => {
  const rand = rng(11);
  const frames = [];
  let presses = 0;
  for (let i = 0; i < 900; i++) { // half a minute
    const k = i % 45;
    const down = i > 60 && k >= 20 && k < 27; // 7 frames, every 1.5 s
    if (down && k === 20) presses++;
    frames.push({ thumb: (down ? 0.67 : 0.8) + rand() * 0.04, curl: 0.7 + rand() * 0.04 });
  }
  assert.equal(fires(run(new GestureInterpreter(), frames)), presses);
});

test('a thumb that leans forward, half lowered, fires on a slight press too', () => {
  // resting half way down (0.55) the thumb has half the travel left; 30% of that is enough
  for (const rest of [0.65, 0.55]) {
    const low = rest - 0.3 * (rest - 0.3);
    const press = [{ thumb: (rest + low) / 2 }, ...repeat(5, { thumb: low }), { thumb: (rest + low) / 2 }, ...repeat(20, { thumb: rest })];
    const frames = [...repeat(30, { thumb: rest }), ...press, ...press, ...press];
    assert.equal(fires(run(new GestureInterpreter(), frames)), 3, `resting at ${rest}`);
    // the firm trigger alone is deaf to these
    assert.equal(fires(run(new GestureInterpreter({ lightMinDrop: 99 }), frames)), 0, `firm only, resting at ${rest}`);
  }
});

test('the same slight press of a leaning thumb fires from every viewing angle, with ordinary jitter', () => {
  for (const [yaw, pitch] of [[0, 0], [30, 10], [70, 0], [85, -10]]) {
    const rand = rng(17);
    const frames = [];
    let presses = 0;
    for (let i = 0; i < 600; i++) {
      const k = i % 40;
      const down = i >= 80 && k >= 20 && k < 26;
      if (down && k === 20) presses++;
      frames.push({ yaw, pitch, thumb: (down ? 0.46 : 0.55) + rand() * 0.03, curl: 0.7 + rand() * 0.03 });
    }
    assert.equal(fires(run(new GestureInterpreter(), frames)), presses, `yaw ${yaw}, pitch ${pitch}`);
  }
});

test('a thumb held nearly down can still shoot by pressing it home', () => {
  const frames = [...repeat(30, { thumb: 0.43 }), { thumb: 0.37 }, ...repeat(8, { thumb: 0.31 }), ...repeat(20, { thumb: 0.43 })];
  assert.equal(fires(run(new GestureInterpreter(), frames)), 1);
});

test('the light trigger fires sooner than the firm one on an unhurried full press', () => {
  // an unhurried press: all the way down in a third of a second
  const press = [...repeat(25, { thumb: 0.8 }), ...Array.from({ length: 10 }, (_, i) => ({ thumb: 0.8 - 0.05 * (i + 1) })), ...repeat(8, { thumb: 0.3 })];
  const at = (cfg) => run(new GestureInterpreter(cfg), press).findIndex((r) => r.fired);
  const light = at({}), firm = at({ lightMinDrop: 99 });
  assert.ok(light > 0 && firm > 0 && light < firm, `light at frame ${light}, firm at frame ${firm}`);
});

test('the trigger can never stay stuck: after any mishap it is ready again within a moment', () => {
  const g = new GestureInterpreter();
  // the tracker misreads the thumb as far too high for a few frames; when the reading comes
  // back this looks like a huge "press" from a level the thumb can never climb back to
  const mishap = [...repeat(20, { thumb: 0.8 }), ...repeat(3, { thumb: 2.2 }), ...repeat(24, { thumb: 0.8 })];
  run(g, mishap);
  const press = [{ thumb: 0.6 }, { thumb: 0.42 }, ...repeat(6, { thumb: 0.3 })];
  assert.equal(fires(run(g, press, mishap.length * 33.3)), 1, 'a real press 0.8 s later must fire');
});

test('seen from the back of the hand – where the tracker reads a raised thumb as low – presses still fire', () => {
  // a raised thumb reads 0.38 here instead of 0.8, a pressed one 0.08
  assert.ok(thumbReach(hand({ thumb: 0.38 }).world) < 0.65);
  const press = [{ thumb: 0.26 }, ...repeat(6, { thumb: 0.08 }), { thumb: 0.26 }, ...repeat(12, { thumb: 0.38 })];
  const half = [{ thumb: 0.31 }, ...repeat(6, { thumb: 0.22 }), { thumb: 0.31 }, ...repeat(12, { thumb: 0.38 })];
  const frames = [...repeat(30, { thumb: 0.38 }), ...press, ...press, ...half, ...half, ...press];
  assert.equal(fires(run(new GestureInterpreter(), frames)), 5);
});

test('real recording, back of the hand toward the camera: the presses fire, the still second does not', () => {
  const rec = JSON.parse(readFileSync(new URL('./fixtures/back-of-hand.json', import.meta.url)));
  const P = (list) => list.map(([x, y, z]) => ({ x, y, z }));
  const g = new GestureInterpreter();
  const shots = [];
  for (const f of rec.frames) {
    if (!f.lm) { g.lost(); continue; }
    if (g.update(P(f.lm), P(f.world), (f.i * 1000) / rec.fps, { handedness: f.hand }).fired) shots.push(f.i);
  }
  const during = shots.filter((i) => i >= 85 && i <= 245);
  assert.ok(during.length >= 8, `presses between frames 85 and 245 that fired: ${during.join(' ')}`);
  // one shot per press: never two within a quarter of a second
  assert.ok(during.every((i, n) => n === 0 || i - during[n - 1] >= 6), during.join(' '));
  assert.deepEqual(shots.filter((i) => i > 245 && i <= 272), [], 'thumb held still');
});

// ---- trigger: things that must NOT shoot -----------------------------------------------------

test('a steady cocked thumb never fires', () => {
  assert.equal(fires(run(new GestureInterpreter(), repeat(90, { thumb: 0.8 }))), 0);
});

test('small thumb wobble does not fire', () => {
  const frames = Array.from({ length: 120 }, (_, i) => ({ thumb: 0.78 + Math.sin(i * 0.9) * 0.05 }));
  assert.equal(fires(run(new GestureInterpreter(), frames)), 0);
});

test('a slowly relaxing thumb does not fire', () => {
  // 0.85 → 0.62 over four seconds
  const frames = Array.from({ length: 120 }, (_, i) => ({ thumb: 0.85 - (0.23 * i) / 119 }));
  assert.equal(fires(run(new GestureInterpreter(), frames)), 0);
});

test('a hand that appears with the thumb already down does not fire', () => {
  const g = new GestureInterpreter();
  run(g, repeat(10, { thumb: 0.8 }));
  g.lost();
  assert.equal(fires(run(g, repeat(30, { thumb: 0.3 }), 2000)), 0);
});

test('noise on a thumb that is resting down does not fire', () => {
  const frames = Array.from({ length: 150 }, (_, i) => ({ thumb: 0.32 + Math.sin(i * 1.3) * 0.06 }));
  assert.equal(fires(run(new GestureInterpreter(), frames)), 0);
});

test('a one-frame tracking glitch on the thumb does not fire', () => {
  const frames = [...repeat(20, { thumb: 0.8 }), { thumb: 0.2 }, ...repeat(20, { thumb: 0.8 }), { thumb: 0.25 }, ...repeat(20, { thumb: 0.8 })];
  assert.equal(fires(run(new GestureInterpreter(), frames)), 0);
});

test('an idle hand with ordinary tracker jitter never fires', () => {
  const rand = rng(3);
  // a minute of holding the gun still: thumb reading ±0.03, other fingers ±0.03, slow sway
  const frames = Array.from({ length: 1800 }, (_, i) => ({ thumb: 0.8 + rand() * 0.06 + Math.sin(i / 40) * 0.03, curl: 0.7 + rand() * 0.06 }));
  assert.equal(fires(run(new GestureInterpreter(), frames)), 0);
});

test('on a shaky picture the light trigger backs off, and a firm press still fires', () => {
  const rand = rng(5);
  const shaky = Array.from({ length: 900 }, () => ({ thumb: 0.8 + rand() * 0.2, curl: 0.7 + rand() * 0.1 })); // ±0.1
  const g = new GestureInterpreter();
  assert.equal(fires(run(g, shaky)), 0, 'no shots from the jitter itself');
  const press = [{ thumb: 0.55 }, { thumb: 0.35 }, ...repeat(6, { thumb: 0.3 })];
  assert.equal(fires(run(g, press, shaky.length * 33.3)), 1);
});

test('a leaning thumb at rest never fires: a minute of jitter and slow sway', () => {
  for (const rest of [0.65, 0.55, 0.45]) {
    const rand = rng(23);
    const frames = Array.from({ length: 1800 }, (_, i) => ({ thumb: rest + rand() * 0.06 + Math.sin(i / 40) * 0.03, curl: 0.7 + rand() * 0.06 }));
    assert.equal(fires(run(new GestureInterpreter(), frames)), 0, `resting at ${rest}`);
  }
});

test('a thumb held down after a shot cannot fire again until it has come back up', () => {
  // back of the hand toward the camera: low readings throughout. Press, hold, and while it is
  // held the reading dips further twice – the tracker's second thoughts, not presses
  const dip = [...repeat(5, { thumb: 0.02 }), ...repeat(12, { thumb: 0.12 })];
  const held = [...repeat(30, { thumb: 0.42 }), { thumb: 0.25 }, ...repeat(22, { thumb: 0.12 }), ...dip, ...dip];
  const g = new GestureInterpreter();
  assert.equal(fires(run(g, held)), 1);
  // lifting the thumb makes it ready again
  const again = [...repeat(12, { thumb: 0.42 }), { thumb: 0.25 }, ...repeat(8, { thumb: 0.12 })];
  assert.equal(fires(run(g, again, held.length * 33.3)), 1);
});

test('a fit of the tracker – the thumb reading jumping up and down – is not a slight press', () => {
  // up a little for three frames, then down by as much: a press only ever goes down
  const fit = [...repeat(3, { thumb: 0.61 }), ...repeat(4, { thumb: 0.48 }), ...repeat(25, { thumb: 0.55 })];
  const frames = [...repeat(30, { thumb: 0.55 }), ...fit, ...fit, ...fit];
  assert.equal(fires(run(new GestureInterpreter(), frames)), 0);
  assert.ok(fires(run(new GestureInterpreter({ burstFactor: 0 }), frames)) > 0, 'only the jump before it tells it from a press');
  // the same dip without the jump before it is a press
  const press = [...repeat(4, { thumb: 0.48 }), ...repeat(25, { thumb: 0.55 })];
  assert.equal(fires(run(new GestureInterpreter(), [...repeat(30, { thumb: 0.55 }), ...press, ...press, ...press])), 3);
});

test('the result reports how close the thumb is to firing, for the on-screen meter', () => {
  const g = new GestureInterpreter();
  const rest = run(g, repeat(30, { thumb: 0.8 })).at(-1);
  assert.ok(rest.press < 0.1, `at rest ${rest.press}`);
  const part = run(g, repeat(4, { thumb: 0.76 }), 1000).at(-1);
  assert.ok(!part.fired && part.press > 0.3 && part.press < 1, `part way ${part.press}`);
  const shot = run(g, repeat(3, { thumb: 0.6 }), 1140).find((r) => r.fired);
  assert.equal(shot?.press, 1);
});

test('a slight dip of the thumb reading while the other fingers shift is not a shot', () => {
  // the tracker re-judging the whole hand: everything moves a little at once
  const frames = [...repeat(25, { thumb: 0.8, curl: 0.7 }), { thumb: 0.74, curl: 0.85 }, ...repeat(6, { thumb: 0.68, curl: 1.0 }), ...repeat(20, { thumb: 0.8, curl: 0.7 })];
  assert.equal(fires(run(new GestureInterpreter(), frames)), 0);
});

test('a slight dip of the thumb reading while the hand sweeps across the picture is not a shot', () => {
  const frames = [...repeat(25, { thumb: 0.8, tipX: 0.6, tipY: 0.5 })];
  for (let i = 0; i < 8; i++) frames.push({ thumb: i < 2 ? 0.75 : 0.69, tipX: 0.6 - 0.03 * (i + 1), tipY: 0.5 });
  frames.push(...repeat(20, { thumb: 0.8, tipX: 0.36, tipY: 0.5 }));
  assert.equal(fires(run(new GestureInterpreter(), frames)), 0);
});

test('the tracker misjudging overlapping fingers (thumb itself still) does not fire', () => {
  // index and middle finger joints jump a quarter of a palm toward the thumb and stay there
  const before = thumbMetric(hand({ thumb: 0.8 }).world), during = thumbMetric(hand({ thumb: 0.8, fingersOff: 0.25 }).world);
  assert.ok(during / before < 0.8, `the classic reading alone drops to ${(during / before).toFixed(2)}`);
  const frames = [...repeat(20, { thumb: 0.8 }), ...repeat(12, { thumb: 0.8, fingersOff: 0.25 }), ...repeat(20, { thumb: 0.8 }), ...repeat(12, { thumb: 0.8, fingersOff: 0.25 })];
  assert.equal(fires(run(new GestureInterpreter(), frames)), 0);
});

test('the tracker flipping between left and right hand does not fire', () => {
  const frames = [
    ...repeat(20, { thumb: 0.8, handedness: 'Right' }),
    { thumb: 0.6, handedness: 'Left' }, { thumb: 0.42, handedness: 'Left' }, { thumb: 0.3, handedness: 'Right' },
    ...repeat(30, { thumb: 0.3, handedness: 'Right' }),
  ];
  assert.equal(fires(run(new GestureInterpreter(), frames)), 0);
});

// ---- aim -------------------------------------------------------------------------------------

test('the crosshair is the fingertip: centre of the picture = centre of the screen, mirrored', () => {
  const c = settle(new GestureInterpreter(), { tipX: 0.5, tipY: 0.5 });
  assert.ok(Math.abs(c.x - 0.5) < 1e-6 && Math.abs(c.y - 0.5) < 1e-6);
  // fingertip toward the camera's left = the player's right; up is up
  assert.ok(settle(new GestureInterpreter(), { tipX: 0.42, tipY: 0.5 }).x > 0.6);
  assert.ok(settle(new GestureInterpreter(), { tipX: 0.5, tipY: 0.42 }).y < 0.4);
});

test('the fingertip at the edge of the box is the crosshair at the edge of the screen', () => {
  const g = new GestureInterpreter();
  const { box } = settle(g, { tipX: 0.5, tipY: 0.5 });
  assert.ok(box.w > 0.3 && box.w < 0.55 && box.h > 0.25 && box.h < 0.5, JSON.stringify(box));
  const edge = settle(g, { tipX: box.x, tipY: box.y + box.h }, 3000); // camera-left, bottom
  assert.ok(edge.x > 0.999 && edge.y > 0.999, `${edge.x}, ${edge.y}`);
  const half = settle(g, { tipX: box.x + box.w * 0.75, tipY: box.y + box.h * 0.25 }, 6000);
  assert.ok(Math.abs(half.x - 0.25) < 0.005 && Math.abs(half.y - 0.25) < 0.005, `${half.x}, ${half.y}`);
});

test('nothing drifts: the same fingertip position always gives the same crosshair position', () => {
  const g = new GestureInterpreter();
  const spot = { tipX: 0.44, tipY: 0.55 };
  const first = settle(g, spot);
  settle(g, { tipX: 0.05, tipY: 0.95 }, 3000);  // far outside the box
  settle(g, { tipX: 0.9, tipY: 0.1 }, 6000);    // and out the other side
  const second = settle(g, spot, 9000);
  g.lost();
  const third = settle(g, spot, 20000);          // after a long absence
  for (const r of [second, third]) assert.ok(Math.abs(r.x - first.x) < 0.003 && Math.abs(r.y - first.y) < 0.003, `${r.x},${r.y} vs ${first.x},${first.y}`);
});

test('turning the wrist alone reaches every edge of the screen', () => {
  const g = new GestureInterpreter();
  settle(g, { tipX: 0.5, tipY: 0.5 });
  const wrist = hand({ tipX: 0.5, tipY: 0.5 }).image[0]; // the wrist stays where it is
  const at = (pose, t) => settle(g, { ...pose, handX: wrist.x, handY: wrist.y }, t);
  const part = at({ yaw: 15 }, 3000);
  assert.ok(part.x > 0.68 && part.x < 0.8, `15° → x = ${part.x}`);
  assert.ok(at({ yaw: 35 }, 6000).x > 0.99);
  assert.ok(at({ yaw: -35 }, 9000).x < 0.01);
  assert.ok(at({ pitch: 24 }, 12000).y < 0.01);
  assert.ok(at({ pitch: -24 }, 15000).y > 0.99);
});

test('the same wrist turn aims at the same spot at any distance from the camera', () => {
  const at = (zoom) => {
    const g = new GestureInterpreter();
    settle(g, { zoom, tipX: 0.5, tipY: 0.5 });
    const wrist = hand({ zoom, tipX: 0.5, tipY: 0.5 }).image[0];
    return settle(g, { zoom, yaw: 12, pitch: 6, handX: wrist.x, handY: wrist.y }, 3000);
  };
  const near = at(3.4), far = at(1.6);
  assert.ok(Math.abs(near.x - far.x) < 0.02 && Math.abs(near.y - far.y) < 0.02, `${near.x},${near.y} vs ${far.x},${far.y}`);
});

test('recenter() makes the current fingertip position the centre; with no hand it resets', () => {
  const g = new GestureInterpreter();
  assert.ok(settle(g, { tipX: 0.4, tipY: 0.6 }).x > 0.6);
  g.recenter();
  const r = settle(g, { tipX: 0.4, tipY: 0.6 }, 3000);
  assert.ok(Math.abs(r.x - 0.5) < 0.003 && Math.abs(r.y - 0.5) < 0.003, `${r.x}, ${r.y}`);
  g.lost();
  g.recenter();
  assert.ok(settle(g, { tipX: 0.4, tipY: 0.6 }, 6000).x > 0.6, 'default centre again');
});

test('tracker jitter is damped while the hand is still', () => {
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648 - 0.5);
  const noise = () => ({ x: rand() * 0.006, y: rand() * 0.008 }); // ±2 px on a 640×480 frame
  const steady = (g) => {
    const xs = run(g, repeat(180, { tipX: 0.46, tipY: 0.52, noise })).slice(60).map((r) => r.x * 1440);
    return Math.max(...xs) - Math.min(...xs);
  };
  const filtered = steady(new GestureInterpreter());
  seed = 7;
  const raw = steady(new GestureInterpreter({ minCutoff: 1000, beta: 0 }));
  assert.ok(filtered < raw * 0.6, `crosshair wandered ${filtered.toFixed(1)} px of ${raw.toFixed(1)} px raw`);
});

test('the crosshair keeps up with the finger: a quick flick arrives within a fifth of a second', () => {
  const g = new GestureInterpreter();
  settle(g, { tipX: 0.5, tipY: 0.5 });
  const r = run(g, repeat(6, { tipX: 0.42, tipY: 0.5 }), 3000); // 200 ms
  const target = settle(g, { tipX: 0.42, tipY: 0.5 }, 4000).x;
  assert.ok((r.at(-1).x - 0.5) / (target - 0.5) > 0.9, `only ${(((r.at(-1).x - 0.5) / (target - 0.5)) * 100).toFixed(0)}% there after 200 ms`);
});

test('a slow, small correction is followed closely (no dead zone)', () => {
  const g = new GestureInterpreter();
  settle(g, { tipX: 0.5, tipY: 0.5 });
  // 1% of the picture in a third of a second – about 35 px on a 1440 px screen
  const r = run(g, Array.from({ length: 15 }, (_, i) => ({ tipX: 0.5 - 0.01 * Math.min(1, (i + 1) / 10), tipY: 0.5 })), 3000);
  const target = settle(g, { tipX: 0.49, tipY: 0.5 }, 4000).x;
  assert.ok((r.at(-1).x - 0.5) / (target - 0.5) > 0.8, `only ${(((r.at(-1).x - 0.5) / (target - 0.5)) * 100).toFixed(0)}% of a small correction arrived after half a second`);
});

test('the shot lands where the hand aimed before the thumb moved', () => {
  const g = new GestureInterpreter();
  const aimed = settle(g, { tipX: 0.45, tipY: 0.48, thumb: 0.8 });
  // pressing the thumb drags the fingertip down a little
  const after = run(g, [
    { tipX: 0.45, tipY: 0.487, thumb: 0.6 },
    { tipX: 0.45, tipY: 0.495, thumb: 0.4 },
    { tipX: 0.45, tipY: 0.5, thumb: 0.3 },
  ], 75 * 33.3);
  const shot = after.find((r) => r.fired);
  assert.ok(shot, 'expected a shot');
  assert.ok(Math.abs(shot.fireY - aimed.y) < 0.01, `fireY ${shot.fireY} should match pre-press aim ${aimed.y}`);
  assert.ok(shot.y > shot.fireY, 'live aim has drifted, latched aim has not');
});

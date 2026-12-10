// Pure gesture logic: MediaPipe hand landmarks → screen aim point + "thumb hammer" trigger.
// No DOM or MediaPipe imports here, so it can be unit-tested in Node.

const WRIST = 0;
const THUMB_TIP = 4;
const INDEX_MCP = 5;
const INDEX_PIP = 6;
const INDEX_DIP = 7;
const INDEX_TIP = 8;
const MIDDLE_MCP = 9;
const MIDDLE_PIP = 10;
const PINKY_MCP = 17;
// Fingertips of index, middle, ring and pinky – used to notice the rest of the hand moving.
const FINGER_TIPS = [8, 12, 16, 20];

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));
const median = (values) => [...values].sort((a, b) => a - b)[values.length >> 1];
const percentile = (values, f) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * f))];

function distPointSegment(p, a, b) {
  const abx = b.x - a.x, aby = b.y - a.y, abz = (b.z || 0) - (a.z || 0);
  const apx = p.x - a.x, apy = p.y - a.y, apz = (p.z || 0) - (a.z || 0);
  const len2 = abx * abx + aby * aby + abz * abz || 1e-9;
  const t = clamp((apx * abx + apy * aby + apz * abz) / len2, 0, 1);
  return Math.hypot(apx - abx * t, apy - aby * t, apz - abz * t);
}

/** Image landmarks with x stretched so that both axes are in frame heights, depth dropped. */
const flat = (lm, aspect) => lm.map((p) => ({ x: p.x * aspect, y: p.y, z: 0 }));

/**
 * How far the thumb tip is from where it lands when pressed – the "barrel" (index finger) or
 * the curled middle finger beside it – in palm lengths, measured in 3D. Large (~0.6+) when the
 * thumb is cocked up, small (~0.3-) when pressed down.
 */
export function thumbMetric(pts) {
  const palm = dist3(pts[WRIST], pts[MIDDLE_MCP]) || 1e-6;
  const tip = pts[THUMB_TIP];
  const d = Math.min(
    distPointSegment(tip, pts[INDEX_MCP], pts[INDEX_PIP]),
    distPointSegment(tip, pts[INDEX_PIP], pts[INDEX_DIP]),
    dist3(tip, pts[MIDDLE_PIP]),
  );
  return d / palm;
}

/**
 * A second 3D reading of the same movement that does not depend on where the tracker thinks
 * the fingers are: the thumb tip's distance from the middle knuckle, a point on the rigid palm.
 * About 1.2 palm lengths with the thumb raised, 0.5 pressed. It stays calm when the fingers
 * overlap each other (the index finger pointing at the camera is the tracker's weakest spot).
 */
export function thumbReach(pts) {
  const palm = dist3(pts[WRIST], pts[MIDDLE_MCP]) || 1e-6;
  return dist3(pts[THUMB_TIP], pts[MIDDLE_MCP]) / palm;
}

/**
 * How far each non-thumb fingertip is from the wrist, in palm lengths: about 1.6–1.9 for an
 * extended finger and 1.0–1.2 for one curled into a fist. Index finger first.
 */
export function fingerCurls(pts) {
  const palm = dist3(pts[WRIST], pts[MIDDLE_MCP]) || 1e-6;
  return FINGER_TIPS.map((i) => dist3(pts[i], pts[WRIST]) / palm);
}

/**
 * The true (not foreshortened) length of the palm as it would appear in the camera image, in
 * frame heights. Found by comparing the spread of all 21 points in the image with their spread
 * in metric space, so it stays right when the hand points straight at the camera.
 */
export function palmImageSize(lm, world, aspect = 4 / 3) {
  const p = flat(lm, aspect);
  if (!world || world.length < 21) {
    return Math.max(dist3(p[WRIST], p[INDEX_MCP]), dist3(p[WRIST], p[PINKY_MCP]), dist3(p[WRIST], p[MIDDLE_MCP])) || 1e-6;
  }
  let ix = 0, iy = 0, wx = 0, wy = 0;
  for (let i = 0; i < 21; i++) { ix += p[i].x; iy += p[i].y; wx += world[i].x; wy += world[i].y; }
  ix /= 21; iy /= 21; wx /= 21; wy /= 21;
  let si = 0, sw = 0;
  for (let i = 0; i < 21; i++) {
    si += (p[i].x - ix) ** 2 + (p[i].y - iy) ** 2;
    sw += (world[i].x - wx) ** 2 + (world[i].y - wy) ** 2;
  }
  return Math.sqrt(si / (sw || 1e-12)) * dist3(world[WRIST], world[MIDDLE_MCP]) || 1e-6;
}

class LowPass {
  constructor() { this.y = null; }
  filter(x, alpha) {
    this.y = this.y === null ? x : alpha * x + (1 - alpha) * this.y;
    return this.y;
  }
}

/** One Euro filter: heavy smoothing when still (kills jitter), light when moving (kills lag). */
export class OneEuroFilter {
  constructor(minCutoff = 1, beta = 0, dCutoff = 1) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.reset();
  }
  reset() {
    this.xf = new LowPass();
    this.dxf = new LowPass();
    this.prev = null;
  }
  static alpha(cutoff, dt) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }
  filter(x, dt) {
    const dx = this.prev === null ? 0 : (x - this.prev) / dt;
    this.prev = x;
    const edx = this.dxf.filter(dx, OneEuroFilter.alpha(this.dCutoff, dt));
    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    return this.xf.filter(x, OneEuroFilter.alpha(cutoff, dt));
  }
}

export const DEFAULT_GESTURE_CONFIG = {
  // ---- Aim: the crosshair is the index fingertip. A box in the camera picture, centred on
  // `centerX/centerY`, maps straight onto the screen: fingertip at the box's left edge =
  // crosshair at the screen's edge. Nothing is remembered and nothing drifts – the same hand
  // position always gives the same crosshair position.
  centerX: 0.5,
  centerY: 0.5,
  // Size of that box in palm lengths, so it follows the hand's distance from the camera and a
  // turn of the wrist alone reaches every edge (the fingertip swings about 2 palm lengths
  // around the wrist: 2.2 ≈ ±32° left/right, 1.45 ≈ ±20° up/down). Larger = calmer, smaller =
  // more sensitive.
  spanX: 2.2,
  spanY: 1.45,
  // The box is never smaller/larger than these fractions of the camera picture.
  minBox: 0.18,
  maxBox: 0.8,
  palmSmoothing: 1.5, // seconds; the hand's distance from the camera changes slowly
  // Smoothing (One Euro filter). Kept light on purpose: the crosshair should feel attached to
  // the finger. Lower `minCutoff` = steadier but laggier; higher `beta` = snappier when moving.
  minCutoff: 1.1,
  beta: 10,

  // ---- Trigger: a quick thumb press, measured in 3D so it works from any viewing angle.
  // Two readings of the thumb (`thumbMetric`, `thumbReach`) are watched, and there are two ways
  // to fire.
  //
  // 1. The light trigger – a slight, quick twitch of the thumb, counted only while the hand is
  // being tracked cleanly. Both readings together must fall a share (`lightFrac`) of the way
  // from where the thumb has been resting to where it lands when pressed (`pressedA/B`, the
  // readings of a thumb lying on the hand). So a thumb that leans forward, half lowered, needs
  // only half the movement of one standing straight up – the same "slight press" for the
  // player. The drop is never asked to be smaller than `lightMinDrop` or larger than
  // `lightDrop` palm lengths (a full press from straight up is about 1.2; 0.17 is roughly a
  // centimetre at the thumb tip). Smaller = lighter. `minLift: 99` switches it off.
  lightFrac: 0.145,
  lightMinDrop: 0.12,
  lightDrop: 0.17,
  pressedA: 0.35,
  pressedB: 0.5,
  // The thumb must have some way left to travel: its two readings together at least this far
  // above the pressed position. A thumb already lying on the hand cannot fire the light trigger.
  minLift: 0.24,
  // The drop must stand clear of the tracker's own jitter: this many times the readings' recent
  // wander around their resting level...
  noiseFactor: 3.5,
  noiseMs: 1500,
  // ...and this many times the largest upward jump of the last `burstMs`: a fit of the tracker
  // jumps both ways, a press only goes down. On a shaky picture the light trigger therefore
  // backs off by itself.
  burstFactor: 2,
  burstMs: 300,
  // Both readings must take part (each at least this share of the drop)...
  lightShare: 0.2,
  // ...for this many camera frames in a row...
  lightHold: 2,
  // ...while the other fingers keep still (their readings changed by less than this many palm
  // lengths in the last `calmMs`) and the crosshair is not sweeping across the screen.
  calmPose: 0.2,
  calmMs: 260,
  lightMaxSpeed: 1, // screen-widths per second
  //
  // 2. The firm trigger – always available, whatever the tracking is like: each reading is
  // compared with its peak of the last `triggerWindowMs`, and the shot fires when the two
  // fractions multiplied fall below `fireRatio` – the thumb about 40% of the way down.
  // Higher `fireRatio` = lighter (0.7 very light), lower = firmer (0.5).
  fireRatio: 0.6,
  // ...and the thumb must really have travelled: the two drops added, in palm lengths
  // (a full press is about 1.1)...
  minDrop: 0.3,
  // ...starting from a thumb that was off the hand: `thumbReach` at least this much (about
  // 1.1 fully raised, 0.85 half raised, 0.5 resting on the fingers). Stops the tracker's
  // second thoughts about a resting thumb from counting as presses.
  minCocked: 0.7,
  triggerWindowMs: 450,
  // After a shot the trigger is ready again as soon as the thumb has come part of the way back
  // up – or, failing that, after `rearmMs`, so it can never get stuck.
  rearmFrac: 0.3,
  minRise: 0.06,
  rearmMs: 550,
  // Shots land where the hand was aiming just before the thumb started moving.
  aimLatchMs: 110,
  aimLatchSpanMs: 70,
  warmupFrames: 8, // no shots in the first quarter second after a hand appears
  maxFireSpeed: 4, // screen-widths per second; faster = a swing of the arm, not an aimed shot
  aspect: 4 / 3, // camera frame width / height
};

export class GestureInterpreter {
  constructor(config = {}) {
    this.cfg = { ...DEFAULT_GESTURE_CONFIG, ...config };
    this.fx = new OneEuroFilter(this.cfg.minCutoff, this.cfg.beta, 1);
    this.fy = new OneEuroFilter(this.cfg.minCutoff, this.cfg.beta, 1);
    this.present = false;
    this.x = 0.5;
    this.y = 0.5;
    this.center = null; // set by recenter(); otherwise the configured centre is used
    this.palmImg = null;
    this.tip = null;
    this.lastSeenT = -Infinity;
    this._resetTrack();
  }

  _resetTrack() {
    this.fx.reset();
    this.fy.reset();
    this.frames = 0;
    this.lastT = null;
    this.history = [];
    this.rawA = [];
    this.rawB = [];
    this.rawCurls = [];
    this.curls = [];
    this.win = [];
    this.noise = [];
    this.held = 0;
    this.armed = true;
    this.fire = null;
    this.handedness = null;
  }

  /** Call when no hand is visible in a frame. */
  lost() {
    this.present = false;
  }

  /**
   * Make the spot where the fingertip is right now the centre of the screen (or, with no hand
   * in view, go back to the default centre).
   */
  recenter() {
    this.center = this.present && this.tip
      ? { x: clamp(this.tip.x, 0.2, 0.8), y: clamp(this.tip.y, 0.2, 0.8) }
      : null;
  }

  /** The part of the camera picture that maps onto the screen: `{ x, y, w, h }`, all 0..1. */
  box() {
    const cfg = this.cfg;
    const palm = this.palmImg ?? 0.25;
    const w = clamp((cfg.spanX * palm) / cfg.aspect, cfg.minBox, cfg.maxBox);
    const h = clamp(cfg.spanY * palm, cfg.minBox, cfg.maxBox);
    const c = this.center ?? { x: cfg.centerX, y: cfg.centerY };
    return { x: c.x - w / 2, y: c.y - h / 2, w, h };
  }

  /**
   * @param lm    21 normalized image landmarks (x,y in 0..1 of the un-mirrored camera frame)
   * @param world 21 metric world landmarks (optional but preferred)
   * @param tMs   timestamp in milliseconds
   * @param info  optional `{ handedness }` label reported by the tracker ("Left" / "Right")
   */
  update(lm, world, tMs, info = {}) {
    const cfg = this.cfg;
    if (!this.present) {
      this.present = true;
      this._resetTrack();
      if (tMs - this.lastSeenT > 3000) this.palmImg = null; // may have moved closer or away
    }
    this.lastSeenT = tMs;
    const dt = this.lastT === null ? 1 / 30 : clamp((tMs - this.lastT) / 1000, 1 / 240, 0.12);
    this.lastT = tMs;
    this.frames++;
    const hasWorld = !!world && world.length >= 21;

    // ---- Aim: fingertip position inside the box → screen position (mirrored, like a mirror).
    const palmRaw = palmImageSize(lm, world, cfg.aspect);
    if (this.palmImg === null) {
      this.palmImg = palmRaw;
    } else {
      // settle quickly when a hand first appears, then follow only slowly
      const blend = Math.max(this.frames <= 8 ? 1 / this.frames : 0, 1 - Math.exp(-dt / cfg.palmSmoothing));
      this.palmImg += blend * (palmRaw - this.palmImg);
    }
    this.tip = { x: lm[INDEX_TIP].x, y: lm[INDEX_TIP].y };
    const box = this.box();
    const rawX = clamp(1 - (this.tip.x - box.x) / box.w, 0, 1);
    const rawY = clamp((this.tip.y - box.y) / box.h, 0, 1);
    const prevX = this.x, prevY = this.y;
    this.x = this.fx.filter(rawX, dt);
    this.y = this.fy.filter(rawY, dt);
    const speed = this.frames > 1 ? Math.hypot(this.x - prevX, this.y - prevY) / dt : 0;

    this.history.push({ t: tMs, x: this.x, y: this.y });
    while (this.history.length > 2 && tMs - this.history[0].t > 500) this.history.shift();

    // ---- Trigger: thumb "hammer" dropping onto the hand.
    const pts = hasWorld ? world : lm;
    // Median of three frames: a one-frame tracking glitch can never look like a press.
    this.rawA.push(thumbMetric(pts));
    this.rawB.push(thumbReach(pts));
    if (this.rawA.length > 3) { this.rawA.shift(); this.rawB.shift(); }
    const a = median(this.rawA);
    const b = median(this.rawB);

    // The tracker changing its mind about which hand this is = unreliable readings: start over.
    const flipped = !!info.handedness && !!this.handedness && info.handedness !== this.handedness;
    if (info.handedness) this.handedness = info.handedness;

    // How much the rest of the hand is changing shape (de-jittered the same way).
    this.rawCurls.push(fingerCurls(pts));
    if (this.rawCurls.length > 3) this.rawCurls.shift();
    this.curls.push({ t: tMs, v: FINGER_TIPS.map((_, f) => median(this.rawCurls.map((c) => c[f]))) });
    while (this.curls.length > 1 && tMs - this.curls[0].t > cfg.calmMs) this.curls.shift();
    let poseChange = 0;
    for (let f = 0; f < FINGER_TIPS.length; f++) {
      let lo = Infinity, hi = -Infinity;
      for (const c of this.curls) { lo = Math.min(lo, c.v[f]); hi = Math.max(hi, c.v[f]); }
      poseChange = Math.max(poseChange, hi - lo);
    }
    while (this.noise.length && tMs - this.noise[0].t > cfg.noiseMs) this.noise.shift();

    let fired = false;
    let press = 0; // 0..1: how close the thumb is to firing (for the on-screen meter)
    if (this.frames <= cfg.warmupFrames || flipped) {
      this.armed = true;
      this.win = [{ t: tMs, a, b }];
      this.held = 0;
    } else if (this.armed) {
      this.win.push({ t: tMs, a, b });
      while (this.win.length > 1 && tMs - this.win[0].t > cfg.triggerWindowMs) this.win.shift();

      // Firm trigger: against the peak of the window.
      let peakA = 0, peakB = 0;
      for (const w of this.win) { peakA = Math.max(peakA, w.a); peakB = Math.max(peakB, w.b); }
      const ra = a / (peakA || 1e-6), rb = b / (peakB || 1e-6);
      const firm = peakB > cfg.minCocked && ra * rb < cfg.fireRatio && peakA - a + (peakB - b) > cfg.minDrop
        && speed < cfg.maxFireSpeed;

      // Light trigger: against where the thumb has been resting – the median of the window,
      // leaving out the newest two frames (they may already be part of the press).
      let light = false;
      const rest = this.win.filter((w) => tMs - w.t >= 60);
      if (rest.length >= 5) {
        const restA = median(rest.map((w) => w.a)), restB = median(rest.map((w) => w.b));
        const da = restA - a, db = restB - b, drop = da + db;
        // How far the resting thumb is above its pressed position = the travel it has left.
        const lift = Math.max(0, restA - cfg.pressedA) + Math.max(0, restB - cfg.pressedB);
        // The tracker's own jitter around the resting level in the last second and a half
        // (frames from 130 ms ago and older, so a press does not hide behind its own start).
        const past = this.noise.filter((n) => tMs - n.t >= 130);
        const jitter = past.length >= 10 ? percentile(past.map((n) => Math.abs(n.v)), 0.8) : cfg.lightDrop / cfg.noiseFactor;
        // A sudden fit of the tracker shows as jumps both ways; a press only goes down. So the
        // drop must also clearly beat the largest upward jump of the last moment.
        let jump = 0;
        for (const n of this.noise) if (tMs - n.t <= cfg.burstMs) jump = Math.max(jump, -n.v);
        const need = Math.max(cfg.noiseFactor * jitter, cfg.burstFactor * jump, clamp(cfg.lightFrac * lift, cfg.lightMinDrop, cfg.lightDrop));
        const steady = poseChange < cfg.calmPose && speed < cfg.lightMaxSpeed;
        light = lift > cfg.minLift && drop > need
          && da > cfg.lightShare * drop && db > cfg.lightShare * drop
          && steady;
        this.noise.push({ t: tMs, v: drop });
        if (lift > cfg.minLift && steady) press = clamp(drop / need, 0, 1);
      }
      this.held = light ? this.held + 1 : 0;
      if (peakB > cfg.minCocked && speed < cfg.maxFireSpeed) {
        // the firm trigger's progress: how much of its two conditions is met
        press = Math.max(press, clamp(Math.min((1 - ra * rb) / (1 - cfg.fireRatio), (peakA - a + (peakB - b)) / cfg.minDrop), 0, 1));
      }

      if (firm || this.held >= cfg.lightHold) {
        fired = true;
        this.armed = false;
        this.held = 0;
        this.fire = { t: tMs, peakA, peakB, lowA: a, lowB: b };
        // the press itself is not jitter
        while (this.noise.length && tMs - this.noise.at(-1).t < 250) this.noise.pop();
      }
    } else {
      // Ready again once the thumb is on its way back up (either reading), or after a moment.
      const f = this.fire;
      f.lowA = Math.min(f.lowA, a);
      f.lowB = Math.min(f.lowB, b);
      const upA = a - f.lowA > Math.max(cfg.minRise, (f.peakA - f.lowA) * cfg.rearmFrac);
      const upB = b - f.lowB > Math.max(cfg.minRise, (f.peakB - f.lowB) * cfg.rearmFrac);
      if (upA || upB || tMs - f.t > cfg.rearmMs) {
        this.armed = true;
        this.win = [{ t: tMs, a, b }];
      }
    }

    let fireX = this.x, fireY = this.y;
    if (fired) {
      // Average of where the hand aimed shortly before the thumb started to move.
      const to = tMs - cfg.aimLatchMs, from = to - cfg.aimLatchSpanMs;
      let sx = 0, sy = 0, n = 0, older = this.history[0];
      for (const h of this.history) {
        if (h.t <= to) older = h;
        if (h.t >= from && h.t <= to) { sx += h.x; sy += h.y; n++; }
      }
      fireX = n ? sx / n : older.x;
      fireY = n ? sy / n : older.y;
    }

    return {
      present: true,
      x: this.x,
      y: this.y,
      fired,
      fireX,
      fireY,
      armed: this.armed,
      thumb: a,
      thumbReach: b,
      press: fired ? 1 : press,
      poseChange,
      box,
    };
  }
}

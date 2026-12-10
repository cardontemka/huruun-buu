// Webcam + MediaPipe HandLandmarker. Call poll() once per animation frame.
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { GestureInterpreter } from './gesture.js';

const asset = (path) => new URL(path, document.baseURI).href;
const LOCAL_WASM = asset('mediapipe/wasm');
const LOCAL_MODEL = asset('models/hand_landmarker.task');
const REMOTE_MODEL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

const CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];

export class HandTracker {
  /**
   * @param {HTMLVideoElement} video
   * @param {HTMLCanvasElement} overlay  canvas laid over the (CSS-mirrored) video preview
   */
  constructor(video, overlay) {
    this.video = video;
    this.overlay = overlay;
    this.ctx = overlay.getContext('2d');
    this.gesture = new GestureInterpreter();
    this.landmarker = null;
    this.delegate = null;
    this.cameraReady = false;
    this.running = false;
    this.lastVideoTime = -1;
    // Camera frames are counted with requestVideoFrameCallback where the browser has it.
    this.countsFrames = false;
    this.frameCount = 0;
    this.lastFrame = 0;
    this.frameTime = 0;     // capture timestamp of the newest frame, ms
    this.lastFrameTime = 0;
    this.lastPoll = 0;
    this.minInterval = 0;
    this.clock = 0;         // time base handed to the gesture logic, ms
    this.lastSeen = -Infinity;
    this.fireFlash = 0;
    /** Latest interpreted hand state. */
    this.hand = { present: false, x: 0.5, y: 0.5, armed: false, thumb: 0, press: 0, box: null };
    /** Called with (x, y) in 0..1 screen space when the trigger gesture fires. */
    this.onFire = null;
    this._modelPromise = null;
  }

  loadModel() {
    if (!this._modelPromise) {
      this._modelPromise = this._loadModel().catch((err) => {
        this._modelPromise = null;
        throw err;
      });
    }
    return this._modelPromise;
  }

  async _loadModel() {
    const fileset = await FilesetResolver.forVisionTasks(LOCAL_WASM);
    const attempts = [
      [LOCAL_MODEL, 'GPU'],
      [LOCAL_MODEL, 'CPU'],
      [REMOTE_MODEL, 'GPU'],
      [REMOTE_MODEL, 'CPU'],
    ];
    let lastError;
    for (const [modelAssetPath, delegate] of attempts) {
      try {
        this.landmarker = await HandLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath, delegate },
          runningMode: 'VIDEO',
          numHands: 1,
          // A hand pointing straight at the camera is the hardest pose for the tracker; lower
          // thresholds keep hold of it (measured: far fewer drop-outs than at 0.5–0.6). The
          // gesture logic does its own checks before trusting a frame as a trigger pull.
          minHandDetectionConfidence: 0.4,
          minHandPresenceConfidence: 0.4,
          minTrackingConfidence: 0.4,
        });
        this.delegate = delegate;
        return;
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError;
  }

  async startCamera() {
    if (this.cameraReady) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('getUserMedia is not available');
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
    });
    this.video.srcObject = stream;
    await this.video.play();
    const { videoWidth: w, videoHeight: h } = this.video;
    if (w && h) {
      this.video.parentElement.style.aspectRatio = `${w} / ${h}`;
      this.gesture.cfg.aspect = w / h;
    }
    // Count the frames the camera really delivers. A live stream's `currentTime` runs with the
    // clock, so on a 60 Hz display every 30 fps camera frame would otherwise be analysed twice:
    // double the work, and duplicated samples that blunt the jitter and glitch filters.
    if (typeof this.video.requestVideoFrameCallback === 'function') {
      const onFrame = (_now, meta) => {
        this.frameCount += 1;
        this.frameTime = (meta?.mediaTime ?? 0) * 1000;
        this.video.requestVideoFrameCallback(onFrame);
      };
      this.video.requestVideoFrameCallback(onFrame);
      this.countsFrames = true;
    } else {
      // Older browsers: pace the analysis by the camera's frame rate instead.
      const fps = stream.getVideoTracks()[0]?.getSettings?.().frameRate || 30;
      this.minInterval = 1000 / fps - 5;
    }
    this.cameraReady = true;
  }

  start() {
    this.running = true;
  }

  /** Make the spot where the fingertip is right now the centre of the screen. */
  recenter() {
    this.gesture.recenter();
  }

  stop() {
    this.running = false;
    this.gesture.lost();
    this.hand.present = false;
  }

  /** Run detection if the camera produced a new frame. Cheap no-op otherwise. */
  poll(now) {
    if (!this.running || !this.landmarker || !this.cameraReady) return;
    const video = this.video;
    if (video.readyState < 2) return;
    if (this.countsFrames) {
      if (this.frameCount === this.lastFrame) return;
      this.lastFrame = this.frameCount;
    } else {
      if (video.currentTime === this.lastVideoTime || now - this.lastPoll < this.minInterval) return;
      this.lastVideoTime = video.currentTime;
    }
    // The gesture filters need the true time between camera frames. `now` only ticks with the
    // display (16.7 ms steps), so use the frames' own timestamps when they look sane.
    const wall = now - this.lastPoll;
    const media = this.frameTime - this.lastFrameTime;
    this.clock += this.countsFrames && media > 4 && media < 250 && Math.abs(media - wall) < 60 ? media : Math.max(wall, 1);
    this.lastPoll = now;
    this.lastFrameTime = this.frameTime;

    let result;
    try {
      result = this.landmarker.detectForVideo(video, now);
    } catch (err) {
      console.warn('Hand detection failed for a frame', err);
      return;
    }

    const lm = result?.landmarks?.[0];
    if (!lm) {
      this.gesture.lost();
      this.hand.present = false;
      this._draw(null, now);
      return;
    }

    const handedness = (result.handedness ?? result.handednesses)?.[0]?.[0]?.categoryName;
    const g = this.gesture.update(lm, result.worldLandmarks?.[0], this.clock, { handedness });
    this.lastSeen = now;
    Object.assign(this.hand, {
      present: true, x: g.x, y: g.y, armed: g.armed, thumb: g.thumb, press: g.press, box: g.box,
    });
    if (g.fired) {
      this.fireFlash = now;
      this.onFire?.(g.fireX, g.fireY);
    }
    this._draw(lm, now);
  }

  _draw(lm, now) {
    const canvas = this.overlay;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(canvas.clientWidth * dpr);
    const h = Math.round(canvas.clientHeight * dpr);
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = this.ctx;
    ctx.clearRect(0, 0, w, h);

    // The part of the picture that maps onto the screen: fingertip at its edge = crosshair at
    // the screen's edge.
    const box = this.gesture.box();
    ctx.lineWidth = 1 * dpr;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
    ctx.setLineDash([5 * dpr, 4 * dpr]);
    ctx.strokeRect((1 - box.x - box.w) * w, box.y * h, box.w * w, box.h * h);
    ctx.setLineDash([]);
    if (!lm) return;

    const px = (p) => (1 - p.x) * w; // preview is mirrored
    const py = (p) => p.y * h;
    const flashing = now - this.fireFlash < 140;

    ctx.lineCap = 'round';
    ctx.lineWidth = 2 * dpr;
    ctx.strokeStyle = 'rgba(77, 243, 255, 0.75)';
    ctx.beginPath();
    for (const [a, b] of CONNECTIONS) {
      if (a >= 1 && b <= 4) continue; // thumb drawn separately
      ctx.moveTo(px(lm[a]), py(lm[a]));
      ctx.lineTo(px(lm[b]), py(lm[b]));
    }
    ctx.stroke();

    // Thumb = the trigger: white flash on fire, green when ready, amber just after a shot
    // (until the thumb comes back up).
    ctx.lineWidth = 3.5 * dpr;
    ctx.strokeStyle = flashing ? '#ffffff' : this.hand.armed ? '#7dff9a' : '#ffb02e';
    ctx.beginPath();
    ctx.moveTo(px(lm[1]), py(lm[1]));
    for (let i = 2; i <= 4; i++) ctx.lineTo(px(lm[i]), py(lm[i]));
    ctx.stroke();

    // Index fingertip = the aim point.
    ctx.fillStyle = flashing ? '#ffffff' : '#ff3df0';
    ctx.beginPath();
    ctx.arc(px(lm[8]), py(lm[8]), (flashing ? 7 : 5) * dpr, 0, Math.PI * 2);
    ctx.fill();

    // Trigger meter on the right edge: how far the thumb has come toward firing. Full = shot.
    const bw = 5 * dpr, bh = h - 12 * dpr, bx = w - bw - 5 * dpr, by = 6 * dpr;
    const level = flashing ? 1 : this.hand.armed ? this.hand.press : 0;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = flashing ? '#ffffff' : '#7dff9a';
    ctx.fillRect(bx, by + bh * (1 - level), bw, bh * level);
  }
}

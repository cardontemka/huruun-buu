// Entry point: wires the HUD, input (hand gestures or mouse) and the game together.
import '@fontsource/exo-2/500.css';
import '@fontsource/exo-2/700.css';
import '@fontsource/exo-2/800.css';
import '@fontsource/exo-2/900.css';
import './style.css';
import { Game, MAX_LIVES } from './game.js';
import { HandTracker } from './hand.js';
import { AudioFX } from './audio.js';

const $ = (id) => document.getElementById(id);
const fmt = new Intl.NumberFormat('en-US');

const els = {
  score: $('score'),
  combo: $('combo'),
  comboMult: $('combo-mult'),
  comboCount: $('combo-count'),
  comboFill: $('combo-fill'),
  waveLabel: $('wave-label'),
  waveFill: $('wave-fill'),
  boss: $('boss'),
  bossFill: $('boss-fill'),
  lives: $('lives'),
  banner: $('banner'),
  popups: $('popups'),
  hint: $('hint'),
  danger: $('danger'),
  damage: $('damage'),
  crosshair: $('crosshair'),
  camPanel: $('cam-panel'),
  camStatus: $('cam-status'),
  menuStatus: $('menu-status'),
  menuBest: $('menu-best'),
  btnCamera: $('btn-camera'),
  btnStart: $('btn-start'),
  btnMouse: $('btn-mouse'),
  btnSound: $('btn-sound'),
};

function retrigger(el, cls) {
  el.classList.remove(cls);
  void el.offsetWidth; // restart the CSS animation
  el.classList.add(cls);
}

// ---------------------------------------------------------------------------
// HUD – the game calls these; each one only touches the DOM when a value changes.
// ---------------------------------------------------------------------------
const cache = {};
const changed = (key, value) => (cache[key] === value ? false : ((cache[key] = value), true));

for (let i = 0; i < MAX_LIVES; i++) els.lives.appendChild(document.createElement('i'));

const ui = {
  setScore(n) {
    if (!changed('score', n)) return;
    els.score.textContent = fmt.format(n);
    if (n > 0) retrigger(els.score, 'bump');
  },
  setLives(n) {
    [...els.lives.children].forEach((pip, i) => pip.classList.toggle('on', i < n));
    els.lives.classList.toggle('low', n <= 1);
  },
  setWave(n, progress) {
    if (changed('wave', n)) els.waveLabel.textContent = `Давалгаа ${n}`;
    const pct = Math.round(Math.max(0, Math.min(1, progress)) * 100);
    if (changed('waveFill', pct)) els.waveFill.style.width = `${pct}%`;
  },
  setCombo(combo, mult, frac) {
    if (changed('comboOn', combo >= 2)) els.combo.classList.toggle('on', combo >= 2);
    if (changed('combo', combo)) els.comboCount.textContent = `Комбо ${combo}`;
    if (changed('mult', mult)) {
      els.comboMult.textContent = `×${mult}`;
      if (mult > 1) retrigger(els.comboMult, 'up');
    }
    const pct = Math.round(frac * 100);
    if (changed('comboFill', pct)) els.comboFill.style.width = `${pct}%`;
  },
  setBoss(frac) {
    if (changed('bossOn', frac !== null)) els.boss.hidden = frac === null;
    if (frac !== null) els.bossFill.style.width = `${Math.round(frac * 100)}%`;
  },
  setDanger(level) {
    const v = Math.round(level * 20) / 20;
    if (changed('danger', v)) els.danger.style.opacity = String(v);
  },
  damage() {
    retrigger(els.damage, 'hit');
  },
  setLock(locked) {
    if (changed('lock', locked)) els.crosshair.classList.toggle('locked', locked);
  },
  popup(x, y, text, sub, cls) {
    if (els.popups.childElementCount > 14) els.popups.firstElementChild.remove();
    const el = document.createElement('div');
    el.className = `popup ${cls || ''}`;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.textContent = text;
    if (sub) {
      const small = document.createElement('small');
      small.textContent = sub;
      el.appendChild(small);
    }
    el.addEventListener('animationend', () => el.remove());
    els.popups.appendChild(el);
  },
  banner(title, sub = '', cls = '') {
    els.banner.className = cls;
    els.banner.firstElementChild.textContent = title;
    els.banner.lastElementChild.textContent = sub;
    retrigger(els.banner, 'show');
  },
  gameOver(stats) {
    $('over-eyebrow').textContent = stats.isBest ? 'Шинэ дээд оноо!' : 'Тоглоом дууслаа';
    $('over-eyebrow').classList.toggle('record', stats.isBest);
    $('over-score').textContent = fmt.format(stats.score);
    $('over-best').textContent = fmt.format(stats.best);
    $('st-wave').textContent = stats.wave;
    $('st-kills').textContent = stats.kills;
    $('st-acc').textContent = `${stats.accuracy}%`;
    $('st-combo').textContent = stats.bestCombo;
    setState('over');
  },
};

// ---------------------------------------------------------------------------
// Core objects
// ---------------------------------------------------------------------------
const audio = new AudioFX();
const game = new Game($('scene'), ui, audio);
const tracker = new HandTracker($('cam'), $('cam-overlay'));

let state = 'menu'; // menu | playing | paused | over
let control = null; // 'hand' | 'mouse' – how the current run is aimed
let screenOpenedAt = 0;
let handLostSince = 0;
const aim = { x: 0.5, y: 0.5 };
const mouse = { x: 0.5, y: 0.5 };

const HAND_ASSIST = 0.065; // radians of aim tolerance – hands are shakier than a mouse
const MOUSE_ASSIST = 0.02;

function setState(next) {
  state = next;
  document.body.dataset.state = next;
  $('menu').hidden = next !== 'menu';
  $('pause').hidden = next !== 'paused';
  $('over').hidden = next !== 'over';
  screenOpenedAt = performance.now();
  if (next === 'menu') els.menuBest.textContent = fmt.format(game.best);
  if (next !== 'playing') els.hint.classList.remove('show');
  syncTracker();
}

function setControl(mode) {
  control = mode;
  document.body.dataset.control = mode || '';
  syncTracker();
}

/** The tracker runs whenever the camera is on, except during a mouse-controlled run. */
function syncTracker() {
  if (!tracker.cameraReady || !tracker.landmarker) return;
  const mouseRun = control === 'mouse' && (state === 'playing' || state === 'paused' || state === 'over');
  if (mouseRun) tracker.stop();
  else tracker.start();
  els.camPanel.hidden = mouseRun;
}

function setStatus(text, cls = '') {
  els.menuStatus.textContent = text;
  els.menuStatus.className = `status ${cls}`;
}

// ---------------------------------------------------------------------------
// Flow
// ---------------------------------------------------------------------------
function cameraErrorText(err) {
  switch (err?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Камерын зөвшөөрөл олгогдсонгүй. Хөтчийн хаягийн мөрөн дэх камерын тохиргооноос зөвшөөрөөд дахин оролдоно уу — эсвэл хулганаар тоглоорой.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'Камер олдсонгүй. Камераа холбоод дахин оролдоно уу — эсвэл хулганаар тоглоорой.';
    case 'NotReadableError':
      return 'Камерыг өөр програм ашиглаж байна. Түүнийг хаагаад дахин оролдоно уу.';
    default:
      return 'Камер нээгдсэнгүй. Дахин оролдох эсвэл хулганаар тоглоорой.';
  }
}

async function enableCamera() {
  audio.unlock();
  els.btnCamera.disabled = true;
  setStatus('Камерын зөвшөөрөл хүлээж байна…');
  try {
    await tracker.startCamera();
  } catch (err) {
    console.warn(err);
    setStatus(cameraErrorText(err), 'error');
    els.btnCamera.disabled = false;
    return;
  }
  setStatus('Гар таних загварыг ачаалж байна…');
  try {
    await tracker.loadModel();
  } catch (err) {
    console.error(err);
    setStatus('Гар таних загвар ачаалагдсангүй. Хуудсаа дахин ачаалах эсвэл хулганаар тоглоорой.', 'error');
    els.btnCamera.disabled = false;
    return;
  }
  els.btnCamera.hidden = true;
  els.btnStart.hidden = false;
  setControl('hand');
  setStatus('Бэлэн! Гараа камерт харуулаад ЭХЛЭХ товчийг онилж буудаарай (эсвэл Space дар).', 'ok');
}

function startGame(mode) {
  audio.unlock();
  setControl(mode);
  game.start();
  setState('playing');
}

function toMenu() {
  game.toIdle();
  if (tracker.cameraReady && tracker.landmarker) setControl('hand');
  setState('menu');
}

function togglePause() {
  if (state === 'playing') {
    setState('paused');
    audio.pauseMusic();
  } else if (state === 'paused') {
    setState('playing');
    audio.resumeMusic();
  }
}

function toggleSound() {
  audio.unlock();
  audio.setMuted(!audio.muted);
  els.btnSound.textContent = audio.muted ? 'Дуу: унтраалттай' : 'Дуу: асаалттай';
}

els.btnCamera.addEventListener('click', enableCamera);
els.btnStart.addEventListener('click', () => startGame('hand'));
els.btnMouse.addEventListener('click', () => startGame('mouse'));
$('btn-retry').addEventListener('click', () => startGame(control || 'mouse'));
$('btn-menu').addEventListener('click', toMenu);
$('btn-quit').addEventListener('click', toMenu);
$('btn-resume').addEventListener('click', togglePause);
$('btn-pause').addEventListener('click', togglePause);
els.btnSound.addEventListener('click', toggleSound);

window.addEventListener('keydown', (ev) => {
  if (ev.repeat) return;
  if (ev.code === 'Space' || ev.code === 'Enter') {
    if (ev.target instanceof HTMLButtonElement) return; // the focused button handles it
    ev.preventDefault();
    if (state === 'menu') (els.btnStart.hidden ? els.btnCamera : els.btnStart).click();
    else if (state === 'over') $('btn-retry').click();
    else if (state === 'paused') togglePause();
  } else if (ev.code === 'KeyP' || ev.code === 'Escape') {
    togglePause();
  } else if (ev.code === 'KeyM') {
    toggleSound();
  } else if (ev.code === 'KeyC') {
    tracker.recenter(); // where the fingertip is now becomes the centre of the screen
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && state === 'playing') togglePause();
});

// ---------------------------------------------------------------------------
// Input: aiming and firing
// ---------------------------------------------------------------------------
window.addEventListener('pointermove', (ev) => {
  mouse.x = ev.clientX / window.innerWidth;
  mouse.y = ev.clientY / window.innerHeight;
});

window.addEventListener('pointerdown', (ev) => {
  if (state !== 'playing' || control !== 'mouse' || ev.button !== 0) return;
  if (ev.target.closest('button')) return;
  mouse.x = ev.clientX / window.innerWidth;
  mouse.y = ev.clientY / window.innerHeight;
  if (game.shoot(mouse.x, mouse.y, MOUSE_ASSIST)) retrigger(els.crosshair, 'fire');
});

/** Find a "shootable" menu button near a screen position (a little forgiving). */
function shootableAt(nx, ny) {
  const x = nx * window.innerWidth;
  const y = ny * window.innerHeight;
  for (const [dx, dy] of [[0, 0], [-26, 0], [26, 0], [0, -26], [0, 26]]) {
    const hit = document.elementFromPoint(x + dx, y + dy)?.closest('[data-shoot]');
    if (hit && !hit.disabled) return hit;
  }
  return null;
}

tracker.onFire = (fx, fy) => {
  retrigger(els.crosshair, 'fire');
  if (state === 'playing') {
    if (control === 'hand') game.shoot(fx, fy, HAND_ASSIST);
    return;
  }
  // On menu screens a shot "presses" the button under the crosshair. The short grace
  // period stops a shot meant for an enemy from instantly restarting the game.
  const button = performance.now() - screenOpenedAt > 900 ? shootableAt(fx, fy) || shootableAt(aim.x, aim.y) : null;
  if (button) {
    audio.click();
    button.classList.add('shot');
    setTimeout(() => {
      button.classList.remove('shot');
      button.click();
    }, 110);
  } else if (state === 'menu') {
    game.shoot(fx, fy); // just for fun: lets the player try the gesture
  }
};

let aimedButton = null;

function updateAim(dt, now) {
  const hand = tracker.hand;
  const handActive = tracker.running && control !== 'mouse';
  let visible = false;
  let lost = false;

  if (handActive) {
    if (hand.present) {
      const k = 1 - Math.exp(-dt * 45); // eases 30 fps camera samples up to display rate
      aim.x += (hand.x - aim.x) * k;
      aim.y += (hand.y - aim.y) * k;
      handLostSince = 0;
      visible = true;
    } else {
      if (!handLostSince) handLostSince = now;
      visible = lost = state === 'playing';
    }
    const tracking = hand.present;
    if (changed('tracking', tracking)) els.camPanel.classList.toggle('tracking', tracking);
    const label = tracking ? 'Гар илэрлээ' : 'Гар харагдахгүй байна';
    if (changed('camStatus', label)) els.camStatus.textContent = label;
  } else if (control === 'mouse' && state === 'playing') {
    aim.x = mouse.x;
    aim.y = mouse.y;
    visible = true;
  }

  const showHint = handActive && state === 'playing' && handLostSince && now - handLostSince > 700;
  if (changed('hint', !!showHint)) els.hint.classList.toggle('show', !!showHint);

  if (changed('chOn', visible)) els.crosshair.classList.toggle('on', visible);
  if (changed('chLost', lost)) els.crosshair.classList.toggle('lost', lost);
  els.crosshair.style.transform = `translate3d(${aim.x * window.innerWidth}px, ${aim.y * window.innerHeight}px, 0)`;

  // Highlight the menu button being aimed at.
  const target = handActive && hand.present && state !== 'playing' ? shootableAt(aim.x, aim.y) : null;
  if (target !== aimedButton) {
    aimedButton?.classList.remove('aimed');
    target?.classList.add('aimed');
    aimedButton = target;
  }

  const assist = control === 'mouse' ? MOUSE_ASSIST : HAND_ASSIST;
  game.setAim(aim.x, aim.y, visible && !lost, assist);
}

// ---------------------------------------------------------------------------
// Main loop
// ---------------------------------------------------------------------------
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  tracker.poll(now);
  updateAim(dt, now);
  if (state !== 'paused') game.update(dt);
  game.render();
}

ui.setLives(MAX_LIVES);
setState('menu');
requestAnimationFrame(frame);

// Warm up the hand model in the background so "Камер асаах" feels instant.
tracker.loadModel().catch((err) => console.warn('Hand model preload failed; will retry on demand.', err));

// Handy for debugging from the console.
window.__game = { game, tracker, audio, ui };

// Copies the MediaPipe WASM runtime into public/ and downloads the hand model,
// so the game runs fully offline after `npm install`.
import { copyFile, mkdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const wasmSrc = join(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const wasmDst = join(root, 'public/mediapipe/wasm');
const modelDst = join(root, 'public/models/hand_landmarker.task');
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

const exists = (p) => stat(p).then(() => true, () => false);

await mkdir(wasmDst, { recursive: true });
for (const file of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) {
  await copyFile(join(wasmSrc, file), join(wasmDst, file));
}
console.log('✓ MediaPipe WASM → public/mediapipe/wasm');

if (await exists(modelDst)) {
  console.log('✓ hand_landmarker.task already present');
} else {
  try {
    const res = await fetch(MODEL_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await mkdir(dirname(modelDst), { recursive: true });
    await writeFile(modelDst, Buffer.from(await res.arrayBuffer()));
    console.log('✓ hand_landmarker.task → public/models');
  } catch (err) {
    console.warn(`! Could not download the hand model (${err.message}). The game will load it from the network at runtime instead.`);
  }
}

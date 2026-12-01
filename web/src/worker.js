// Worker de reconnaissance : modèle ONNX (WebAssembly) + recherche dans l'index.
// Tourne hors du fil principal pour que la caméra et l'interface restent fluides.
import * as ort from 'onnxruntime-web/wasm';
import { pixelsToTensor } from '../../shared/preprocess.js';
import { poolOutputs, topK } from '../../shared/embed.js';
import { decodeIndex } from '../../shared/index-format.js';

let session = null;
let index = null;
let cfg = null;
let inputName = null;

async function run(tensor) {
  const input = new ort.Tensor('float32', tensor, [1, 3, cfg.inputH, cfg.inputW]);
  const out = await session.run({ [inputName]: input });
  const plain = {};
  for (const [k, v] of Object.entries(out)) plain[k] = { data: v.data, dims: v.dims };
  const vec = poolOutputs(plain, cfg.pooling);
  for (const v of Object.values(out)) v.dispose?.();
  return vec;
}

// Les fils d'exécution de WebAssembly (pthreads) relancent ce même script sous le nom
// "em-pthread" : dans ce cas on laisse onnxruntime gérer les messages.
const isPthread = typeof self.name === 'string' && self.name.startsWith('em-pthread');

const handler = async ({ data }) => {
  const { type, reqId } = data;
  try {
    if (type === 'init') {
      cfg = data.cfg;
      // Le fichier .wasm est résolu par Vite (asset haché, donc mis en cache sans risque de version périmée).
      ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
      ort.env.logLevel = 'error';
      session = await ort.InferenceSession.create(new Uint8Array(data.model), {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      });
      inputName = session.inputNames[0];
      index = decodeIndex(data.index);
      const t0 = performance.now();
      await run(new Float32Array(3 * cfg.inputW * cfg.inputH));
      self.postMessage({ reqId, ok: true, warmupMs: performance.now() - t0, count: index.count, threads: ort.env.wasm.numThreads });
      return;
    }
    if (type === 'query') {
      const t0 = performance.now();
      const px = new Uint8ClampedArray(data.pixels);
      const tensor = pixelsToTensor(px, cfg.inputW, cfg.inputH, cfg.mean, cfg.std, 4);
      const vec = await run(tensor);
      const t1 = performance.now();
      const top = topK(vec, index, data.k || 12);
      self.postMessage({
        reqId,
        ok: true,
        top: top.map((t) => ({ id: t.id, score: t.score })),
        inferMs: t1 - t0,
        totalMs: performance.now() - t0,
      });
      return;
    }
    throw new Error(`message inconnu: ${type}`);
  } catch (err) {
    self.postMessage({ reqId, ok: false, error: String(err?.message || err) });
  }
};

if (!isPthread) self.onmessage = handler;

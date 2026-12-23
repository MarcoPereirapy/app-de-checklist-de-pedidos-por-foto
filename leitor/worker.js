// Roda os modelos de leitura fora da tela principal, para o app não travar.
importScripts('ort.wasm.min.js');
const base = self.location.href.replace(/[^/]*$/, '');
let det, rec, letras;

async function bytes(nome) {
  const url = base + nome;
  let r = self.caches ? await caches.match(url) : null;
  if (!r) r = await fetch(url);
  if (!r.ok) throw new Error('Falha ao carregar ' + nome);
  return r.arrayBuffer();
}

let pronto;
function iniciar() {
  return pronto ||= (async () => {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = base;
    ort.env.wasm.wasmBinary = await bytes('ort-wasm-simd-threaded.wasm');
    letras = JSON.parse(new TextDecoder().decode(await bytes('letras.json')));
    det = await ort.InferenceSession.create(new Uint8Array(await bytes('det.onnx')));
    rec = await ort.InferenceSession.create(new Uint8Array(await bytes('rec.onnx')));
  })().catch(e => { pronto = null; throw e; });
}

// RGBA -> tensor BGR normalizado em [-1, 1]
function tensor({ data, width: w, height: h }) {
  const n = w * h, f = new Float32Array(3 * n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    f[i] = data[p + 2] / 127.5 - 1;
    f[i + n] = data[p + 1] / 127.5 - 1;
    f[i + 2 * n] = data[p] / 127.5 - 1;
  }
  return new ort.Tensor('float32', f, [1, 3, h, w]);
}

const tarefas = {
  iniciar,
  async detectar(img) {
    const s = await det.run({ [det.inputNames[0]]: tensor(img) });
    return s[det.outputNames[0]].data;
  },
  async ler(img) {
    const s = (await rec.run({ [rec.inputNames[0]]: tensor(img) }))[rec.outputNames[0]];
    const [, T, C] = s.dims, d = s.data;
    let txt = '', ant = 0, soma = 0, n = 0, num = 1; // num: o algarismo menos seguro
    for (let t = 0; t < T; t++) {
      // Só considera letras usadas em português; o modelo conhece 50 idiomas.
      let mi = 0, mp = -1, ml = '';
      for (const [i, l] of letras) { const p = d[t * C + i]; if (p > mp) { mp = p; mi = i; ml = l; } }
      if (mi && mi !== ant) { txt += ml; soma += mp; n++; if (/\d/.test(ml)) num = Math.min(num, mp); }
      ant = mi;
    }
    return { txt: txt.trim(), conf: n ? soma / n : 0, num };
  }
};

// Uma tarefa por vez, na ordem de chegada.
let fila = Promise.resolve();
onmessage = ({ data: { id, op, arg } }) => {
  fila = fila.then(async () => {
    try { await iniciar(); postMessage({ id, r: await tarefas[op](arg) }); }
    catch (e) { postMessage({ id, erro: String(e?.message || e) }); }
  });
};

// Foto -> linhas do romaneio. Tudo acontece no aparelho.
const ARQUIVOS = [ // tamanhos usados só para a barra de progresso
  ['leitor/det.onnx', 9929594], ['leitor/rec.onnx', 21234383],
  ['leitor/ort-wasm-simd-threaded.wasm', 14848852], ['leitor/letras.json', 2500]
];
const CACHE_LEITOR = 'leitor-v1';

async function baixarLeitor(progresso) {
  if (!self.caches) return;
  const c = await caches.open(CACHE_LEITOR), total = ARQUIVOS.reduce((s, a) => s + a[1], 0);
  let feito = 0;
  for (const [nome, tam] of ARQUIVOS) {
    const url = new URL(nome, document.baseURI).href;
    if (!await c.match(url)) {
      const r = await fetch(url);
      if (!r.ok) throw new Error('Falha ao baixar ' + nome);
      const partes = [], rd = r.body.getReader();
      let n = 0;
      for (let p; !(p = await rd.read()).done;) {
        partes.push(p.value); n += p.value.length;
        progresso?.(Math.min(1, (feito + n) / total));
      }
      await c.put(url, new Response(new Blob(partes)));
    }
    feito += tam;
    progresso?.(Math.min(1, feito / total));
  }
}

let worker, seq = 0;
const espera = new Map();
function pedir(op, arg, transf = []) {
  if (!worker) {
    worker = new Worker('leitor/worker.js');
    worker.onmessage = ({ data }) => {
      const p = espera.get(data.id); espera.delete(data.id);
      data.erro ? p.no(new Error(data.erro)) : p.ok(data.r);
    };
    worker.onerror = e => {
      for (const p of espera.values()) p.no(new Error(e.message || 'O leitor parou'));
      espera.clear(); worker.terminate(); worker = null;
    };
  }
  return new Promise((ok, no) => { espera.set(++seq, { ok, no }); worker.postMessage({ id: seq, op, arg }, transf); });
}

function tela(w, h) {
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  return c;
}
const pixels = c => c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height);

// Recorta um retângulo inclinado (centro cx,cy, tamanho w,h, ângulo a) já endireitado.
function recortar(foto, { cx, cy, w, h, a }, alturaFinal, larguraMax = 1e4) {
  const e = Math.min(alturaFinal / h, larguraMax / w), c = tela(w * e, h * e), g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = 'high';
  g.translate(c.width / 2, c.height / 2); g.scale(e, e); g.rotate(-a); g.translate(-cx, -cy);
  g.drawImage(foto, 0, 0);
  return c;
}

const mediana = v => [...v].sort((a, b) => a - b)[v.length >> 1] ?? 0;

// Mapa de probabilidade -> manchas de texto, com ângulo e tamanho.
function manchas(prob, W, H) {
  const visto = new Uint8Array(W * H), pilha = [], res = [];
  for (let s = 0; s < W * H; s++) {
    if (visto[s] || prob[s] < 0.3) continue;
    const pts = []; let soma = 0;
    visto[s] = 1; pilha.push(s);
    while (pilha.length) {
      const i = pilha.pop(), x = i % W, y = (i / W) | 0;
      pts.push(i); soma += prob[i];
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy, j = Y * W + X;
        if (X >= 0 && Y >= 0 && X < W && Y < H && !visto[j] && prob[j] >= 0.3) { visto[j] = 1; pilha.push(j); }
      }
    }
    if (pts.length < 8 || soma / pts.length < 0.4) continue; // baixo de propósito: um "1" sozinho é pequeno
    let mx = 0, my = 0, xx = 0, yy = 0, xy = 0;
    for (const i of pts) { mx += i % W; my += (i / W) | 0; }
    mx /= pts.length; my /= pts.length;
    for (const i of pts) { const x = i % W - mx, y = ((i / W) | 0) - my; xx += x * x; yy += y * y; xy += x * y; }
    const a = 0.5 * Math.atan2(2 * xy, xx - yy);
    const d = Math.hypot(xx - yy, 2 * xy), along = Math.sqrt((xx + yy + d) / Math.max(1e-6, xx + yy - d));
    res.push({ pts, a, along });
  }
  return res;
}

// Retângulo que envolve a mancha no ângulo a, com a folga que o modelo pede.
function caixa(pts, W, a) {
  const c = Math.cos(a), s = Math.sin(a);
  let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
  for (const i of pts) {
    const x = i % W + .5, y = ((i / W) | 0) + .5, u = x * c + y * s, v = y * c - x * s;
    if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
  }
  let w = u1 - u0 + 1, h = v1 - v0 + 1;
  const f = 1.6 * w * h / (2 * (w + h)), u = (u0 + u1) / 2, v = (v0 + v1) / 2;
  w += 2 * f; h += 2 * f;
  return { cx: u * c - v * s, cy: u * s + v * c, w, h, a };
}

// Junta caixas que estão na mesma linha do papel (ex.: "10 cx" ... "parafuso").
function emLinhas(caixas, a) {
  const c = Math.cos(a), s = Math.sin(a);
  for (const b of caixas) { b.u = b.cx * c + b.cy * s; b.v = b.cy * c - b.cx * s; }
  const linhas = [];
  for (const b of caixas.sort((p, q) => p.v - q.v)) {
    let melhor = null, dist = 1e9;
    for (const l of linhas) {
      const viz = l.reduce((m, o) => Math.abs(o.u - b.u) < Math.abs(m.u - b.u) ? o : m);
      const sobre = Math.min(viz.w, b.w) * .5 > Math.abs(viz.u - b.u); // uma em cima da outra
      const d = Math.abs(viz.v - b.v);
      if (!sobre && d < .5 * Math.min(viz.h, b.h) && d < dist) { melhor = l; dist = d; }
    }
    melhor ? melhor.push(b) : linhas.push([b]);
  }
  for (const l of linhas) l.sort((p, q) => p.u - q.u);
  return linhas.sort((p, q) => mediana(p.map(b => b.v)) - mediana(q.map(b => b.v)));
}

// Trocas comuns em medidas: "somm" -> "50mm", "2,smm" -> "2,5mm"
const medidas = t => t.replace(/(^|\s)([\dsSoO,.]{1,5})(mm|cm|kg)(?=\s|$)/gi, (_, e, n, u) => e + n.replace(/[sS]/g, '5').replace(/[oO]/g, '0') + u);

async function lerFoto(foto, aviso) {
  aviso('Preparando o leitor', 0);
  await pedir('iniciar');
  aviso('Procurando as linhas', .1);
  const e = Math.min(1.5, 1280 / Math.max(foto.width, foto.height));
  const m32 = v => Math.max(32, Math.round(v * e / 32) * 32);
  const p = tela(m32(foto.width), m32(foto.height));
  const g = p.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(foto, 0, 0, p.width, p.height);
  const ex = foto.width / p.width, ey = foto.height / p.height;
  const im = pixels(p), prob = await pedir('detectar', im, [im.data.buffer]);
  const mm = manchas(prob, p.width, p.height), longas = mm.filter(m => m.along > 3);
  const geral = mediana(longas.map(m => m.a));
  if (longas.length > 2 && Math.abs(geral) > Math.PI / 4) return { deitada: true, itens: [] };
  const caixas = mm.map(m => {
    const a = m.along > 3 && Math.abs(m.a - geral) < .2 ? m.a : geral, b = caixa(m.pts, p.width, a);
    return { ...b, cx: b.cx * ex, cy: b.cy * ey, w: b.w * ex, h: b.h * ey };
  });
  const linhas = emLinhas(caixas, geral), itens = [];
  let n = 0;
  // Todo recorte cobre a largura inteira da lista: se a leitura perder uma quantidade, ela ainda aparece na foto.
  const u0 = Math.min(...caixas.map(b => b.u - b.w / 2)), u1 = Math.max(...caixas.map(b => b.u + b.w / 2));
  for (const l of linhas) {
    const textos = [];
    for (const b of l) {
      aviso('Lendo a letra', .2 + .8 * n++ / caixas.length);
      const r = recortar(foto, b, 48, 1600), im = tela(Math.max(48, r.width), 48), g = im.getContext('2d');
      g.fillStyle = '#808080'; g.fillRect(0, 0, im.width, 48); g.drawImage(r, 0, 0, r.width, 48);
      const px = pixels(im), t = await pedir('ler', px, [px.data.buffer]);
      if (t.txt) textos.push(t);
    }
    // Recorte da linha inteira, para a pessoa conferir com a própria letra.
    const c = Math.cos(geral), s = Math.sin(geral);
    const v0 = Math.min(...l.map(b => b.v - b.h / 2)), v1 = Math.max(...l.map(b => b.v + b.h / 2));
    const u = (u0 + u1) / 2, v = (v0 + v1) / 2;
    const img = recortar(foto, { cx: u * c - v * s, cy: u * s + v * c, w: u1 - u0, h: v1 - v0, a: geral }, 96, 900);
    itens.push({
      txt: medidas(textos.map(t => t.txt).join(' ')),
      duvida: !textos.length || Math.min(...textos.map(t => t.conf)) < .85 || Math.min(...textos.map(t => t.num)) < .75,
      imgs: [img.toDataURL('image/jpeg', .72)]
    });
  }
  // Se quase todas as linhas começam com quantidade, a que não começa merece conferência.
  const semQtd = itens.filter(i => !/^\d/.test(i.txt));
  if (semQtd.length && semQtd.length <= itens.length * .4) semQtd.forEach(i => i.duvida = true);
  return { itens };
}

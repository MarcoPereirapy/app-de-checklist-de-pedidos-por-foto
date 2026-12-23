const $ = (s, r = document) => r.querySelector(s), app = $('#app'), dlg = $('#dlg');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const novoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const ic = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const I = {
  volta: ic('M15 4l-8 8 8 8'), lapis: ic('M4 20l1-5L16 4l4 4L9 19z'), x: ic('M5 5l14 14M19 5L5 19'),
  mais: ic('M12 5v.01M12 12v.01M12 19v.01'), ok: ic('M4 12l6 6L20 6')
};

/* ---------- Dados: ficam só neste aparelho (IndexedDB) ---------- */
const banco = new Promise((ok, no) => {
  const r = indexedDB.open('romaneio', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('pedidos', { keyPath: 'id' }); r.result.createObjectStore('fotos', { keyPath: 'id' }); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
async function bd(loja, modo, f) {
  const t = (await banco).transaction(loja, modo), r = f(t.objectStore(loja));
  return new Promise((ok, no) => { t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error); });
}
const falhou = e => { console.error(e); avisar('Não foi possível salvar', 'O celular pode estar sem espaço. Libere espaço e tente de novo.'); };
const salvar = p => bd('pedidos', 'readwrite', s => s.put(p)).catch(falhou);

let pedidos = [], foto = null, destino = null, filtro = 'todos';
const separados = p => p.itens.filter(i => i.ok).length;
const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;

/* ---------- Navegação (o botão voltar do celular funciona) ---------- */
function ir(t, id, troca) { history[troca ? 'replaceState' : 'pushState']({ t, id }, ''); desenhar(); scrollTo(0, 0); }
addEventListener('popstate', () => { if (dlg.open) dlg.close(); desenhar(); });
function desenhar() {
  const { t = 'inicio', id } = history.state || {}, p = pedidos.find(x => x.id === id);
  acordado(t === 'separar');
  if (t === 'preparo' && foto) return telaPreparo();
  if (t === 'revisar' && p) return telaRevisar(p);
  if (t === 'separar' && p) return telaSeparar(p);
  telaInicio();
}

let trava = null;
async function acordado(sim) { // mantém a tela acesa durante a separação
  try {
    if (sim && !trava && document.visibilityState === 'visible') { trava = await navigator.wakeLock.request('screen'); trava.onrelease = () => trava = null; }
    if (!sim && trava) await trava.release();
  } catch { }
}
document.addEventListener('visibilitychange', () => acordado(history.state?.t === 'separar'));

/* ---------- Início ---------- */
let baixado = 0, erroBaixar = false;
function statusLeitor() {
  if (erroBaixar) return 'O leitor não terminou de baixar. Conecte à internet e abra o app de novo.';
  if (baixado < 1) return `Baixando o leitor (só na primeira vez): ${Math.floor(baixado * 100)}%`;
  return navigator.serviceWorker?.controller ? 'Pronto para usar sem internet' : 'Leitor pronto';
}
function telaInicio() {
  app.innerHTML = `<header><h1>Romaneio</h1><p id="status">${statusLeitor()}</p></header><main>${pedidos.length ? pedidos.map(p => {
    const n = separados(p), t = p.itens.length;
    return `<div class="lin"><button class="pedido" data-abrir="${p.id}"><b>${esc(p.nome)}</b><span>${!p.revisado ? 'Falta conferir a leitura' : t && n === t ? 'Tudo separado' : `${n} de ${t} separados`}</span></button>
      <button class="icone" data-menu="${p.id}" aria-label="Opções de ${esc(p.nome)}">${I.mais}</button></div>`;
  }).join('') : '<div class="vazio"><h2>Nenhum pedido ainda</h2><p>Fotografe o romaneio de cima, com boa luz e a folha reta.</p></div>'}</main>
  <footer><button class="leve" data-foto="galeria">Galeria</button><button class="forte" data-foto="camera">Fotografar</button></footer>`;
}

/* ---------- Foto ---------- */
for (const id of ['camera', 'galeria']) $('#' + id).onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  const url = URL.createObjectURL(f);
  try {
    const im = new Image(); im.src = url; await im.decode();
    const k = Math.min(1, 2400 / Math.max(im.naturalWidth, im.naturalHeight));
    foto = tela(im.naturalWidth * k, im.naturalHeight * k);
    const g = foto.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, foto.width, foto.height);
    g.imageSmoothingQuality = 'high'; g.drawImage(im, 0, 0, foto.width, foto.height);
    ir('preparo');
  } catch { avisar('Não consegui abrir essa foto', 'Tente tirar outra foto ou escolher uma imagem JPG ou PNG.'); }
  finally { URL.revokeObjectURL(url); }
};

let q; // quadro de recorte, em frações da foto
function telaPreparo() {
  q = { x0: .02, y0: .02, x1: .98, y1: .98 };
  app.innerHTML = `<header><div class="topo"><button class="icone" data-voltar aria-label="Voltar">${I.volta}</button><h1>Marque os itens</h1></div>
    <p>Arraste os cantos e deixe de fora o cabeçalho e o rodapé.</p></header>
    <main><div id="area"><div class="fora"><i></i></div><div id="quadro">${['x0 y0', 'x1 y0', 'x0 y1', 'x1 y1'].map(c => `<b data-canto="${c}"></b>`).join('')}</div></div></main>
    <footer><button class="leve" data-girar>Girar</button><button class="forte" data-ler>Ler itens</button></footer>`;
  const area = $('#area'); area.prepend(foto);
  const pos = () => {
    const w = (q.x1 - q.x0) * 100 + '%', h = (q.y1 - q.y0) * 100 + '%';
    for (const el of [$('#quadro'), $('.fora i')]) Object.assign(el.style, { left: q.x0 * 100 + '%', top: q.y0 * 100 + '%', width: w, height: h });
    const [a, b, c, d] = area.querySelectorAll('[data-canto]');
    Object.assign(a.style, { left: 0, top: 0 }); Object.assign(b.style, { left: '100%', top: 0 });
    Object.assign(c.style, { left: 0, top: '100%' }); Object.assign(d.style, { left: '100%', top: '100%' });
  };
  pos();
  for (const b of area.querySelectorAll('[data-canto]')) {
    const [cx, cy] = b.dataset.canto.split(' ');
    b.onpointerdown = e => { b.setPointerCapture(e.pointerId); e.preventDefault(); };
    b.onpointermove = e => {
      if (!b.hasPointerCapture(e.pointerId)) return;
      const r = foto.getBoundingClientRect(), lim = (v, a, z) => Math.min(z, Math.max(a, v));
      const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
      q[cx] = cx === 'x0' ? lim(x, 0, q.x1 - .1) : lim(x, q.x0 + .1, 1);
      q[cy] = cy === 'y0' ? lim(y, 0, q.y1 - .05) : lim(y, q.y0 + .05, 1);
      pos();
    };
  }
}
function girar() {
  const n = tela(foto.height, foto.width), g = n.getContext('2d');
  g.translate(n.width, 0); g.rotate(Math.PI / 2); g.drawImage(foto, 0, 0);
  foto = n; telaPreparo();
}

let lendo = false;
async function ler() {
  if (lendo) return;
  lendo = true;
  const w = foto.width, h = foto.height, r = tela((q.x1 - q.x0) * w, (q.y1 - q.y0) * h);
  r.getContext('2d').drawImage(foto, -q.x0 * w, -q.y0 * h);
  abrir('<h2>Lendo o romaneio</h2><p id="passo" role="status"></p><div class="barra" style="background:var(--linha)"><i style="width:0;background:var(--tinta)"></i></div>', true);
  const passo = (t, f) => { const p = $('#passo'); if (p) { p.textContent = t; $('i', dlg).style.width = f * 100 + '%'; } };
  try {
    await baixar;
    if (erroBaixar) await (baixar = iniciarDownload(f => passo('Baixando o leitor', f)));
    if (erroBaixar) throw new Error('download');
    const res = await lerFoto(r, passo);
    dlg.close();
    if (history.state?.t !== 'preparo') return; // a pessoa voltou no meio da leitura
    if (res.deitada) return avisar('A foto parece deitada', 'Toque em Girar até o texto ficar em pé e leia de novo.');
    if (!res.itens.length) return avisar('Não achei nenhuma linha', 'Tente uma foto mais de perto, com boa luz e sem sombra.');
    let p = pedidos.find(x => x.id === destino);
    if (!p) {
      const d = new Date();
      p = { id: novoId(), nome: `Pedido ${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`, criado: +d, itens: [], fotos: [] };
      pedidos.unshift(p);
    }
    p.revisado = false;
    p.itens.push(...res.itens.map(i => ({ id: novoId(), ok: false, ...i })));
    const blob = await new Promise(ok => r.toBlob(ok, 'image/jpeg', .8)), fid = novoId();
    if (blob) { await bd('fotos', 'readwrite', s => s.put({ id: fid, blob })).then(() => p.fotos.push(fid)).catch(falhou); }
    await salvar(p);
    foto = null; ir('revisar', p.id, true);
  } catch (e) {
    console.error(e); if (dlg.open) dlg.close();
    avisar('A leitura não funcionou', erroBaixar ? 'O leitor ainda não foi baixado. Conecte à internet e tente de novo.' : 'Feche outros aplicativos e tente de novo. Se continuar, marque uma área menor da foto.');
  } finally { lendo = false; }
}

/* ---------- Conferir a leitura ---------- */
const letras = i => (i.imgs || []).map(s => `<img class="letra" src="${esc(s)}" alt="Trecho da foto">`).join('');
function telaRevisar(p) {
  app.innerHTML = `<header><div class="topo"><button class="icone" data-voltar aria-label="Voltar">${I.volta}</button><h1>Confira a leitura</h1></div>
    <p>Corrija o texto e apague o que não for item.</p></header>
    <main><p class="dica"><label for="nome">Nome do pedido</label><input id="nome" value="${esc(p.nome)}" enterkeyhint="done"></p>
    ${p.itens.map((i, n) => `<div class="lin rev ${i.duvida ? 'duvidoso' : ''}" data-item="${i.id}">${letras(i)}
      <div><input data-texto value="${esc(i.txt)}" aria-label="Item ${n + 1}" autocomplete="off" enterkeyhint="done"><button class="icone" data-apagar aria-label="Apagar item ${n + 1}">${I.x}</button></div>
      ${i.duvida ? '<span class="duv">Leitura incerta: compare com a foto</span>' : ''}</div>`).join('')}</main>
    <footer><button class="leve" data-novo>Novo item</button><button class="forte" data-comecar>Começar</button></footer>`;
}

/* ---------- Separar ---------- */
function telaSeparar(p) {
  const n = separados(p), t = p.itens.length, vis = p.itens.filter(i => filtro === 'todos' || !i.ok);
  app.innerHTML = `<header><div class="topo"><button class="icone" data-voltar aria-label="Voltar">${I.volta}</button><h1>${esc(p.nome)}</h1>
    <button class="icone" data-menu="${p.id}" aria-label="Opções">${I.mais}</button></div>
    <p role="status">${t && n === t ? 'Tudo separado' : `${n} de ${t} separados`}</p><div class="barra"><i style="width:${t ? n / t * 100 : 0}%"></i></div></header>
    <main><div class="filtro">${[['todos', 'Todos'], ['faltam', `Faltam ${t - n}`]].map(([k, r]) => `<button data-filtro="${k}" aria-pressed="${filtro === k}">${r}</button>`).join('')}</div>
    ${vis.map(i => `<div class="lin ${i.ok ? 'ok' : ''}" data-item="${i.id}"><button class="marca" role="checkbox" aria-checked="${!!i.ok}" aria-label="${esc(i.txt || 'Item da foto')}"><span class="cx">${I.ok}</span>
      <span class="corpo">${letras(i)}<span class="txt">${esc(i.txt)}</span></span></button><button class="icone" data-editar aria-label="Corrigir ${esc(i.txt)}">${I.lapis}</button></div>`).join('')
    || `<div class="vazio"><h2>${t ? 'Tudo separado' : 'Nenhum item'}</h2></div>`}</main>
    <footer><button class="leve" data-novo style="flex:1">Novo item</button></footer>`;
}

/* ---------- Janelas ---------- */
let presa = false;
function abrir(html, fixa) { presa = !!fixa; dlg.innerHTML = html; if (!dlg.open) dlg.showModal(); }
dlg.addEventListener('cancel', e => { if (presa) e.preventDefault(); });
dlg.addEventListener('click', e => { if (e.target === dlg && !presa) dlg.close(); });
dlg.addEventListener('close', () => dlg.querySelectorAll('img[src^=blob]').forEach(i => URL.revokeObjectURL(i.src)));
const FECHAR = '<button class="leve" data-fechar>Fechar</button>';
function avisar(t, m) { abrir(`<h2>${esc(t)}</h2><p>${esc(m)}</p><div class="bts">${FECHAR}</div>`); }

function editar(p, i) {
  const novo = !i, k = novo ? -1 : p.itens.indexOf(i);
  abrir(`<h2>${novo ? 'Novo item' : 'Corrigir item'}</h2>${novo ? '' : letras(i)}<textarea id="campo" rows="2" aria-label="Texto do item">${esc(i?.txt)}</textarea>
    <div class="bts"><button class="forte" id="grava">Salvar</button>${k > 0 ? '<button class="leve" id="junta">Juntar com o item de cima</button>' : ''}
    ${novo ? '' : '<button class="leve perigo" id="tira">Apagar item</button>'}<button data-fechar>Cancelar</button></div>`);
  const fim = () => { dlg.close(); salvar(p); desenhar(); };
  if (novo) $('#campo').focus();
  $('#grava').onclick = () => {
    const txt = $('#campo').value.replace(/\s+/g, ' ').trim();
    if (!txt && !i?.imgs?.length) return $('#campo').focus();
    if (novo) p.itens.push({ id: novoId(), txt, ok: false, imgs: [] }); else { i.txt = txt; i.duvida = false; }
    fim();
  };
  if ($('#junta')) $('#junta').onclick = () => {
    const c = p.itens[k - 1];
    c.txt = `${c.txt} ${$('#campo').value.trim()}`.trim(); c.imgs = [...(c.imgs || []), ...(i.imgs || [])]; c.ok = c.ok && i.ok;
    p.itens.splice(k, 1); fim();
  };
  if ($('#tira')) $('#tira').onclick = () => { p.itens.splice(k, 1); fim(); };
}

function menu(p) {
  const op = (id, r, c = '') => `<button class="leve ${c}" id="${id}">${r}</button>`;
  abrir(`<h2>${esc(p.nome)}</h2><div class="bts">${p.fotos.length ? op('mVer', 'Ver a foto') : ''}${op('mMais', 'Adicionar outra folha')}${op('mRev', 'Editar nome e itens')}${op('mZera', 'Desmarcar tudo')}${op('mTira', 'Apagar pedido', 'perigo')}<button data-fechar>Fechar</button></div>`);
  if ($('#mVer')) $('#mVer').onclick = async () => {
    const fs = (await Promise.all(p.fotos.map(f => bd('fotos', 'readonly', s => s.get(f))))).filter(Boolean);
    abrir(`<div id="foto">${fs.map(f => `<img src="${URL.createObjectURL(f.blob)}" alt="Foto do romaneio">`).join('')}</div><div class="bts">${FECHAR}</div>`);
  };
  $('#mMais').onclick = () => abrir(`<h2>Adicionar outra folha</h2><div class="bts"><button class="forte" data-foto="camera" data-em="${p.id}">Fotografar</button><button class="leve" data-foto="galeria" data-em="${p.id}">Escolher da galeria</button></div>`);
  $('#mRev').onclick = () => { dlg.close(); ir('revisar', p.id); };
  $('#mZera').onclick = () => { p.itens.forEach(i => i.ok = false); dlg.close(); salvar(p); desenhar(); };
  $('#mTira').onclick = () => {
    abrir(`<h2>Apagar ${esc(p.nome)}?</h2><p>A lista e a foto saem deste celular. Não dá para desfazer.</p><div class="bts"><button class="leve perigo" id="sim">Apagar</button><button data-fechar>Cancelar</button></div>`);
    $('#sim').onclick = async () => {
      dlg.close(); pedidos = pedidos.filter(x => x !== p);
      try { await bd('pedidos', 'readwrite', s => s.delete(p.id)); for (const f of p.fotos) await bd('fotos', 'readwrite', s => s.delete(f)); } catch (e) { falhou(e); }
      if (history.state?.t === 'separar') history.back(); else desenhar();
    };
  };
}

/* ---------- Toques ---------- */
document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const d = b.dataset, p = pedidos.find(x => x.id === history.state?.id), i = p?.itens.find(x => x.id === b.closest('[data-item]')?.dataset.item);
  if ('fechar' in d) dlg.close();
  else if ('voltar' in d) history.back();
  else if (d.foto) { destino = d.em || null; if (dlg.open) dlg.close(); $('#' + d.foto).click(); }
  else if (d.abrir) { filtro = 'todos'; ir(pedidos.find(x => x.id === d.abrir).revisado ? 'separar' : 'revisar', d.abrir); }
  else if (d.menu) menu(pedidos.find(x => x.id === d.menu));
  else if ('girar' in d) girar();
  else if ('ler' in d) ler();
  else if ('novo' in d) editar(p);
  else if ('editar' in d) editar(p, i);
  else if (d.filtro) { filtro = d.filtro; desenhar(); }
  else if ('apagar' in d) { p.itens = p.itens.filter(x => x !== i); b.closest('.rev').remove(); salvar(p); }
  else if ('comecar' in d) { p.revisado = true; salvar(p); filtro = 'todos'; ir('separar', p.id, true); }
  else if (b.classList.contains('marca')) { i.ok = !i.ok; navigator.vibrate?.(15); salvar(p); desenhar(); }
});
document.addEventListener('input', e => {
  const p = pedidos.find(x => x.id === history.state?.id); if (!p || history.state.t !== 'revisar' || dlg.open) return;
  if (e.target.id === 'nome') p.nome = e.target.value.trim() || 'Pedido';
  else if ('texto' in e.target.dataset) {
    const el = e.target.closest('[data-item]'), i = p.itens.find(x => x.id === el.dataset.item);
    i.txt = e.target.value; i.duvida = false; el.classList.remove('duvidoso'); $('.duv', el)?.remove();
  } else return;
  salvar(p);
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('.rev input,#nome')) e.target.blur(); });

/* ---------- Partida ---------- */
const mostraStatus = () => { const s = $('#status'); if (s) s.textContent = statusLeitor(); };
async function iniciarDownload(extra) {
  erroBaixar = false;
  try { await baixarLeitor(f => { baixado = Math.min(f, .99); mostraStatus(); extra?.(f); }); baixado = 1; }
  catch (e) { console.error(e); erroBaixar = true; }
  mostraStatus();
}
let baixar = Promise.resolve();
(async () => {
  try { pedidos = (await bd('pedidos', 'readonly', s => s.getAll())).sort((a, b) => b.criado - a.criado); }
  catch (e) { falhou(e); }
  history.replaceState(history.state?.t === 'preparo' ? {} : history.state, ''); desenhar();
  navigator.storage?.persist?.().catch(() => { });
  if (navigator.serviceWorker) {
    navigator.serviceWorker.addEventListener('controllerchange', mostraStatus);
    navigator.serviceWorker.register('sw.js').catch(console.error);
  }
  baixar = iniciarDownload();
})();

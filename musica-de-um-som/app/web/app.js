"use strict";
// 1 som — a página do app. Sem bibliotecas: gravação (MediaRecorder), onda da música
// (Web Audio), envio com progresso (XHR) e acompanhamento do vídeo (polling).

const $ = (id) => document.getElementById(id);
const MAX_GRAV_S = 6;
const INSTRUMENTOS = [
  ["auto", "Automático"], ["piano", "Piano"], ["violao", "Violão"], ["baixo", "Baixo"],
  ["violino", "Violino"], ["flauta", "Flauta"], ["trompete", "Trompete"],
  ["bateria", "Bateria"], ["voz", "Só a voz"],
];
const NOMES = {
  piano: "um piano", violao: "um violão", baixo: "um baixo", violino: "um violino",
  flauta: "uma flauta", trompete: "um trompete", bateria: "uma bateria", voz: "uma voz",
};
const DICAS = {
  auto: "Imite com a voz por 2 a 5 segundos. No automático, o app tenta reconhecer.",
  piano: "Notas curtas e brilhantes: “plin… plin… plin”.",
  violao: "Notas dedilhadas que somem: “dom… dom… dom”.",
  baixo: "Grave e curto: “tum… tum… tum”, bem embaixo.",
  violino: "Uma nota longa e aguda, com vibrato: “iiiiii~”.",
  flauta: "Agudo e soprado, com ar: “fuuuuu”.",
  trompete: "Forte e rasgado, com brilho: “páááá” ou “tãããã”.",
  bateria: "Batidas com a boca: “tum tss tum tss”.",
  voz: "Cante uma nota do jeito que quiser.",
};

const est = {
  aba: "voz",
  escolha: "auto",          // chip tocado
  som: null,                // {id, analise, duracao_s, url}
  musica: null,             // File
  musicaS: 0,
  trabalho: null,           // id em andamento
  pollTimer: null,
};

// ---------------------------------------------------------------- utilidades
function fmtTempo(s) {
  const m = Math.floor(s / 60);
  const r = s - 60 * m;
  return `${m}:${r.toFixed(1).padStart(4, "0").replace(".", ",")}`;
}
function pct(x) { return `${Math.round(100 * x)}%`; }
function mostrarErro(el, msg) { el.textContent = msg; el.hidden = !msg; }
function rotulo(inst) { return (INSTRUMENTOS.find((i) => i[0] === inst) || [inst, inst])[1]; }

async function api(url, opts = {}) {
  const r = await fetch(url, { credentials: "same-origin", ...opts });
  if (r.status === 401) { pedirSenha(); throw new Error("digite a senha do app"); }
  let dados = null;
  try { dados = await r.json(); } catch (_) { /* resposta sem json */ }
  if (!r.ok) throw new Error((dados && (dados.detail || dados.detalhe)) || `erro ${r.status}`);
  return dados;
}

// envio com barra de progresso (fetch não informa o upload)
function enviar(url, form, aoProgresso) {
  return new Promise((ok, falha) => {
    const x = new XMLHttpRequest();
    x.open("POST", url);
    x.withCredentials = true;
    x.upload.onprogress = (e) => e.lengthComputable && aoProgresso && aoProgresso(e.loaded / e.total);
    x.onload = () => {
      let d = null;
      try { d = JSON.parse(x.responseText); } catch (_) { /* nada */ }
      if (x.status === 401) { pedirSenha(); return falha(new Error("digite a senha do app")); }
      if (x.status >= 200 && x.status < 300) ok(d);
      else falha(new Error((d && (d.detail || d.detalhe)) || `erro ${x.status}`));
    };
    x.onerror = () => falha(new Error("sem conexão com o servidor"));
    x.send(form);
  });
}

// ---------------------------------------------------------------- senha
function pedirSenha() {
  const d = $("senha-dlg");
  if (!d.open) d.showModal();
}
$("senha-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const f = new FormData();
  f.append("senha", $("senha").value);
  const r = await fetch("/api/entrar", { method: "POST", body: f, credentials: "same-origin" });
  if (r.ok) { $("senha-dlg").close(); $("senha-erro").hidden = true; carregarLista(); }
  else $("senha-erro").hidden = false;
});

// ---------------------------------------------------------------- 01 · abas e chips
function trocarAba(aba) {
  est.aba = aba;
  $("aba-btn-voz").setAttribute("aria-selected", aba === "voz");
  $("aba-btn-arq").setAttribute("aria-selected", aba === "arq");
  $("aba-voz").hidden = aba !== "voz";
  $("aba-arq").hidden = aba !== "arq";
  est.som = null;
  $("som-pronto").hidden = true;
  mostrarErro($("erro-som"), "");
  atualizar();
}
$("aba-btn-voz").onclick = () => trocarAba("voz");
$("aba-btn-arq").onclick = () => trocarAba("arq");

function desenharChips() {
  const box = $("chips");
  box.innerHTML = "";
  const sug = sugestoes();
  for (const [id, nome] of INSTRUMENTOS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip" + (sug.includes(id) ? " sugerido" : "");
    b.textContent = nome;
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", est.escolha === id);
    b.onclick = () => { est.escolha = id; desenharChips(); mostrarReconhecimento(); atualizar(); };
    box.appendChild(b);
  }
  $("dica-inst").textContent = DICAS[est.escolha];
}

// as duas mais prováveis, quando o automático não teve certeza
function sugestoes() {
  const a = est.som && est.som.analise;
  if (!a || est.aba !== "voz" || est.escolha !== "auto" || a.escolhe_sozinho) return [];
  return Object.entries(a.probabilidades).sort((x, y) => y[1] - x[1]).slice(0, 2).map((x) => x[0]);
}

// o instrumento que vai para o vídeo ("" = modo clássico, som qualquer)
function instrumentoFinal() {
  if (est.aba === "arq") return "";
  const a = est.som && est.som.analise;
  if (est.escolha !== "auto") return est.escolha;
  if (a && a.escolhe_sozinho) return a.reconhecido;
  return "voz";
}

function mostrarReconhecimento() {
  const s = est.som;
  if (!s) return;
  const a = s.analise;
  const voz = est.aba === "voz";
  const fin = instrumentoFinal();
  $("som-pronto").hidden = false;
  $("probs").hidden = !voz;
  $("rec-pct").textContent = voz && a.f0 ? a.nota : "";
  if (!voz) {
    $("rec-rot").textContent = "O som";
    $("rec-nome").textContent = "Corda afinada";
    $("rec-msg").textContent = "O ataque do seu som faz uma corda vibrar. Todas as cópias saem dessa nota.";
  } else {
    $("rec-rot").textContent = est.escolha === "auto" ? "Reconhecido" : "Você escolheu";
    $("rec-nome").textContent = rotulo(fin);
    let msg = "";
    const top = a.reconhecido;
    if (est.escolha === "auto") {
      msg = a.escolhe_sozinho
        ? `Soou como ${rotulo(top).toLowerCase()} (${pct(a.confianca)}). Se não for, toque no certo acima.`
        : "Não deu para ter certeza. Toque no instrumento que você imitou (os marcados são os mais parecidos), ou siga só com a voz.";
    } else if (a.escolhe_sozinho && top !== est.escolha) {
      msg = `Pareceu mais ${rotulo(top).toLowerCase()} (${pct(a.confianca)}), mas vale a sua escolha.`;
    } else {
      msg = `A sua voz vai soar como ${NOMES[fin]}.`;
    }
    $("rec-msg").textContent = msg;
    const ul = $("probs");
    ul.innerHTML = "";
    const ordem = Object.entries(a.probabilidades).sort((x, y) => y[1] - x[1]).slice(0, 4);
    for (const [k, p] of ordem) {
      const li = document.createElement("li");
      li.className = k === top ? "top" : "";
      li.innerHTML = `<span></span><span class="b"><i></i></span><span class="p"></span>`;
      li.children[0].textContent = rotulo(k);
      li.querySelector("i").style.width = pct(p);
      li.children[2].textContent = pct(p);
      ul.appendChild(li);
    }
  }
  $("ouvir-previa").textContent = voz ? `▶ Ouvir como ${rotulo(fin).toLowerCase()}` : "▶ Ouvir a corda";
  $("som-info").textContent = `${s.duracao_s.toFixed(1).replace(".", ",")} s gravados`
    + (voz && a.f0 ? ` · nota ${a.nota} (${Math.round(a.f0)} Hz)` : "");
  sugerirNome();
}

// ---------------------------------------------------------------- 01 · gravar
let grav = null;

async function comecarGravacao() {
  mostrarErro($("erro-som"), "");
  if (!navigator.mediaDevices || !window.MediaRecorder) {
    mostrarErro($("erro-som"), "Este navegador não grava áudio. Use a aba “Enviar um som”.");
    return;
  }
  let stream;
  try {
    // sem cancelamento de eco / supressão de ruído: eles apagam notas longas
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
    });
  } catch (e) {
    mostrarErro($("erro-som"), "Não consegui usar o microfone. Permita o acesso ao microfone e tente de novo.");
    return;
  }
  const tipos = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg;codecs=opus"];
  const mime = tipos.find((t) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || "";
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const partes = [];
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const fonte = ctx.createMediaStreamSource(stream);
  const anal = ctx.createAnalyser();
  anal.fftSize = 1024;
  fonte.connect(anal);
  const buf = new Float32Array(anal.fftSize);
  const t0 = performance.now();
  grav = { rec, stream, ctx, parou: false };
  rec.ondataavailable = (e) => e.data && e.data.size && partes.push(e.data);
  rec.onstop = () => {
    stream.getTracks().forEach((t) => t.stop());
    ctx.close();
    $("gravar").classList.remove("gravando");
    $("nivel").style.width = "0";
    const tipo = rec.mimeType || mime || "audio/webm";
    const ext = tipo.includes("mp4") ? "m4a" : tipo.includes("ogg") ? "ogg" : "webm";
    const blob = new Blob(partes, { type: tipo });
    grav = null;
    enviarSom(blob, `voz.${ext}`);
  };
  rec.start(100);
  $("gravar").classList.add("gravando");
  $("gravar").setAttribute("aria-label", "Parar");
  $("grav-status").textContent = "Gravando… toque para parar";
  const laco = () => {
    if (!grav || grav.parou) return;
    anal.getFloatTimeDomainData(buf);
    let pico = 0;
    for (let i = 0; i < buf.length; i++) pico = Math.max(pico, Math.abs(buf[i]));
    const db = 20 * Math.log10(pico + 1e-6);
    $("nivel").style.width = `${Math.max(0, Math.min(100, (db + 50) * 2))}%`;
    const s = (performance.now() - t0) / 1000;
    $("grav-tempo").textContent = s.toFixed(1).replace(".", ",");
    if (s >= MAX_GRAV_S) pararGravacao();
    else requestAnimationFrame(laco);
  };
  requestAnimationFrame(laco);
}

function pararGravacao() {
  if (!grav || grav.parou) return;
  grav.parou = true;
  $("gravar").setAttribute("aria-label", "Gravar");
  $("grav-status").textContent = "Ouvindo o que você gravou…";
  grav.rec.stop();
}

$("gravar").onclick = () => (grav ? pararGravacao() : comecarGravacao());

$("arq-som").onchange = (e) => {
  const f = e.target.files[0];
  if (f) enviarSom(f, f.name);
};

async function enviarSom(blob, nome) {
  est.som = null;
  $("som-pronto").hidden = true;
  $("gravar").disabled = true;
  $("grav-status").textContent = "Ouvindo o que você gravou…";
  const f = new FormData();
  f.append("arquivo", blob, nome);
  try {
    const d = await enviar("/api/som", f);
    est.som = { ...d, url: URL.createObjectURL(blob) };
    $("grav-status").textContent = "Pronto. Toque para gravar de novo";
    desenharChips();
    mostrarReconhecimento();
  } catch (e) {
    mostrarErro($("erro-som"), e.message);
    $("grav-status").textContent = "Toque para gravar";
  } finally {
    $("gravar").disabled = false;
    $("arq-som").value = "";
    atualizar();
  }
}

// tocar: um só player para tudo (o celular não deixa dois sons ao mesmo tempo)
const player = new Audio();
function tocar(url) {
  pararTrecho();
  player.src = url;
  player.currentTime = 0;
  player.play().catch(() => {});
}
$("ouvir-som").onclick = () => est.som && tocar(est.som.url);
$("ouvir-previa").onclick = () => {
  if (!est.som) return;
  const inst = instrumentoFinal() || "classico";
  tocar(`/api/som/${est.som.id}/previa/${inst}.wav`);
};

// ---------------------------------------------------------------- 02 · a música
const pm = $("player-musica");
let pararEm = null;
let picos = null;

$("arq-musica").onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  mostrarErro($("erro-musica"), "");
  est.musica = f;
  $("musica-nome").textContent = f.name;
  pm.src = URL.createObjectURL(f);
  $("musica-pronta").hidden = false;
  picos = null;
  desenharOnda();
  atualizar();
  try {
    picos = await calcularPicos(f);
    if (!est.musicaS) est.musicaS = picos.dur;
    ajustarLimites();
    desenharOnda();
  } catch (_) {
    // o navegador não decodificou (formato raro): o servidor decodifica mesmo assim
  }
};

pm.addEventListener("loadedmetadata", () => {
  if (isFinite(pm.duration) && pm.duration > 0) {
    est.musicaS = pm.duration;
    if (est.musicaS > 6 * 60 + 1) mostrarErro($("erro-musica"), "Música longa demais: o máximo é 6 minutos.");
    ajustarLimites();
    desenharOnda();
  }
});

async function calcularPicos(f) {
  const ctx = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 2, 44100);
  const buf = await ctx.decodeAudioData(await f.arrayBuffer());
  const x = buf.getChannelData(0);
  const n = 400;
  const passo = Math.max(1, Math.floor(x.length / n));
  const p = new Float32Array(n);
  let max = 1e-9;
  for (let i = 0; i < n; i++) {
    let m = 0;
    const a = i * passo;
    for (let j = a; j < Math.min(a + passo, x.length); j += 4) m = Math.max(m, Math.abs(x[j]));
    p[i] = m;
    max = Math.max(max, m);
  }
  for (let i = 0; i < n; i++) p[i] /= max;
  return { p, dur: buf.duration };
}

function ajustarLimites() {
  const dur = Number($("duracao").value);
  const max = Math.max(0, est.musicaS - dur);
  $("inicio").max = max.toFixed(1);
  if (Number($("inicio").value) > max) $("inicio").value = max;
  $("inicio-txt").textContent = fmtTempo(Number($("inicio").value));
  $("duracao-txt").textContent = `${String(dur).replace(".", ",")} s`;
}

function desenharOnda() {
  const c = $("onda");
  const dpr = window.devicePixelRatio || 1;
  const w = c.clientWidth || 300;
  const h = 96;
  c.width = Math.round(w * dpr);
  c.height = Math.round(h * dpr);
  const g = c.getContext("2d");
  g.scale(dpr, dpr);
  g.clearRect(0, 0, w, h);
  const ini = Number($("inicio").value);
  const dur = Number($("duracao").value);
  const S = est.musicaS || 1;
  // a janela do trecho
  g.fillStyle = "rgba(47,242,200,0.12)";
  g.fillRect((ini / S) * w, 0, Math.max(2, (dur / S) * w), h);
  if (picos) {
    const n = picos.p.length;
    for (let i = 0; i < n; i++) {
      const x = (i / n) * w;
      const t = (i / n) * S;
      const dentro = t >= ini && t <= ini + dur;
      const a = picos.p[i] * (h / 2 - 6);
      g.fillStyle = dentro ? "#2ff2c8" : "rgba(238,241,244,0.35)";
      g.fillRect(x, h / 2 - a, Math.max(1, w / n - 0.6), 2 * a);
    }
  } else {
    g.fillStyle = "rgba(238,241,244,0.35)";
    g.fillRect(0, h / 2 - 1, w, 2);
  }
  g.fillStyle = "#2ff2c8";
  g.fillRect((ini / S) * w, 0, 2, h);
}

// tocar ou arrastar na onda centraliza o trecho ali (vale para dedo e mouse)
let arrastando = false;
function escolherNaOnda(e) {
  if (!est.musicaS) return;
  const r = $("onda").getBoundingClientRect();
  const t = ((e.clientX - r.left) / r.width) * est.musicaS;
  $("inicio").value = Math.max(0, Math.min(Number($("inicio").max), t - Number($("duracao").value) / 2)).toFixed(1);
  ajustarLimites();
  desenharOnda();
}
$("onda").addEventListener("pointerdown", (e) => {
  arrastando = true;
  $("onda").setPointerCapture(e.pointerId);
  escolherNaOnda(e);
});
$("onda").addEventListener("pointermove", (e) => arrastando && escolherNaOnda(e));
["pointerup", "pointercancel"].forEach((ev) => $("onda").addEventListener(ev, () => { arrastando = false; }));
$("inicio").oninput = () => { ajustarLimites(); desenharOnda(); };
$("duracao").oninput = () => { ajustarLimites(); desenharOnda(); };
window.addEventListener("resize", desenharOnda);

function pararTrecho() {
  pararEm = null;
  pm.pause();
  $("ouvir-trecho").textContent = "▶ Ouvir o trecho";
}
$("ouvir-trecho").onclick = () => {
  if (pararEm !== null) return pararTrecho();
  player.pause();
  const ini = Number($("inicio").value);
  pm.currentTime = ini;
  pararEm = ini + Number($("duracao").value);
  pm.play().catch(() => {});
  $("ouvir-trecho").textContent = "■ Parar";
};
pm.addEventListener("timeupdate", () => { if (pararEm !== null && pm.currentTime >= pararEm) pararTrecho(); });

// ---------------------------------------------------------------- 03 · detalhes
$("perfil").value = localStorage.getItem("um_som_perfil") || "";
$("perfil").addEventListener("change", () => localStorage.setItem("um_som_perfil", $("perfil").value.trim()));
let nomeEditado = false;
$("nome-som").addEventListener("input", () => { nomeEditado = $("nome-som").value.trim() !== ""; previaNome(); });

function nomePadrao() {
  if (est.aba === "arq") return "um único som";
  const inst = instrumentoFinal();
  return inst && inst !== "voz" ? `uma voz imitando ${NOMES[inst]}` : "uma voz";
}
function sugerirNome() {
  $("nome-som").placeholder = nomePadrao();
  if (!nomeEditado) $("nome-som").value = "";
  previaNome();
}
function previaNome() { $("nome-previa").textContent = $("nome-som").value.trim() || nomePadrao(); }

// ---------------------------------------------------------------- 04 · gerar e acompanhar
function atualizar() {
  const falta = [];
  if (!est.som) falta.push(est.aba === "voz" ? "gravar o som" : "escolher o som");
  if (!est.musica) falta.push("escolher a música");
  const ocupado = !!est.trabalho;
  $("gerar").disabled = falta.length > 0 || ocupado;
  $("falta").textContent = ocupado ? "Um vídeo está sendo feito." : falta.length ? `Falta: ${falta.join(" e ")}.` : "Tudo pronto.";
}

$("gerar").onclick = async () => {
  mostrarErro($("erro-gerar"), "");
  $("pronto").hidden = true;
  const f = new FormData();
  f.append("som_id", est.som.id);
  f.append("musica", est.musica, est.musica.name);
  f.append("inicio_s", $("inicio").value);
  f.append("duracao_s", $("duracao").value);
  f.append("perfil", $("perfil").value.trim());
  f.append("nome_som", $("nome-som").value.trim() || nomePadrao());
  f.append("titulo", $("titulo").value.trim());
  f.append("instrumento", est.aba === "voz" ? instrumentoFinal() : "");
  f.append("qualidade", document.querySelector('input[name="qualidade"]:checked').value);
  est.trabalho = "enviando";
  atualizar();
  mostrarAndamento({ status: "enviando", progresso: 0, texto: "Enviando a música…" });
  try {
    const d = await enviar("/api/trabalhos", f, (p) =>
      mostrarAndamento({ status: "enviando", progresso: 0, texto: `Enviando a música… ${pct(p)}`, envio: p }));
    est.trabalho = d.id;
    acompanhar(d.id);
  } catch (e) {
    est.trabalho = null;
    $("andamento").hidden = true;
    mostrarErro($("erro-gerar"), e.message);
    atualizar();
  }
};

function mostrarAndamento(d) {
  $("andamento").hidden = false;
  let txt = d.texto || "";
  if (d.status === "fila") txt = d.posicao > 1 ? `Na fila: ${d.posicao - 1} vídeo(s) antes do seu` : "Começando…";
  $("and-texto").textContent = txt.charAt(0).toUpperCase() + txt.slice(1);
  const p = d.status === "enviando" ? (d.envio || 0) * 0.02 : 0.02 + 0.98 * (d.progresso || 0);
  $("and-pct").textContent = pct(p);
  $("and-barra").style.width = pct(p);
  if (d.inicio && d.status === "rodando") {
    const s = Math.max(0, (d.atualizado || Date.now() / 1000) - d.inicio);
    const resta = d.progresso > 0.08 ? (s / d.progresso) * (1 - d.progresso) : null;
    $("and-tempo").textContent = `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`
      + (resta ? ` · faltam ~${Math.max(1, Math.round(resta / 60))} min` : "");
  } else $("and-tempo").textContent = "";
  $("cancelar").hidden = d.status === "enviando";
}

function acompanhar(id) {
  clearTimeout(est.pollTimer);
  const passo = async () => {
    try {
      const d = await api(`/api/trabalhos/${id}`);
      if (d.status === "pronto") return terminou(d);
      if (d.status === "erro" || d.status === "cancelado") {
        est.trabalho = null;
        $("andamento").hidden = true;
        mostrarErro($("erro-gerar"), d.status === "cancelado" ? "Cancelado." : `Não deu certo: ${d.erro || "erro"}`);
        atualizar();
        carregarLista();
        return;
      }
      mostrarAndamento(d);
    } catch (_) { /* sem rede: tenta de novo */ }
    est.pollTimer = setTimeout(passo, document.hidden ? 8000 : 2000);
  };
  passo();
}

$("cancelar").onclick = async () => {
  if (!est.trabalho || est.trabalho === "enviando") return;
  await api(`/api/trabalhos/${est.trabalho}`, { method: "DELETE" }).catch(() => {});
};

function terminou(d) {
  est.trabalho = null;
  $("andamento").hidden = true;
  abrirVideo(d);
  atualizar();
  carregarLista();
}

function abrirVideo(d) {
  const r = d.resultado || {};
  $("pronto").hidden = false;
  $("video").src = d.arquivos["video.mp4"];
  $("baixar-video").href = `${d.arquivos["video.mp4"]}?baixar=1`;
  $("baixar-video").download = `um-som-${d.id}.mp4`;
  const audio = d.arquivos["musica.wav"];
  $("baixar-audio").hidden = !audio;
  if (audio) { $("baixar-audio").href = audio; $("baixar-audio").download = `um-som-${d.id}.wav`; }
  const n = (x) => Number(x || 0).toLocaleString("pt-BR");
  $("pronto-info").textContent = `${n(r.copias_trecho)} cópias no trecho · ${n(r.copias_musica)} na música inteira`
    + (r.instrumento ? ` · ${rotulo(r.instrumento)}` : "");
  $("compartilhar").dataset.url = d.arquivos["video.mp4"];
  $("compartilhar").dataset.id = d.id;
  $("pronto").scrollIntoView({ behavior: "smooth", block: "start" });
}

$("compartilhar").onclick = async (e) => {
  const url = e.currentTarget.dataset.url;
  const id = e.currentTarget.dataset.id;
  try {
    const blob = await (await fetch(url, { credentials: "same-origin" })).blob();
    const arq = new File([blob], `um-som-${id}.mp4`, { type: "video/mp4" });
    if (navigator.canShare && navigator.canShare({ files: [arq] })) {
      await navigator.share({ files: [arq], title: "1 som" });
      return;
    }
  } catch (err) {
    if (err && err.name === "AbortError") return;
  }
  $("baixar-video").click();
};

// ---------------------------------------------------------------- meus vídeos
async function carregarLista() {
  let lista = [];
  try { lista = await api("/api/trabalhos"); } catch (_) { return; }
  $("meus").hidden = lista.length === 0;
  const ul = $("lista");
  ul.innerHTML = "";
  const nomes = { fila: "na fila", rodando: "fazendo", pronto: "pronto", erro: "erro", cancelado: "cancelado" };
  for (const d of lista) {
    const li = document.createElement("li");
    const quando = new Date((d.criado || 0) * 1000).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    const nome = document.createElement(d.status === "pronto" ? "a" : "span");
    nome.textContent = `${d.titulo || "vídeo"} · ${d.instrumento ? rotulo(d.instrumento) : "som"} · ${quando}`;
    if (d.status === "pronto") { nome.href = "#"; nome.onclick = (ev) => { ev.preventDefault(); abrirVideo(d); }; }
    const st = document.createElement("span");
    st.className = `st ${d.status}`;
    st.textContent = d.status === "rodando" ? `${nomes.rodando} ${pct(d.progresso || 0)}` : (nomes[d.status] || d.status);
    li.append(nome, st);
    ul.appendChild(li);
    if ((d.status === "rodando" || d.status === "fila") && !est.trabalho) {
      est.trabalho = d.id;
      acompanhar(d.id);
      atualizar();
    }
  }
}

// ---------------------------------------------------------------- início
desenharChips();
sugerirNome();
atualizar();
api("/api/sessao").then((s) => { if (s.senha && !s.entrou) pedirSenha(); else carregarLista(); }).catch(() => {});
document.addEventListener("visibilitychange", () => { if (!document.hidden && est.trabalho && est.trabalho !== "enviando") acompanhar(est.trabalho); });

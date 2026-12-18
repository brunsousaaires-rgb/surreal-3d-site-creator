// Teste de ponta a ponta do app num celular emulado, com microfone falso tocando uma voz
// gravada (Chromium lê um wav no lugar do microfone).
//
//   node scripts/e2e_app.cjs <url> <voz.wav> <musica> <pasta_capturas> [instrumento]
//
// Grava pela página, confere o reconhecimento, escolhe o trecho, faz o vídeo (qualidade
// rápida) e espera ele ficar pronto. Tira capturas de cada passo.
const { chromium, devices } = require("playwright");
const fs = require("fs");
const path = require("path");

(async () => {
  const [url, voz, musica, pasta, esperado = "violino"] = process.argv.slice(2);
  fs.mkdirSync(pasta, { recursive: true });
  const browser = await chromium.launch({
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
      `--use-file-for-fake-audio-capture=${path.resolve(voz)}`, "--autoplay-policy=no-user-gesture-required"],
  });
  const ctx = await browser.newContext({ ...devices["Pixel 7"], permissions: ["microphone"] });
  const page = await ctx.newPage();
  const erros = [];
  page.on("pageerror", (e) => erros.push(String(e)));
  page.on("console", (m) => m.type() === "error" && erros.push(m.text()));
  const foto = (n) => page.screenshot({ path: path.join(pasta, `${n}.png`), fullPage: true });
  const t0 = Date.now();
  const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)} s]`, ...a);

  await page.goto(url);
  await page.waitForSelector("#chips .chip");
  await foto("01_inicio");

  // 01: grava 3,5 s pelo botão
  await page.click("#gravar");
  await page.waitForTimeout(3500);
  await page.click("#gravar");
  await page.waitForSelector("#som-pronto:not([hidden])", { timeout: 30000 });
  const nome = await page.textContent("#rec-nome");
  const msg = await page.textContent("#rec-msg");
  log("reconhecido:", nome, "|", msg);
  await page.locator("#passo-som").screenshot({ path: path.join(pasta, "02_reconhecido.png") });

  // a prévia das notas responde
  const previa = page.waitForResponse((r) => r.url().includes("/previa/"));
  await page.click("#ouvir-previa");
  const rp = await previa;
  log("prévia:", rp.status(), rp.url().split("/").pop());

  // 02: a música, o trecho (toque na onda) e a duração
  await page.setInputFiles("#arq-musica", musica);
  await page.waitForSelector("#musica-pronta:not([hidden])");
  await page.waitForFunction(() => Number(document.getElementById("inicio").max) > 0, null, { timeout: 20000 });
  const box = await page.locator("#onda").boundingBox();
  await page.tap("#onda", { position: { x: box.width * 0.4, y: box.height / 2 } });
  const inicio = await page.inputValue("#inicio");
  log("início escolhido:", inicio, "s");
  await page.locator("#passo-musica").screenshot({ path: path.join(pasta, "03_musica.png") });

  // 03: detalhes
  await page.fill("#perfil", "@teste");
  await page.fill("#titulo", "Brahms de teste");
  const previaNome = await page.textContent("#nome-previa");
  log("nome no gancho:", previaNome);
  await page.locator("#passo-detalhes").screenshot({ path: path.join(pasta, "04_detalhes.png") });

  // 04: fazer o vídeo e esperar
  await page.click("#gerar");
  await page.waitForSelector("#andamento:not([hidden])");
  let ultimo = "";
  const fim = Date.now() + 25 * 60 * 1000;
  let fotoAndamento = false;
  while (Date.now() < fim) {
    if (await page.isVisible("#pronto")) break;
    if (await page.isVisible("#erro-gerar")) break;
    const txt = `${await page.textContent("#and-texto")} ${await page.textContent("#and-pct")}`;
    if (txt !== ultimo) { log(txt); ultimo = txt; }
    if (!fotoAndamento && txt.includes("cópias")) { await page.locator("#passo-gerar").screenshot({ path: path.join(pasta, "05_andamento.png") }); fotoAndamento = true; }
    await page.waitForTimeout(1500);
  }
  if (await page.isVisible("#erro-gerar")) {
    log("ERRO:", await page.textContent("#erro-gerar"));
    await foto("99_erro");
    process.exitCode = 1;
  } else {
    await page.waitForFunction(() => document.getElementById("video").readyState >= 1, null, { timeout: 30000 });
    const v = await page.evaluate(() => {
      const el = document.getElementById("video");
      return { dur: el.duration, w: el.videoWidth, h: el.videoHeight };
    });
    log("vídeo pronto:", v, await page.textContent("#pronto-info"));
    await page.evaluate(() => { const el = document.getElementById("video"); el.currentTime = el.duration - 2; });
    await page.waitForTimeout(1500);
    await page.locator("#passo-gerar").screenshot({ path: path.join(pasta, "06_pronto.png") });
    await foto("07_pagina_inteira");
    if (!(nome || "").toLowerCase().includes(esperado.slice(0, 4))) { log("reconhecimento diferente do esperado"); process.exitCode = 1; }
  }
  if (erros.length) { log("erros no console:", erros); process.exitCode = 1; }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });

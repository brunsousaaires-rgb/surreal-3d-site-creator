# Rasante

Jogo de corrida 3D no navegador: um jet-ski flutuante com propulsores sai da terra vermelha no fim de tarde e chega à nevasca. São três pistas contra cinco rivais, com saltos de uma montanha a outra e desvios (serra por cima, túnel por baixo), ou passeio livre sem fim.

Não há etapa de build: é HTML, CSS e módulos JavaScript, com three.js 0.180.0 em `vendor/`. Para rodar, sirva esta pasta por HTTP (por exemplo `npx serve rasante`) e abra a página. Precisa de WebGL 2.

## Controles

| | Celular | Teclado |
| --- | --- | --- |
| Virar | arrastar o dedo em qualquer lugar | setas ou A e D |
| Turbo | botão Turbo (cristais laranja recarregam) | espaço |
| Freio | botão Freio | seta para baixo |
| Pausa | botão no canto | Esc |

## Os 12 comandos do gráfico

Cada um é um interruptor em `uFx[i]`, ligado e desligado na tela de pausa. "Ver os 12 efeitos" no menu liga um por vez.

| # | Comando | Onde está |
| --- | --- | --- |
| 1 | Ruído procedural | `js/textures.js`, materiais de `js/terrain.js` |
| 2 | Mapa de normais (e o rastro que afunda) | `js/textures.js`, `trails()` em `js/pipeline.js` |
| 3 | Mapa de rugosidade | `lit()` em `js/glsl.js` |
| 4 | Oclusão de ambiente | mapa de copas em `js/props.js`, meia resolução em `js/pipeline.js` |
| 5 | Céu HDR (calculado, não é foto) | `SKY` em `js/glsl.js` |
| 6 | Sombras suaves | `shadowAt()` em `js/glsl.js` |
| 7 | Reflexo planar | `reflection()` em `js/pipeline.js`, `makeWater` |
| 8 | Dispersão de luz | `lit()` em `js/glsl.js` |
| 9 | Partículas | `js/particles.js`, `emitTrail` em `js/game.js` |
| 10 | Luz volumétrica | `halfPass` em `js/pipeline.js` |
| 11 | Desfoque de movimento | `final` em `js/pipeline.js` |
| 12 | Correção de cor | `final` em `js/pipeline.js` |

## Pistas

As três ficam na lista `TRACKS` em `js/world.js`. Cada uma é só dados: comprimento, onde a neve começa e domina, curvas, lagos `[centro, raio, lado]`, desvios `[início, tamanho, lado da serra]` e saltos `[borda da rampa, vão, altura]`. Relevo, física, rampas, túneis e placas saem desses números. Lagos ocupam 1,75 raio para cada lado, e um salto ocupa de 400 m antes da borda até 370 m depois do vão: não deixe os trechos se cruzarem.

## Desempenho

A meta é 60 quadros por segundo no celular. Na qualidade Automática, `gov` em `js/main.js` mede blocos de 32 quadros e troca entre os cinco níveis de `LEVELS` (pixels desenhados, pixels na tela, tamanho do reflexo). As qualidades Automática e Leve compilam os materiais com `LITE`, que corta amostras e troca o antisserrilhado por um filtro no passo final. Terreno e céu são calculados em fatias, um pouco por quadro. "Mostrar FPS", na pausa, exibe a medição ao vivo.

Abrir com `#teste` na URL desliga o laço automático e expõe `window.rasante.frame(dt)` para testes.

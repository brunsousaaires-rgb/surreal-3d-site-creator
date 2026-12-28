# Rasante

Jogo de corrida 3D no navegador: um jet-ski flutuante com propulsores sai da terra vermelha no fim de tarde e chega à nevasca. São 8 km contra cinco rivais, ou passeio livre sem fim (depois dos 10 km anoitece e aparece a aurora).

Não há etapa de build: é HTML, CSS e módulos JavaScript, com three.js 0.180.0 em `vendor/`. Para rodar, sirva esta pasta por HTTP (por exemplo `npx serve rasante`) e abra a página. Precisa de WebGL 2.

## Controles

| | Celular | Teclado |
| --- | --- | --- |
| Virar | arrastar o dedo em qualquer lugar | setas ou A e D |
| Turbo | botão Turbo (células laranja recarregam) | espaço |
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

O percurso inteiro (curvas, relevo, lagos, onde a neve começa) está em `js/world.js`. A resolução se ajusta sozinha ao aparelho. Abrir com `#teste` na URL desliga o laço automático e expõe `window.rasante.frame(dt)` para testes.

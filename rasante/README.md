# Rasante

Mundo aberto de sobrevivência em primeira pessoa, no navegador: derrube árvores, quebre pedras, faça ferramentas, cace, cozinhe e monte sua casa. O mundo não tem fim; perto do início é terra vermelha de cerrado, e uns 500 m adiante, em qualquer direção, vira neve. Por enquanto há um animal só, o porco.

(A versão anterior, corrida de jet-ski, está no histórico do Git até o commit 64fc8ee.)

Não há etapa de build nem arquivos de imagem ou modelo 3D: é HTML, CSS e módulos JavaScript, com three.js 0.180.0 em `vendor/`, e toda malha e textura é calculada na abertura. Para rodar, sirva esta pasta por HTTP (por exemplo `npx serve rasante`) e abra a página. Precisa de WebGL 2.

## Controles

Só na horizontal. Com o celular em pé, ou com a rotação travada, a tela já aparece deitada: basta virar o aparelho.

| | Celular | Teclado e mouse |
| --- | --- | --- |
| Andar | arrastar na metade esquerda (até o fim, corre) | W A S D, Shift corre |
| Olhar | arrastar na metade direita | mouse |
| Bater, quebrar | segurar Bater | botão esquerdo |
| Usar, colocar, comer | botão que aparece com o nome da ação | botão direito ou F |
| Pular | Pular | espaço |
| Mochila e receitas | botão da mochila | E |
| Pausa | botão no canto | Esc |

## Arquivos

| Arquivo | O que faz |
| --- | --- |
| `js/world.js` | relevo, bioma, onde nasce cada árvore e pedra, o que foi cavado e cortado |
| `js/game.js` | regras: andar, bater, coletar, construir, porcos, fome, dia e noite |
| `js/clock.js` | hora de Brasília, com nascer e pôr do sol do dia |
| `js/items.js` | itens, receitas, peças de construção e objetivos (só dados) |
| `js/ui.js` | barra, mochila, toque e teclado; `view` gira a tela |
| `js/sculpt.js` | ferramentas de modelagem: `skin` (volume contínuo que vira malha lisa), `sweep` (tubos), `boulder` (pedra), `rings` (topo de tora com anéis) |
| `js/hero.js` | ferramentas, mão e porco |
| `js/models.js` | peças da casa, itens no chão, ícones e o material deles |
| `js/flora.js` | formas de árvore, pinheiro, cacto, pedra, toco, capim e mato |
| `js/props.js` | desenha a vegetação em lote, com versões leves ao longe |
| `js/terrain.js`, `js/textures.js` | chão em camadas (poeira, terra, cascalho, musgo, neve), água, montanhas |
| `js/pipeline.js`, `js/glsl.js` | sombras, reflexo, luz, oclusão, brilho e correção de cor |
| `js/main.js` | junta tudo, câmera, qualidade e telas |

Nas malhas de `hero.js` e `models.js`, `aMat.w` diz o tipo de superfície (madeira, pedra, metal, couro, pano) e `aBone` guarda osso e peso na parte inteira e quebrada, mais a oclusão.

## Dia e noite

O céu segue a hora real de Brasília (UTC-3), seja qual for o fuso do aparelho. Dormir na cama recupera a vida e marca onde a pessoa acorda, mas não adianta o relógio. `S.time` conta só o tempo jogado, que faz as mudas crescerem. Nos testes, troque `rasante.G.now` para ver outra hora.

## Os 12 comandos do gráfico

Cada um é um interruptor em `uFx[i]`, ligado e desligado na tela de pausa: ruído, mapa de normais, rugosidade, oclusão, céu HDR, sombras suaves, reflexo planar, dispersão de luz, partículas, luz volumétrica, desfoque de movimento e correção de cor. A lista `FX` em `js/main.js` está na mesma ordem.

## Desempenho

A meta é 60 quadros por segundo no celular. Em todas as qualidades, inclusive Máxima, `gov` em `js/main.js` mede blocos de 30 quadros e troca entre os sete níveis de `LEVELS` (pixels, sombra, reflexo, oclusão, capim). "Mostrar FPS", na pausa, exibe a medição ao vivo.

O que mais pesa é pintar a cena. Por isso a vegetação vai de perto para longe, o que está longe usa o material curto (`LITE`), e o reflexo só é desenhado com água à frente.

Abrir com `#teste` na URL desliga o laço automático e expõe `window.rasante.frame(dt)` para testes. O mundo é salvo no próprio navegador.

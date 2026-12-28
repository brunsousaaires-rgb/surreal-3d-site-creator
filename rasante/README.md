# Rasante

Mundo aberto de sobrevivência em primeira pessoa, no navegador: derrube árvores, quebre pedras, faça ferramentas, cace, cozinhe e monte sua casa. O mundo não tem fim; perto do início é terra vermelha de cerrado, e uns 500 m adiante, em qualquer direção, vira neve. Há vila abandonada, um castelo gigante com dragão, minas, bichos, dinossauros, cavalos e carroças, chuva, pesca, horta e jogo com amigos.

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
| Pular, agachar | Pular, botão agachar | espaço, C |
| Remover o que colocou | mirar e tocar Remover | R |
| Segunda ação (Carga, Atrelar) | botão menor acima | G |
| Mochila e receitas | botão da mochila | E |
| Mapa | toque no minimapa | M |
| Pausa | botão no canto | Esc |

## Arquivos

| Arquivo | O que faz |
| --- | --- |
| `js/world.js` | relevo, bioma, onde nasce cada árvore e pedra, o que foi cavado e cortado |
| `js/game.js` | regras: andar, bater, coletar, construir, fome, dia e noite |
| `js/skills.js` | frio e calor, roupas, pesca e horta |
| `js/ride.js` | cavalo (domar, montar) e carroça (atrelar, carga, reboque) |
| `js/wyrm.js`, `js/giants.js` | dragões: como voam e atacam, e as formas deles |
| `js/dinos.js` | formas dos quatro dinossauros: um volume só por bicho, do focinho à cauda |
| `js/creatures.js`, `js/beasts.js` | comportamento e formas dos bichos, das pessoas e dos mortos |
| `js/places.js`, `js/ruins.js`, `js/cave.js` | vila e mina: onde ficam, colisão, móveis, malhas e caverna |
| `js/castle.js` | castelo gigante, montado com peças que se repetem, cada uma com versão de perto e de longe |
| `js/ambient.js` | borboletas, pássaros, vaga-lumes, folhas, chuva e trovoada |
| `js/net.js` | jogar com amigos |
| `js/extras.js` | baú, carroça, plantas da horta e outros itens |
| `js/clock.js` | hora de Brasília, com nascer e pôr do sol do dia, e o tempo (nuvem e chuva) de cada hora |
| `js/items.js` | itens, receitas, peças de construção e objetivos (só dados) |
| `js/ui.js` | barra, mochila, toque e teclado; `view` gira a tela |
| `js/map.js`, `js/screen.js` | minimapa, mapa em tela cheia e marcadores; giro da tela |
| `js/edit.js` | arrumar painel (na pausa): lugar, tamanho e opacidade de cada peça, guardados em `rasante.painel` |
| `js/hud.js`, `hud.css` | painel de vidro: minimapa, as três barras, objetivo, bússola, barra e botões, com as variáveis de tema no topo do CSS |
| `js/cuts.js` | corte aberto na madeira e na pedra, com lascas |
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

## Sobrevivência

Na neve o frio sobe até tirar vida; uma fogueira ou forno a até 3 m resolve, e o casaco de couro também. No calor, o casaco é que faz mal: use camisa ou fique sem ela. À noite aparecem lobos, onças e mortos, que temem o fogo; os mortos queimam ao sol.

Bicho vivo é obstáculo: `b` em `KINDS` (`js/creatures.js`) diz o que é sólido em cada um, e `block` segura a pessoa, o cavalo montado e a carroça. Só galinha e dragãozinho saem da frente.

As três barras ficam sobre a barra de itens, sem nome: vermelha é vida, laranja é comida, azul é a temperatura do corpo (fica amarela no calor). Cheia é bom. No mapa, escolha perigo, lugar bom, minha casa (só há uma) ou voltar depois e toque onde quer marcar; tocar num marcador mostra a distância e o botão de remover. Os marcadores ficam em `S.flags` como `[tipo, x, z]`, aparecem na bússola e são guardados com o mundo. Vila, castelo e mina ganham nome no mapa depois de achados.

Longe do início (uns 170 m) e no calor vivem dinossauros: brontossauro e triceratope são mansos e revidam se apanham; velociraptor e tiranossauro caçam de dia, têm medo de fogo, e o tiranossauro não alcança quem está debaixo de teto. O dragão dorme no alto do castelo, acorda com quem entra a céu aberto e só pode ser vencido quando pousa; outro aparece depois de 15 min de jogo. Os dragõezinhos só atacam se alguém bater neles.

O cavalo é arisco: deixa montar depois de comer milho, abóbora ou pequi duas vezes. A carroça é feita na bancada, guarda 24 itens e é puxada pelo cavalo.

## Lugares prontos

`trio()` em `world.js` põe uma vila e uma mina perto do início e um castelo a uns 430 m, e outros se repetem pelo mundo. Num mundo salvo antes de eles existirem, os que cairiam em cima do que a pessoa construiu não aparecem.

## Jogar com amigos

Usa só `presence` da capacidade `room` da página no Claude, sem servidor: cada pessoa mostra até 4 KB de estado. O dono do mundo cuida dos bichos; o que não pode se perder vai numa fila numerada até todos confirmarem; quem visita recebe o mundo comprimido em pedaços e guarda só a própria mochila (`rasante.visita.<id>`), sem mexer no mundo dela. Tudo que chega é conferido em `net.js`. Fora do Claude, o jogo funciona sozinho.

## Os 12 comandos do gráfico

Cada um é um interruptor em `uFx[i]`, ligado e desligado na tela de pausa: ruído, mapa de normais, rugosidade, oclusão, céu HDR, sombras suaves, reflexo planar, dispersão de luz, partículas, luz volumétrica, desfoque de movimento e correção de cor. A lista `FX` em `js/main.js` está na mesma ordem.

## Desempenho

A meta é 60 quadros por segundo no celular. Em todas as qualidades, inclusive Máxima, `gov` em `js/main.js` mede blocos de 30 quadros e troca entre os sete níveis de `LEVELS` (pixels, sombra, reflexo, oclusão, capim). "Mostrar FPS", na pausa, exibe a medição ao vivo.

O que mais pesa é pintar a cena. Por isso a vegetação vai de perto para longe, o que está longe usa o material curto (`LITE`), e o reflexo só é desenhado com água à frente.

Abrir com `#teste` na URL desliga o laço automático e expõe `window.rasante.frame(dt)` para testes. O mundo é salvo no próprio navegador.

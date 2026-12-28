// Tudo que existe na mochila, e como se faz. Item novo no jogo = uma linha aqui e um modelo em models.js.
// hit: força da pancada em [madeira, pedra, bicho, terra] | dur: quantas pancadas a ferramenta aguenta
// food: quanto mata a fome | put: vira peça no mundo
export const HAND = [1, .34, 1, 1];
const T = ['de madeira', 'de pedra', 'de ferro'], DUR = [70, 150, 320];
export const ITEMS = {
  madeira: { name: 'Madeira' }, tabua: { name: 'Tábua' }, graveto: { name: 'Graveto' }, pedra: { name: 'Pedra' }, carvao: { name: 'Carvão' }, ferro: { name: 'Minério de ferro' }, lingote: { name: 'Barra de ferro' }, fibra: { name: 'Fibra' },
  terra: { name: 'Terra', put: 'terra' }, muda: { name: 'Muda de árvore', put: 'muda' },
  pequi: { name: 'Pequi', food: 14 }, carne: { name: 'Carne crua', food: 12 }, assado: { name: 'Carne assada', food: 48 }, frango: { name: 'Frango cru', food: 8 }, frango_a: { name: 'Frango assado', food: 38 }, peixe: { name: 'Peixe', food: 9 }, peixe_a: { name: 'Peixe assado', food: 34 },
  milho: { name: 'Milho', food: 8 }, milho_a: { name: 'Milho assado', food: 24 }, abobora: { name: 'Abóbora', food: 10 }, abobora_a: { name: 'Abóbora assada', food: 36 }, sem_milho: { name: 'Semente de milho' }, sem_abobora: { name: 'Semente de abóbora' },
  couro: { name: 'Couro' }, osso: { name: 'Osso' }, cristal: { name: 'Cristal' }, casaco: { name: 'Casaco de couro', one: 1 }, enxada: { name: 'Enxada', tool: 'enxada', hit: [1, .3, 1.8, 1], dur: 90, one: 1 }, vara: { name: 'Vara de pesca', tool: 'vara', hit: [1, .3, 1, 1], dur: 60, one: 1 },
  bau: { name: 'Baú', put: 'livre' }, carroca: { name: 'Carroça', put: 'livre', one: 1 }, canteiro: { name: 'Canteiro', put: 'livre' },
  bancada: { name: 'Bancada', put: 'livre' }, forno: { name: 'Forno', put: 'livre' }, fogueira: { name: 'Fogueira', put: 'livre' }, tocha: { name: 'Tocha', put: 'livre' }, cama: { name: 'Cama', put: 'livre' },
  piso: { name: 'Piso', put: 'piso' }, parede: { name: 'Parede', put: 'muro' }, janela: { name: 'Janela', put: 'muro' }, porta: { name: 'Porta', put: 'muro' }, telhado: { name: 'Telhado', put: 'telhado' }, cerca: { name: 'Cerca', put: 'muro' },
};
const TOOL = { machado: ['Machado', [[2.3, .4, 2.5, 1], [3.6, .5, 3.5, 1], [5.5, .6, 5, 1]]], picareta: ['Picareta', [[1.2, 2, 1.6, 1.4], [1.3, 3.2, 2, 1.7], [1.5, 5, 2.6, 2]]], espada: ['Espada', [[1.1, .3, 3.4, 1], [1.2, .3, 5, 1], [1.3, .3, 7, 1]]], pa: ['Pá', [[1, .3, 1.3, 2.2], [1, .4, 1.5, 3], [1.1, .4, 2, 4.5]]] };
for (const k in TOOL) TOOL[k][1].forEach((hit, i) => { ITEMS[k + (i + 1)] = { name: `${TOOL[k][0]} ${T[i]}`, tool: k, tier: i + 1, hit, dur: DUR[i], one: 1 }; });
export const MAX = id => (ITEMS[id].one ? 1 : 99);

// [item, quantidade, ingredientes, onde]. onde: '' na mão, 'bancada', 'fogueira' (forno também serve) ou 'forno'
export const RECIPES = [
  ['tabua', 4, { madeira: 1 }, ''], ['graveto', 4, { tabua: 2 }, ''], ['bancada', 1, { tabua: 4 }, ''], ['tocha', 4, { carvao: 1, graveto: 1 }, ''], ['fogueira', 1, { madeira: 2, pedra: 4 }, ''],
  ...[['machado', 3], ['picareta', 3], ['espada', 2], ['pa', 1]].flatMap(([k, n]) => ['tabua', 'pedra', 'lingote'].map((m, i) => [k + (i + 1), 1, { [m]: n, graveto: k === 'espada' ? 1 : 2 }, 'bancada'])).sort((a, b) => a[0].at(-1) - b[0].at(-1)),
  ['piso', 2, { tabua: 3 }, 'bancada'], ['parede', 2, { tabua: 4 }, 'bancada'], ['janela', 1, { tabua: 2, graveto: 2 }, 'bancada'], ['porta', 1, { tabua: 4 }, 'bancada'], ['telhado', 2, { tabua: 4 }, 'bancada'], ['cerca', 3, { tabua: 2, graveto: 2 }, 'bancada'], ['cama', 1, { tabua: 4, fibra: 6 }, 'bancada'], ['forno', 1, { pedra: 8 }, 'bancada'],
  ['bau', 1, { tabua: 8 }, 'bancada'], ['enxada', 1, { tabua: 1, pedra: 2, graveto: 2 }, 'bancada'], ['vara', 1, { graveto: 3, fibra: 3 }, ''], ['casaco', 1, { couro: 5, fibra: 4 }, 'bancada'], ['carroca', 1, { tabua: 12, graveto: 6, madeira: 4 }, 'bancada'],
  ['assado', 1, { carne: 1 }, 'fogueira'], ['frango_a', 1, { frango: 1 }, 'fogueira'], ['peixe_a', 1, { peixe: 1 }, 'fogueira'], ['milho_a', 1, { milho: 1 }, 'fogueira'], ['abobora_a', 1, { abobora: 1 }, 'fogueira'], ['lingote', 1, { ferro: 1, carvao: 1 }, 'forno'], ['carvao', 1, { madeira: 1 }, 'forno'],
];
export const PLACE = { bancada: 'Chegue perto de uma bancada', fogueira: 'Chegue perto de uma fogueira', forno: 'Chegue perto de um forno' };

// primeiros passos: [texto, condição sobre o que a pessoa já fez, para onde a bússola aponta]
export const STEPS = [
  ['Chegue numa árvore e segure Bater', s => s.got.madeira, 'arvore'], ['Abra a mochila e faça tábuas', s => s.made.tabua], ['Faça gravetos e uma bancada', s => s.made.graveto && s.made.bancada],
  ['Escolha a bancada na barra e toque em Colocar', s => s.put.bancada], ['Perto da bancada, faça uma picareta', s => s.made.picareta1 || s.made.picareta2], ['Quebre pedras com a picareta', s => s.got.pedra >= 4, 'pedra'],
  ['Faça uma fogueira e coloque no chão', s => s.put.fogueira], ['Ache um porco e consiga carne', s => s.got.carne, 'porco'], ['Asse a carne perto da fogueira', s => s.made.assado], ['Faça um machado de pedra', s => s.made.machado2],
  ['Monte uma casa: piso, paredes, porta e telhado', s => s.put.piso && s.put.parede && s.put.porta && s.put.telhado], ['Faça uma cama e durma', s => s.slept], ['Ande uns 500 m em qualquer direção e ache a neve', s => s.snow, 'neve'],
  ['Ache a vila abandonada, uns 150 m da partida', s => s.got['@vila'], 'vila'], ['Faça uma vara e pesque num lago', s => s.fish], ['Faça uma enxada, are a terra e colha algo', s => s.crop], ['Faça um baú para guardar itens', s => s.put.bau], ['Entre numa mina e quebre um cristal', s => s.got.cristal && s.got['@mina'], 'mina'], ['Junte couro e faça um casaco para a neve', s => s.made.casaco], ['Explore o castelo gigante', s => s.got['@castelo'], 'castelo'], ['Ofereça milho ou pequi a um cavalo e monte nele', s => s.rode, 'cavalo'], ['Faça uma carroça e atrele o cavalo', s => s.hauled],
];

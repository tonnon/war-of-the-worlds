const scoreValue = document.querySelector('.score .value');
const bestValue = document.querySelector('.best .value');
const msgDiv = document.querySelector('.msg');
const stageDiv = document.querySelector('.stage');
const playerDiv = document.querySelector('.player');
const buildingsDiv = document.querySelector('.buildings');
const road = document.querySelector('.road');
const starDivs = document.querySelectorAll('.stars');

const GAME_WIDTH = 960;
const GAME_HEIGHT = 340;
const g = 0.098;
const MAX_SPEED = 4;
const ROAD_DASH = 48; // período do tracejado da rua, igual ao do CSS
const BEST_KEY = 'war-of-the-worlds:best';

// Camadas do fundo: cada uma é uma faixa que se repete a cada `width` px e anda a uma fração (`factor`)
// da velocidade dos prédios. Quanto mais distante, mais devagar.
const skyLayers = [
    {
        div: document.querySelector('.skyline.far'),
        width: 1400, height: 200, factor: 0.05, seed: 7,
        minW: 26, maxW: 64, minH: 70, maxH: 185, gapChance: 0.22,
        fill: '#301741', lightChance: 0
    },
    {
        div: document.querySelector('.skyline.near'),
        width: 1000, height: 120, factor: 0.14, seed: 23,
        minW: 34, maxW: 80, minH: 34, maxH: 108, gapChance: 0.1,
        fill: '#1b0e26', lightChance: 0.05
    }
];
// Posição (dentro da faixa distante) e tamanho de cada tripé.
const tripods = [
    { x: 250, small: false },
    { x: 610, small: true },
    { x: 1080, small: false }
];

// Arte dos prédios: cada "pixel" da arte ocupa ART_PIXEL px da tela, e o canvas é desenhado com
// ART_RESOLUTION vezes mais pontos para continuar nítido em telas de alta densidade.
const ART_PIXEL = 2;
const ART_RESOLUTION = 2;
const buildingCanvas = document.createElement('canvas');
const buildingCtx = buildingCanvas.getContext('2d');
const buildingStyles = ['tenement', 'concrete', 'brick'];
// Tons de concreto, tijolo e reboco já escurecidos e puxados para o roxo do anoitecer.
const buildingPalettes = [
    { base: '#4a4856', dark: '#35333f', light: '#5f5d6c', trim: '#8a8794' },
    { base: '#5a3a38', dark: '#422a2b', light: '#6f4a45', trim: '#94695c' },
    { base: '#5b4c42', dark: '#433830', light: '#72614f', trim: '#9a8670' },
    { base: '#3e4658', dark: '#2d3342', light: '#525b70', trim: '#7d879c' },
    { base: '#474c48', dark: '#343834', light: '#5b615b', trim: '#868d84' },
    { base: '#66626a', dark: '#4b4850', light: '#7c7880', trim: '#a5a0a8' }
];
const awningColors = ['#6b3f3c', '#3f5652', '#5a4a36'];
const windowColors = { lit: '#d6a460', litLow: '#b07f45', glow: '#f0cf96', tv: '#6f8fb0', dark: '#1c1b29', shine: '#34334a' };
const metalColor = '#17151f';
const LIT_WINDOWS = 0.09; // fração de janelas acesas: a cidade está quase toda às escuras

const buildings = [];
const player = {
    x: 480,
    y: 0,
    v: 0,
    jumpCount: 0
}
let gameStatus = 'start';
let playerState = 'idle';
let speed, score, nextBuildingX, gameProgress, lastHeight, lastTime;
let rafId = null;
let runId = 0;
let scrollOffset = 0;
let best = loadBest();
let bestAtStart = best;

// Em telas de toque o convite é "Tap"; com mouse e teclado, "Click or press Space".
const usesTouch = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
const actionHint = usesTouch ? 'Tap' : 'Click or press Space';

function loadBest() {
    // localStorage pode estar indisponível (ex.: WebView sem armazenamento); nesse caso o recorde vale só para a sessão.
    try {
        return parseInt(localStorage.getItem(BEST_KEY), 10) || 0;
    } catch (e) {
        return 0;
    }
}

function saveBest() {
    try {
        localStorage.setItem(BEST_KEY, String(best));
    } catch (e) {}
}

function updateScore() {
    if (score > best) {
        best = score;
        saveBest();
    }

    scoreValue.textContent = score;
    bestValue.textContent = best;
}

// Pequeno "pulo" do número do placar a cada ponto.
function bumpScore() {
    if (scoreValue.animate) {
        scoreValue.animate([{ transform: 'scale(1.35)' }, { transform: 'scale(1)' }], { duration: 220, easing: 'ease-out' });
    }
}

function setPlayerState(state) {
    if (state === playerState) return;

    playerState = state;
    playerDiv.className = `player ${state}`;
}

// Gerador pseudoaleatório com semente fixa: o céu sai igual em todo carregamento.
function seededRandom(seed) {
    return function () {
        seed = (seed + 0x6D2B79F5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// Desenha uma faixa de prédios em silhueta como SVG e devolve a URL para usar de background.
function buildSkyline(layer) {
    const rand = seededRandom(layer.seed);
    const floor = layer.height;
    let outline = `M0 ${floor}`;
    let lights = '';
    let x = 0;

    while (x < layer.width) {
        const w = Math.round(Math.min(layer.width - x, layer.minW + rand() * (layer.maxW - layer.minW)));
        const isGap = rand() < layer.gapChance;
        const h = Math.round(isGap ? 14 + rand() * 22 : layer.minH + rand() * (layer.maxH - layer.minH));
        const top = floor - h;
        const right = x + w;
        const shape = rand();

        if (isGap || w < 24) {
            outline += `V${top}H${right}`;
        } else if (shape < 0.18) {
            // Torre com antena.
            const mid = x + Math.round(w / 2);
            outline += `V${top}H${mid - 1}V${top - 16}H${mid + 1}V${top}H${right}`;
        } else if (shape < 0.4) {
            // Topo escalonado.
            const inset = Math.round(w * 0.22);
            outline += `V${top + 10}H${x + inset}V${top}H${right - inset}V${top + 10}H${right}`;
        } else if (shape < 0.62) {
            // Topo quebrado: prédio já atingido.
            const cut = 6 + Math.round(rand() * 14);
            outline += `V${top + cut}L${x + Math.round(w * 0.35)} ${top}L${x + Math.round(w * 0.55)} ${top + Math.round(cut * 0.6)}L${right} ${top + 2}`;
        } else {
            outline += `V${top}H${right}`;
        }

        // Poucas janelas acesas: a cidade está às escuras.
        for (let wy = top + 16; wy < floor - 8; wy += 10) {
            for (let wx = x + 5; wx < right - 6; wx += 8) {
                if (rand() < layer.lightChance) {
                    lights += `<rect x="${wx}" y="${wy}" width="3" height="4"/>`;
                }
            }
        }

        x = right;
    }

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${layer.width}" height="${floor}">`
        + `<path d="${outline}V${floor}Z" fill="${layer.fill}"/>`
        + `<g fill="#ffb25e" opacity="0.6">${lights}</g></svg>`;

    return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

function createSky() {
    const rand = seededRandom(3);
    const starColors = ['255,255,255', '200,220,255', '255,225,200'];

    // Cada grupo de estrelas é um único elemento de 1px com várias sombras; os grupos cintilam fora de fase.
    starDivs.forEach((div) => {
        const shadows = [];

        for (let i = 0; i < 34; i++) {
            const x = Math.round(rand() * GAME_WIDTH);
            const y = Math.round(Math.pow(rand(), 1.7) * 200); // mais estrelas no alto, rareando até o horizonte
            const size = rand() < 0.35 ? 0.6 : 0;
            const alpha = (0.6 + rand() * 0.4).toFixed(2);
            const color = starColors[Math.floor(rand() * starColors.length)];

            shadows.push(`${x}px ${y}px 0 ${size}px rgba(${color},${alpha})`);
        }

        div.style.boxShadow = shadows.join(',');
    });

    skyLayers.forEach((layer) => {
        // Largura da tela + uma repetição, para a faixa nunca acabar enquanto desliza.
        layer.div.style.width = (GAME_WIDTH + layer.width) + 'px';
        layer.div.style.backgroundImage = buildSkyline(layer);
    });

    const farLayer = skyLayers[0];

    tripods.forEach((tripod) => {
        // Cada tripé aparece também na repetição da faixa, se ela chegar a ficar visível.
        for (let x = tripod.x; x < GAME_WIDTH + farLayer.width; x += farLayer.width) {
            const div = document.createElement('div');
            div.className = tripod.small ? 'tripod small' : 'tripod';
            div.style.left = x + 'px';
            farLayer.div.appendChild(div);
        }
    });

    moveSky();
}

function moveSky() {
    skyLayers.forEach((layer) => {
        layer.div.style.transform = `translateX(${-((scrollOffset * layer.factor) % layer.width)}px)`;
    });
}

function fitToScreen() {
    const scale = Math.min(1, window.innerWidth / GAME_WIDTH, window.innerHeight / GAME_HEIGHT);
    stageDiv.style.setProperty('--scale', scale);
}

// Toque ou clique em qualquer lugar: começa a primeira partida ou pula.
// Depois do game over a tela não reinicia o jogo; isso é só pelo botão (handleRestartClick).
function handleTap(e) {
    if (e && e.pointerType === 'mouse' && e.button !== 0) return;

    if (gameStatus === 'start') {
        startGame();
    } else if (gameStatus === 'on') {
        jump();
    }
}

function handleRestartClick(e) {
    if (gameStatus !== 'end' || !e.target.closest('.restart')) return;

    // Sem isto, onde o toque é lido pelo evento click, o mesmo clique viraria um pulo na partida nova.
    e.stopPropagation();
    startGame();
}

function jump() {
    if (player.jumpCount === 0) {
        player.v = 3.2;
        player.jumpCount = 1;
        setPlayerState('jump');
    } else if (player.jumpCount === 1) {
        // O segundo pulo vale em qualquer momento enquanto o personagem está no ar.
        player.v = 3.5;
        player.jumpCount = 2;
        setPlayerState('jump-high');
    }
}

function handleKey(e) {
    if (e.code !== 'Space' && e.code !== 'ArrowUp') return;

    e.preventDefault();
    if (e.repeat) return;

    // No teclado, a tecla faz o papel do botão de reinício.
    if (gameStatus === 'end') {
        startGame();
    } else {
        handleTap();
    }
}

function killPlayer() {
    gameStatus = 'falling';
    setPlayerState('dead');
    player.v = -3;
}

function showStart() {
    msgDiv.innerHTML = `<h1>War of the Worlds</h1><p class="prompt">${actionHint} to start</p>`;
    msgDiv.className = 'msg start';
}

function showGameOver() {
    const result = score > bestAtStart
        ? `Score <b>${score}</b> · <span class="new-best">New best!</span>`
        : `Score <b>${score}</b> · Best <b>${best}</b>`;

    const keyHint = usesTouch ? '' : '<p class="hint">or press Space</p>';

    msgDiv.innerHTML = `<h2>Game Over</h2><p class="result">${result}</p><button type="button" class="restart">Play again</button>${keyHint}`;
    msgDiv.className = 'msg game-over';
}

function handleDeadPlayerPhysics(dt) {
    player.v -= g * 2 * dt;
    player.y += player.v * dt;

    if (player.y <= 0) {
        player.y = 0;
        player.v = 0;

        gameStatus = 'end';
        showGameOver();
    }

    playerDiv.style.setProperty('--player-y', (320 - player.y) + "px");
}

function render() {
    const thisTime = performance.now();
    // Sem piso: o dt acompanha o tempo real em qualquer taxa de atualização.
    // O teto de 32 ms evita saltos grandes quando a aba trava ou volta do segundo plano.
    const dt = Math.min(32, Math.max(0, thisTime - lastTime)) / 16.666;
    lastTime = thisTime;

    if (gameStatus === 'falling') {
        handleDeadPlayerPhysics(dt);

        if (gameStatus === 'falling') {
            rafId = requestAnimationFrame(render);
        }
        return;
    }

    if (nextBuildingX < gameProgress + GAME_WIDTH + speed * dt) {
        createBuilding();
    }

    let base = 0;
    let nextBuilding = buildings[0];

    buildings.forEach((building, ix) => {
        if (building.x < player.x) {
            base = building.height;
            nextBuilding = buildings[ix + 1];
        }

        building.div.style.setProperty('--building-x', (building.x - gameProgress) + "px");
    });

    let grounded = false;

    if (player.v > 0) {
        player.y += player.v * dt;
        player.v = Math.max(0, player.v - g * dt);
    } else if (base < player.y) {
        player.y = Math.max(base, player.y + player.v * dt);
        player.v -= g * dt;
    } else {
        player.v = 0;
        player.jumpCount = 0;
        grounded = true;
    }

    let nextPlayerX = player.x + speed * dt;
    if (nextPlayerX - gameProgress < 720) {
        nextPlayerX += (1 / speed) * dt;
    }

    let blocked = false;

    if (nextBuilding && (nextPlayerX > nextBuilding.x) && (nextBuilding.height > player.y)) {
        nextPlayerX = nextBuilding.x;
        blocked = true;
    }

    if (grounded) {
        setPlayerState(blocked ? 'idle' : 'run');
    } else if (player.jumpCount === 0) {
        setPlayerState('jump');
    }

    player.x = nextPlayerX;
    playerDiv.style.setProperty('--player-x', (nextPlayerX - gameProgress) + "px");
    playerDiv.style.setProperty('--player-y', (320 - player.y) + "px");

    // Os prédios ficam em ordem de x, então os que cruzam a linha do laser são sempre os primeiros.
    while (buildings.length && buildings[0].x < gameProgress + 180) {
        destroyBuilding(buildings.shift());
    }

    speed = Math.min(MAX_SPEED, speed + 0.001 * dt);
    gameProgress += speed * dt;

    // O cenário não volta ao início quando a partida recomeça, então usa um deslocamento próprio.
    scrollOffset += speed * dt;
    road.style.setProperty('--road-x', -(scrollOffset % ROAD_DASH) + 'px');
    moveSky();

    rafId = requestAnimationFrame(render);
}

function destroyBuilding(building) {
    const thisDiv = building.div;

    thisDiv.classList.add('destroy');
    setTimeout(() => thisDiv.remove(), 1000);

    score++;
    updateScore();
    bumpScore();

    if (gameStatus !== 'on') return;

    const playerIsOnBuilding = (
        player.x >= building.x &&
        player.x <= building.x + building.width &&
        player.y <= building.height + 5 &&
        player.y >= building.height - 10
    );

    if (playerIsOnBuilding) {
        // O prédio some sob os pés do jogador: ele tem 400 ms para sair dali, pulando ou passando para o próximo.
        const thisRun = runId;

        setTimeout(() => {
            const stillOnBuilding = (
                player.x <= building.x + building.width &&
                player.y <= building.height + 5
            );

            if (runId === thisRun && gameStatus === 'on' && stillOnBuilding) {
                killPlayer();
            }
        }, 400);
        return;
    }

    const frontCollision = (
        player.x >= building.x - 10 &&
        player.x <= building.x + 10 &&
        player.y < building.height - 10
    );

    if (frontCollision) {
        killPlayer();
    }
}

function pick(list) {
    return list[Math.floor(Math.random() * list.length)];
}

// Desenha a fachada de um prédio em pixel art e devolve a imagem como data URL.
// As medidas abaixo estão em "pixels de arte" (1 = ART_PIXEL px da tela).
function paintBuilding(width, height) {
    const cols = width / ART_PIXEL;
    const rows = height / ART_PIXEL;
    const unit = ART_PIXEL * ART_RESOLUTION;
    const palette = pick(buildingPalettes);
    const style = pick(buildingStyles);

    buildingCanvas.width = cols * unit;
    buildingCanvas.height = rows * unit;

    const rect = (x, y, w, h, color) => {
        buildingCtx.fillStyle = color;
        buildingCtx.fillRect(x * unit, y * unit, w * unit, h * unit);
    };
    const paintWindow = (x, y, w, h) => {
        const roll = Math.random();

        if (roll < LIT_WINDOWS) {
            // Luz acesa.
            rect(x, y, w, h, windowColors.lit);
            rect(x, y + h - 1, w, 1, windowColors.litLow);
            rect(x, y, 1, 1, windowColors.glow);
        } else if (roll < LIT_WINDOWS + 0.02) {
            // Brilho azulado de TV.
            rect(x, y, w, h, windowColors.tv);
        } else if (roll < 0.32) {
            // Persiana fechada.
            rect(x, y, w, h, palette.dark);
        } else {
            // Vidro escuro, com um reflexo do céu.
            rect(x, y, w, h, windowColors.dark);
            rect(x, y, 1, 1, windowColors.shine);
        }
    };

    rect(0, 0, cols, rows, palette.base);

    if (style === 'brick') {
        // Tijolos soltos, em fiadas desencontradas.
        for (let y = 3; y < rows - 3; y += 2) {
            for (let x = 2 + (y % 4); x < cols - 4; x += 4) {
                if (Math.random() < 0.3) rect(x, y, 2, 1, palette.dark);
            }
        }
    }

    // Volume: luz na quina esquerda, sombra na direita.
    rect(0, 0, 1, rows, palette.light);
    rect(cols - 2, 0, 2, rows, palette.dark);

    // Beirada do telhado mais clara: é nela que o jogador pisa.
    rect(0, 0, cols, 1, palette.trim);
    rect(0, 1, cols, 1, palette.dark);

    // Prédios altos têm térreo com porta e lojas; nos baixos os andares vão até a base.
    const groundFloor = rows >= 26 ? rows - 12 : null;
    const floorsEnd = groundFloor === null ? rows - 4 : groundFloor - 1;

    if (style === 'concrete') {
        // Bloco de concreto: lajes marcadas e faixas de vidro divididas por montantes.
        const panes = Math.floor((cols - 5) / 4);
        const startX = Math.floor((cols - (panes * 4 - 1)) / 2);

        for (let y = 4; y + 3 <= floorsEnd; y += 6) {
            rect(1, y - 1, cols - 3, 1, palette.light);
            rect(startX, y, panes * 4 - 1, 3, palette.dark);
            for (let i = 0; i < panes; i++) {
                paintWindow(startX + i * 4, y, 3, 3);
            }
        }
    } else {
        const win = style === 'brick' ? { w: 3, h: 5 } : { w: 3, h: 4 };
        const gapX = 2;
        const pitch = win.h + 3;
        const perRow = Math.floor((cols - 6 + gapX) / (win.w + gapX));
        const startX = Math.floor((cols - (perRow * win.w + (perRow - 1) * gapX)) / 2);
        const floors = [];

        for (let y = 4; y + win.h <= floorsEnd; y += pitch) {
            floors.push(y);
        }

        floors.forEach((y) => {
            for (let i = 0; i < perRow; i++) {
                const x = startX + i * (win.w + gapX);

                paintWindow(x, y, win.w, win.h);

                if (style === 'brick') {
                    // Verga em cima da janela.
                    rect(x, y - 1, win.w, 1, palette.light);
                } else if (Math.random() < 0.1) {
                    // Aparelho de ar-condicionado.
                    rect(x, y + win.h, 2, 1, palette.trim);
                    rect(x, y + win.h + 1, 2, 1, palette.dark);
                } else {
                    // Peitoril, às vezes com uma mancha de infiltração escorrendo.
                    rect(x, y + win.h, win.w, 1, palette.light);
                    if (Math.random() < 0.25) {
                        rect(x + Math.floor(Math.random() * win.w), y + win.h + 1, 1, 2, palette.dark);
                    }
                }
            }
        });

        if (style === 'tenement' && Math.random() < 0.5) {
            // Cano de calha descendo pela fachada.
            rect(cols - 4, 2, 1, rows - 5, palette.dark);
        }

        if (style === 'brick' && floors.length >= 2 && perRow >= 2 && Math.random() < 0.7) {
            // Escada de incêndio: um patamar por andar, ligados por lances em zigue-zague.
            const column = Math.floor(Math.random() * (perRow - 1));
            const left = startX + column * (win.w + gapX) - 1;
            const span = 2 * win.w + gapX + 2;

            floors.forEach((y, floor) => {
                const landing = y + win.h + 1;

                rect(left, landing, span, 1, metalColor);
                rect(left, landing - 2, 1, 2, metalColor);
                rect(left + span - 1, landing - 2, 1, 2, metalColor);

                if (floor < floors.length - 1) {
                    for (let step = 1; step < pitch; step++) {
                        rect(floor % 2 ? left + span - 1 - step : left + step, landing + step, 1, 1, metalColor);
                    }
                }
            });
        }
    }

    if (groundFloor !== null) {
        const slots = Math.floor((cols - 6 + 1) / 5);
        const doorSlot = Math.floor(Math.random() * slots);
        const startX = Math.floor((cols - (slots * 5 - 1)) / 2);

        rect(0, groundFloor, cols, 1, palette.dark);

        if (Math.random() < 0.35) {
            // Toldo desbotado.
            rect(2, groundFloor + 1, cols - 5, 2, pick(awningColors));
            rect(2, groundFloor + 1, cols - 5, 1, palette.light);
        } else {
            rect(1, groundFloor + 1, cols - 3, 1, palette.light);
        }

        for (let i = 0; i < slots; i++) {
            const x = startX + i * 5;

            if (i === doorSlot) {
                rect(x, groundFloor + 4, 4, 5, metalColor);
                rect(x, groundFloor + 4, 4, 1, palette.light);
            } else if (Math.random() < 0.55) {
                // Porta de aço abaixada.
                rect(x, groundFloor + 4, 4, 4, palette.dark);
                rect(x, groundFloor + 5, 4, 1, palette.light);
                rect(x, groundFloor + 7, 4, 1, palette.light);
            } else {
                paintWindow(x, groundFloor + 4, 4, 4);
            }
        }
    }

    // Base escura; a calçada cobre quase toda ela.
    rect(0, rows - 3, cols, 3, palette.dark);

    // Sombra do anoitecer: a fachada escurece em direção à rua.
    const dusk = buildingCtx.createLinearGradient(0, 0, 0, buildingCanvas.height);
    dusk.addColorStop(0, 'rgba(14, 8, 26, 0)');
    dusk.addColorStop(0.45, 'rgba(14, 8, 26, 0.08)');
    dusk.addColorStop(1, 'rgba(14, 8, 26, 0.38)');
    buildingCtx.fillStyle = dusk;
    buildingCtx.fillRect(0, 0, buildingCanvas.width, buildingCanvas.height);

    return buildingCanvas.toDataURL();
}

function createBuilding() {
    // Largura múltipla de 8 e altura múltipla de 6: assim cada um dos 12 pedaços (4 x 3)
    // tem um número inteiro de pixels de arte e os cortes não caem no meio de um pixel.
    const building = {
        x: nextBuildingX,
        width: 64 + 8 * Math.round(Math.random() * 7),
        height: Math.min(Math.max(30 + 6 * Math.round(Math.random() * 20), lastHeight - 30), lastHeight + 30)
    };

    const buildingDiv = document.createElement('div');
    buildingDiv.className = 'building';
    buildingDiv.style.cssText = `
        width: ${building.width}px;
        height: ${building.height}px;
        --building-image: url(${paintBuilding(building.width, building.height)});
    `;

    for (let i = 0; i < 12; i++) {
        const fragment = document.createElement('div');
        fragment.className = 'building_fragment';
        fragment.style.cssText = `
            --tx: ${Math.random() * -120}px;
            --ty: ${Math.random() * -160}px;
            --rx: ${Math.random() * 360}deg;
            --ry: ${Math.random() * 360}deg;
            --rz: ${Math.random() * 360}deg;
        `;
        buildingDiv.appendChild(fragment);
    }

    building.div = buildingDiv;
    buildingsDiv.appendChild(buildingDiv);
    buildings.push(building);

    nextBuildingX += building.width;
    lastHeight = building.height;
}

function startGame() {
    // Cancela o loop anterior para nunca haver dois render() rodando ao mesmo tempo.
    if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
    }

    // Invalida os temporizadores de queda agendados na partida anterior.
    runId++;

    msgDiv.className = 'msg off';
    msgDiv.innerHTML = '';

    buildings.length = 0;
    buildingsDiv.innerHTML = '';

    player.x = 480;
    player.y = 0;
    player.v = 0;
    player.jumpCount = 0;

    speed = 1;
    score = 0;
    nextBuildingX = GAME_WIDTH;
    gameProgress = 0;
    lastHeight = 0;
    lastTime = performance.now();
    bestAtStart = best;

    gameStatus = 'on';

    updateScore();
    render();
}

// Um único evento por toque: pointerdown cobre mouse, toque e caneta.
// Navegadores sem Pointer Events caem no click.
document.addEventListener(window.PointerEvent ? 'pointerdown' : 'click', handleTap);
document.addEventListener('keydown', handleKey);
msgDiv.addEventListener('click', handleRestartClick);
window.addEventListener('resize', fitToScreen);

bestValue.textContent = best;
showStart();
createSky();
fitToScreen();

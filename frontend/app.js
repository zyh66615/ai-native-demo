const services = [
  { id: 'go', label: 'Go', runtime: 'go', baseUrl: 'http://127.0.0.1:8081' },
  { id: 'python', label: 'Python', runtime: 'python', baseUrl: 'http://127.0.0.1:8082' },
  { id: 'rust', label: 'Rust', runtime: 'rust', baseUrl: 'http://127.0.0.1:8083' },
  { id: 'node', label: 'Node', runtime: 'node', baseUrl: 'http://127.0.0.1:8084' },
];

const frontendReactionService = {
  id: 'frontend-local',
  label: 'Frontend Local',
  runtime: 'browser',
};

const snakeTickMs = 220;
const metricsTickMs = 1500;
const reactionPollMs = 120;
const boardSize = 12;
const tetrisWidth = 10;
const tetrisHeight = 20;
const tetrisPreviewSize = 4;
const tetrisBaseTickMs = 720;

const tetrisPieces = {
  I: [
    [[0, 1], [1, 1], [2, 1], [3, 1]],
    [[2, 0], [2, 1], [2, 2], [2, 3]],
    [[0, 2], [1, 2], [2, 2], [3, 2]],
    [[1, 0], [1, 1], [1, 2], [1, 3]],
  ],
  O: [
    [[1, 0], [2, 0], [1, 1], [2, 1]],
    [[1, 0], [2, 0], [1, 1], [2, 1]],
    [[1, 0], [2, 0], [1, 1], [2, 1]],
    [[1, 0], [2, 0], [1, 1], [2, 1]],
  ],
  T: [
    [[1, 0], [0, 1], [1, 1], [2, 1]],
    [[1, 0], [1, 1], [2, 1], [1, 2]],
    [[0, 1], [1, 1], [2, 1], [1, 2]],
    [[1, 0], [0, 1], [1, 1], [1, 2]],
  ],
  S: [
    [[1, 0], [2, 0], [0, 1], [1, 1]],
    [[1, 0], [1, 1], [2, 1], [2, 2]],
    [[1, 1], [2, 1], [0, 2], [1, 2]],
    [[0, 0], [0, 1], [1, 1], [1, 2]],
  ],
  Z: [
    [[0, 0], [1, 0], [1, 1], [2, 1]],
    [[2, 0], [1, 1], [2, 1], [1, 2]],
    [[0, 1], [1, 1], [1, 2], [2, 2]],
    [[1, 0], [0, 1], [1, 1], [0, 2]],
  ],
  J: [
    [[0, 0], [0, 1], [1, 1], [2, 1]],
    [[1, 0], [2, 0], [1, 1], [1, 2]],
    [[0, 1], [1, 1], [2, 1], [2, 2]],
    [[1, 0], [1, 1], [0, 2], [1, 2]],
  ],
  L: [
    [[2, 0], [0, 1], [1, 1], [2, 1]],
    [[1, 0], [1, 1], [1, 2], [2, 2]],
    [[0, 1], [1, 1], [2, 1], [0, 2]],
    [[0, 0], [1, 0], [1, 1], [1, 2]],
  ],
};

const state = {
  snakeTimer: null,
  reactionTimer: null,
  tetrisTimer: null,
  serviceMap: Object.fromEntries(
    services.map((service) => [service.id, {
      service,
      online: false,
      metrics: null,
      error: null,
      snake: { sessionId: null, state: null, paused: false },
      reaction: { sessionId: null, state: null, clientRoundTripMs: 0 },
      ui: {},
    }]),
  ),
  frontendReaction: {
    service: frontendReactionService,
    online: true,
    ui: {},
    roundId: 0,
    timerId: null,
    state: null,
  },
  tetris: {
    ui: {},
    board: [],
    active: null,
    nextPiece: null,
    score: 0,
    lines: 0,
    level: 1,
    status: 'idle',
    tickMs: tetrisBaseTickMs,
  },
};

const serviceGrid = document.querySelector('#service-grid');
const snakeGrid = document.querySelector('#snake-grid');
const reactionGrid = document.querySelector('#reaction-grid');
const tetrisGrid = document.querySelector('#tetris-grid');

function formatMemory(bytes) {
  if (!bytes) return '--';
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatNumber(value, digits = 1) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '--';
  return Number(value).toFixed(digits);
}

function getReactionIndicatorClass(status, online) {
  if (!online) return 'offline';
  if (status === 'ready') return 'ready';
  if (status === 'clicked') return 'clicked';
  if (status === 'too_early') return 'too_early';
  return 'waiting';
}

function getReactionPadClass(status, online) {
  if (!online) return 'offline';
  if (status === 'ready') return 'ready';
  if (status === 'clicked') return 'clicked';
  if (status === 'too_early') return 'too-early';
  return 'waiting';
}

function cardTemplate(service) {
  const serviceCard = document.createElement('article');
  serviceCard.className = 'panel service-card';
  serviceCard.innerHTML = `
    <div class="service-top">
      <div>
        <p class="card-label">${service.runtime.toUpperCase()} Runtime</p>
        <h3 class="service-title">${service.label}</h3>
      </div>
      <span class="tag service-status">Checking</span>
    </div>
    <p class="service-note">PID、CPU、内存与会话数会持续刷新，用于观察服务稳定性和资源占用。</p>
    <div class="metric-grid">
      <div class="metric-box"><span>CPU</span><strong data-role="cpu">--</strong></div>
      <div class="metric-box"><span>Memory</span><strong data-role="memory">--</strong></div>
      <div class="metric-box"><span>Uptime</span><strong data-role="uptime">--</strong></div>
      <div class="metric-box"><span>Sessions</span><strong data-role="sessions">--</strong></div>
    </div>
  `;

  const snakeCard = document.createElement('article');
  snakeCard.className = 'panel game-card';
  snakeCard.innerHTML = `
    <div class="card-top">
      <div>
        <p class="card-label">Snake Board</p>
        <h3 class="card-title">${service.label}</h3>
      </div>
      <span class="tag snake-status">Idle</span>
    </div>
    <p class="card-copy">每个后端独立开局和控制，便于单独观察状态推进与差异。</p>
    <div class="card-actions">
      <button class="primary-btn" type="button" data-role="snake-start-btn">开始 / 重开</button>
      <button class="ghost-btn" type="button" data-role="snake-pause-btn" disabled>暂停</button>
    </div>
    <div class="mini-stats result-stack">
      <div class="mini-box"><span>Score</span><strong data-role="snake-score">0</strong></div>
      <div class="mini-box"><span>Food</span><strong data-role="snake-food">--</strong></div>
    </div>
    <div class="direction-pad" data-role="direction-pad">
      <button class="pad-btn" type="button" data-direction="up">↑</button>
      <div class="pad-row">
        <button class="pad-btn" type="button" data-direction="left">←</button>
        <button class="pad-btn" type="button" data-direction="down">↓</button>
        <button class="pad-btn" type="button" data-direction="right">→</button>
      </div>
    </div>
    <div class="board-wrap"><div class="board" data-role="snake-board"></div></div>
  `;

  const reactionCard = document.createElement('article');
  reactionCard.className = 'panel game-card';
  reactionCard.innerHTML = `
    <div class="card-top">
      <div>
        <p class="card-label">Reaction Result</p>
        <h3 class="card-title">${service.label}</h3>
      </div>
      <span class="tag reaction-status">Idle</span>
    </div>
    <p class="card-copy">点击开始后等待色块变绿，再直接点击色块完成本轮测试。</p>
    <div class="card-actions">
      <button class="primary-btn" type="button" data-role="reaction-start-btn">开始本组</button>
    </div>
    <div class="reaction-surface">
      <button class="reaction-pad waiting" type="button" data-role="reaction-pad">点击开始</button>
      <div class="reaction-indicator waiting" data-role="reaction-indicator">等待开始</div>
      <div class="result-stack">
        <div class="result-box"><span>Reaction</span><strong data-role="reaction-ms">--</strong></div>
        <div class="result-box"><span>Benchmark</span><strong data-role="benchmark-ms">--</strong></div>
        <div class="result-box"><span>Round Trip</span><strong data-role="roundtrip-ms">--</strong></div>
        <div class="result-box"><span>Checksum</span><strong data-role="checksum">--</strong></div>
      </div>
    </div>
  `;

  const board = snakeCard.querySelector('[data-role="snake-board"]');
  for (let i = 0; i < boardSize * boardSize; i += 1) {
    const cell = document.createElement('div');
    cell.className = 'cell';
    board.appendChild(cell);
  }

  serviceGrid.appendChild(serviceCard);
  snakeGrid.appendChild(snakeCard);
  reactionGrid.appendChild(reactionCard);

  state.serviceMap[service.id].ui = {
    serviceCard,
    serviceStatus: serviceCard.querySelector('.service-status'),
    cpu: serviceCard.querySelector('[data-role="cpu"]'),
    memory: serviceCard.querySelector('[data-role="memory"]'),
    uptime: serviceCard.querySelector('[data-role="uptime"]'),
    sessions: serviceCard.querySelector('[data-role="sessions"]'),
    snakeCard,
    snakeStatus: snakeCard.querySelector('.snake-status'),
    snakeScore: snakeCard.querySelector('[data-role="snake-score"]'),
    snakeFood: snakeCard.querySelector('[data-role="snake-food"]'),
    snakeBoard: board,
    snakeStartBtn: snakeCard.querySelector('[data-role="snake-start-btn"]'),
    snakePauseBtn: snakeCard.querySelector('[data-role="snake-pause-btn"]'),
    directionButtons: Array.from(snakeCard.querySelectorAll('[data-direction]')),
    reactionCard,
    reactionStatus: reactionCard.querySelector('.reaction-status'),
    reactionIndicator: reactionCard.querySelector('[data-role="reaction-indicator"]'),
    reactionStartBtn: reactionCard.querySelector('[data-role="reaction-start-btn"]'),
    reactionPad: reactionCard.querySelector('[data-role="reaction-pad"]'),
    reactionMs: reactionCard.querySelector('[data-role="reaction-ms"]'),
    benchmarkMs: reactionCard.querySelector('[data-role="benchmark-ms"]'),
    roundtripMs: reactionCard.querySelector('[data-role="roundtrip-ms"]'),
    checksum: reactionCard.querySelector('[data-role="checksum"]'),
  };
}

function createFrontendReactionCard() {
  const reactionCard = document.createElement('article');
  reactionCard.className = 'panel game-card';
  reactionCard.innerHTML = `
    <div class="card-top">
      <div>
        <p class="card-label">Reaction Result</p>
        <h3 class="card-title">${frontendReactionService.label}</h3>
      </div>
      <span class="tag reaction-status">Idle</span>
    </div>
    <p class="card-copy">纯前端本地计时，不经过后端网络往返，可作为浏览器侧对照组。</p>
    <div class="card-actions">
      <button class="primary-btn" type="button" data-role="reaction-start-btn">开始本组</button>
    </div>
    <div class="reaction-surface">
      <button class="reaction-pad waiting" type="button" data-role="reaction-pad">点击开始</button>
      <div class="reaction-indicator waiting" data-role="reaction-indicator">等待开始</div>
      <div class="result-stack">
        <div class="result-box"><span>Reaction</span><strong data-role="reaction-ms">--</strong></div>
        <div class="result-box"><span>Benchmark</span><strong data-role="benchmark-ms">--</strong></div>
        <div class="result-box"><span>Round Trip</span><strong data-role="roundtrip-ms">--</strong></div>
        <div class="result-box"><span>Reference</span><strong data-role="checksum">LOCAL</strong></div>
      </div>
    </div>
  `;

  reactionGrid.appendChild(reactionCard);
  state.frontendReaction.ui = {
    reactionCard,
    reactionStatus: reactionCard.querySelector('.reaction-status'),
    reactionIndicator: reactionCard.querySelector('[data-role="reaction-indicator"]'),
    reactionStartBtn: reactionCard.querySelector('[data-role="reaction-start-btn"]'),
    reactionPad: reactionCard.querySelector('[data-role="reaction-pad"]'),
    reactionMs: reactionCard.querySelector('[data-role="reaction-ms"]'),
    benchmarkMs: reactionCard.querySelector('[data-role="benchmark-ms"]'),
    roundtripMs: reactionCard.querySelector('[data-role="roundtrip-ms"]'),
    checksum: reactionCard.querySelector('[data-role="checksum"]'),
  };
}

function createEmptyTetrisBoard() {
  return Array.from({ length: tetrisHeight }, () => Array(tetrisWidth).fill(''));
}

function randomTetrisPiece() {
  const keys = Object.keys(tetrisPieces);
  return keys[Math.floor(Math.random() * keys.length)];
}

function getTetrisCells(piece, x, y, rotation) {
  return tetrisPieces[piece][rotation].map(([dx, dy]) => ({ x: x + dx, y: y + dy }));
}

function canPlaceTetrisPiece(board, piece, x, y, rotation) {
  return getTetrisCells(piece, x, y, rotation).every((cell) => (
    cell.x >= 0
    && cell.x < tetrisWidth
    && cell.y >= 0
    && cell.y < tetrisHeight
    && !board[cell.y][cell.x]
  ));
}

function spawnTetrisPiece(piece) {
  return {
    piece,
    x: 3,
    y: 0,
    rotation: 0,
  };
}

function syncTetrisTimer() {
  if (state.tetrisTimer) {
    clearInterval(state.tetrisTimer);
    state.tetrisTimer = null;
  }
  if (state.tetris.status !== 'running') return;
  state.tetrisTimer = setInterval(tickTetris, state.tetris.tickMs);
}

function createTetrisCard() {
  const tetrisCard = document.createElement('article');
  tetrisCard.className = 'panel game-card tetris-card';
  tetrisCard.innerHTML = `
    <div class="card-top">
      <div>
        <p class="card-label">Tetris Solo</p>
        <h3 class="card-title">Frontend Local</h3>
      </div>
      <span class="tag tetris-status">Idle</span>
    </div>
    <p class="card-copy">方向键移动，↑ 旋转，↓ 软降，空格硬降。也可以直接点面板按钮操作。</p>
    <div class="card-actions">
      <button class="primary-btn" type="button" data-role="tetris-start-btn">开始 / 重开</button>
      <button class="ghost-btn" type="button" data-role="tetris-pause-btn" disabled>暂停</button>
    </div>
    <div class="mini-stats result-stack">
      <div class="mini-box"><span>Score</span><strong data-role="tetris-score">0</strong></div>
      <div class="mini-box"><span>Lines</span><strong data-role="tetris-lines">0</strong></div>
      <div class="mini-box"><span>Level</span><strong data-role="tetris-level">1</strong></div>
      <div class="mini-box"><span>Next</span><strong data-role="tetris-next">--</strong></div>
    </div>
    <div class="tetris-shell">
      <div class="tetris-stage">
        <div class="tetris-board-wrap"><div class="tetris-board" data-role="tetris-board"></div></div>
        <div class="tetris-control-grid">
          <button class="tetris-btn" type="button" data-role="tetris-left">← 左移</button>
          <button class="tetris-btn" type="button" data-role="tetris-right">右移 →</button>
          <button class="tetris-btn" type="button" data-role="tetris-rotate">↑ 旋转</button>
          <button class="tetris-btn" type="button" data-role="tetris-soft-drop">↓ 软降</button>
          <button class="tetris-btn wide" type="button" data-role="tetris-hard-drop">空格硬降</button>
        </div>
      </div>
      <div class="tetris-side">
        <div class="next-board-wrap">
          <p class="legend-title">下一块</p>
          <div class="next-board" data-role="tetris-next-board"></div>
        </div>
        <div class="tetris-legend">
          <p class="legend-title">操作提示</p>
          <ul class="legend-list">
            <li>消 1 到 4 行分别计 100 / 300 / 500 / 800 分。</li>
            <li>每累计 8 行升 1 级，速度会提升。</li>
            <li>半透明阴影是当前方块的落点预览。</li>
          </ul>
        </div>
      </div>
    </div>
  `;

  const board = tetrisCard.querySelector('[data-role="tetris-board"]');
  for (let i = 0; i < tetrisWidth * tetrisHeight; i += 1) {
    const cell = document.createElement('div');
    cell.className = 'tetris-cell';
    board.appendChild(cell);
  }

  const nextBoard = tetrisCard.querySelector('[data-role="tetris-next-board"]');
  for (let i = 0; i < tetrisPreviewSize * tetrisPreviewSize; i += 1) {
    const cell = document.createElement('div');
    cell.className = 'next-cell';
    nextBoard.appendChild(cell);
  }

  tetrisGrid.appendChild(tetrisCard);
  state.tetris.ui = {
    tetrisCard,
    status: tetrisCard.querySelector('.tetris-status'),
    score: tetrisCard.querySelector('[data-role="tetris-score"]'),
    lines: tetrisCard.querySelector('[data-role="tetris-lines"]'),
    level: tetrisCard.querySelector('[data-role="tetris-level"]'),
    next: tetrisCard.querySelector('[data-role="tetris-next"]'),
    board,
    nextBoard,
    startBtn: tetrisCard.querySelector('[data-role="tetris-start-btn"]'),
    pauseBtn: tetrisCard.querySelector('[data-role="tetris-pause-btn"]'),
    leftBtn: tetrisCard.querySelector('[data-role="tetris-left"]'),
    rightBtn: tetrisCard.querySelector('[data-role="tetris-right"]'),
    rotateBtn: tetrisCard.querySelector('[data-role="tetris-rotate"]'),
    softDropBtn: tetrisCard.querySelector('[data-role="tetris-soft-drop"]'),
    hardDropBtn: tetrisCard.querySelector('[data-role="tetris-hard-drop"]'),
  };
}

function renderTetris() {
  const { ui, board, active, nextPiece, score, lines, level, status } = state.tetris;
  const statusLabel = status === 'running' ? 'Running' : status === 'paused' ? 'Paused' : status === 'game_over' ? 'Game Over' : 'Idle';
  ui.status.innerHTML = `<span class="status-dot ${status === 'game_over' ? 'status-offline' : status === 'paused' ? 'status-waiting' : status === 'running' ? 'status-running' : 'status-waiting'}"></span>${statusLabel}`;
  ui.score.textContent = String(score);
  ui.lines.textContent = String(lines);
  ui.level.textContent = String(level);
  ui.next.textContent = nextPiece || '--';
  ui.pauseBtn.disabled = status === 'idle' || status === 'game_over';
  ui.pauseBtn.textContent = status === 'paused' ? '继续' : '暂停';

  const controlsDisabled = status !== 'running';
  [ui.leftBtn, ui.rightBtn, ui.rotateBtn, ui.softDropBtn, ui.hardDropBtn].forEach((button) => {
    button.disabled = controlsDisabled;
  });

  const boardCells = Array.from(ui.board.children);
  boardCells.forEach((cell) => {
    cell.className = 'tetris-cell';
  });

  board.forEach((row, y) => {
    row.forEach((value, x) => {
      if (!value) return;
      const cell = boardCells[y * tetrisWidth + x];
      if (cell) cell.classList.add(`piece-${value.toLowerCase()}`);
    });
  });

  if (active) {
    let ghostY = active.y;
    while (canPlaceTetrisPiece(board, active.piece, active.x, ghostY + 1, active.rotation)) {
      ghostY += 1;
    }
    getTetrisCells(active.piece, active.x, ghostY, active.rotation).forEach((cell) => {
      const ghostCell = boardCells[cell.y * tetrisWidth + cell.x];
      if (ghostCell && ghostCell.className === 'tetris-cell') ghostCell.classList.add('piece-ghost');
    });
    getTetrisCells(active.piece, active.x, active.y, active.rotation).forEach((cell) => {
      const activeCell = boardCells[cell.y * tetrisWidth + cell.x];
      if (activeCell) {
        activeCell.className = 'tetris-cell';
        activeCell.classList.add(`piece-${active.piece.toLowerCase()}`);
      }
    });
  }

  const nextCells = Array.from(ui.nextBoard.children);
  nextCells.forEach((cell) => {
    cell.className = 'next-cell';
  });
  if (nextPiece) {
    tetrisPieces[nextPiece][0].forEach(([x, y]) => {
      const cell = nextCells[y * tetrisPreviewSize + x];
      if (cell) cell.classList.add(`piece-${nextPiece.toLowerCase()}`);
    });
  }
}

function startTetris() {
  const firstPiece = randomTetrisPiece();
  const active = spawnTetrisPiece(firstPiece);
  state.tetris.board = createEmptyTetrisBoard();
  state.tetris.nextPiece = randomTetrisPiece();
  state.tetris.score = 0;
  state.tetris.lines = 0;
  state.tetris.level = 1;
  state.tetris.tickMs = tetrisBaseTickMs;
  state.tetris.active = active;
  state.tetris.status = canPlaceTetrisPiece(state.tetris.board, active.piece, active.x, active.y, active.rotation) ? 'running' : 'game_over';
  syncTetrisTimer();
  renderTetris();
}

function updateTetrisLevel() {
  const nextLevel = Math.floor(state.tetris.lines / 8) + 1;
  state.tetris.level = nextLevel;
  state.tetris.tickMs = Math.max(160, tetrisBaseTickMs - ((nextLevel - 1) * 60));
  syncTetrisTimer();
}

function lockTetrisPiece() {
  const { board, active } = state.tetris;
  getTetrisCells(active.piece, active.x, active.y, active.rotation).forEach((cell) => {
    if (board[cell.y] && board[cell.y][cell.x] !== undefined) {
      board[cell.y][cell.x] = active.piece;
    }
  });

  const remainingRows = board.filter((row) => row.some((cell) => !cell));
  const clearedLines = tetrisHeight - remainingRows.length;
  while (remainingRows.length < tetrisHeight) {
    remainingRows.unshift(Array(tetrisWidth).fill(''));
  }
  state.tetris.board = remainingRows;
  state.tetris.lines += clearedLines;
  state.tetris.score += [0, 100, 300, 500, 800][clearedLines] || 0;
  updateTetrisLevel();

  const nextActive = spawnTetrisPiece(state.tetris.nextPiece || randomTetrisPiece());
  state.tetris.nextPiece = randomTetrisPiece();
  if (canPlaceTetrisPiece(state.tetris.board, nextActive.piece, nextActive.x, nextActive.y, nextActive.rotation)) {
    state.tetris.active = nextActive;
  } else {
    state.tetris.active = null;
    state.tetris.status = 'game_over';
    syncTetrisTimer();
  }
}

function moveTetris(dx, dy) {
  const { board, active, status } = state.tetris;
  if (!active || status !== 'running') return false;
  const nextX = active.x + dx;
  const nextY = active.y + dy;
  if (!canPlaceTetrisPiece(board, active.piece, nextX, nextY, active.rotation)) return false;
  active.x = nextX;
  active.y = nextY;
  renderTetris();
  return true;
}

function rotateTetris() {
  const { board, active, status } = state.tetris;
  if (!active || status !== 'running') return;
  const nextRotation = (active.rotation + 1) % 4;
  const kickOffsets = [0, -1, 1, -2, 2];
  const nextX = kickOffsets.find((offset) => canPlaceTetrisPiece(board, active.piece, active.x + offset, active.y, nextRotation));
  if (nextX === undefined) return;
  active.x += nextX;
  active.rotation = nextRotation;
  renderTetris();
}

function hardDropTetris() {
  if (state.tetris.status !== 'running' || !state.tetris.active) return;
  while (moveTetris(0, 1)) {
    state.tetris.score += 2;
  }
  tickTetris();
}

function tickTetris() {
  if (state.tetris.status !== 'running' || !state.tetris.active) return;
  if (moveTetris(0, 1)) return;
  lockTetrisPiece();
  renderTetris();
}

function softDropTetris() {
  if (moveTetris(0, 1)) {
    state.tetris.score += 1;
    renderTetris();
  }
}

function toggleTetrisPause() {
  if (state.tetris.status === 'running') {
    state.tetris.status = 'paused';
  } else if (state.tetris.status === 'paused') {
    state.tetris.status = 'running';
  } else {
    return;
  }
  syncTetrisTimer();
  renderTetris();
}

function handleTetrisKeydown(event) {
  const activeElement = document.activeElement;
  const isEditable = activeElement?.matches('input, textarea, select, [contenteditable="true"]');
  const isOutsideTetris = activeElement
    && activeElement !== document.body
    && !state.tetris.ui.tetrisCard.contains(activeElement);
  if (isEditable || isOutsideTetris || state.tetris.status !== 'running') return;
  if (event.key === ' ' && activeElement?.matches('button, a')) return;
  if (event.key === 'ArrowLeft') {
    event.preventDefault();
    moveTetris(-1, 0);
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    moveTetris(1, 0);
  } else if (event.key === 'ArrowDown') {
    event.preventDefault();
    softDropTetris();
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    rotateTetris();
  } else if (event.key === ' ') {
    event.preventDefault();
    hardDropTetris();
  } else if (event.key.toLowerCase() === 'p') {
    event.preventDefault();
    toggleTetrisPause();
  }
}

async function api(service, path, options = {}) {
  const response = await fetch(`${service.baseUrl}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(text || `HTTP ${response.status}`);
  }
  return response.json();
}

function renderServiceCard(serviceState) {
  const { ui, metrics, online } = serviceState;
  ui.serviceCard.classList.toggle('offline', !online);
  ui.serviceStatus.innerHTML = `<span class="status-dot ${online ? 'status-online' : 'status-offline'}"></span>${online ? 'Online' : 'Offline'}`;
  ui.cpu.textContent = online ? `${formatNumber(metrics?.cpu_percent, 1)} %` : '--';
  ui.memory.textContent = online ? formatMemory(metrics?.memory_bytes) : '--';
  ui.uptime.textContent = online ? `${formatNumber(metrics?.uptime_seconds, 0)} s` : '--';
  if (online && metrics?.session_counts) {
    ui.sessions.textContent = `${metrics.session_counts.snake}/${metrics.session_counts.reaction}`;
  } else {
    ui.sessions.textContent = '--';
  }
}

function renderSnakeCard(serviceState) {
  const { ui, snake, online } = serviceState;
  const gameState = snake.state;
  const canControl = online && Boolean(gameState) && gameState.status !== 'game_over';
  const statusText = gameState?.status || (online ? 'idle' : 'offline');
  ui.snakeCard.classList.toggle('offline', !online);
  ui.snakeStatus.innerHTML = `<span class="status-dot ${online ? 'status-running' : 'status-offline'}"></span>${statusText}`;
  ui.snakeScore.textContent = String(gameState?.score ?? 0);
  ui.snakeFood.textContent = gameState ? `${gameState.food.x},${gameState.food.y}` : '--';
  ui.snakePauseBtn.disabled = !gameState;
  ui.snakePauseBtn.textContent = snake.paused ? '继续' : '暂停';
  ui.directionButtons.forEach((button) => {
    button.disabled = !canControl || snake.paused;
  });

  const cells = Array.from(ui.snakeBoard.children);
  cells.forEach((cell) => {
    cell.className = 'cell';
  });

  if (!gameState) return;
  gameState.snake.forEach((segment, index) => {
    const cell = cells[segment.y * gameState.width + segment.x];
    if (!cell) return;
    cell.classList.add('snake');
    cell.classList.add(index === 0 ? (gameState.status === 'game_over' ? 'crash' : 'head') : 'body');
  });
  const foodCell = cells[gameState.food.y * gameState.width + gameState.food.x];
  if (foodCell) foodCell.classList.add('food');
}

function renderBackendReactionCard(serviceState) {
  const { ui, reaction, online } = serviceState;
  const gameState = reaction.state;
  const statusText = gameState?.status || (online ? 'idle' : 'offline');
  ui.reactionCard.classList.toggle('offline', !online);
  ui.reactionStatus.innerHTML = `<span class="status-dot ${online ? (statusText === 'ready' ? 'status-ready' : statusText === 'clicked' ? 'status-running' : statusText === 'too_early' ? 'status-offline' : 'status-waiting') : 'status-offline'}"></span>${statusText}`;
  ui.reactionIndicator.className = `reaction-indicator ${getReactionIndicatorClass(statusText, online)}`;
  ui.reactionPad.className = `reaction-pad ${getReactionPadClass(statusText, online)}`;
  ui.reactionPad.disabled = !online;

  if (!online) {
    ui.reactionIndicator.textContent = '服务离线';
    ui.reactionPad.textContent = '离线';
  } else if (!gameState) {
    ui.reactionIndicator.textContent = '点击开始';
    ui.reactionPad.textContent = '开始后等待变色';
  } else if (statusText === 'waiting') {
    ui.reactionIndicator.textContent = '等待变色...';
    ui.reactionPad.textContent = '等待绿色';
  } else if (statusText === 'ready') {
    ui.reactionIndicator.textContent = '已变色，立即点击';
    ui.reactionPad.textContent = '立即点击';
  } else if (statusText === 'clicked') {
    ui.reactionIndicator.textContent = `已记录，反应 ${gameState.reaction_ms} ms`;
    ui.reactionPad.textContent = `${gameState.reaction_ms} ms`;
  } else if (statusText === 'too_early') {
    ui.reactionIndicator.textContent = '过早点击';
    ui.reactionPad.textContent = '过早点击';
  } else {
    ui.reactionIndicator.textContent = statusText;
    ui.reactionPad.textContent = statusText;
  }

  ui.reactionMs.textContent = gameState?.reaction_ms ? `${gameState.reaction_ms} ms` : '--';
  ui.benchmarkMs.textContent = gameState?.benchmark_ms ? `${formatNumber(gameState.benchmark_ms, 1)} ms` : '--';
  ui.roundtripMs.textContent = reaction.clientRoundTripMs ? `${formatNumber(reaction.clientRoundTripMs, 1)} ms` : '--';
  ui.checksum.textContent = gameState?.checksum ? String(gameState.checksum).slice(0, 8) : '--';
}

function renderFrontendReactionCard() {
  const localState = state.frontendReaction.state;
  const { ui } = state.frontendReaction;
  const statusText = localState?.status || 'idle';
  ui.reactionStatus.innerHTML = `<span class="status-dot ${statusText === 'ready' ? 'status-ready' : statusText === 'clicked' ? 'status-running' : statusText === 'too_early' ? 'status-offline' : 'status-waiting'}"></span>${statusText}`;
  ui.reactionIndicator.className = `reaction-indicator ${getReactionIndicatorClass(statusText, true)}`;
  ui.reactionPad.className = `reaction-pad ${getReactionPadClass(statusText, true)}`;

  if (!localState) {
    ui.reactionIndicator.textContent = '点击开始';
    ui.reactionPad.textContent = '开始后等待变色';
  } else if (statusText === 'waiting') {
    ui.reactionIndicator.textContent = '等待变色...';
    ui.reactionPad.textContent = '等待绿色';
  } else if (statusText === 'ready') {
    ui.reactionIndicator.textContent = '已变色，立即点击';
    ui.reactionPad.textContent = '立即点击';
  } else if (statusText === 'clicked') {
    ui.reactionIndicator.textContent = `已记录，反应 ${localState.reaction_ms} ms`;
    ui.reactionPad.textContent = `${localState.reaction_ms} ms`;
  } else if (statusText === 'too_early') {
    ui.reactionIndicator.textContent = '过早点击';
    ui.reactionPad.textContent = '过早点击';
  } else {
    ui.reactionIndicator.textContent = statusText;
    ui.reactionPad.textContent = statusText;
  }

  ui.reactionMs.textContent = localState?.reaction_ms ? `${localState.reaction_ms} ms` : '--';
  ui.benchmarkMs.textContent = 'Local';
  ui.roundtripMs.textContent = '0.0 ms';
  ui.checksum.textContent = 'LOCAL';
}

async function refreshMetrics() {
  await Promise.allSettled(services.map(async (service) => {
    const serviceState = state.serviceMap[service.id];
    try {
      const metrics = await api(service, '/api/metrics');
      serviceState.online = true;
      serviceState.metrics = metrics;
      serviceState.error = null;
    } catch (error) {
      serviceState.online = false;
      serviceState.error = error.message;
    }
    renderServiceCard(serviceState);
    renderSnakeCard(serviceState);
    renderBackendReactionCard(serviceState);
  }));
}

async function startSnake(serviceId) {
  const serviceState = state.serviceMap[serviceId];
  try {
    const result = await api(serviceState.service, '/api/games/snake/sessions', {
      method: 'POST',
      body: JSON.stringify({ width: boardSize, height: boardSize }),
    });
    serviceState.snake.sessionId = result.session_id;
    serviceState.snake.state = result.state;
    serviceState.snake.paused = false;
  } catch (error) {
    serviceState.online = false;
    serviceState.error = error.message;
  }
  renderSnakeCard(serviceState);
}

async function applyDirection(serviceId, direction) {
  const serviceState = state.serviceMap[serviceId];
  if (!serviceState.snake.sessionId || serviceState.snake.paused) return;
  try {
    const result = await api(serviceState.service, `/api/games/snake/sessions/${serviceState.snake.sessionId}/turn`, {
      method: 'POST',
      body: JSON.stringify({ direction }),
    });
    serviceState.snake.state = result.state;
  } catch {
    serviceState.online = false;
  }
  renderSnakeCard(serviceState);
}

async function tickSnakeAll() {
  await Promise.allSettled(services.map(async (service) => {
    const serviceState = state.serviceMap[service.id];
    if (!serviceState.snake.sessionId || serviceState.snake.paused) return;
    try {
      const result = await api(service, `/api/games/snake/sessions/${serviceState.snake.sessionId}/tick`, { method: 'POST' });
      serviceState.snake.state = result.state;
    } catch {
      serviceState.online = false;
    }
    renderSnakeCard(serviceState);
  }));
}

async function startBackendReaction(serviceId) {
  const serviceState = state.serviceMap[serviceId];
  const delayMs = 2200 + Math.floor(Math.random() * 1500);
  try {
    const result = await api(serviceState.service, '/api/games/reaction/sessions', {
      method: 'POST',
      body: JSON.stringify({ delay_ms: delayMs }),
    });
    serviceState.reaction = {
      sessionId: result.session_id,
      state: result.state,
      clientRoundTripMs: 0,
    };
  } catch (error) {
    serviceState.online = false;
    serviceState.error = error.message;
  }
  renderBackendReactionCard(serviceState);
}

async function pollReactionStates() {
  await Promise.allSettled(services.map(async (service) => {
    const serviceState = state.serviceMap[service.id];
    if (!serviceState.reaction.sessionId) return;
    try {
      const result = await api(service, `/api/games/reaction/sessions/${serviceState.reaction.sessionId}`);
      serviceState.reaction.state = result.state;
    } catch {
      serviceState.online = false;
    }
    renderBackendReactionCard(serviceState);
  }));
}

async function clickBackendReaction(serviceId) {
  const serviceState = state.serviceMap[serviceId];
  if (!serviceState.reaction.sessionId) return;
  const started = performance.now();
  try {
    const result = await api(serviceState.service, `/api/games/reaction/sessions/${serviceState.reaction.sessionId}/click`, { method: 'POST' });
    serviceState.reaction.state = result.state;
    serviceState.reaction.clientRoundTripMs = performance.now() - started;
  } catch {
    serviceState.online = false;
  }
  renderBackendReactionCard(serviceState);
}

function startFrontendReaction() {
  state.frontendReaction.roundId += 1;
  const currentRound = state.frontendReaction.roundId;
  const delayMs = 2200 + Math.floor(Math.random() * 1500);
  if (state.frontendReaction.timerId) {
    clearTimeout(state.frontendReaction.timerId);
  }

  state.frontendReaction.state = {
    status: 'waiting',
    ready_at_ms: performance.now() + delayMs,
    reaction_ms: 0,
  };
  renderFrontendReactionCard();

  state.frontendReaction.timerId = window.setTimeout(() => {
    if (state.frontendReaction.roundId !== currentRound) return;
    if (!state.frontendReaction.state || state.frontendReaction.state.status !== 'waiting') return;
    state.frontendReaction.state = {
      ...state.frontendReaction.state,
      status: 'ready',
      ready_at_ms: performance.now(),
    };
    renderFrontendReactionCard();
  }, delayMs);
}

function clickFrontendReaction() {
  const localState = state.frontendReaction.state;
  if (!localState) return;
  if (localState.status === 'waiting') {
    state.frontendReaction.state = {
      ...localState,
      status: 'too_early',
      reaction_ms: 0,
    };
  } else if (localState.status === 'ready') {
    state.frontendReaction.state = {
      ...localState,
      status: 'clicked',
      reaction_ms: Math.max(0, Math.round(performance.now() - localState.ready_at_ms)),
    };
  }
  renderFrontendReactionCard();
}

function bindEvents() {
  services.forEach((service) => {
    const serviceState = state.serviceMap[service.id];
    serviceState.ui.snakeStartBtn.addEventListener('click', () => {
      startSnake(service.id);
    });
    serviceState.ui.snakePauseBtn.addEventListener('click', () => {
      serviceState.snake.paused = !serviceState.snake.paused;
      renderSnakeCard(serviceState);
    });
    serviceState.ui.directionButtons.forEach((button) => {
      button.addEventListener('click', () => {
        applyDirection(service.id, button.dataset.direction);
      });
    });
    serviceState.ui.reactionStartBtn.addEventListener('click', () => {
      startBackendReaction(service.id);
    });
    serviceState.ui.reactionPad.addEventListener('click', () => {
      clickBackendReaction(service.id);
    });
  });

  state.frontendReaction.ui.reactionStartBtn.addEventListener('click', startFrontendReaction);
  state.frontendReaction.ui.reactionPad.addEventListener('click', clickFrontendReaction);

  state.tetris.ui.startBtn.addEventListener('click', startTetris);
  state.tetris.ui.pauseBtn.addEventListener('click', toggleTetrisPause);
  state.tetris.ui.leftBtn.addEventListener('click', () => moveTetris(-1, 0));
  state.tetris.ui.rightBtn.addEventListener('click', () => moveTetris(1, 0));
  state.tetris.ui.rotateBtn.addEventListener('click', rotateTetris);
  state.tetris.ui.softDropBtn.addEventListener('click', softDropTetris);
  state.tetris.ui.hardDropBtn.addEventListener('click', hardDropTetris);
  window.addEventListener('keydown', handleTetrisKeydown);
}

function init() {
  services.forEach(cardTemplate);
  createFrontendReactionCard();
  createTetrisCard();
  bindEvents();
  refreshMetrics();
  renderFrontendReactionCard();
  state.tetris.board = createEmptyTetrisBoard();
  renderTetris();
  state.snakeTimer = setInterval(tickSnakeAll, snakeTickMs);
  state.reactionTimer = setInterval(pollReactionStates, reactionPollMs);
  setInterval(refreshMetrics, metricsTickMs);
}

init();

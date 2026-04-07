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

const state = {
  snakeTimer: null,
  reactionTimer: null,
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
};

const serviceGrid = document.querySelector('#service-grid');
const snakeGrid = document.querySelector('#snake-grid');
const reactionGrid = document.querySelector('#reaction-grid');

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
}

function init() {
  services.forEach(cardTemplate);
  createFrontendReactionCard();
  bindEvents();
  refreshMetrics();
  renderFrontendReactionCard();
  state.snakeTimer = setInterval(tickSnakeAll, snakeTickMs);
  state.reactionTimer = setInterval(pollReactionStates, reactionPollMs);
  setInterval(refreshMetrics, metricsTickMs);
}

init();

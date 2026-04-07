import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';

const startedAt = Date.now();
const snakeSessions = new Map();
const reactionSessions = new Map();
const opposites = { up: 'down', down: 'up', left: 'right', right: 'left' };
const BENCHMARK_ITERATIONS = 250000;

// 统一返回 JSON，并顺手处理本地前端需要的 CORS 头。
function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

// 创建默认开局，蛇从棋盘中间开始向右移动。
function newSnakeGame(width = 12, height = 12) {
  const snake = [
    { x: Math.floor(width / 2), y: Math.floor(height / 2) },
    { x: Math.floor(width / 2) - 1, y: Math.floor(height / 2) },
    { x: Math.floor(width / 2) - 2, y: Math.floor(height / 2) },
  ];
  const state = { width, height, snake, food: { x: 0, y: 0 }, direction: 'right', score: 0, status: 'running' };
  state.food = randomFood(state);
  return state;
}

// 食物位置不能与蛇身重合。
function randomFood(state) {
  while (true) {
    const point = { x: randomInt(state.width), y: randomInt(state.height) };
    const occupied = state.snake.some((segment) => segment.x === point.x && segment.y === point.y);
    if (!occupied) return point;
  }
}

// 碰撞检测时忽略尾巴当前位置。
function hitsSnake(point, snake) {
  return snake.slice(0, -1).some((segment) => segment.x === point.x && segment.y === point.y);
}

// 推进一帧状态，负责移动、吃食物和判定死亡。
function advanceSnake(state) {
  if (state.status === 'game_over') return state;

  const head = state.snake[0];
  const next = { x: head.x, y: head.y };
  if (state.direction === 'up') next.y -= 1;
  else if (state.direction === 'down') next.y += 1;
  else if (state.direction === 'left') next.x -= 1;
  else next.x += 1;

  const outside = next.x < 0 || next.x >= state.width || next.y < 0 || next.y >= state.height;
  if (outside || hitsSnake(next, state.snake)) {
    state.status = 'game_over';
    state.snake = [next, ...state.snake.slice(0, -1)];
    return state;
  }

  const grown = [next, ...state.snake];
  if (next.x === state.food.x && next.y === state.food.y) {
    state.score += 1;
    state.snake = grown;
    state.food = randomFood(state);
    return state;
  }

  state.snake = grown.slice(0, -1);
  return state;
}

function refreshReactionState(state) {
  if (state.status === 'waiting' && Date.now() >= state.ready_at_ms) {
    state.status = 'ready';
  }
}

// 运行统一的 CPU 基准负载，方便前端横向比较语言差异。
function runBenchmark(iterations = BENCHMARK_ITERATIONS) {
  let acc = 0x12345678 >>> 0;
  for (let i = 0; i < iterations; i += 1) {
    acc = (acc ^ ((i + 0x9e3779b9) >>> 0)) >>> 0;
    acc = (Math.imul(acc, 1664525) + 1013904223) >>> 0;
    acc = (acc ^ (acc >>> 13)) >>> 0;
  }
  return acc.toString(16);
}

function readProcessStats() {
  try {
    const output = execFileSync('ps', ['-o', 'rss=', '-o', '%cpu=', '-p', String(process.pid)], { encoding: 'utf8' });
    const [rssKb, cpuPercent] = output.trim().split(/\s+/);
    return { memory_bytes: Number(rssKb) * 1024, cpu_percent: Number(cpuPercent) };
  } catch {
    return { memory_bytes: 0, cpu_percent: 0 };
  }
}

// 只解析当前项目需要的 JSON 请求体。
function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (error) {
        reject(error);
      }
    });
    req.on('error', reject);
  });
}

const server = createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    });
    res.end();
    return;
  }

  const url = new URL(req.url, 'http://127.0.0.1:8084');
  const parts = url.pathname.split('/').filter(Boolean);

  if (req.method === 'GET' && url.pathname === '/api/health') {
    json(res, 200, { status: 'ok', runtime: 'node' });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/metrics') {
    const stats = readProcessStats();
    json(res, 200, {
      runtime: 'node',
      pid: process.pid,
      uptime_seconds: (Date.now() - startedAt) / 1000,
      memory_bytes: stats.memory_bytes,
      cpu_percent: stats.cpu_percent,
      session_counts: { snake: snakeSessions.size, reaction: reactionSessions.size },
      additional_info: { event_loop: 'single-threaded' },
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/games/snake/sessions') {
    const payload = await readBody(req).catch(() => ({}));
    const sessionId = randomBytes(8).toString('hex');
    const state = newSnakeGame(Number(payload.width) || 12, Number(payload.height) || 12);
    snakeSessions.set(sessionId, state);
    json(res, 200, { session_id: sessionId, state });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/games/reaction/sessions') {
    const payload = await readBody(req).catch(() => ({}));
    const now = Date.now();
    const delayMs = Number(payload.delay_ms) > 0 ? Number(payload.delay_ms) : 1800 + randomInt(1600);
    const sessionId = randomBytes(8).toString('hex');
    const state = { status: 'waiting', started_at_ms: now, ready_at_ms: now + delayMs, clicked_at_ms: 0, reaction_ms: 0, benchmark_ms: 0, round_trip_ms: 0, checksum: '0', premature: false };
    reactionSessions.set(sessionId, state);
    json(res, 200, { session_id: sessionId, state });
    return;
  }

  if (parts[0] === 'api' && parts[1] === 'games' && parts[2] === 'snake' && parts[3] === 'sessions' && parts[4]) {
    const sessionId = parts[4];
    const action = parts[5] || 'state';
    const state = snakeSessions.get(sessionId);
    if (!state) {
      json(res, 404, { error: 'session not found' });
      return;
    }

    if (req.method === 'GET' && action === 'state') {
      json(res, 200, { session_id: sessionId, state });
      return;
    }

    if (req.method === 'POST' && action === 'turn') {
      const payload = await readBody(req).catch(() => ({}));
      if (payload.direction in opposites && opposites[state.direction] !== payload.direction) {
        state.direction = payload.direction;
      }
      json(res, 200, { session_id: sessionId, state });
      return;
    }

    if (req.method === 'POST' && action === 'tick') {
      const nextState = advanceSnake(state);
      snakeSessions.set(sessionId, nextState);
      json(res, 200, { session_id: sessionId, state: nextState });
      return;
    }
  }

  if (parts[0] === 'api' && parts[1] === 'games' && parts[2] === 'reaction' && parts[3] === 'sessions' && parts[4]) {
    const sessionId = parts[4];
    const action = parts[5] || 'state';
    const state = reactionSessions.get(sessionId);
    if (!state) {
      json(res, 404, { error: 'session not found' });
      return;
    }

    refreshReactionState(state);

    if (req.method === 'GET' && action === 'state') {
      json(res, 200, { session_id: sessionId, state });
      return;
    }

    if (req.method === 'POST' && action === 'click') {
      const clickedAt = Date.now();
      if (state.status === 'waiting') {
        state.status = 'too_early';
        state.premature = true;
        state.clicked_at_ms = clickedAt;
      } else if (state.status === 'ready') {
        const started = performance.now();
        state.checksum = runBenchmark(BENCHMARK_ITERATIONS);
        state.benchmark_ms = performance.now() - started;
        state.status = 'clicked';
        state.clicked_at_ms = clickedAt;
        state.reaction_ms = clickedAt - state.ready_at_ms;
      }
      json(res, 200, { session_id: sessionId, state });
      return;
    }
  }

  json(res, 404, { error: 'not found' });
});

server.listen(8084, '127.0.0.1', () => {
  console.log('Node service listening on :8084');
});

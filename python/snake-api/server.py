import json
import secrets
import subprocess
import time
from dataclasses import dataclass, asdict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Lock
from urllib.parse import urlparse


@dataclass
class Point:
    x: int
    y: int


@dataclass
class SnakeState:
    width: int
    height: int
    snake: list
    food: Point
    direction: str
    score: int
    status: str


@dataclass
class ReactionState:
    status: str
    started_at_ms: int
    ready_at_ms: int
    clicked_at_ms: int = 0
    reaction_ms: int = 0
    benchmark_ms: float = 0.0
    round_trip_ms: float = 0.0
    checksum: int = 0
    premature: bool = False


started_at = time.time()
snake_sessions = {}
reaction_sessions = {}
sessions_lock = Lock()
opposites = {"up": "down", "down": "up", "left": "right", "right": "left"}
BENCHMARK_ITERATIONS = 250_000


# 将状态对象转成前端约定的 JSON 结构。
def encode_state(state):
    if isinstance(state, SnakeState):
        return {
            "width": state.width,
            "height": state.height,
            "snake": [asdict(segment) for segment in state.snake],
            "food": asdict(state.food),
            "direction": state.direction,
            "score": state.score,
            "status": state.status,
        }
    return asdict(state)


# 创建默认开局，首帧蛇位于棋盘中线。
def new_snake_game(width: int, height: int) -> SnakeState:
    snake = [Point(width // 2, height // 2), Point(width // 2 - 1, height // 2), Point(width // 2 - 2, height // 2)]
    state = SnakeState(width=width, height=height, snake=snake, food=Point(0, 0), direction="right", score=0, status="running")
    state.food = random_food(state)
    return state


# 随机食物必须避开蛇身占用的格子。
def random_food(state: SnakeState) -> Point:
    occupied = {(segment.x, segment.y) for segment in state.snake}
    while True:
        candidate = Point(secrets.randbelow(state.width), secrets.randbelow(state.height))
        if (candidate.x, candidate.y) not in occupied:
            return candidate


# 碰撞检测时同样忽略尾巴当前位置。
def hits_snake(point: Point, snake: list) -> bool:
    for segment in snake[:-1]:
        if segment.x == point.x and segment.y == point.y:
            return True
    return False


# 推进一帧状态，统一处理移动、得分和死亡。
def advance_snake(state: SnakeState) -> SnakeState:
    if state.status == "game_over":
        return state

    head = state.snake[0]
    next_head = Point(head.x, head.y)
    if state.direction == "up":
        next_head.y -= 1
    elif state.direction == "down":
        next_head.y += 1
    elif state.direction == "left":
        next_head.x -= 1
    else:
        next_head.x += 1

    outside = next_head.x < 0 or next_head.x >= state.width or next_head.y < 0 or next_head.y >= state.height
    if outside or hits_snake(next_head, state.snake):
        state.status = "game_over"
        state.snake = [next_head, *state.snake[:-1]]
        return state

    grown = [next_head, *state.snake]
    if next_head.x == state.food.x and next_head.y == state.food.y:
        state.score += 1
        state.snake = grown
        state.food = random_food(state)
        return state

    state.snake = grown[:-1]
    return state


def refresh_reaction_state(state: ReactionState):
    if state.status == "waiting" and int(time.time() * 1000) >= state.ready_at_ms:
        state.status = "ready"


# 运行统一的 CPU 基准负载，方便前端横向比较语言差异。
def run_benchmark(iterations: int) -> int:
    acc = 0x12345678
    for i in range(iterations):
        acc ^= i + 0x9E3779B97F4A7C15
        acc = (acc * 1664525 + 1013904223) & 0xFFFFFFFFFFFFFFFF
        acc ^= acc >> 13
    return acc


def read_process_stats():
    try:
        output = subprocess.check_output(["ps", "-o", "rss=", "-o", "%cpu=", "-p", str(subprocess.os.getpid())], text=True)
        parts = output.split()
        if len(parts) >= 2:
            return int(parts[0]) * 1024, float(parts[1])
    except Exception:
        pass
    return 0, 0.0


class AppHandler(BaseHTTPRequestHandler):
    # 允许静态前端直接通过浏览器调用本地接口。
    def do_OPTIONS(self):
        self.send_response(204)
        self.send_cors_headers()
        self.end_headers()

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/api/health":
            self.respond(200, {"status": "ok", "runtime": "python"})
            return

        if path == "/api/metrics":
            memory_bytes, cpu_percent = read_process_stats()
            with sessions_lock:
                payload = {
                    "runtime": "python",
                    "pid": subprocess.os.getpid(),
                    "uptime_seconds": time.time() - started_at,
                    "memory_bytes": memory_bytes,
                    "cpu_percent": cpu_percent,
                    "session_counts": {"snake": len(snake_sessions), "reaction": len(reaction_sessions)},
                    "additional_info": {"thread_safe": True},
                }
            self.respond(200, payload)
            return

        if path.startswith("/api/games/snake/sessions/"):
            session_id = path.rsplit("/", 1)[-1]
            with sessions_lock:
                state = snake_sessions.get(session_id)
            if state is None:
                self.respond(404, {"error": "session not found"})
                return
            self.respond(200, {"session_id": session_id, "state": encode_state(state)})
            return

        if path.startswith("/api/games/reaction/sessions/"):
            session_id = path.rsplit("/", 1)[-1]
            with sessions_lock:
                state = reaction_sessions.get(session_id)
                if state is not None:
                    refresh_reaction_state(state)
            if state is None:
                self.respond(404, {"error": "session not found"})
                return
            self.respond(200, {"session_id": session_id, "state": encode_state(state)})
            return

        self.respond(404, {"error": "not found"})

    def do_POST(self):
        path = urlparse(self.path).path
        payload = self.read_json()

        if path == "/api/games/snake/sessions":
            width = int(payload.get("width", 12) or 12)
            height = int(payload.get("height", 12) or 12)
            session_id = secrets.token_hex(8)
            state = new_snake_game(width, height)
            with sessions_lock:
                snake_sessions[session_id] = state
            self.respond(200, {"session_id": session_id, "state": encode_state(state)})
            return

        if path == "/api/games/reaction/sessions":
            delay_ms = int(payload.get("delay_ms", 0) or 0)
            if delay_ms <= 0:
                delay_ms = 1800 + secrets.randbelow(1600)
            now_ms = int(time.time() * 1000)
            state = ReactionState(status="waiting", started_at_ms=now_ms, ready_at_ms=now_ms + delay_ms)
            session_id = secrets.token_hex(8)
            with sessions_lock:
                reaction_sessions[session_id] = state
            self.respond(200, {"session_id": session_id, "state": encode_state(state)})
            return

        if path.startswith("/api/games/snake/sessions/"):
            parts = path.strip("/").split("/")
            if len(parts) < 5:
                self.respond(404, {"error": "not found"})
                return
            session_id = parts[4]
            action = parts[5] if len(parts) > 5 else "state"

            with sessions_lock:
                state = snake_sessions.get(session_id)
                if state is None:
                    self.respond(404, {"error": "session not found"})
                    return
                if action == "turn":
                    direction = payload.get("direction", "")
                    if direction in opposites and opposites.get(state.direction) != direction:
                        state.direction = direction
                elif action == "tick":
                    snake_sessions[session_id] = advance_snake(state)
                    state = snake_sessions[session_id]
                else:
                    self.respond(404, {"error": "not found"})
                    return
                response = {"session_id": session_id, "state": encode_state(state)}
            self.respond(200, response)
            return

        if path.startswith("/api/games/reaction/sessions/"):
            parts = path.strip("/").split("/")
            if len(parts) < 5:
                self.respond(404, {"error": "not found"})
                return
            session_id = parts[4]
            action = parts[5] if len(parts) > 5 else "state"

            with sessions_lock:
                state = reaction_sessions.get(session_id)
                if state is None:
                    self.respond(404, {"error": "session not found"})
                    return
                refresh_reaction_state(state)
                if action == "click":
                    clicked_at_ms = int(time.time() * 1000)
                    if state.status == "waiting":
                        state.status = "too_early"
                        state.premature = True
                        state.clicked_at_ms = clicked_at_ms
                    elif state.status == "ready":
                        started = time.perf_counter()
                        state.checksum = run_benchmark(BENCHMARK_ITERATIONS)
                        state.benchmark_ms = (time.perf_counter() - started) * 1000
                        state.status = "clicked"
                        state.clicked_at_ms = clicked_at_ms
                        state.reaction_ms = clicked_at_ms - state.ready_at_ms
                elif action != "state":
                    self.respond(404, {"error": "not found"})
                    return
                response = {"session_id": session_id, "state": encode_state(state)}
            self.respond(200, response)
            return

        self.respond(404, {"error": "not found"})

    def read_json(self):
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length == 0:
            return {}
        raw = self.rfile.read(length)
        if not raw:
            return {}
        return json.loads(raw)

    def respond(self, status: int, payload: dict):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_cors_headers()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,OPTIONS")

    def log_message(self, format, *args):
        return


if __name__ == "__main__":
    # 使用标准库 HTTP 服务，避免第一版引入额外依赖。
    server = ThreadingHTTPServer(("127.0.0.1", 8082), AppHandler)
    print("Python service listening on :8082")
    server.serve_forever()

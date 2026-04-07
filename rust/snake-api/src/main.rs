use std::collections::HashMap;
use std::fmt::Write as _;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::Command;
use std::time::Instant;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone)]
struct Point {
    x: i64,
    y: i64,
}

#[derive(Clone)]
struct SnakeState {
    width: i64,
    height: i64,
    snake: Vec<Point>,
    food: Point,
    direction: String,
    score: i64,
    status: String,
}

#[derive(Clone)]
struct ReactionState {
    status: String,
    started_at_ms: i64,
    ready_at_ms: i64,
    clicked_at_ms: i64,
    reaction_ms: i64,
    benchmark_ms: f64,
    round_trip_ms: f64,
    checksum: u64,
    premature: bool,
}

#[derive(Clone)]
struct AppState {
    snake_sessions: HashMap<String, SnakeState>,
    reaction_sessions: HashMap<String, ReactionState>,
}

const BENCHMARK_ITERATIONS: usize = 250_000;

type SharedState = Arc<Mutex<AppState>>;

// 用标准库直接实现一个轻量 HTTP 服务，避免第一版引入外部框架。
fn main() {
    let listener = TcpListener::bind("127.0.0.1:8083").expect("failed to bind 127.0.0.1:8083");
    let state = Arc::new(Mutex::new(AppState {
        snake_sessions: HashMap::new(),
        reaction_sessions: HashMap::new(),
    }));
    let started_at_ms = now_ms();
    println!("Rust service listening on :8083");

    for stream in listener.incoming() {
        match stream {
            Ok(stream) => {
                let state = Arc::clone(&state);
                std::thread::spawn(move || {
                    let _ = handle_connection(stream, state, started_at_ms);
                });
            }
            Err(error) => eprintln!("accept error: {error}"),
        }
    }
}

// 单连接处理器：解析请求并分发到对应的贪吃蛇或反应力动作。
fn handle_connection(
    mut stream: TcpStream,
    shared_state: SharedState,
    started_at_ms: i64,
) -> std::io::Result<()> {
    let mut buffer = [0_u8; 16384];
    let size = stream.read(&mut buffer)?;
    if size == 0 {
        return Ok(());
    }

    let request = String::from_utf8_lossy(&buffer[..size]).to_string();
    let (method, path, body) = parse_request(&request);

    if method == "OPTIONS" {
        return write_response(&mut stream, 204, "{}", "application/json");
    }

    if method == "GET" && path == "/api/health" {
        return write_response(
            &mut stream,
            200,
            r#"{"status":"ok","runtime":"rust"}"#,
            "application/json",
        );
    }

    if method == "GET" && path == "/api/metrics" {
        let (memory_bytes, cpu_percent) = read_process_stats();
        let state = shared_state.lock().expect("lock poisoned");
        let payload = format!(
            "{{\"runtime\":\"rust\",\"pid\":{},\"uptime_seconds\":{:.3},\"memory_bytes\":{},\"cpu_percent\":{:.2},\"session_counts\":{{\"snake\":{},\"reaction\":{}}},\"additional_info\":{{\"std_only\":true}}}}",
            std::process::id(),
            (now_ms() - started_at_ms) as f64 / 1000.0,
            memory_bytes,
            cpu_percent,
            state.snake_sessions.len(),
            state.reaction_sessions.len()
        );
        drop(state);
        return write_response(&mut stream, 200, &payload, "application/json");
    }

    if method == "POST" && path == "/api/games/snake/sessions" {
        let width = extract_number(&body, "width").unwrap_or(12).max(6);
        let height = extract_number(&body, "height").unwrap_or(12).max(6);
        let session_id = random_id();
        let state = new_snake_game(width, height);
        {
            let mut app_state = shared_state.lock().expect("lock poisoned");
            app_state
                .snake_sessions
                .insert(session_id.clone(), state.clone());
        }
        let payload = snake_session_json(&session_id, &state);
        return write_response(&mut stream, 200, &payload, "application/json");
    }

    if method == "POST" && path == "/api/games/reaction/sessions" {
        let delay_ms = extract_number(&body, "delay_ms").unwrap_or(0);
        let actual_delay = if delay_ms > 0 {
            delay_ms
        } else {
            1800 + pseudo_random(1600)
        };
        let state = ReactionState {
            status: "waiting".to_string(),
            started_at_ms: now_ms(),
            ready_at_ms: now_ms() + actual_delay,
            clicked_at_ms: 0,
            reaction_ms: 0,
            benchmark_ms: 0.0,
            round_trip_ms: 0.0,
            checksum: 0,
            premature: false,
        };
        let session_id = random_id();
        {
            let mut app_state = shared_state.lock().expect("lock poisoned");
            app_state
                .reaction_sessions
                .insert(session_id.clone(), state.clone());
        }
        let payload = reaction_session_json(&session_id, &state);
        return write_response(&mut stream, 200, &payload, "application/json");
    }

    if let Some(stripped) = path.strip_prefix("/api/games/snake/sessions/") {
        let parts: Vec<&str> = stripped.split('/').collect();
        if !parts.is_empty() {
            let session_id = parts[0].to_string();
            let action = if parts.len() > 1 { parts[1] } else { "state" };
            let mut app_state = shared_state.lock().expect("lock poisoned");
            if let Some(state) = app_state.snake_sessions.get_mut(&session_id) {
                match (method.as_str(), action) {
                    ("GET", "state") => {
                        let payload = snake_session_json(&session_id, state);
                        return write_response(&mut stream, 200, &payload, "application/json");
                    }
                    ("POST", "turn") => {
                        if let Some(direction) = extract_string(&body, "direction") {
                            if is_allowed_turn(&state.direction, &direction) {
                                state.direction = direction;
                            }
                        }
                        let payload = snake_session_json(&session_id, state);
                        return write_response(&mut stream, 200, &payload, "application/json");
                    }
                    ("POST", "tick") => {
                        let next_state = advance_snake(state.clone());
                        *state = next_state.clone();
                        let payload = snake_session_json(&session_id, &next_state);
                        return write_response(&mut stream, 200, &payload, "application/json");
                    }
                    _ => {}
                }
            } else {
                return write_response(
                    &mut stream,
                    404,
                    r#"{"error":"session not found"}"#,
                    "application/json",
                );
            }
        }
    }

    if let Some(stripped) = path.strip_prefix("/api/games/reaction/sessions/") {
        let parts: Vec<&str> = stripped.split('/').collect();
        if !parts.is_empty() {
            let session_id = parts[0].to_string();
            let action = if parts.len() > 1 { parts[1] } else { "state" };
            let mut app_state = shared_state.lock().expect("lock poisoned");
            if let Some(state) = app_state.reaction_sessions.get_mut(&session_id) {
                refresh_reaction_state(state);
                match (method.as_str(), action) {
                    ("GET", "state") => {
                        let payload = reaction_session_json(&session_id, state);
                        return write_response(&mut stream, 200, &payload, "application/json");
                    }
                    ("POST", "click") => {
                        let clicked_at_ms = now_ms();
                        if state.status == "waiting" {
                            state.status = "too_early".to_string();
                            state.premature = true;
                            state.clicked_at_ms = clicked_at_ms;
                        } else if state.status == "ready" {
                            let started = Instant::now();
                            state.checksum = run_benchmark(BENCHMARK_ITERATIONS);
                            state.benchmark_ms = started.elapsed().as_secs_f64() * 1000.0;
                            state.status = "clicked".to_string();
                            state.clicked_at_ms = clicked_at_ms;
                            state.reaction_ms = clicked_at_ms - state.ready_at_ms;
                        }
                        let payload = reaction_session_json(&session_id, state);
                        return write_response(&mut stream, 200, &payload, "application/json");
                    }
                    _ => {}
                }
            } else {
                return write_response(
                    &mut stream,
                    404,
                    r#"{"error":"session not found"}"#,
                    "application/json",
                );
            }
        }
    }

    write_response(
        &mut stream,
        404,
        r#"{"error":"not found"}"#,
        "application/json",
    )
}

// 当前实现只需要最小解析能力，足够支持本项目的 JSON API。
fn parse_request(request: &str) -> (String, String, String) {
    let mut lines = request.split("\r\n");
    let request_line = lines.next().unwrap_or_default();
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or_default().to_string();
    let path = parts.next().unwrap_or("/").to_string();
    let body = request
        .split("\r\n\r\n")
        .nth(1)
        .unwrap_or_default()
        .to_string();
    (method, path, body)
}

// 创建默认开局，蛇从棋盘中心横向展开。
fn new_snake_game(width: i64, height: i64) -> SnakeState {
    let snake = vec![
        Point {
            x: width / 2,
            y: height / 2,
        },
        Point {
            x: width / 2 - 1,
            y: height / 2,
        },
        Point {
            x: width / 2 - 2,
            y: height / 2,
        },
    ];
    let mut state = SnakeState {
        width,
        height,
        snake,
        food: Point { x: 0, y: 0 },
        direction: "right".to_string(),
        score: 0,
        status: "running".to_string(),
    };
    state.food = random_food(&state);
    state
}

// 推进一帧状态，处理越界、撞身、吃食物和尾巴前移。
fn advance_snake(mut state: SnakeState) -> SnakeState {
    if state.status == "game_over" {
        return state;
    }

    let head = state.snake[0].clone();
    let mut next = Point {
        x: head.x,
        y: head.y,
    };
    match state.direction.as_str() {
        "up" => next.y -= 1,
        "down" => next.y += 1,
        "left" => next.x -= 1,
        _ => next.x += 1,
    }

    let outside = next.x < 0 || next.x >= state.width || next.y < 0 || next.y >= state.height;
    if outside || hits_snake(&next, &state.snake) {
        state.status = "game_over".to_string();
        state.snake = crash_snake(&state.snake, next);
        return state;
    }

    let mut grown = vec![next.clone()];
    grown.extend(state.snake.clone());
    if next.x == state.food.x && next.y == state.food.y {
        state.score += 1;
        state.snake = grown;
        state.food = random_food(&state);
        return state;
    }

    grown.pop();
    state.snake = grown;
    state
}

// 死亡时仍保留新的头部位置，方便前端高亮撞击点。
fn crash_snake(current: &[Point], head: Point) -> Vec<Point> {
    let mut crashed = vec![head];
    crashed.extend(
        current
            .iter()
            .take(current.len().saturating_sub(1))
            .cloned(),
    );
    crashed
}

// 检测蛇身碰撞时忽略尾巴当前位置。
fn hits_snake(point: &Point, snake: &[Point]) -> bool {
    for segment in snake.iter().take(snake.len().saturating_sub(1)) {
        if segment.x == point.x && segment.y == point.y {
            return true;
        }
    }
    false
}

// 基于时间戳做轻量随机，当前版本足够满足本地小游戏场景。
fn random_food(state: &SnakeState) -> Point {
    loop {
        let candidate = Point {
            x: pseudo_random(state.width),
            y: pseudo_random(state.height),
        };
        let occupied = state
            .snake
            .iter()
            .any(|segment| segment.x == candidate.x && segment.y == candidate.y);
        if !occupied {
            return candidate;
        }
    }
}

fn refresh_reaction_state(state: &mut ReactionState) {
    if state.status == "waiting" && now_ms() >= state.ready_at_ms {
        state.status = "ready".to_string();
    }
}

// 运行统一的 CPU 基准负载，方便前端横向比较语言差异。
fn run_benchmark(iterations: usize) -> u64 {
    let mut acc: u64 = 0x12345678;
    for i in 0..iterations {
        acc ^= i as u64 + 0x9e3779b97f4a7c15;
        acc = acc.wrapping_mul(1664525).wrapping_add(1013904223);
        acc ^= acc >> 13;
    }
    acc
}

fn read_process_stats() -> (i64, f64) {
    let pid = std::process::id().to_string();
    if let Ok(output) = Command::new("ps")
        .args(["-o", "rss=", "-o", "%cpu=", "-p", &pid])
        .output()
    {
        let text = String::from_utf8_lossy(&output.stdout).to_string();
        let parts: Vec<&str> = text.split_whitespace().collect();
        if parts.len() >= 2 {
            let memory_bytes = parts[0].parse::<i64>().unwrap_or(0) * 1024;
            let cpu_percent = parts[1].parse::<f64>().unwrap_or(0.0);
            return (memory_bytes, cpu_percent);
        }
    }
    (0, 0.0)
}

fn pseudo_random(limit: i64) -> i64 {
    if limit <= 1 {
        return 0;
    }
    now_ms() % limit
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

fn extract_number(body: &str, key: &str) -> Option<i64> {
    let needle = format!("\"{key}\":");
    let index = body.find(&needle)? + needle.len();
    let digits: String = body[index..]
        .chars()
        .skip_while(|ch| ch.is_whitespace())
        .take_while(|ch| ch.is_ascii_digit())
        .collect();
    digits.parse::<i64>().ok()
}

// 直接从请求体中提取方向字符串，避免为第一版引入 JSON 解析依赖。
fn extract_string(body: &str, key: &str) -> Option<String> {
    let needle = format!("\"{key}\":\"");
    let start = body.find(&needle)? + needle.len();
    let rest = &body[start..];
    let end = rest.find('"')?;
    Some(rest[..end].to_string())
}

fn is_allowed_turn(current: &str, next: &str) -> bool {
    matches!(next, "up" | "down" | "left" | "right")
        && !matches!(
            (current, next),
            ("up", "down") | ("down", "up") | ("left", "right") | ("right", "left")
        )
}

fn random_id() -> String {
    format!("{:x}", now_ms())
}

fn point_json(point: &Point) -> String {
    format!("{{\"x\":{},\"y\":{}}}", point.x, point.y)
}

// 手写 JSON 序列化，换取零三方依赖。
fn snake_state_json(state: &SnakeState) -> String {
    let snake = state.snake.iter().map(point_json).collect::<Vec<_>>().join(",");
    format!(
        "{{\"width\":{},\"height\":{},\"snake\":[{}],\"food\":{},\"direction\":\"{}\",\"score\":{},\"status\":\"{}\"}}",
        state.width,
        state.height,
        snake,
        point_json(&state.food),
        state.direction,
        state.score,
        state.status
    )
}

fn reaction_state_json(state: &ReactionState) -> String {
    format!(
        "{{\"status\":\"{}\",\"started_at_ms\":{},\"ready_at_ms\":{},\"clicked_at_ms\":{},\"reaction_ms\":{},\"benchmark_ms\":{:.3},\"round_trip_ms\":{:.3},\"checksum\":{},\"premature\":{}}}",
        state.status,
        state.started_at_ms,
        state.ready_at_ms,
        state.clicked_at_ms,
        state.reaction_ms,
        state.benchmark_ms,
        state.round_trip_ms,
        state.checksum,
        if state.premature { "true" } else { "false" }
    )
}

fn snake_session_json(session_id: &str, state: &SnakeState) -> String {
    format!(
        "{{\"session_id\":\"{}\",\"state\":{}}}",
        session_id,
        snake_state_json(state)
    )
}

fn reaction_session_json(session_id: &str, state: &ReactionState) -> String {
    format!(
        "{{\"session_id\":\"{}\",\"state\":{}}}",
        session_id,
        reaction_state_json(state)
    )
}

fn write_response(
    stream: &mut TcpStream,
    status: u16,
    body: &str,
    content_type: &str,
) -> std::io::Result<()> {
    let status_text = match status {
        200 => "OK",
        204 => "No Content",
        404 => "Not Found",
        _ => "OK",
    };
    let mut response = String::new();
    let _ = write!(
        response,
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Content-Type\r\nAccess-Control-Allow-Methods: GET,POST,OPTIONS\r\nConnection: close\r\n\r\n{}",
        status,
        status_text,
        content_type,
        body.len(),
        body
    );
    stream.write_all(response.as_bytes())
}

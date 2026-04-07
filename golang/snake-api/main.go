package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"math/big"
	"net/http"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"
)

type Point struct {
	X int `json:"x"`
	Y int `json:"y"`
}

type SnakeState struct {
	Width     int     `json:"width"`
	Height    int     `json:"height"`
	Snake     []Point `json:"snake"`
	Food      Point   `json:"food"`
	Direction string  `json:"direction"`
	Score     int     `json:"score"`
	Status    string  `json:"status"`
}

type SnakeSession struct {
	ID    string
	State SnakeState
}

type ReactionState struct {
	Status       string  `json:"status"`
	StartedAtMS  int64   `json:"started_at_ms"`
	ReadyAtMS    int64   `json:"ready_at_ms"`
	ClickedAtMS  int64   `json:"clicked_at_ms"`
	ReactionMS   int64   `json:"reaction_ms"`
	BenchmarkMS  float64 `json:"benchmark_ms"`
	RoundTripMS  float64 `json:"round_trip_ms"`
	Checksum     uint64  `json:"checksum"`
	Premature    bool    `json:"premature"`
}

const benchmarkIterations = 250000

type ReactionSession struct {
	ID    string
	State ReactionState
}

type CreateSnakeSessionRequest struct {
	Width  int `json:"width"`
	Height int `json:"height"`
}

type DirectionRequest struct {
	Direction string `json:"direction"`
}

type CreateReactionSessionRequest struct {
	DelayMS int64 `json:"delay_ms"`
}

type SessionResponse[T any] struct {
	SessionID string `json:"session_id"`
	State     T      `json:"state"`
}

type MetricsResponse struct {
	Runtime        string                 `json:"runtime"`
	PID            int                    `json:"pid"`
	UptimeSeconds  float64                `json:"uptime_seconds"`
	MemoryBytes    int64                  `json:"memory_bytes"`
	CPUPercent     float64                `json:"cpu_percent"`
	SessionCounts  map[string]int         `json:"session_counts"`
	AdditionalInfo map[string]interface{} `json:"additional_info"`
}

var (
	startedAt        = time.Now()
	snakeSessions    = map[string]*SnakeSession{}
	reactionSessions = map[string]*ReactionSession{}
	mu               sync.Mutex
	opposites        = map[string]string{
		"up":    "down",
		"down":  "up",
		"left":  "right",
		"right": "left",
	}
)

// 统一暴露贪吃蛇、反应力测试和资源监控 API。
func main() {
	mux := http.NewServeMux()
	mux.HandleFunc("/api/health", handleHealth)
	mux.HandleFunc("/api/metrics", handleMetrics)
	mux.HandleFunc("/api/games/snake/sessions", handleCreateSnakeSession)
	mux.HandleFunc("/api/games/snake/sessions/", handleSnakeSessionAction)
	mux.HandleFunc("/api/games/reaction/sessions", handleCreateReactionSession)
	mux.HandleFunc("/api/games/reaction/sessions/", handleReactionSessionAction)

	addr := ":8081"
	log.Printf("Go service listening on %s", addr)
	if err := http.ListenAndServe(addr, withCORS(mux)); err != nil {
		log.Fatal(err)
	}
}

// 为浏览器前端开发放开跨域请求。
func withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		w.Header().Set("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func handleHealth(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	writeJSON(w, map[string]string{"status": "ok", "runtime": "go"})
}

// 返回进程级资源占用，供前端实时展示四套服务的状态。
func handleMetrics(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	memoryBytes, cpuPercent := readProcessStats()
	mu.Lock()
	response := MetricsResponse{
		Runtime:       "go",
		PID:           os.Getpid(),
		UptimeSeconds: time.Since(startedAt).Seconds(),
		MemoryBytes:   memoryBytes,
		CPUPercent:    cpuPercent,
		SessionCounts: map[string]int{
			"snake":    len(snakeSessions),
			"reaction": len(reactionSessions),
		},
		AdditionalInfo: map[string]interface{}{
			"goroutines": 1,
		},
	}
	mu.Unlock()

	writeJSON(w, response)
}

// 创建新的贪吃蛇会话，初始状态保存在内存中。
func handleCreateSnakeSession(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var req CreateSnakeSessionRequest
	_ = json.NewDecoder(r.Body).Decode(&req)
	if req.Width <= 0 {
		req.Width = 12
	}
	if req.Height <= 0 {
		req.Height = 12
	}

	session := &SnakeSession{ID: randomID()}
	session.State = newSnakeGame(req.Width, req.Height)

	mu.Lock()
	snakeSessions[session.ID] = session
	mu.Unlock()

	writeJSON(w, SessionResponse[SnakeState]{SessionID: session.ID, State: session.State})
}

// 统一处理单个贪吃蛇会话的查状态、转向和推进一帧。
func handleSnakeSessionAction(w http.ResponseWriter, r *http.Request) {
	path := strings.TrimPrefix(r.URL.Path, "/api/games/snake/sessions/")
	parts := strings.Split(strings.Trim(path, "/"), "/")
	if len(parts) == 0 || parts[0] == "" {
		http.NotFound(w, r)
		return
	}

	sessionID := parts[0]
	action := "state"
	if len(parts) > 1 {
		action = parts[1]
	}

	mu.Lock()
	session, ok := snakeSessions[sessionID]
	if !ok {
		mu.Unlock()
		http.Error(w, "session not found", http.StatusNotFound)
		return
	}

	switch action {
	case "state":
		if r.Method != http.MethodGet {
			mu.Unlock()
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		state := session.State
		mu.Unlock()
		writeJSON(w, SessionResponse[SnakeState]{SessionID: sessionID, State: state})
	case "turn":
		if r.Method != http.MethodPost {
			mu.Unlock()
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		var req DirectionRequest
		_ = json.NewDecoder(r.Body).Decode(&req)
		if isAllowedTurn(session.State.Direction, req.Direction) {
			session.State.Direction = req.Direction
		}
		state := session.State
		mu.Unlock()
		writeJSON(w, SessionResponse[SnakeState]{SessionID: sessionID, State: state})
	case "tick":
		if r.Method != http.MethodPost {
			mu.Unlock()
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		session.State = advanceSnake(session.State)
		state := session.State
		mu.Unlock()
		writeJSON(w, SessionResponse[SnakeState]{SessionID: sessionID, State: state})
	default:
		mu.Unlock()
		http.NotFound(w, r)
	}
}

// 创建反应力测试会话。前端会给四套服务传同一个 delay，保证横向对比更公平。
func handleCreateReactionSession(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var req CreateReactionSessionRequest
	_ = json.NewDecoder(r.Body).Decode(&req)
	delayMS := req.DelayMS
	if delayMS <= 0 {
		delayMS = 1800 + int64(randomInt(1600))
	}

	now := time.Now().UnixMilli()
	session := &ReactionSession{ID: randomID()}
	session.State = ReactionState{
		Status:      "waiting",
		StartedAtMS: now,
		ReadyAtMS:   now + delayMS,
	}

	mu.Lock()
	reactionSessions[session.ID] = session
	mu.Unlock()

	writeJSON(w, SessionResponse[ReactionState]{SessionID: session.ID, State: session.State})
}

// 统一处理反应力测试的查状态和点击结算。
func handleReactionSessionAction(w http.ResponseWriter, r *http.Request) {
	path := strings.TrimPrefix(r.URL.Path, "/api/games/reaction/sessions/")
	parts := strings.Split(strings.Trim(path, "/"), "/")
	if len(parts) == 0 || parts[0] == "" {
		http.NotFound(w, r)
		return
	}

	sessionID := parts[0]
	action := "state"
	if len(parts) > 1 {
		action = parts[1]
	}

	mu.Lock()
	session, ok := reactionSessions[sessionID]
	if !ok {
		mu.Unlock()
		http.Error(w, "session not found", http.StatusNotFound)
		return
	}

	refreshReactionState(&session.State)

	switch action {
	case "state":
		if r.Method != http.MethodGet {
			mu.Unlock()
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		state := session.State
		mu.Unlock()
		writeJSON(w, SessionResponse[ReactionState]{SessionID: sessionID, State: state})
	case "click":
		if r.Method != http.MethodPost {
			mu.Unlock()
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		clickedAt := time.Now().UnixMilli()
		if session.State.Status == "waiting" {
			session.State.Status = "too_early"
			session.State.Premature = true
			session.State.ClickedAtMS = clickedAt
		} else if session.State.Status == "ready" {
			benchmarkStarted := time.Now()
			checksum := runBenchmark(benchmarkIterations)
			session.State.Status = "clicked"
			session.State.ClickedAtMS = clickedAt
			session.State.ReactionMS = clickedAt - session.State.ReadyAtMS
			session.State.Checksum = checksum
			session.State.BenchmarkMS = float64(time.Since(benchmarkStarted).Microseconds()) / 1000.0
		}
		state := session.State
		mu.Unlock()
		writeJSON(w, SessionResponse[ReactionState]{SessionID: sessionID, State: state})
	default:
		mu.Unlock()
		http.NotFound(w, r)
	}
}

// 生成默认开局：蛇位于棋盘中央，初始方向向右。
func newSnakeGame(width, height int) SnakeState {
	snake := []Point{{X: width / 2, Y: height / 2}, {X: width/2 - 1, Y: height / 2}, {X: width/2 - 2, Y: height / 2}}
	state := SnakeState{Width: width, Height: height, Snake: snake, Direction: "right", Score: 0, Status: "running"}
	state.Food = randomFood(state)
	return state
}

// 推进一帧游戏状态，处理移动、吃食物和碰撞。
func advanceSnake(state SnakeState) SnakeState {
	if state.Status == "game_over" {
		return state
	}

	head := state.Snake[0]
	next := head
	switch state.Direction {
	case "up":
		next.Y--
	case "down":
		next.Y++
	case "left":
		next.X--
	default:
		next.X++
	}

	if next.X < 0 || next.X >= state.Width || next.Y < 0 || next.Y >= state.Height || hitsSnake(next, state.Snake) {
		state.Status = "game_over"
		crashed := append([]Point{next}, state.Snake...)
		state.Snake = crashed[:len(state.Snake)]
		return state
	}

	grown := append([]Point{next}, state.Snake...)
	if next.X == state.Food.X && next.Y == state.Food.Y {
		state.Score++
		state.Snake = grown
		state.Food = randomFood(state)
		return state
	}

	state.Snake = grown[:len(grown)-1]
	return state
}

// 碰撞检测时忽略尾巴当前位置，因为本帧不吃食物时尾巴会同步前移。
func hitsSnake(point Point, snake []Point) bool {
	limit := len(snake)
	if limit > 0 {
		limit--
	}
	for i := 0; i < limit; i++ {
		segment := snake[i]
		if segment.X == point.X && segment.Y == point.Y {
			return true
		}
	}
	return false
}

// 随机生成新的食物位置，确保不会刷在蛇身上。
func randomFood(state SnakeState) Point {
	for {
		candidate := Point{X: randomInt(state.Width), Y: randomInt(state.Height)}
		occupied := false
		for _, segment := range state.Snake {
			if segment.X == candidate.X && segment.Y == candidate.Y {
				occupied = true
				break
			}
		}
		if !occupied {
			return candidate
		}
	}
}

func refreshReactionState(state *ReactionState) {
	if state.Status == "waiting" && time.Now().UnixMilli() >= state.ReadyAtMS {
		state.Status = "ready"
	}
}

// 运行统一的 CPU 基准负载，方便前端横向观察语言差异。
func runBenchmark(iterations int) uint64 {
	var acc uint64 = 0x12345678
	for i := 0; i < iterations; i++ {
		acc ^= uint64(i) + 0x9e3779b97f4a7c15
		acc = acc*1664525 + 1013904223
		acc ^= acc >> 13
	}
	return acc
}

func readProcessStats() (int64, float64) {
	pid := strconv.Itoa(os.Getpid())
	output, err := exec.Command("ps", "-o", "rss=", "-o", "%cpu=", "-p", pid).Output()
	if err != nil {
		return 0, 0
	}
	fields := strings.Fields(string(output))
	if len(fields) < 2 {
		return 0, 0
	}
	rssKB, _ := strconv.ParseInt(fields[0], 10, 64)
	cpuPercent, _ := strconv.ParseFloat(fields[1], 64)
	return rssKB * 1024, cpuPercent
}

func randomInt(limit int) int {
	if limit <= 1 {
		return 0
	}
	n, err := rand.Int(rand.Reader, big.NewInt(int64(limit)))
	if err != nil {
		return 0
	}
	return int(n.Int64())
}

func isAllowedTurn(current, next string) bool {
	if _, ok := opposites[next]; !ok {
		return false
	}
	return opposites[current] != next
}

func randomID() string {
	bytes := make([]byte, 8)
	if _, err := rand.Read(bytes); err != nil {
		return fmt.Sprintf("session-%d", randomInt(999999))
	}
	return hex.EncodeToString(bytes)
}

func writeJSON(w http.ResponseWriter, payload any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(payload)
}

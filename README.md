# Arcade Grid

一个小游戏集合平台的第一版。

当前包含：
- 四后端并排展示的前端平台页
- `Snake` 四后端同步贪吃蛇
- `Reaction Test` 反应力测试与基准耗时对比
- `Go / Python / Rust / Node` 四套后端实现，接口保持一致

## 目录结构

- `frontend/`: 静态前端页面
- `golang/snake-api/`: Go 后端
- `python/snake-api/`: Python 后端
- `rust/snake-api/`: Rust 后端
- `node/snake-api/`: Node 后端

## 统一接口

- `GET /api/health`
- `GET /api/metrics`
- `POST /api/games/snake/sessions`
- `GET /api/games/snake/sessions/:id`
- `POST /api/games/snake/sessions/:id/turn`
- `POST /api/games/snake/sessions/:id/tick`
- `POST /api/games/reaction/sessions`
- `GET /api/games/reaction/sessions/:id`
- `POST /api/games/reaction/sessions/:id/click`

## 启动方式

### 推荐方式

项目根目录提供了统一命令：

```bash
cd /Users/zyh/Code
make run-all
make stop-all
make clean-runtime
```

也可以按服务单独启动：

```bash
cd /Users/zyh/Code
make serve-frontend
make run-go
make run-python
make run-rust
make run-node
```

说明：
- Go 使用 `https://goproxy.cn,direct`
- Go 校验源使用 `sum.golang.google.cn`
- Rust 使用 `https://rsproxy.cn`
- Go 缓存目录固定为 `/tmp/arcade-grid-cache/go-build`
- Rust 构建目录固定为 `/tmp/arcade-grid-cache/rust-target`
- 一键启动产生的日志和 PID 统一放在 `/tmp/arcade-grid-runtime`
- 前端会同时连接四个后端，不再做“切换单一后端”的交互

### 前端

在 `frontend/` 目录启动任意静态文件服务，例如：

```bash
cd /Users/zyh/Code/frontend
python3 -m http.server 8080
```

然后访问 `http://127.0.0.1:8080`。

### Go 后端

```bash
cd /Users/zyh/Code
./scripts/run-go-snake.sh
```

### Python 后端

```bash
cd /Users/zyh/Code/python/snake-api
python3 server.py
```

### Rust 后端

```bash
cd /Users/zyh/Code
./scripts/run-rust-snake.sh
```

### Node 后端

```bash
cd /Users/zyh/Code/node/snake-api
node server.js
```

说明：`Node` 运行时现已安装，可直接启动 `node` 版本后端。

## 运行痕迹与清理

- `Go` 缓存在 `/tmp/arcade-grid-cache/go-build`
- `Rust` 构建产物在 `/tmp/arcade-grid-cache/rust-target`
- 一键运行脚本的日志和 PID 在 `/tmp/arcade-grid-runtime`
- 这些文件不会在每次退出后自动可靠清理，长期不用时建议手动清掉

清理命令：

```bash
cd /Users/zyh/Code
make stop-all
make clean-runtime
```

## 当前版本说明

- 平台页会同时展示四套后端的实时状态
- `Snake` 使用同一套键盘输入同步驱动四个后端
- `Reaction Test` 会为四个后端设置同一等待时间，再统一点击对比反应结果与服务端基准耗时
- 前端顶部实时展示各后端 CPU、内存、运行时长和会话数
- 后端为内存态 session，刷新服务后会清空游戏状态
- 后续新增游戏时，建议沿用 `frontend + language-specific backend service` 的结构继续扩展

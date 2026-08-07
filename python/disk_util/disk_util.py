import re
import selectors
import signal
import subprocess
import sys
from collections import defaultdict

# 匹配
fs_write_pattern = re.compile(r'\bwrite\b', re.IGNORECASE)
disk_write_pattern = re.compile(r'\bWrData\b')
bytes_pattern = re.compile(r'\bB=(0x[0-9a-fA-F]+|\d+)\b')

def extract_process(line):
    parts = line.strip().split()
    if not parts:
        return None
    last = parts[-1]
    if "." in last:
        return last.rsplit(".", 1)[0]
    return last

def extract_bytes(line):
    m = bytes_pattern.search(line)
    if m:
        value = m.group(1)
        return int(value, 16 if value.lower().startswith('0x') else 10)
    return 0

def human(n):
    if n >= 1024**3:
        return f"{n/1024**3:.2f} GB"
    elif n >= 1024**2:
        return f"{n/1024**2:.2f} MB"
    elif n >= 1024:
        return f"{n/1024:.2f} KB"
    return f"{n} B"

def start_proc(cmd):
    return subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        text=True,
        bufsize=1
    )

def stop_proc(proc):
    if proc.poll() is not None:
        return

    try:
        proc.send_signal(signal.SIGINT)
    except ProcessLookupError:
        return

    try:
        proc.wait(timeout=2)
    except subprocess.TimeoutExpired:
        proc.terminate()
        try:
            proc.wait(timeout=2)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()

def ensure_running(proc, name):
    return_code = proc.poll()
    if return_code is not None:
        raise RuntimeError(f'{name} fs_usage exited with code {return_code}')

def main():
    # 两个数据源
    fs_proc = start_proc(["sudo", "fs_usage", "-f", "filesystem", "-w"])
    io_proc = start_proc(["sudo", "fs_usage", "-f", "diskio", "-w"])

    fs_stats = defaultdict(int)
    io_stats = defaultdict(int)
    streams = (
        (fs_proc, fs_write_pattern, fs_stats, 'filesystem'),
        (io_proc, disk_write_pattern, io_stats, 'diskio'),
    )
    selector = selectors.SelectSelector()
    for proc, pattern, stats, name in streams:
        selector.register(proc.stdout, selectors.EVENT_READ, (proc, pattern, stats, name))

    try:
        while True:
            events = selector.select(timeout=0.5)
            if not events:
                for proc, _, _, name in streams:
                    ensure_running(proc, name)
                continue

            for key, _ in events:
                proc, pattern, stats, name = key.data
                line = key.fileobj.readline()
                if not line:
                    raise RuntimeError(f'{name} fs_usage closed its output')
                if pattern.search(line):
                    p = extract_process(line)
                    if p:
                        stats[p] += extract_bytes(line)

    except KeyboardInterrupt:
        print("\n=== Filesystem Write Total (Top 10) ===\n")
        for name, b in sorted(fs_stats.items(), key=lambda x: -x[1])[:10]:
            print(f"{name:20s} {human(b)}")

        print("\n=== DiskIO Write Total (Top 10) ===\n")
        for name, b in sorted(io_stats.items(), key=lambda x: -x[1])[:10]:
            print(f"{name:20s} {human(b)}")
    except RuntimeError as exc:
        print(f'Error: {exc}', file=sys.stderr)
        return 1
    finally:
        selector.close()
        stop_proc(fs_proc)
        stop_proc(io_proc)

    return 0

if __name__ == "__main__":
    raise SystemExit(main())

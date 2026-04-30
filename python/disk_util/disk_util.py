import subprocess
import re
from collections import defaultdict
import signal

# 匹配
fs_write_pattern = re.compile(r'\bwrite\b', re.IGNORECASE)
disk_write_pattern = re.compile(r'\bWrData\b')
bytes_pattern = re.compile(r'B=0x([0-9a-fA-F]+)')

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
        return int(m.group(1), 16)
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
        stderr=subprocess.DEVNULL,
        text=True,
        bufsize=1
    )

def main():
    # 两个数据源
    fs_proc = start_proc(["sudo", "fs_usage", "-f", "filesystem", "-w"])
    io_proc = start_proc(["sudo", "fs_usage", "-f", "diskio", "-w"])

    fs_stats = defaultdict(int)
    io_stats = defaultdict(int)

    try:
        while True:
            # filesystem
            fs_line = fs_proc.stdout.readline()
            if fs_line and fs_write_pattern.search(fs_line):
                p = extract_process(fs_line)
                if p:
                    fs_stats[p] += extract_bytes(fs_line)

            # diskio
            io_line = io_proc.stdout.readline()
            if io_line and disk_write_pattern.search(io_line):
                p = extract_process(io_line)
                if p:
                    io_stats[p] += extract_bytes(io_line)

    except KeyboardInterrupt:
        print("\n=== Filesystem Write Total (Top 10) ===\n")
        for name, b in sorted(fs_stats.items(), key=lambda x: -x[1])[:10]:
            print(f"{name:20s} {human(b)}")

        print("\n=== DiskIO Write Total (Top 10) ===\n")
        for name, b in sorted(io_stats.items(), key=lambda x: -x[1])[:10]:
            print(f"{name:20s} {human(b)}")

        # 结束进程
        fs_proc.send_signal(signal.SIGINT)
        io_proc.send_signal(signal.SIGINT)
        fs_proc.wait()
        io_proc.wait()

if __name__ == "__main__":
    main()
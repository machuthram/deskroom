# Deskroom Terminal: runs your login shell on a real pseudo-terminal.
# stdin/stdout carry the terminal's bytes; fd 3 carries "cols rows" lines when the window is resized.
import fcntl, os, pty, select, signal, struct, sys, termios, time

def size(arg, fallback):  # the server clamps these; never crash on a bad one anyway
    try:
        return min(max(int(float(arg)), 2), 999)
    except ValueError:
        return fallback


cols, rows = size(sys.argv[1], 80), size(sys.argv[2], 24)
pid, fd = pty.fork()
if pid == 0:  # the shell
    os.environ["TERM"] = "xterm-256color"
    os.environ.setdefault("LANG", "C.UTF-8")
    try:  # if memory runs out, what runs in here is stopped first, before Deskroom and the server's other services
        with open("/proc/self/oom_score_adj", "w") as f:
            f.write("1000")
    except OSError:
        pass
    try:
        os.chdir(os.environ.pop("DESKROOM_TERM_CWD", "") or os.path.expanduser("~"))
    except OSError:
        os.chdir(os.path.expanduser("~"))
    cmd = os.environ.pop("DESKROOM_TERM_CMD", "")
    if cmd:  # e.g. a shell inside a container (built by the server from a verified container id)
        os.execv("/bin/sh", ["/bin/sh", "-c", cmd])
    shell = os.environ.get("SHELL") or "/bin/bash"
    os.execvp(shell, [shell, "-l"])


def resize(c, r):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", r, c, 0, 0))
    os.kill(pid, signal.SIGWINCH)


def write_all(target, data):
    while data:
        data = data[os.write(target, data):]


resize(cols, rows)
inputs, pending = [fd, 0, 3], b""
try:
    while True:
        ready, _, _ = select.select(inputs, [], [])
        if fd in ready:
            out = os.read(fd, 65536)  # EIO once the shell exits
            if not out:
                break
            write_all(1, out)
        if 0 in ready:
            keys = os.read(0, 65536)
            if not keys:
                break  # browser went away
            write_all(fd, keys)
        if 3 in ready:
            chunk = os.read(3, 1024)
            if not chunk:
                inputs.remove(3)
            pending += chunk
            while b"\n" in pending:
                line, pending = pending.split(b"\n", 1)
                try:
                    c, r = (int(x) for x in line.split())
                    if 0 < c < 1000 and 0 < r < 1000:
                        resize(c, r)
                except ValueError:
                    pass
except OSError:
    pass
finally:
    # Hang up: closing our side ends the shell even if it is still starting up (a SIGHUP sent then can miss it,
    # and the shell would live on without us). Then SIGHUP its session, its jobs too; SIGKILL if that hasn't ended it in 3 s.
    os.close(fd)
    for sig in (signal.SIGHUP, signal.SIGKILL):
        try:
            os.killpg(pid, sig)
        except OSError:
            pass
        for _ in range(60):
            try:
                if os.waitpid(pid, os.WNOHANG)[0]:
                    sys.exit()
            except ChildProcessError:
                sys.exit()
            time.sleep(0.05)

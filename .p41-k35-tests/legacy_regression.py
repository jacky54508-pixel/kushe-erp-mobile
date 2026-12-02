"""Run the unchanged P35/P36 browser gates against loopback-only fixture servers."""
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import subprocess
import sys
from threading import Thread

ROOT = Path(__file__).resolve().parents[1]


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


@contextmanager
def server(port):
    http = ThreadingHTTPServer(('127.0.0.1', port), partial(QuietHandler, directory=str(ROOT)))
    thread = Thread(target=http.serve_forever, daemon=True)
    thread.start()
    try:
        yield
    finally:
        http.shutdown()
        http.server_close()
        thread.join(timeout=3)


if __name__ == '__main__':
    for port, script in ((8795, '.p35-tests/test_ui.py'), (8796, '.p36-tests/test_permissions.py')):
        with server(port):
            subprocess.run([sys.executable, str(ROOT / script)], cwd=ROOT, check=True, timeout=180)
    print('K35 unchanged P35 and P36 regression gates PASS', flush=True)

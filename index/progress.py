"""Line-oriented progress for an updater running without a terminal."""
import re
import threading
import time
from pathlib import Path


def asset_label(name):
    """Only an asset ID may be included, never a path, query string or traceback."""
    if isinstance(name, str) and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,119}', name):
        return name
    return ''


def elapsed(seconds):
    minutes, seconds = divmod(int(seconds), 60)
    hours, minutes = divmod(minutes, 60)
    if hours:
        return f'{hours}h {minutes:02}m {seconds:02}s'
    if minutes:
        return f'{minutes}m {seconds:02}s'
    return f'{seconds}s' if seconds else '<1s'


def size_text(count):
    for unit in ('B', 'KiB', 'MiB', 'GiB'):
        if count < 1024 or unit == 'GiB':
            return f'{count} B' if unit == 'B' else f'{count:.2f} {unit}'
        count /= 1024


class PeriodicProgress:
    """Short tasks emit one line. Report long tasks even during a blocking call."""
    interval = 60

    def __init__(self, label, total):
        self.label, self.total = label, total
        self.done = 0
        self.lock = threading.Lock()
        self.stop = threading.Event()
        self.started = time.monotonic()

    def __enter__(self):
        def heartbeat():
            delay = min(15, self.interval)
            while not self.stop.wait(delay):
                self.log()
                delay = self.interval

        self.thread = threading.Thread(target=heartbeat, daemon=True)
        self.thread.start()
        return self

    def __exit__(self, exc_type, *_):
        self.stop.set()
        self.thread.join()
        self.log('failed' if exc_type else 'complete')

    def log(self, state='working'):
        with self.lock:
            details = list(self.fields(state))
            if details:
                duration = elapsed(time.monotonic() - self.started)
                print(' | '.join([self.label, *details, 'elapsed ' + duration]), flush=True)


class AssetProgress(PeriodicProgress):
    """Track verified items. Keep asset IDs out of routine logs and URLs out of errors."""
    def __init__(self, label, total=None):
        super().__init__(label, total)
        self.current = None
        self.summary = ''
        self.written = 0
        self.cached = 0

    def track(self, items):
        for item in items:
            self.current = item if isinstance(item, str) else None
            yield item
            self.current = None
            self.advance()

    def advance(self):
        with self.lock:
            self.done += 1

    def map(self, pool, process, items):
        """Count work as workers finish, preserving the caller's result order."""
        def run(item):
            try:
                result = process(item)
            except Exception:
                with self.lock:
                    if self.current is None:
                        self.current = item.name if isinstance(item, Path) else item
                raise
            self.advance()
            return result
        return pool.map(run, items)

    def fields(self, state):
        if state == 'failed':
            name = asset_label(self.current)
            yield 'failed at ' + name if name else 'failed'
        if self.total:
            yield f'{self.done}/{self.total}'
        elif self.total is None and state == 'working':
            yield state
        if self.cached:
            yield f'{self.cached} cached'
        if self.written:
            yield size_text(self.written) + ' written'
        if self.summary and state == 'complete':
            yield self.summary

"""Honest progress for the slow steps (transcribing, exporting).

Only what is measured is reported: how far the speech model has got through the audio,
how much video ffmpeg has written. When a step can't be measured (loading the model,
checking the finished file) it reports no percentage at all, so the editor shows an
indeterminate bar rather than a made-up number. The time left is an estimate from the
rate so far and is labelled as one; it isn't given until there's enough to go on.
A step never reports 100%: it reports finished, after its own checks pass.
"""
from __future__ import annotations

import threading
import time
from typing import Callable

_lock = threading.Lock()
_active: dict[str, "Tracker"] = {}
listener: Callable[[str, dict | None], None] = lambda project_id, info: None


class Cancelled(Exception):
    """The user stopped the step."""


class Tracker:
    def __init__(self, project_id: str, stage: str, label: str, cancellable: bool = False):
        self.project_id, self.stage, self.label = project_id, stage, label
        self.cancellable = cancellable
        self.done: float | None = None
        self.started = time.monotonic()
        self._sent = 0.0
        self._cancel = threading.Event()

    # -- reporting
    def snapshot(self) -> dict:
        elapsed = time.monotonic() - self.started
        eta = None
        if self.done is not None and self.done >= 0.08 and elapsed >= 1.5:
            eta = round(elapsed * (1 - self.done) / self.done, 1)
        return {"stage": self.stage, "label": self.label,
                "done": None if self.done is None else round(min(self.done, 0.99), 3),
                "elapsed": round(elapsed, 1), "eta": eta, "cancellable": self.cancellable}

    def update(self, done: float | None = None, label: str | None = None, force: bool = False) -> None:
        changed_label = label is not None and label != self.label
        if label is not None:
            self.label = label
        self.done = None if done is None else max(0.0, min(0.99, float(done)))
        now = time.monotonic()
        if force or changed_label or now - self._sent >= 0.25:  # about 4 updates a second at most
            self._sent = now
            listener(self.project_id, self.snapshot())
        if self._cancel.is_set():
            raise Cancelled()

    # -- cancelling
    def cancel(self) -> bool:
        if not self.cancellable:
            return False
        self._cancel.set()
        return True

    @property
    def cancelled(self) -> bool:
        return self._cancel.is_set()

    # -- lifetime
    def __enter__(self) -> "Tracker":
        with _lock:
            _active[self.project_id] = self
        listener(self.project_id, self.snapshot())
        return self

    def __exit__(self, *exc) -> None:
        with _lock:
            if _active.get(self.project_id) is self:
                del _active[self.project_id]
        listener(self.project_id, None)


def current(project_id: str) -> dict | None:
    with _lock:
        t = _active.get(project_id)
    return t.snapshot() if t else None


def cancel(project_id: str) -> bool:
    with _lock:
        t = _active.get(project_id)
    return bool(t and t.cancel())

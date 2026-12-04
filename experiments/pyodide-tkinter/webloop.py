"""Cooperative Tk event dispatch on Pyodide's browser event loop."""
import asyncio

from _tkinter import DONT_WAIT, getbusywaitinterval

_FRAME_INTERVAL = 1 / 60
# Tk has one event queue per thread. Only the innermost loop dispatches it.
_loops = []


async def _run(app, threshold):
    frame = (app, object())
    app._set_dispatching(True, True)
    _loops.append(frame)
    try:
        while True:
            delay = _FRAME_INTERVAL
            if _loops[-1] is frame:
                # A callback that keeps posting after(0) must also yield.
                for _ in range(64):
                    if not app._loop_active(threshold):
                        return
                    if not app.dooneevent(DONT_WAIT):
                        delay = getbusywaitinterval() / 1000
                        break
            await asyncio.sleep(delay)
    finally:
        was_innermost = _loops[-1] is frame
        _loops.remove(frame)
        app._set_dispatching(any(owner is app for owner, _ in _loops), was_innermost)


async def mainloop_async(root, n=0):
    """Dispatch Tk events until quit() or until n main windows remain."""
    await _run(root.tk, n)


def _run_sync(app, threshold):
    # CPython returns immediately when the threshold is already satisfied.
    app._set_dispatching(any(owner is app for owner, _ in _loops), True)
    if not app._loop_active(threshold):
        return
    _suspend(_run(app, threshold))


def _yield_from_tcl(milliseconds):
    from pyodide.ffi import can_run_sync

    if not can_run_sync():
        return False
    seconds = _FRAME_INTERVAL if milliseconds < 0 else max(0.001, milliseconds / 1000)
    _suspend(asyncio.sleep(seconds))
    return True


def _suspend(coroutine):
    from pyodide.ffi import run_sync

    try:
        return run_sync(coroutine)
    finally:
        coroutine.close()

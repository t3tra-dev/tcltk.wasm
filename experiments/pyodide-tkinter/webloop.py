"""Cooperative Tk event dispatch on Pyodide's browser event loop."""
import asyncio

from _tkinter import DONT_WAIT, IDLE_EVENTS, TclError, getbusywaitinterval
from pyodide.ffi import can_run_sync, run_sync

_FRAME_INTERVAL = 1 / 60
_BATCH_SIZE = 64
# Tk has one event queue per thread. Only the innermost loop dispatches it.
_loops = []


async def _dispatch(app, active, owns_queue):
    while active():
        delay = _FRAME_INTERVAL
        if owns_queue():
            for _ in range(_BATCH_SIZE - 1):
                if not app.dooneevent(DONT_WAIT):
                    delay = getbusywaitinterval() / 1000
                    break
                if not active():
                    return
                if not owns_queue():
                    break
            else:
                # Redraws and mapping are idle handlers. Let them run even
                # when an after(0) callback keeps the timer queue nonempty.
                app.dooneevent(IDLE_EVENTS | DONT_WAIT)
                if not active():
                    return
        await asyncio.sleep(delay)


async def _run(app, threshold):
    frame = (app, object())
    app._set_dispatching(True, True)
    _loops.append(frame)
    try:
        # quit and callback exceptions belong to the innermost mainloop.
        await _dispatch(app, lambda: _loops[-1] is not frame or app._loop_active(threshold),
                        lambda: _loops[-1] is frame)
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
    if not can_run_sync():
        raise RuntimeError("Tk mainloop requires a suspendable call; use "
                           "await tkinter.webloop.mainloop_async(root)")
    _suspend(_run(app, threshold))


def _yield_from_tcl(milliseconds):
    if not can_run_sync():
        return False
    seconds = _FRAME_INTERVAL if milliseconds < 0 else max(0.001, milliseconds / 1000)
    _suspend(asyncio.sleep(seconds))
    return True


def _suspend(coroutine):
    try:
        return run_sync(coroutine)
    finally:
        coroutine.close()


async def dialog_async(parent, command, **options):
    """Await a stock Tk common dialog and return its Tcl result."""
    if command not in ("tk_messageBox", "tk_getOpenFile", "tk_getSaveFile",
                       "tk_chooseDirectory", "tk_chooseColor"):
        raise ValueError(f"Unsupported Tk dialog command: {command}")
    app = parent.tk
    coroutine = "::tkinter::webloop::dialog"
    if app.call("info", "commands", coroutine):
        raise RuntimeError("A Tk common dialog is already open in this interpreter")
    window = app.call("coroutine", coroutine, command, "-parent", parent,
                      *parent._options(options))
    if not app.call("info", "commands", coroutine):
        return window

    def waiting():
        if app.getboolean(app.call("::tkinter::webloop::ready")):
            return False
        if not app.getboolean(app.call("winfo", "exists", window)):
            raise TclError("The dialog window was destroyed")
        return True

    try:
        # A standalone dialog drives Tk itself. In a running mainloop the
        # existing dispatcher continues to deliver input and other callbacks.
        try:
            await _dispatch(app, waiting, lambda: not _loops)
        finally:
            app.call("::tkinter::webloop::cancel", "::tkinter::webloop::confirmation")
        return app.call(coroutine, "resume")
    finally:
        # Unwind Tk's focus and grab handlers if Python cancels the wait.
        app.call("::tkinter::webloop::cancel", coroutine)

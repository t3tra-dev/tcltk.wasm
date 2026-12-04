"""Browser checks with JSPI hidden before loading the official runtime."""
import asyncio
from pathlib import Path
import tkinter as tk
import turtle
from tkinter import filedialog, messagebox, simpledialog
from tkinter.webloop import dialog_async, mainloop_async

import _tkinter
import js
from pyodide.ffi import can_run_sync

assert not can_run_sync()
screen = turtle.Screen()
screen.setup(360, 260)
screen.tracer(0)
pen = turtle.Turtle()
pen.pencolor("#c22357")
pen.pensize(5)
for _ in range(3):
    pen.forward(10)
    screen.update()
    await asyncio.sleep(.01)
assert pen.position() == (30, 0) and await js.painted()
root = screen.getcanvas().winfo_toplevel()


def rejected(call, error, hint):
    try:
        call()
    except error as exc:
        assert hint in str(exc), str(exc)
    else:
        raise AssertionError("Expected an error for a synchronous browser wait")


def grab():
    return str(root.tk.call("grab", "current", "."))


async def wait_for_widget(path):
    async with asyncio.timeout(3):
        while not root.tk.call("winfo", "exists", path) or not root.tk.call("winfo", "ismapped", path):
            await asyncio.sleep(.01)


root.mainloop(1)
rejected(root.mainloop, RuntimeError, "mainloop_async")
rejected(lambda: root.after(2000), tk.TclError, "asyncio.sleep")
rejected(lambda: root.tk.eval("vwait ::unwritten"), tk.TclError, "suspendable")
rejected(lambda: root.wait_variable("unwritten"), tk.TclError, "suspendable")
window = tk.Toplevel(root)
rejected(window.wait_window, tk.TclError, "suspendable")
assert window.winfo_exists()
window.destroy()
assert root.tk.dooneevent(_tkinter.TIMER_EVENTS | _tkinter.DONT_WAIT) == 0
rejected(lambda: root.tk.dooneevent(_tkinter.TIMER_EVENTS), RuntimeError, "DONT_WAIT")
for dialog in (messagebox.askyesno, filedialog.askopenfilename):
    rejected(lambda: dialog(parent=root), tk.TclError, "suspendable")
    assert not grab()
rejected(lambda: simpledialog.askstring("Title", "Prompt", parent=root), tk.TclError, "suspendable")
assert not grab()
assert not root.tk.call("winfo", "exists", ".__tk__messagebox")

# A real key starts a modal question from a Tk callback. The outer dispatcher
# must still accept the real click, Tcl timers, and unrelated asyncio tasks.
events = []
question = None
flood_count = 0


def flood():
    global flood_count
    flood_count += 1
    if "answer" not in events:
        root.after(0, flood)


async def ask():
    assert await dialog_async(root, "tk_messageBox", type="yesno", message="Continue?") == "yes"
    events.append("answer")
    root.quit()


def on_key():
    global question
    events.append("key")
    question = asyncio.create_task(ask())


async def click_yes():
    while flood_count < 64:
        await asyncio.sleep(.01)
    events.append("asyncio")
    js.sendKey()
    button = ".__tk__messagebox.yes"
    await wait_for_widget(button)

    def winfo(option):
        return int(root.tk.call("winfo", option, button))

    js.sendClick(winfo("rootx") + winfo("width") // 2, winfo("rooty") + winfo("height") // 2)


screen.onkey(on_key, "a")
screen.listen()
root.after(0, flood)
root.after(10, lambda: events.append("timer"))
click = asyncio.create_task(click_yes())
try:
    await asyncio.wait_for(mainloop_async(root), 5)
except TimeoutError:
    print("events:", events, "focus:", root.tk.call("focus"), "grab:", grab(),
          "flood:", flood_count, "question:", question, "click:", click, flush=True)
    if question and question.done():
        question.result()
    raise
await click
await question
assert sorted(events) == ["answer", "asyncio", "key", "timer"] and flood_count >= 64, (events, flood_count)
assert not grab()

# Each native Tk dialog also runs without a surrounding mainloop. Cancellation
# unwinds Tk's own focus/grab cleanup and permits reopening the same dialog.
for command, cancel in [
    ("tk_getOpenFile", ".__tk_filedialog.contents.f2.cancel"),
    ("tk_getSaveFile", ".__tk_filedialog.contents.f2.cancel"),
    ("tk_chooseDirectory", ".__tk_choosedir.contents.f2.cancel"),
    ("tk_chooseColor", ".__tk__color.bot.cancel"),
]:
    root.after(30, lambda path=cancel: root.tk.call(path, "invoke"))
    assert await asyncio.wait_for(dialog_async(root, command), 3) == ""
    assert not grab()

# Overwrite confirmation runs from a Tk button callback with its own modal
# wait. "No" leaves the file chooser open and "Yes" returns the original path.
existing = Path("/tmp/tk-overwrite-test")
existing.touch()
save = asyncio.create_task(dialog_async(root, "tk_getSaveFile", initialdir=existing.parent,
                                       initialfile=existing.name))
ok = ".__tk_filedialog.contents.f2.ok"
await wait_for_widget(ok)
for reply in ("no", "yes"):
    assert not save.done()
    root.tk.call(ok, "invoke")
    button = f".__tk_filedialog.__tk__messagebox.{reply}"
    await wait_for_widget(button)
    root.tk.call(button, "invoke")
    async with asyncio.timeout(3):
        while root.tk.call("winfo", "exists", button):
            await asyncio.sleep(.01)
assert str(await asyncio.wait_for(save, 3)) == str(existing) and not grab()
existing.unlink()

pending = asyncio.create_task(dialog_async(root, "tk_messageBox", type="yesno"))
await asyncio.sleep(.05)
assert grab()
pending.cancel()
try:
    await pending
except asyncio.CancelledError:
    pass
assert pending.cancelled() and not grab()
root.after(30, lambda: root.tk.call(".__tk__messagebox.no", "invoke"))
assert await dialog_async(root, "tk_messageBox", type="yesno") == "no"

screen.ontimer(screen.bye, 20)
await mainloop_async(root)
", ".join(events)

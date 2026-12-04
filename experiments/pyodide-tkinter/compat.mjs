import { loadPyodide } from "/runtime/pyodide.mjs";
import { loadTkinter } from "/dist/tkinter.mjs";

export async function check(target, interact, mode) {
    const cooperative = mode.endsWith("-no-jspi");
    const nativeJSPI = typeof WebAssembly.Suspending === "function" || typeof WebAssembly.Suspender === "function";
    if (cooperative) {
        // Hide both API generations before Pyodide probes the JS engine.
        for (const name of ["Suspending", "Suspender", "promising"]) Reflect.deleteProperty(WebAssembly, name);
    }
    const py = await loadPyodide({ indexURL: new URL("/runtime/", location.href).href });
    await loadTkinter(py, target);
    const results = { mode };
    globalThis.sendClick = (x, y) => interact({ action: "click", x, y });
    globalThis.sendKey = () => interact({ action: "key" });
    if (cooperative) {
        if (py._module.jspiSupported || globalThis.crossOriginIsolated !== mode.startsWith("worker")) {
            throw new Error("Unexpected runtime capabilities in " + mode);
        }
        globalThis.painted = () => interact({ action: "pixels" });
        results.nativeJSPI = nativeJSPI;
        results.events = await py.runPythonAsync(await (await fetch("/cooperative.py")).text());
        return results;
    }
    await py.runPythonAsync(`
import tkinter as tk, turtle, js
from tkinter import messagebox
screen = turtle.Screen()
screen.setup(360, 260)
screen.tracer(0)
pen = turtle.Turtle()
pen.pencolor("#c22357")
pen.pensize(5)
pen.forward(55)
assert pen.position() == (55, 0)
pen.undo()
assert pen.position() == (0, 0)
pen.forward(70)
screen.update()
`);
    results.turtlePixels = await interact({ action: "pixels" });
    if (!results.turtlePixels) throw new Error("Turtle stroke missing from DOM canvas");
    const geometry = py.runPython(`
import json
canvas = screen.getcanvas()._canvas
json.dumps([canvas.winfo_id(), canvas.winfo_width(), canvas.winfo_height()])
`);
    const [id, width, height] = JSON.parse(geometry);
    const pixels = new Uint8Array(width * height * 4);
    py._module.x11WasmBackend.getImage(id, 0, 0, width, height, pixels, width * 4, 32);
    results.pixelReadback = pixels.some((value, i) => i % 4 === 0 && value === 87 &&
        pixels[i + 1] === 35 && pixels[i + 2] === 194);
    if (!results.pixelReadback) throw new Error("X11 readback lost the turtle stroke");
    globalThis.armHostTimer = () => {
        globalThis.hostTimerRan = false;
        setTimeout(() => { globalThis.hostTimerRan = true; }, 0);
    };
    results.input = await py.runPythonAsync(`
cv = screen.getcanvas()
root = cv.winfo_toplevel()
seen = []
# Run the stock animated path as well as tracer(0).
screen.tracer(1, 8)
pen.speed(2)
js.armHostTimer()
pen.forward(24)
assert js.hostTimerRan and pen.position() == (94, 0)
screen.onkey(lambda: (seen.append("key"), root.quit()), "a")
screen.listen()
root.after(100, js.sendKey)
import time
deadline = time.monotonic() + 4
while not seen and time.monotonic() < deadline:
    screen.update()
assert seen == ["key"], seen
points = []
screen.onclick(lambda x, y: (points.append((x, y)), root.quit()))
canvas = cv._canvas
x, y = 37, 29
expected = canvas.canvasx(x), -canvas.canvasy(y)
root.after(30, lambda: js.sendClick(canvas.winfo_rootx() + x, canvas.winfo_rooty() + y))
timeout = root.after(3000, root.quit)
root.mainloop()
root.after_cancel(timeout)
assert points == [expected], (points, expected)
def click_yes():
    yes = '.__tk__messagebox.yes'
    def winfo(option): return int(root.tk.call('winfo', option, yes))
    if not winfo('exists') or not winfo('ismapped'):
        root.after(20, click_yes)
        return
    js.sendClick(winfo('rootx') + winfo('width') // 2, winfo('rooty') + winfo('height') // 2)
root.after(20, click_yes)
assert messagebox.askyesno("Test", "Continue?", parent=root) is True
screen.ontimer(screen.bye, 10)
turtle.done()
"key, turtle click coordinates, modal click, turtle.done"
`);
    results.dispatch = await py.runPythonAsync(`
import _tkinter, os, time
t = tk.Tcl()
js.armHostTimer()
t.tk.eval("update")
assert js.hostTimerRan
calls = []
t.after_idle(lambda: calls.append("idle"))
t.after(0, lambda: calls.append("timer"))
js.armHostTimer()
start = time.monotonic()
assert t.after(45) is None
assert time.monotonic() - start >= .044
assert js.hostTimerRan and calls == [], calls
assert t.dooneevent(_tkinter.IDLE_EVENTS) == 1 and calls == ["idle"]
assert t.dooneevent(_tkinter.IDLE_EVENTS) == 0
assert t.dooneevent(_tkinter.TIMER_EVENTS) == 1 and calls == ["idle", "timer"]
assert not t.dooneevent(_tkinter.TIMER_EVENTS | _tkinter.DONT_WAIT)
js.armHostTimer()
token = t.createtimerhandler(50, lambda: calls.append("native timer"))
assert t.dooneevent(_tkinter.TIMER_EVENTS) == 1
assert js.hostTimerRan and calls[-1] == "native timer"

# Unix file handlers use Pyodide's local descriptors.
r, w = os.pipe()
try:
    def readable(fd, mask):
        calls.append((fd, mask, os.read(fd, 1)))
        t.deletefilehandler(fd)
    t.createfilehandler(r, tk.READABLE, readable)
    os.write(w, b"x")
    assert t.dooneevent(_tkinter.FILE_EVENTS | _tkinter.DONT_WAIT) == 1
    assert calls[-1] == (r, tk.READABLE, b"x")
finally:
    t.deletefilehandler(r)
    os.close(r)
    os.close(w)
"after, dooneevent, native timer, file handler"
`);
    results.sync = py.runPython(`
app = tk.Tcl()
app.mainloop()
app.after(0, lambda: app.setvar("counted", 1))
assert app.dooneevent(_tkinter.TIMER_EVENTS) == 1
assert int(app.getvar("counted")) == 1
original = tk.wantobjects
try:
    for mode in (0, 1, 2):
        tk.wantobjects = mode
        interp = tk.Tcl()
        value = interp.call("expr", "40+2")
        assert value == (42 if mode else "42")
        args = []
        interp.tk.createcommand("capture", lambda arg: args.append(arg))
        interp.eval("capture [expr {40+2}]")
        assert args == ([42] if mode == 2 else ["42"])
        interp.tk.deletecommand("capture")
finally:
    tk.wantobjects = original
"plain synchronous entry and Tcl object conversions"
`);
    if (!mode.endsWith("-smoke")) {
        const bytes = await (await fetch("/dist/cpython-tests.zip")).arrayBuffer();
        py.unpackArchive(bytes, "zip", { extractDir: "/cpython-tests" });
        py.runPython("import sys; sys.path.insert(0, '/cpython-tests')");
        results.upstream = JSON.parse(await py.runPythonAsync(await (await fetch("/cpython_tests.py")).text()));
    }
    return results;
}

if (typeof document === "undefined") {
    self.onmessage = async ({ data: { port, mode } }) => {
        async function interact(request) {
            return new Promise(resolve => {
                self.addEventListener("message", ({ data }) => resolve(data.answer), { once: true });
                self.postMessage(request);
            });
        }
        self.onmessage = null;
        try { self.postMessage(await check(port, interact, mode)); }
        catch (error) { self.postMessage({ error: String(error.stack || error) }); }
    };
}

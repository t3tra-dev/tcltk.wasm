import { loadPyodide } from "/runtime/pyodide.mjs";
import { loadTkinter } from "/dist/tkinter.mjs";

const results = {};
globalThis.results = results;

async function stage(name, action) {
    console.log("probe", name);
    results[name] = await action();
    console.log("passed", name, results[name]);
}

async function run() {
    const py = await loadPyodide({ indexURL: "/runtime/" });
    await stage("pyodide", () => py.version);
    await stage("python", () => py.runPython("import platform; platform.python_version()"));
    await stage("before", () => py.runPython("import importlib.util; assert importlib.util.find_spec('_tkinter') is None; 'absent'"));
    await loadTkinter(py, document.querySelector("#root"));
    await stage("import", () => py.runPython(`
import _tkinter, tkinter as tk
from importlib.machinery import ExtensionFileLoader
assert isinstance(_tkinter.__loader__, ExtensionFileLoader)
assert _tkinter.__file__.endswith(".so")
_tkinter.__file__
`));
    await stage("tcl", () => py.runPython(`
t = tk.Tcl()
assert not t.eval('info commands winfo')
assert t.eval('expr {6 * 7}') == '42'
try:
    t.eval('error probe-error')
except _tkinter.TclError as exc:
    assert str(exc) == 'probe-error'
else:
    raise AssertionError('Tcl error did not reach Python')
t.eval('info patchlevel')
`));
    await stage("tk", () => py.runPython(`
root = tk.Tk()
root.tk.call('package', 'present', 'Tk')
`));
    await stage("widget", () => py.runPython(`
from tkinter import ttk
calls = []
button = ttk.Button(root, text='Pyodide', command=lambda: calls.append('button'))
button.winfo_class()
`));
    await stage("pack", () => py.runPython("button.pack(); 'packed'"));
    await stage("callback", () => py.runPython(`
button.invoke()
assert calls == ['button']
calls[0]
`));
    await stage("timer", () => py.runPythonAsync(`
import asyncio
from tkinter.webloop import mainloop_async

def timed_quit():
    calls.append('after')
    root.quit()

root.after(25, timed_quit)
await asyncio.wait_for(mainloop_async(root), timeout=3)
assert calls == ['button', 'after']
','.join(calls)
`));
    await stage("map", () => py.runPython(`
marker = tk.Canvas(root, width=40, height=30, highlightthickness=0)
marker.pack()
marker.create_rectangle(4, 4, 30, 24, fill='#cb2763', outline='')
root.update_idletasks()
assert root.winfo_ismapped()
root.winfo_ismapped()
`));
    await stage("pixels", async () => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const canvases = document.querySelectorAll("#root canvas");
        let matches = 0;
        for (const canvas of canvases) {
            if (!canvas.width || !canvas.height) continue;
            const ctx = canvas.getContext("2d");
            const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);

            for (let i = 0; i < data.length; i += 4) {
                if (data[i] === 203 && data[i + 1] === 39 && data[i + 2] === 99 && data[i + 3] === 255) ++matches;
            }
        }
        if (matches !== 26 * 20) throw new Error("Unexpected Tk rectangle pixel count: " + matches);
        return matches;
    });
    await stage("browserInput", async () => {
        const surface = document.querySelector("#root");
        const rect = surface.getBoundingClientRect();
        const x = rect.left + py.runPython("button.winfo_rootx() + button.winfo_width() // 2");
        const y = rect.top + py.runPython("button.winfo_rooty() + button.winfo_height() // 2");
        let trusted = false;
        window.addEventListener("pointerdown", event => { trusted = event.isTrusted; }, { capture: true, once: true });
        // The runner sends a real browser click only after both browser tasks ran.
        globalThis.armTkClick = () => setTimeout(() => requestAnimationFrame(() => {
            window.clickTkAt(x, y);
        }), 30);
        const value = await py.runPythonAsync(`
import js
loop_events = []
count = 0
click_seen = False
def flood():
    global count
    count += 1
    if not click_seen:
        root.after(0, flood)

def clicked():
    global click_seen
    click_seen = True
    loop_events.append('click')
    root.quit()

button.configure(command=clicked)
async def companion():
    await asyncio.sleep(0.01)
    loop_events.append('asyncio')
    js.armTkClick()

root.after(0, flood)
root.after(10, lambda: loop_events.append('Tk timer'))
task = asyncio.create_task(companion())
await asyncio.wait_for(mainloop_async(root), timeout=4)
await task
assert count >= 64 and loop_events.count('click') == 1, (count, loop_events)
assert 'Tk timer' in loop_events and 'asyncio' in loop_events, loop_events
count
`);
        if (!trusted) throw new Error("Expected a trusted browser mouse event");
        return { trustedClick: trusted, immediateTimers: value, browserTimer: true, animationFrame: true };
    });
    await stage("nestedWait", async () => {
        // Arm a browser task from *inside* the same Python call that enters Tcl.
        // A Tcl timer releases the wait even if the browser cannot run yet.
        globalThis.armWaitProbe = () => {
            globalThis.waitProbeTick = false;
            setTimeout(() => { globalThis.waitProbeTick = true; }, 0);
        };
        const samples = {};
        const waits = {
            "vwait": "after 100 {set ::tkprobe_finished 1}; vwait ::tkprobe_finished",
            "tkwait variable": "after 100 {set ::tkprobe_finished 1}; tkwait variable ::tkprobe_finished",
            "tkwait window": "toplevel .wait; after 100 {destroy .wait}; tkwait window .wait",
        };
        for (const [command, script] of Object.entries(waits)) {
            samples[command] = await py.runPythonAsync(`
js.armWaitProbe()
root.tk.eval(${JSON.stringify(script)})
bool(js.waitProbeTick)
`);
            await new Promise(resolve => setTimeout(resolve, 0));
        }
        if (Object.values(samples).includes(false)) throw new Error("Tcl wait blocked the browser");
        return samples;
    });
    await stage("modal", async () => {
        const surface = document.querySelector("#root");
        let trusted = false;
        window.addEventListener("pointerdown", event => { trusted = event.isTrusted; }, { capture: true, once: true });
        globalThis.armDialogClick = (x, y) => {
            const rect = surface.getBoundingClientRect();
            requestAnimationFrame(() => window.clickTkAt(rect.left + x, rect.top + y));
        };
        const answer = await py.runPythonAsync(`
from tkinter import messagebox
answers = []
def click_dialog_when_mapped():
    yes = '.__tk__messagebox.yes'
    def winfo(option):
        return int(root.tk.call('winfo', option, yes))
    if not winfo('exists') or not winfo('ismapped'):
        root.after(15, click_dialog_when_mapped)
        return
    js.armDialogClick(winfo('rootx') + winfo('width') // 2,
                      winfo('rooty') + winfo('height') // 2)

def ask():
    try:
        root.after(20, click_dialog_when_mapped)
        answers.append(messagebox.askyesno('Tk', 'Continue?', parent=root))
    finally:
        root.quit()

root.after(0, ask)
root.mainloop()
assert answers == [True], answers
answers[0]
`);
        if (!answer || !trusted) throw new Error("Expected Yes from a browser click");
        return { answer, trustedClick: trusted };
    });
    await stage("loopLifecycle", () => py.runPythonAsync(`
outer = asyncio.create_task(mainloop_async(root))
await asyncio.sleep(0.02)
root.after(25, root.quit)
await asyncio.wait_for(mainloop_async(root), timeout=3)
assert not outer.done()
outer.cancel()
try:
    await outer
except asyncio.CancelledError:
    pass
assert outer.cancelled()
'inner quit, outer cancelled'
`));
    await stage("destroy", () => py.runPythonAsync(`
order = []
root.mainloop(1)
order.append('entered')
root.after(25, lambda: (order.append('quit'), root.quit()))
root.mainloop()
order.append('returned')
assert root.winfo_exists()
root.after(25, root.destroy)
tk.mainloop()
order.append('destroyed')
assert order == ['entered', 'quit', 'returned', 'destroyed']
','.join(order)
`));
}
run().catch(error => { results.error = String(error.stack || error); }).finally(() => { globalThis.done = true; });

# tkinter on Pyodide

This experiment packages CPython's `_tkinter`, `tkinter`, and `turtle` with tcltk.wasm for the browser. Tested with Pyodide 314.0.8, CPython 3.14.2, Tcl/Tk 8.6.18, and Emscripten 5.0.3.

## Build

Activate Emscripten 5.0.3 and run these commands from the repository root. Set `CPYTHON_SRC` to the extracted [CPython source tree](https://www.python.org/downloads/release/python-3142/) and `XBUILDENV` to the `xbuildenv` directory in the [Pyodide build environment](https://github.com/pyodide/pyodide/releases/download/314.0.8/xbuildenv-314.0.8.tar.bz2).

```sh
git submodule update --init --recursive
python3 experiments/pyodide-tkinter/build.py \
    --cpython "$CPYTHON_SRC" \
    --python-include "$XBUILDENV/pyodide-root/cpython/installs/python-3.14.2/include/python3.14"
```

## Use in a browser

Serve `build/pyodide-tkinter/dist/` alongside the Pyodide distribution in `runtime/`. The page example works without JSPI or cross-origin isolation. Give the page a container such as `<div id="tk" style="width:640px;height:480px"></div>` and run this module script.

```js
import { loadPyodide } from "./runtime/pyodide.mjs";
import { loadTkinter } from "./dist/tkinter.mjs";

const pyodide = await loadPyodide({ indexURL: "./runtime/" });
await loadTkinter(pyodide, document.querySelector("#tk"));
await pyodide.runPythonAsync(`
import tkinter as tk
from tkinter.webloop import mainloop_async

root = tk.Tk()
tk.Button(root, text="Close", command=root.destroy).pack()
await mainloop_async(root)
`);
```

The loop processes a bounded batch of Tk events and yields to the browser, following [Pyodide’s SDL guide](https://pyodide.org/en/314.0.8/usage/sdl.html#working-with-infinite-loop). It returns after `quit()` or when the last root closes. Schedule Tk callbacks with `root.after(ms, callback)` and delay coroutines with `await asyncio.sleep(seconds)`.

To open a common dialog from a button callback, schedule a coroutine.

```python
import asyncio
from tkinter.webloop import dialog_async

async def ask():
    reply = await dialog_async(root, "tk_messageBox", type="yesno", message="Continue?")
    if str(reply) == "yes":
        root.destroy()

tk.Button(root, text="Close…", command=lambda: asyncio.create_task(ask())).pack()
```

`dialog_async` also supports `tk_getOpenFile`, `tk_getSaveFile`, `tk_chooseDirectory`, and `tk_chooseColor`. The result follows `tk.call` conventions. Each interpreter can own one asynchronous common dialog at a time.

Existing synchronous `mainloop()`, modal dialogs, and waits work when `pyodide.ffi.can_run_sync()` is true, for example inside `runPythonAsync` on a JSPI-capable browser. A synchronous call that needs to wait otherwise raises an exception. `update()` processes pending Tk events. Long-running Python loops must yield explicitly.

## Dedicated Worker

Serve the page with `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. On the page, pass a display port to a module Worker.

```js
import { createTkinterPort } from "./dist/tkinter.mjs";
const worker = new Worker("./python-worker.mjs", { type: "module" });
const port = createTkinterPort(document.querySelector("#tk"));
worker.postMessage(port, [port]);
```

In `python-worker.mjs`, run Python and Tcl/Tk in the Worker. The page owns the DOM and services X11 requests. For turtle animation without JSPI, use `tracer(0)`, draw a frame with `update()`, then await the next frame. This works on the page as well.

```js
import { loadPyodide } from "./runtime/pyodide.mjs";
import { loadTkinter } from "./dist/tkinter.mjs";

self.onmessage = async ({ data: port }) => {
    const py = await loadPyodide({ indexURL: new URL("./runtime/", import.meta.url).href });
    await loadTkinter(py, port);
    await py.runPythonAsync(`
import asyncio, turtle
from tkinter.webloop import mainloop_async

screen = turtle.Screen()
screen.tracer(0)
pen = turtle.Turtle()
for _ in range(8):
    pen.forward(10)
    screen.update()
    await asyncio.sleep(1 / 60)
screen.onkey(screen.bye, "Escape")
screen.listen()
await mainloop_async(screen.getcanvas().winfo_toplevel())
`);
};
```

## Verify

With Node.js 24 and Google Chrome installed, run the browser check against the official Pyodide runtime. The runner exercises the cooperative path on a regular page and in a Worker with the JSPI APIs hidden, then checks the synchronous path with JSPI enabled. It runs CPython’s Tcl, tkinter, ttk, and turtle tests in both the page and the Worker. The missing-display case starts with `DISPLAY` unset because Pyodide cannot spawn a shell.

```sh
npm ci
out="$PWD/build/pyodide-tkinter"
mkdir -p "$out/runtime"
npm pack pyodide@314.0.8 --pack-destination "$out"
tar -xzf "$out/pyodide-314.0.8.tgz" --strip-components=1 -C "$out/runtime"
node experiments/pyodide-tkinter/verify.cjs "$out/dist" "$out/runtime"
```

To repeat the cooperative checks in WebKit, run `npx playwright install webkit` and set `TKINTER_BROWSER=webkit` on the same Node command with `main-no-jspi worker-no-jspi` appended.

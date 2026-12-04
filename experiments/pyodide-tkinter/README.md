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

Serve `build/pyodide-tkinter/dist/` alongside the Pyodide distribution in `runtime/`. Give the page a container such as `<div id="tk" style="width:640px;height:480px"></div>` and run this module script.

```js
import { loadPyodide } from "./runtime/pyodide.mjs";
import { loadTkinter } from "./dist/tkinter.mjs";

const pyodide = await loadPyodide({ indexURL: "./runtime/" });
await loadTkinter(pyodide, document.querySelector("#tk"));
await pyodide.runPythonAsync(`
import tkinter as tk
root = tk.Tk()
tk.Button(root, text="Close", command=root.destroy).pack()
root.mainloop()
`);
```

The loader installs the wheel and connects X11 browser input to `_tkinter.so` through Pyodide's private dynamic linker. Use `runPythonAsync` in a JSPI-capable browser for Python programs that enter `mainloop()` or wait for browser input. Python coroutines can also call `await tkinter.webloop.mainloop_async(root)` after importing `tkinter.webloop`.

## Dedicated Worker

Serve the page with `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. On the page, pass a display port to a module Worker.

```js
import { createTkinterPort } from "./dist/tkinter.mjs";
const worker = new Worker("./python-worker.mjs", { type: "module" });
const port = createTkinterPort(document.querySelector("#tk"));
worker.postMessage(port, [port]);
```

In `python-worker.mjs`, run Python and Tcl/Tk in the Worker. The page owns the DOM, receives input, and services synchronous X11 requests. Only the Worker waits on shared memory.

```js
import { loadPyodide } from "./runtime/pyodide.mjs";
import { loadTkinter } from "./dist/tkinter.mjs";

self.onmessage = async ({ data: port }) => {
    const py = await loadPyodide({ indexURL: new URL("./runtime/", import.meta.url).href });
    await loadTkinter(py, port);
    await py.runPythonAsync(`
import turtle
turtle.forward(80)
screen = turtle.Screen()
screen.onclick(turtle.goto)
screen.onkey(screen.bye, "Escape")
screen.listen()
turtle.done()
`);
};
```

## Verify

With Node.js 24 and Google Chrome installed, run the browser check against the official Pyodide runtime. The runner checks rendering, trusted input, turtle drawing, and event delivery. It runs CPython’s Tcl, tkinter, ttk, and turtle tests in both the page and the Worker. The missing-display case starts with `DISPLAY` unset because Pyodide cannot spawn a shell.

```sh
npm ci
out="$PWD/build/pyodide-tkinter"
mkdir -p "$out/runtime"
npm pack pyodide@314.0.8 --pack-destination "$out"
tar -xzf "$out/pyodide-314.0.8.tgz" --strip-components=1 -C "$out/runtime"
node experiments/pyodide-tkinter/verify.cjs "$out/dist" "$out/runtime"
```

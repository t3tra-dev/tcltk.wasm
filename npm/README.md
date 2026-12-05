# tcltk.wasm

Embed Tcl/Tk in a browser element. The npm entry point is an ES module with
type declarations generated from JSDoc.

```js
import { createTclTk, TclError } from "tcltk.wasm";

const tk = await createTclTk({ root: "#desktop", windowManager: true });
await tk.eval('button .hello -text "Hello"; pack .hello');
try {
  const text = await tk.eval(".hello cget -text"); // "Hello"
} catch (error) {
  if (!(error instanceof TclError)) throw error;
  console.error(error.code, error.message);
}
```

`root` accepts an HTML element or a CSS selector. Each call creates its own
interpreter and starts the browser event loop. Optional `args` supplies wish
arguments. Optional `scripts` runs Tcl scripts in order before the factory
resolves. Pass initial filesystem entries in `files`, for example
`{ "/init.tcl": "set greeting Hello" }`. Use `dialogs` to supply host handlers
for `messageBox`, `openFile`, `saveFile`, `flushSaveFile`, `chooseDirectory`
or `chooseColor`. `stdout` and `stderr` receive printed lines. `onStatus(text)` and
`onResult(value, code)` observe runtime status and Tcl results.

`eval(script)` resolves to the Tcl result as a string and rejects with
`TclError` for a Tcl failure, including after `vwait`. Await an evaluation
before starting another on the same interpreter. Different interpreters may
evaluate concurrently. Toggle decorations with `tk.setWindowManagerEnabled(true)`.
The port keeps pumping Tk events for the lifetime of its page.

For a static site, serve `index.js`, `interpreter.js`, `tcltk.mjs`,
`tcltk.wasm` and `tcltk.data` together and import `./index.js`. The included
`app.html` runs an interactive Tcl shell. The smaller `tcltk.html` page
accepts Tcl scripts in the `eval` query parameter.

See the [source repository](https://github.com/t3tra-dev/tcltk.wasm) for
the build and C embedding interfaces. Redistribute `LICENSE`,
`THIRD_PARTY_NOTICES.md` and `LICENSES/` with the runtime.

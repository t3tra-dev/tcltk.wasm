# tcltk.wasm

Tcl/Tk for the browser with the x11.wasm backend.

Install with `npm install tcltk.wasm`. Serve the package directory over HTTP
and open `app.html` for the interactive Tcl shell. For example:

```sh
python3 -m http.server 8000 --directory node_modules/tcltk.wasm
```

Open <http://localhost:8000/app.html>. The smaller `tcltk.html` page also
accepts Tcl commands in the `eval` query parameter, for example
`tcltk.html?eval=info%20patchlevel`. Keep `tcltk.js`, `tcltk.wasm` and
`tcltk.data` alongside the HTML files when copying them into an application.

The [source repository](https://github.com/t3tra-dev/tcltk.wasm) contains
the Emscripten build and embedding documentation. Redistribute the included
`LICENSE`, `THIRD_PARTY_NOTICES.md` and `LICENSES/` with the runtime.

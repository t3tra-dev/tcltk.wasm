# Tcl/Tk.wasm

Browser port of Tcl/Tk, built with Emscripten.

Tcl/Tk version: 8.6.18

## npm distribution

The [JavaScript API](npm/README.md) embeds an interpreter with
`createTclTk({ root })` and evaluates scripts with `await tk.eval(script)`.
Publishing a stable GitHub Release (`vX.Y.Z`) builds its tagged sources and
publishes the tarball to npm. The trusted publisher is the GitHub Actions
workflow `publish.yml` in this repository, with direct publishing enabled
and the environment field left empty.

To pack an existing release, run `Publish to npm` from `main` in Actions
and enter its tag. Download the `npm-package` artifact to inspect or install
the tarball. Select `Publish the tarball to npm` to publish that version.

## Embedding the event loop

A host can register a callback with `TclWasm_SetWaitProc(proc, clientData)`
from [tclWasm.h](browser/tcl/tclWasm.h). The callback applies to interpreters
on the current Tcl thread, including Tcl-only interpreters. During `vwait`
and all three forms of `tkwait`, Tcl dispatches ready events and calls the
host when the queue is idle or after 64 events. The callback should yield
one host turn, then return `TCL_OK`. It may set the interpreter result and
return `TCL_ERROR` to end the wait. Passing a null callback restores Tcl's
normal notifier behavior.

The browser sample uses Asyncify and `emscripten_sleep(16)` for this callback.
Browser input can then enter the X event queue while a Tcl script is waiting.
The suspended script resumes on the same stack and checks its variable or
window condition. The sample's outer event pump defers Tcl dispatch while
the callback is suspended.

## Browser tests

The window manager integration tests load both the Tcl/Tk sample and the
standalone X11 app. Build both in a checkout with initialized submodules.

```sh
npm ci
npm ci --prefix third-party/x11.wasm
npx playwright install chromium
ninja -f build.ninja browser
ninja -C third-party/x11.wasm -f build.ninja browser
npm run test:browser
```

### Chrome Test Logs

On POSIX systems, Chrome crash reporting or updater descendants may retain
its stderr pipe and delay Playwright shutdown. Opt into per-run regular-file
logging without changing the installed Chrome, test timeouts, or exit status:

```sh
PLAYWRIGHT_CHANNEL=chrome PLAYWRIGHT_CHROME_STDIO_DIR=build/internal/chrome-stdio npm run test:browser -- --workers=1
```

Logs are retained at the printed `run-*/chrome-<pid>.log` path under that
directory. The wrapper preserves the Chrome PID, arguments, and CDP pipes.
Set `PLAYWRIGHT_CHROME_EXECUTABLE` only when installed Chrome is at a custom
absolute path. Without `PLAYWRIGHT_CHROME_STDIO_DIR`, launch behavior is unchanged.

## Browser Sample

After `ninja -f build.ninja browser`, run
`python3 browser/app/server.py --port 8766` and open
`http://127.0.0.1:8766/app.html`. The Tcl shell, User Window, IME fields,
and native dialog checks remain available in the sample.

The sample opts into the browser window manager before runtime startup.
Use the **Window manager** checkbox to enable or disable its decorations.
**WM sample** opens normal, dialog, utility, transient grid, and undecorated
popup windows. The normal window has min/max and aspect constraints, the
dialog is fixed size, and the utility resizes horizontally. **Allow close**
controls the sample's `WM_DELETE_WINDOW` handler. Reopening **WM sample**
resets its windows. The library itself keeps the manager disabled by default.

The initial IME client fits the sample work area. Its form reflows on narrow
screens, with a native vertical scrollbar for the remaining checks and a
horizontal scrollbar for the text-drawing canvas. These layout choices apply
only to the sample, not to arbitrary application windows.

## License

Original project code is licensed under the [MIT License](LICENSE). The
Tcl/Tk sources, browser overlays and patches, x11.wasm headers and tables, and
other bundled third-party code retain their respective license terms.
See [Third-Party Notices](THIRD_PARTY_NOTICES.md) and [LICENSES](LICENSES/).

The browser build includes the license texts in `build/browser/`, and the
GitHub Pages deployment publishes them alongside the app. To collect only
the notices, run `ninja -f build.ninja licenses`. Include these notices when
redistributing the port or integrating its build outputs into another app.

const { chromium, webkit } = require("playwright");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

async function main() {
    const [dist, runtime, ...requested] = process.argv.slice(2);
    if (!dist || !runtime) throw new Error("Usage: node verify.cjs DIST_DIR PYODIDE_DIST_DIR");
    const server = http.createServer((req, res) => {
        const { pathname, searchParams } = new URL(req.url, "http://localhost");
        if (pathname !== "/" || searchParams.get("mode")?.startsWith("worker")) {
            res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
            res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
        }
        if (pathname === "/") {
            res.setHeader("Content-Type", "text/html");
            res.end('<link rel="icon" href="data:,"><div id="root" style="width:640px;height:480px"></div><script type="module" src="/driver.mjs"></script>');
            return;
        }
        const match = /^\/(dist|runtime)\/([\w-][\w.-]*)$/.exec(pathname);
        const file = ["/probe.mjs", "/driver.mjs", "/compat.mjs", "/cpython_tests.py", "/cooperative.py"].includes(pathname) ? path.join(__dirname, pathname.slice(1))
            : match && path.join(match[1] === "dist" ? dist : runtime, match[2]);
        if (!file || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
            res.writeHead(404).end();
            return;
        }
        res.setHeader("Content-Type", /\.m?js$/.test(file) ? "text/javascript" :
            file.endsWith(".wasm") ? "application/wasm" : "application/octet-stream");
        fs.createReadStream(file).pipe(res);
    });
    await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
    try {
        // The watchdog also handles a regression that blocks the browser thread inside Tcl.
        const useWebKit = process.env.TKINTER_BROWSER === "webkit";
        const engine = useWebKit ? webkit : chromium;
        const instance = await engine.launchServer(useWebKit ? {} : { channel: "chrome" });
        const watchdog = setTimeout(() => { void instance.kill(); }, 600000);
        try {
            const browser = await engine.connect(instance.wsEndpoint());
            for (const mode of requested.length ? requested : ["main-no-jspi", "worker-no-jspi", "probe", "main", "worker"]) {
                const page = await browser.newPage({ deviceScaleFactor: 1, viewport: { width: 1100, height: 1024 } });
                await page.exposeFunction("clickTkAt", (x, y) => page.mouse.click(x, y));
                page.on("console", message => console.error(message.text()));
                const errors = [];
                page.on("pageerror", error => errors.push(String(error)));
                await page.exposeFunction("keyTk", key => page.keyboard.press(key));
                await page.goto(`http://127.0.0.1:${server.address().port}/?mode=${mode}`);
                await page.waitForFunction(() => globalThis.done, null, { timeout: mode.endsWith("-no-jspi") ? 20000 : 540000 });
                const results = await page.evaluate(() => globalThis.results);
                console.log(JSON.stringify(results, null, 2));
                await page.close();
                if (results.upstream?.failures.length) errors.push(results.upstream.failures.length + " upstream failures");
                if (results.error || errors.length) throw new Error([results.error, ...errors].filter(Boolean).join("\n"));
            }
        } finally {
            clearTimeout(watchdog);
            await instance.kill();
        }
    } finally {
        server.close();
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

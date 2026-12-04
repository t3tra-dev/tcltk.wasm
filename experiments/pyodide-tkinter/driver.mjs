import { createTkinterPort } from "/dist/tkinter.mjs";

const mode = new URL(location.href).searchParams.get("mode");
const root = document.querySelector("#root");
const trusted = { pointer: false, key: false };
root.addEventListener("pointerdown", event => { trusted.pointer = event.isTrusted; }, true);
document.addEventListener("keydown", event => { trusted.key = event.isTrusted; }, true);

async function interact({ action, x, y }) {
    const rect = root.getBoundingClientRect();
    if (action === "click") await globalThis.clickTkAt(rect.left + x, rect.top + y);
    else if (action === "key") await globalThis.keyTk("a");
    else if (action === "pixels") {
        for (const canvas of root.querySelectorAll("canvas")) {
            if (!canvas.width || !canvas.height) continue;
            const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
            for (let i = 0; i < data.length; i += 4) {
                if (data[i] === 194 && data[i + 1] === 35 && data[i + 2] === 87 && data[i + 3] === 255) return true;
            }
        }
        return false;
    }
}

async function run() {
    if (mode === "probe") return import("./probe.mjs");
    if (mode.startsWith("worker")) {
        const worker = new Worker("./compat.mjs", { type: "module" });
        try {
            const port = createTkinterPort(root);
            globalThis.results = await new Promise((resolve, reject) => {
                worker.onerror = event => reject(new Error(event.message));
                worker.onmessage = async ({ data }) => {
                    if (data.action) worker.postMessage({ answer: await interact(data) });
                    else resolve(data);
                };
                worker.postMessage({ port, mode }, [port]);
            });
        } finally {
            worker.terminate();
        }
    } else {
        const { check } = await import("./compat.mjs");
        globalThis.results = await check(root, interact, mode);
    }
    if (!globalThis.results.error && (!trusted.pointer || !trusted.key)) throw new Error("Missing trusted input");
    globalThis.done = true;
}
run().catch(error => { globalThis.results = { error: String(error.stack || error) }; globalThis.done = true; });

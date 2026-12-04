// One private MessagePort per Python runtime. Xlib queries (including pixel
// readback) must complete before the originating C call returns.
import "./x11-dom.js";

const input = [
    "CancelPointerInput", "ConfigureWindow", "ResizeRoot", "SetExternalClipboardText",
    "QueueCompositionEvent", "QueueCrossingEvent", "QueueFocusEvent", "QueueFullscreenState",
    "QueueIMKeyEventFields", "QueueKeyEventFields", "QueuePointerEvent",
    "QueueTextEventFields", "QueueTextEventFieldsAtWindow", "QueueWheelEvent", "QueueWindowProtocol",
].map(name => "_X11Wasm" + name);

const encoder = new TextEncoder();

function withBytes(module, bytes, callback) {
    const ptr = module._malloc(bytes.length + 1);
    if (!ptr) throw new Error("Unable to allocate X11 input");
    try {
        module.HEAPU8.set(bytes, ptr);
        module.HEAPU8[ptr + bytes.length] = 0;
        return callback(ptr, bytes.length);
    } finally {
        module._free(ptr);
    }
}

export function domBackend(root, module) {
    const backend = globalThis.X11WasmDOM.createBackend({
        root, module, windowManager: module.x11WasmWindowManager === true,
    });
    backend.withUtf8String = (text, callback) => withBytes(module, encoder.encode(text), callback);
    return backend;
}

export function attachWorker(root, methods) {
    if (!globalThis.crossOriginIsolated) throw new Error("Tk Worker requires cross-origin isolation");
    const { port1, port2 } = new MessageChannel();
    const module = Object.fromEntries(input.map(name => [name, (...args) => {
        port1.postMessage({ name, args });
        return 1;
    }]));
    const backend = domBackend(root, module);
    backend.withUtf8String = (text, callback) => {
        const bytes = encoder.encode(text);
        return callback(bytes, bytes.length);
    };
    port1.onmessage = ({ data: { name, args, reply } }) => {
        let status = 1;
        try {
            if (!methods.includes(name)) throw new Error("Unknown X11 request: " + name);
            const result = backend[name](...args);
            if (name === "textRunWidths") {
                reply[1] = result?.length ?? 0;
                if (result) reply.set(result, 2);
            } else {
                reply[1] = result ?? 0;
            }
        } catch (error) {
            console.error(error);
            status = -1;
        } finally {
            Atomics.store(reply, 0, status);
            Atomics.notify(reply, 0);
        }
    };
    return port2;
}

export function workerBackend(port, module, methods) {
    if (!globalThis.crossOriginIsolated || typeof document !== "undefined") {
        throw new Error("Pass the Tk MessagePort to a cross-origin isolated dedicated worker");
    }
    port.onmessage = ({ data: { name, args } }) => {
        if (!input.includes(name)) throw new Error("Unknown X11 input: " + name);
        const offset = args.findIndex(arg => arg instanceof Uint8Array);
        if (offset < 0) return module[name](...args);
        withBytes(module, args[offset], ptr => {
            args[offset] = ptr;
            return module[name](...args);
        });
    };
    const scalar = new Int32Array(new SharedArrayBuffer(8));
    const backend = {};
    let disconnected = false;
    for (const name of methods) {
        backend[name] = (...args) => {
            if (disconnected) throw new Error("Tk DOM connection is closed");
            const widths = name === "textRunWidths";
            const reply = widths ? new Int32Array(new SharedArrayBuffer((3 + args[2].length) * 4)) : scalar;
            const pixels = name === "getImage" && args[5];
            const payload = args.map((arg, index) => {
                if (pixels && index === 5) {
                    const buffer = new Uint8Array(new SharedArrayBuffer(pixels.length));
                    buffer.set(pixels);
                    return buffer;
                }
                return ArrayBuffer.isView(arg) ? arg.slice() : arg;
            });
            Atomics.store(reply, 0, 0);
            port.postMessage({ name, args: payload, reply });
            const state = Atomics.wait(reply, 0, 0, 30000);
            if (state === "timed-out") {
                disconnected = true;
                port.close();
                throw new Error("Tk DOM request timed out: " + name);
            }
            if (Atomics.load(reply, 0) < 0) throw new Error("Tk DOM call failed: " + name);
            if (pixels) pixels.set(payload[5]);
            return widths ? Array.from(reply.subarray(2, 2 + reply[1])) : reply[1];
        };
    }
    return backend;
}

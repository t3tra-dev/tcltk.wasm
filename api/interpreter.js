// @ts-check
/** @typedef {{currData?:number|null, whenDone():Promise<number>}} Suspension */
/**
 * @typedef {object} TclModule
 * @property {(size:number)=>number} _malloc
 * @property {(pointer:number)=>void} _free
 * @property {(pointer:number,length:number)=>number|Promise<number>} _TkBrowserEvalBytes
 * @property {Uint8Array} HEAPU8
 * @property {Suspension} [Asyncify]
 * @property {string} tkBrowserEvalResult
 * @property {{setWindowManagerEnabled(enabled:boolean):void}} [x11WasmBackend]
 */

/** Tcl's completion code and result for a script that did not return TCL_OK. */
export class TclError extends Error {
  /** @param {string} message @param {number} code */
  constructor(message, code) {
    super(message);
    this.name = "TclError";
    this.code = code;
  }
}

/** @param {TclModule} native */
export function interpreter(native) {
  let busy = false;
  const encoder = new TextEncoder();
  return {
    /** Evaluate a script in the global Tcl scope. @param {string} script @returns {Promise<string>} */
    async eval(script) {
      if (typeof script !== "string") throw new TypeError("script must be a string");
      if (busy) throw new Error("Tcl evaluation is already in progress");
      busy = true;
      let pointer = 0;
      try {
        // Native event dispatch can already own Asyncify's single completion waiter.
        while (native.Asyncify?.currData) await new Promise(resolve => setTimeout(resolve, 0));
        const bytes = encoder.encode(script);
        pointer = native._malloc(bytes.length + 1);
        if (!pointer) throw new Error("failed to allocate Tcl script");
        const heap = native.HEAPU8;
        if (!heap) throw new Error("missing Tcl wasm heap");
        heap.set(bytes, pointer);
        heap[pointer + bytes.length] = 0;
        let code = native._TkBrowserEvalBytes(pointer, bytes.length);
        if (typeof code !== "number") code = await code;
        else if (native.Asyncify?.currData) code = await native.Asyncify.whenDone();
        if (code !== 0) throw new TclError(native.tkBrowserEvalResult, code);
        return native.tkBrowserEvalResult;
      } finally {
        if (pointer) native._free(pointer);
        busy = false;
      }
    },
    get supportsWindowManager() { return typeof native.x11WasmBackend?.setWindowManagerEnabled === "function"; },
    /** @param {boolean} enabled */
    setWindowManagerEnabled(enabled) {
      if (!native.x11WasmBackend) throw new Error("Window manager is unavailable");
      native.x11WasmBackend.setWindowManagerEnabled(enabled);
    },
  };
}

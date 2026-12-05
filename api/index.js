// @ts-check
import { interpreter, TclError } from "./interpreter.js";
// @ts-expect-error The sibling module is produced by the Emscripten link step.
import instantiate from "./tcltk.mjs";

export { TclError };
/** @template T @typedef {T | Promise<T>} Awaitable */
/** @typedef {{name?:string, path?:string, bytes?:Uint8Array, text?:string, content?:string}} VirtualFile */
/** @typedef {File | Blob | VirtualFile | string} OpenFile */
/** @typedef {{title:string, initialDir:string, initialFile:string, fileTypes:string}} FileDialogOptions */
/**
 * @typedef {object} Dialogs
 * @property {(options:FileDialogOptions & {multiple:boolean})=>Awaitable<OpenFile|OpenFile[]|{files:OpenFile[]}|null|undefined>} [openFile]
 * @property {(options:FileDialogOptions & {defaultExtension:string})=>Awaitable<string|VirtualFile|null|undefined>} [saveFile]
 * @property {(file:{path:string,name:string,bytes:Uint8Array,text:string})=>Awaitable<void>} [flushSaveFile]
 * @property {(options:{title:string,initialDir:string,mustExist:boolean})=>Awaitable<string|{path?:string,name?:string,files?:OpenFile[]}|null|undefined>} [chooseDirectory]
 * @property {(options:{title:string,initialColor:string})=>Awaitable<string|null|undefined>} [chooseColor]
 * @property {(options:{title:string,message:string,detail:string,type:string,icon:string,defaultButton:string})=>string} [messageBox]
 */
/**
 * @typedef {object} TclTkOptions
 * @property {HTMLElement|string} root Browser element hosting Tk windows, or its CSS selector.
 * @property {boolean} [windowManager] Enable browser window decorations.
 * @property {Record<string, string|Uint8Array>} [files] Initial files in the interpreter filesystem.
 * @property {Dialogs} [dialogs] Host implementations of Tk dialogs.
 * @property {string[]} [args] Tcl startup arguments.
 * @property {string[]} [scripts] Startup scripts evaluated in order.
 * @property {(text:string)=>void} [onStatus]
 * @property {(value:string, code:number)=>void} [onResult]
 * @property {(text:string)=>void} [stdout]
 * @property {(text:string)=>void} [stderr]
 */

/** Start a browser Tcl/Tk interpreter and its event loop. @param {TclTkOptions} options */
export async function createTclTk({ root, windowManager = false, args = [], scripts = [],
  stdout, stderr, onStatus, onResult, files, dialogs = {} }) {
  const element = typeof root === "string" ? document.querySelector(root) : root;
  if (!(element instanceof HTMLElement)) throw new TypeError("root must be an HTML element or a matching selector");
  /** @type {(code: number) => void} */
  let started;
  const ready = new Promise(resolve => { started = resolve; });
  const options = {
    x11WasmRoot: element, x11WasmWindowManager: windowManager,
    arguments: [...args], tkBrowserEvalScripts: [...scripts],
    locateFile: (/** @type {string} */ file) => file.endsWith(".data")
      ? new URL("./tcltk.data", import.meta.url).href : new URL("./tcltk.wasm", import.meta.url).href,
    tkBrowserStatus: onStatus, tkBrowserResult: onResult,
    tkBrowserOpenFile: dialogs.openFile, tkBrowserSaveFile: dialogs.saveFile,
    tkBrowserFlushSaveFile: dialogs.flushSaveFile, tkBrowserChooseDirectory: dialogs.chooseDirectory,
    tkBrowserChooseColor: dialogs.chooseColor, tkBrowserMessageBox: dialogs.messageBox,
    preRun: files ? [(/** @type {{ FS: { mkdirTree(path:string):void, writeFile(path:string, data:string|Uint8Array):void } }} */ native) => {
      for (const [path, data] of Object.entries(files)) {
        const slash = path.lastIndexOf("/");
        if (slash > 0) native.FS.mkdirTree(path.slice(0, slash));
        native.FS.writeFile(path, data);
      }
    }] : [],
    tkBrowserStarted: (/** @type {number} */ code) => started(code),
    ...(stdout && { print: stdout }), ...(stderr && { printErr: stderr }),
  };
  const native = await instantiate(options);
  const code = await ready;
  if (code !== 0) throw new TclError(native.tkBrowserEvalResult || native.tkBrowserInitError || "Tcl/Tk initialization failed", code);
  return interpreter(native);
}

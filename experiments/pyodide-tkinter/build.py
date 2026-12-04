"""Build the CPython _tkinter side module and its browser host for Pyodide."""
import argparse
import base64
import csv
import hashlib
import io
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import zipfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SRC = ROOT / "third-party"
ABI_FLAGS = ["-fPIC", "-fwasm-exceptions", "-sSUPPORT_LONGJMP=wasm"]
NAME = "tcltk_wasm"
VERSION = "0.5"
TAG = "cp314-cp314-pyemscripten_2026_0_wasm32"


def build_port(work):
    # Use the port's own Ninja targets in an isolated tree. Its archives and
    # configure caches must all use the extension's ABI.
    for name in ("build.ninja", "browser", "tools", "third-party"):
        link = work / name
        if not link.exists():
            link.symlink_to(ROOT / name)
    env = {**os.environ, "EMCC_CFLAGS": " ".join(ABI_FLAGS)}
    subprocess.run(["ninja", "tk", "x11"], cwd=work, env=env, check=True)
    return work / "build/emscripten"


def build_extension(work, port, cpython, python_include):
    source = work / "_tkinter.c"
    subprocess.run(["patch", "-s", "-o", source, cpython / "Modules/_tkinter.c",
                    HERE / "cpython-webloop.patch"], check=True)
    extension = work / "_tkinter.so"
    includes = [python_include, cpython / "Include/internal", cpython / "Modules",
                HERE, ROOT / "browser/tcl", SRC / "tcl/generic", SRC / "tk/generic",
                SRC / "x11.wasm/include"]
    subprocess.run([
        "emcc", *ABI_FLAGS, "-O2", "-sSIDE_MODULE=2",
        "-sEXPORTED_FUNCTIONS=_PyInit__tkinter", "-DWITH_APPINIT",
        *(f"-I{path}" for path in includes), source, HERE / "appinit.c",
        port / "tk/libtk8.6.a", port / "tcl/libtcl8.6.a", port / "x11/libx11wasm.a",
        "-o", extension,
    ], env={**os.environ, "EM_CACHE": str(port / "em-cache")}, check=True)
    return extension


def package(dist, cpython, extension, libraries):
    wheel = dist / f"{NAME}-{VERSION}-{TAG}.whl"
    info = f"{NAME}-{VERSION}.dist-info"
    record = io.StringIO()
    rows = csv.writer(record)
    with zipfile.ZipFile(wheel, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        def add(name, data):
            digest = base64.urlsafe_b64encode(hashlib.sha256(data).digest()).decode().rstrip("=")
            archive.writestr(name, data)
            rows.writerow([name, "sha256=" + digest, len(data)])

        add("turtle.py", (cpython / "Lib/turtle.py").read_bytes())
        add("_tkinter.so", extension.read_bytes())
        add("tkinter/webloop.py", (HERE / "webloop.py").read_bytes())
        for source, target in [(libraries / "tkinter", "tkinter"),
                               (SRC / "tcl/library", "tkinter/data/tcl8.6"),
                               (libraries / "tk8.6", "tkinter/data/tk8.6")]:
            for file in sorted(source.rglob("*")):
                if file.is_file() and "__pycache__" not in file.parts:
                    add(f"{target}/{file.relative_to(source).as_posix()}", file.read_bytes())
        add(f"{info}/licenses/cpython/LICENSE", (cpython / "LICENSE").read_bytes())
        for root in (ROOT, SRC / "x11.wasm"):
            label = "tcltk.wasm" if root == ROOT else "x11.wasm"
            for file in [root / "LICENSE", root / "THIRD_PARTY_NOTICES.md", *sorted((root / "LICENSES").glob("*"))]:
                add(f"{info}/licenses/{label}/{file.relative_to(root).as_posix()}", file.read_bytes())
        add(f"{info}/METADATA", f"Metadata-Version: 2.1\nName: tcltk-wasm\nVersion: {VERSION}\n".encode())
        add(f"{info}/WHEEL", f"Wheel-Version: 1.0\nGenerator: tcltk.wasm\nRoot-Is-Purelib: false\nTag: {TAG}\n".encode())
        rows.writerow([f"{info}/RECORD", "", ""])
        archive.writestr(f"{info}/RECORD", record.getvalue())
    return wheel


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cpython", type=Path, required=True, help="CPython 3.14.2 source tree")
    parser.add_argument("--python-include", type=Path, required=True, help="Pyodide ABI 314 CPython headers")
    parser.add_argument("--out", type=Path, default=ROOT / "build/pyodide-tkinter")
    args = parser.parse_args()
    compiler = subprocess.check_output(["emcc", "-dumpversion"], text=True).strip()
    if compiler.split("-")[0] != "5.0.3":
        parser.error(f"Pyodide 314.0.8 uses Emscripten 5.0.3 (found {compiler})")
    work = args.out.resolve() / "work"
    dist = args.out.resolve() / "dist"
    work.mkdir(parents=True, exist_ok=True)
    dist.mkdir(exist_ok=True)
    cpython = args.cpython.resolve()
    port = build_port(work)
    extension = build_extension(work, port, cpython, args.python_include.resolve())
    with tempfile.TemporaryDirectory(dir=work) as staging:
        libraries = Path(staging)
        shutil.copytree(cpython / "Lib/tkinter", libraries / "tkinter")
        shutil.copytree(SRC / "tk/library", libraries / "tk8.6")
        subprocess.run(["patch", "-s", "-p1", "-i", HERE / "dialogs.patch"], cwd=libraries, check=True)
        with (libraries / "tk8.6/tk.tcl").open("ab") as tk_init:
            tk_init.write(b"\n" + (HERE / "dialog.tcl").read_bytes())
        wheel = package(dist, cpython, extension, libraries)
    shutil.copyfile(HERE / "worker.mjs", dist / "worker.mjs")
    # Keep the unmodified CPython test suite and fixtures outside the wheel.
    lib = cpython / "Lib"
    with zipfile.ZipFile(dist / "cpython-tests.zip", "w", zipfile.ZIP_DEFLATED) as archive:
        for name in ("__init__.py", "support", "libregrtest", "test_tcl.py", "test_tkinter",
                     "test_ttk", "test_ttk_textonly.py", "test_turtle.py", "tkinterdata"):
            entry = lib / "test" / name
            if not entry.exists():
                raise FileNotFoundError(entry)
            for item in sorted(entry.rglob("*")) if entry.is_dir() else [entry]:
                if item.is_file() and "__pycache__" not in item.parts:
                    archive.write(item, item.relative_to(lib))
    js = port / "x11/js"
    shutil.copyfile(js / "browser/dom.js", dist / "x11-dom.js")
    host = (HERE / "tkinter.mjs.in").read_text()
    host = host.replace("/* X11WASM_LIBRARY */", (js / "emscripten/library.js").read_text())
    (dist / "tkinter.mjs").write_text(host.replace("@WHEEL@", wheel.name))
    print(wheel)


if __name__ == "__main__":
    main()

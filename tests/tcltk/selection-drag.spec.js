// @ts-check

const { test, expect } = require("../support/native-fixture.cjs");
const { openTextPage, evalText, drawnTextRun } = require("../support/text-oracle");

const cases = [
  ["ASCII", "abcdefghijklmnopqrstuvwx"],
  ["hiragana", "\u3042\u3044\u3046\u3048\u304a\u304b\u304d\u304f\u3051\u3053\u3055\u3057\u3059\u305b\u305d\u305f"],
  ["kanji", "\u65e5\u672c\u8a9e\u6f22\u5b57\u9078\u629e\u7bc4\u56f2\u78ba\u5b9a\u6539\u884c\u79fb\u52d5\u6587"],
];
const sample = "\u3053\u3053\u3067\u65e5\u672c\u8a9e IME \u306e\u5909\u63db\u3001\u78ba\u5b9a\u3001\u6539\u884c\u3001\u30ab\u30fc\u30bd\u30eb\u79fb\u52d5\u3092\u8a66\u3057\u3066\u304f\u3060\u3055\u3044\u3002";

test.use({ deviceScaleFactor: 1 });

function textScript(value, reference = false) {
  return [
    "text .target -width 42 -height 5 -wrap char -background white -borderwidth 0 -highlightthickness 0 -padx 0 -pady 0 -insertwidth 0 -selectborderwidth 0 -selectbackground #00ff00 -inactiveselectbackground #00ff00 -selectforeground black -exportselection 0",
    "pack .target -anchor w",
    `.target insert 1.0 {${value}\n${value}}`,
    ...(reference ? [
      "canvas .reference -width 400 -height 224 -highlightthickness 0 -background white",
      "pack .reference -anchor w",
      ...Array.from({ length: 13 }, (_, column) =>
        `.reference create text 8 ${16 + column * 16} -anchor w -font [.target cget -font] -text {${value.slice(0, column)}|}`),
    ] : []),
    "update",
    "join [list [winfo id .target] [.target bbox 1.0] [.target bbox 1.9]] |",
  ].join("\n");
}

for (const [name, value] of cases) {
  test(`Text ${name} hit indices survive selection chunk boundaries`, async ({ page }) => {
    const [, first, last] = (await openTextPage(page, textScript(value))).split("|");
    const [left, top, , height] = first.split(" ").map(Number);
    const right = Number(last.split(" ")[0]);
    const sweep = [
      "set hits {}",
      `for {set x ${left}} {$x < ${right}} {incr x} {`,
      `  lappend hits [.target index @$x,${top + Math.floor(height / 2)}]`,
      "}",
      "join $hits |",
    ].join("\n");
    const baseline = (await evalText(page, sweep)).split("|");
    expect(baseline).toHaveLength(right - left);
    for (let boundary = 1; boundary <= 9; boundary++) {
      const selected = await evalText(page, [
        ".target tag remove sel 1.0 end",
        `.target tag add sel 1.0 1.${boundary}`,
        "update idletasks",
        sweep,
      ].join("\n"));
      expect(selected.split("|"), `sel ends at 1.${boundary}: hit testing must not return an interior UTF-8 byte as a Tcl character index`)
        .toEqual(baseline);
    }
  });
}

test("Text newline and one-character chunks retain canonical hit indices", async ({ page }) => {
  for (const value of ["A", "\u00e9", "\u3042"]) {
    await openTextPage(page, textScript(value));
    const sweep = [
      "set hits {}",
      "foreach line {1 2} {",
      "  lassign [.target bbox $line.0] left top width height",
      "  set y [expr {$top + $height/2}]",
      "  for {set x $left} {$x <= $left+$width+2} {incr x} {",
      "    lappend hits [.target index @$x,$y]",
      "  }",
      "}",
      "join $hits |",
    ].join("\n");
    const baseline = await evalText(page, sweep);
    // Include and exclude the newline, and isolate the final line's one glyph.
    for (const range of ["1.0 1.1", "1.0 2.0", "2.0 2.1"]) {
      expect(await evalText(page, [
        ".target tag remove sel 1.0 end",
        `.target tag add sel ${range}`,
        "update idletasks",
        sweep,
      ].join("\n")), `${JSON.stringify(value)} selection ${range}`).toBe(baseline);
    }
  }
});

async function observeSelection(page, id) {
  await page.evaluate((id) => {
    const canvas = document.querySelector(`[data-x11-wasm-xid="${id}"] > canvas`);
    if (!(canvas instanceof HTMLCanvasElement)) throw new Error("missing target canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("missing target context");
    /** @type {{
     *   frames: {
     *     report: string | null | undefined,
     *     pixels: { left: number, top: number, right: number, bottom: number, count: number }
     *   }[],
     *   running: boolean
     * }} */
    const observer = window["__selectionDrag"] = { frames: [], running: true };
    const frame = () => {
      if (!observer.running) return;
      // Read the displayed canvas without forcing a backend flush or a Tcl update.
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      let left = canvas.width, top = canvas.height, right = -1, bottom = -1;
      let count = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] === 0 && data[i + 1] === 255 && data[i + 2] === 0 && data[i + 3] > 200) {
          const x = (i / 4) % canvas.width;
          const y = Math.floor(i / 4 / canvas.width);
          left = Math.min(left, x); right = Math.max(right, x);
          top = Math.min(top, y); bottom = Math.max(bottom, y);
          count++;
        }
      }
      observer.frames.push({ report: document.querySelector("#tk-browser-result")?.textContent,
        pixels: { left, top, right, bottom, count } });
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }, id);
}

function readReport(value) {
  const [serial, phase, x, y, first, last] = value.split("|");
  return { serial: Number(serial), phase, x: Number(x), y: Number(y), first, last };
}

for (const [name, value] of [...cases, ["IME sample", sample]]) {
  test(`Text ${name} drag stays at the painted boundary before mouseup`, async ({ page }, testInfo) => {
    const [id, first] = (await openTextPage(page, textScript(value, true))).split("|");
    const [left, top, , height] = first.split(" ").map(Number);
    // Marker origins come from actual fillText calls, not Tk's bbox/measure APIs.
    const advances = [];
    for (let column = 0; column <= 12; column++) {
      advances.push((await drawnTextRun(page, value.slice(0, column))).advance);
    }
    expect(advances[0]).toBe(0);
    for (let column = 1; column < advances.length; column++) {
      expect(advances[column]).toBeGreaterThan(advances[column - 1]);
    }
    await evalText(page, [
      "set ::dragSerial 0",
      "proc dragReport {x y phase} {",
      "  incr ::dragSerial",
      "  set first {}; set last {}",
      "  catch {set first [.target index sel.first]; set last [.target index sel.last]}",
      "  browser::setResult [join [list $::dragSerial $phase $x $y $first $last] |]",
      "}",
      "bindtags .target [concat [bindtags .target] DragObserve]",
      "bind DragObserve <ButtonPress-1> {dragReport %x %y down}",
      "bind DragObserve <B1-Motion> {dragReport %x %y move}",
      "bind DragObserve <ButtonRelease-1> {dragReport %x %y up}",
    ].join("\n"));
    const canvas = page.locator(`[data-x11-wasm-xid="${Number(id)}"] > canvas`);
    const bounds = await canvas.boundingBox();
    if (!bounds) throw new Error("missing target bounds");
    await observeSelection(page, Number(id));
    const localY = top + Math.floor(height / 2);
    await page.mouse.move(bounds.x + left + 1, bounds.y + localY);
    await page.mouse.down();
    const result = page.locator("#tk-browser-result");
    await expect(result).toHaveText(/^\d+\|down\|/);
    const press = readReport(await result.innerText());
    const offsetX = press.x - left - 1;
    const samples = [];
    let frames;
    try {
      // Enter the selected chunk's final glyph, then return outside its edge.
      for (const column of [4, 8, 12, 8, 4]) {
        for (const delta of [1, -3, 1, -3, 1]) {
          const localX = left + advances[column] + delta;
          await page.mouse.move(bounds.x + localX, bounds.y + localY, { steps: 3 });
          await expect(result).toHaveText(new RegExp(`^\\d+\\|move\\|${localX + offsetX}\\|`));
          const snapshot = await page.evaluate(() => new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => {
              resolve(window["__selectionDrag"].frames.at(-1));
            })),
          ));
          samples.push({ column, delta, ...snapshot });
        }
      }
    } finally {
      await page.mouse.up();
      await expect(result).toHaveText(/^\d+\|up\|/);
      frames = await page.evaluate(() => {
        window["__selectionDrag"].running = false;
        return window["__selectionDrag"].frames;
      });
    }
    const released = readReport(await result.innerText());
    await testInfo.attach("selection-drag-frames", {
      body: JSON.stringify({ advances, samples, frames, released }, null, 2),
      contentType: "application/json",
    });
    for (const snapshot of samples) {
      const report = readReport(snapshot.report);
      const detail = JSON.stringify(snapshot);
      expect.soft([report.first, report.last], detail).toEqual(["1.0", `1.${snapshot.column}`]);
      expect.soft(snapshot.pixels.count, detail).toBeGreaterThan(0);
      expect.soft(snapshot.pixels, detail).toMatchObject({
        left, right: left + advances[snapshot.column] - 1,
        top, bottom: top + height - 1,
      });
    }
    expect(released.first).toBe("1.0");
    expect(released.last).toBe("1.4");
    expect(frames.filter(frame => frame.report?.includes("|move|")).length).toBeGreaterThanOrEqual(samples.length);
  });
}

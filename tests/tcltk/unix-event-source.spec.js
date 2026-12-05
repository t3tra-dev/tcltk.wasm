// @ts-check

const { test, expect } = require("../support/native-fixture.cjs");

test("browser Unix event source dispatches registered file handlers", async ({
  page,
}) => {
  await page.goto("/tcltk.html");
  await expect(page.locator("#tk-browser-status")).toHaveText("running", {
    timeout: 15000,
  });

  const result = await page.evaluate(() => {
    const module =
      /** @type {Window & { Module?: { _TkBrowserTestUnixEventFileHandlers?: Function } }} */ (
        window
      ).Module;
    if (!module?._TkBrowserTestUnixEventFileHandlers) {
      throw new Error("missing Unix event file handler test hook");
    }
    return module._TkBrowserTestUnixEventFileHandlers();
  });

  expect(result).toBe(1);
});

test("TkpSync transfers browser X events through the Tk event queue", async ({
  page,
}) => {
  await page.goto("/tcltk.html");
  await expect(page.locator("#tk-browser-status")).toHaveText("running", {
    timeout: 15000,
  });

  const result = await page.evaluate(() => {
    const module =
      /** @type {Window & { Module?: { _TkBrowserTestTkpSyncTransfersBrowserEvents?: Function } }} */ (
        window
      ).Module;
    if (!module?._TkBrowserTestTkpSyncTransfersBrowserEvents) {
      throw new Error("missing TkpSync browser event transfer test hook");
    }
    return module._TkBrowserTestTkpSyncTransfersBrowserEvents();
  });

  expect(result).toBe(1);
});

test("vwait and tkwait yield to browser clicks, including with a busy timer queue", async ({ page }) => {
  const script = [
    "set ::ticks 0",
    "proc flood {} {incr ::ticks; set ::timer [after 0 flood]}",
    "proc waitForWindow {} {",
    "  after cancel $::timer",
    "  .finish configure -command {destroy .finish}",
    "  browser::setStatus {waiting for window}",
    "  tkwait window .finish",
    "  set ::choice click",
    "}",
    "button .finish -text Finish -command waitForWindow",
    "pack .finish; update",
    "browser::setResult [winfo id .finish]",
    "browser::setStatus {waiting for variable}",
    "flood",
    "vwait ::choice",
    "list $::choice [expr {$::ticks > 0}] [winfo exists .finish]",
  ].join("\n");
  await page.goto(`/tcltk.html?${new URLSearchParams({ eval: script })}`);
  const status = page.locator("#tk-browser-status");
  await expect(status).toHaveText("waiting for variable", { timeout: 15000 });
  const xid = Number.parseInt(await page.locator("#tk-browser-result").innerText(), 0);
  const button = page.locator(`[data-x11-wasm-xid="${xid}"]`);
  await button.click();
  await expect(status).toHaveText("waiting for window");
  await button.click();
  await expect(page.locator("#tk-browser-result")).toHaveText("click 1 0");
});

test("a Tcl-only child interpreter yields a browser turn during vwait", async ({ page }) => {
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      const status = document.querySelector("#tk-browser-status");
      if (status?.textContent !== "child waiting") return;
      observer.disconnect();
      setTimeout(() => { document.body.dataset.duringWait = status.textContent || ""; }, 0);
    });
    observer.observe(document, { childList: true, subtree: true });
  });
  const script = [
    "interp create child",
    "interp alias child report {} browser::setStatus",
    "child eval {",
    "  report {child waiting}",
    "  after 200 {set answer ready}",
    "  vwait answer",
    "  list $answer [info commands winfo]",
    "}",
  ].join("\n");
  await page.goto(`/tcltk.html?${new URLSearchParams({ eval: script })}`);
  await expect(page.locator("#tk-browser-result")).toHaveText("ready {}");
  await expect(page.locator("body")).toHaveAttribute("data-during-wait", "child waiting");
});

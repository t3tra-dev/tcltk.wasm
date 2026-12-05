const { test, expect } = require("@playwright/test");

test("two embedded interpreters keep scripts, widgets, results and errors separate", async ({ page }) => {
  await page.goto("/");
  const values = await page.evaluate(async () => {
    const { createTclTk, TclError } = await import(new URL("/index.js", location.href).href);
    const mount = () => document.body.appendChild(document.createElement("section"));
    const left = mount(), right = mount();
    const [a, b] = await Promise.all([
      createTclTk({ root: left, scripts: ["after 20 {set label left}; vwait label"] }),
      createTclTk({ root: right, scripts: ["set label right", "set fromStartup {A\0B}"] }),
    ]);
    const title = "button .b -text $label; pack .b; update; .b cget -text";
    let startupError;
    try { await createTclTk({ root: mount(), scripts: ["error {bad startup}"] }); }
    catch (e) { startupError = e instanceof TclError && e.message === "bad startup"; }
    const labels = await Promise.all([a.eval(title), b.eval(title)]);
    const startupBinary = await b.eval("set fromStartup");
    const binary = await a.eval("set text {A\0B}; set text");
    let error;
    try { await a.eval("after 1 {set wake 1}; vwait wake; error {bad input}"); }
    catch (e) { error = [e instanceof TclError, e.code, e.message]; }
    a.setWindowManagerEnabled(true);
    return { labels, binary, startupBinary, error, startupError, recovered: await a.eval("expr {6 * 7}"),
      roots: [left, right].map(el => !!el.querySelector("canvas")),
      clean: await b.eval("winfo exists .root"), moduleGlobal: "Module" in window };
  });
  expect(values).toEqual({ labels: ["left", "right"], binary: "A\0B", startupBinary: "A\0B", error: [true, 1, "bad input"], startupError: true,
    recovered: "42", roots: [true, true], clean: "0", moduleGlobal: false });
});

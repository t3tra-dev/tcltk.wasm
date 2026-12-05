// Native ABI regressions inspect the Emscripten instance behind the public API.
// Install the probe only inside these tests, keeping app pages and the npm API isolated.
const { test: base, expect } = require("@playwright/test");
const test = base.extend({
  page: async ({ page }, use) => {
    await page.route("**/index.js", route => route.fulfill({
      contentType: "text/javascript",
      body: `
        export { TclError } from "./index.js?sample";
        import { createTclTk } from "./index.js?sample";
        export { configured as createTclTk };
        function configured(options) {
          return createTclTk({ ...options, ...window.tkTestOptions });
        }
      `,
    }));
    await page.route("**/tcltk.mjs", route => route.fulfill({
      contentType: "text/javascript",
      body: `
        import instantiate from "./tcltk.mjs?native";
        export default async function (options) {
          const native = Object.assign(window.Module || {}, options);
          window.Module = native;
          for (const key of ["Asyncify", "HEAPU8"]) {
            Object.defineProperty(window, key, {
              configurable: true,
              get: () => native[key],
              set: value => { native[key] = value; },
            });
          }
          return instantiate(native);
        }
      `,
    }));
    await use(page);
  },
});
module.exports = { test, expect };

// Collects what a page did wrong (uncaught errors, console errors, HTTP 4xx/5xx responses) so a wait
// that times out reports the cause instead of a bare timeout.
export function trackPage(page) {
  const errors = [];
  const failed = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("response", (res) => { if (res.status() >= 400) failed.push(`${res.status()} ${res.url()}`); });
  page.on("requestfailed", (req) => failed.push(`failed ${req.url()}: ${req.failure()?.errorText ?? "unknown"}`));
  return { errors, failed };
}

// Runs a wait and, if it times out, rethrows with the page's own errors and failed requests attached.
export async function waitOrExplain(page, diag, label, fn, options, ...args) {
  try {
    return await page.waitForFunction(fn, options, ...args);
  } catch (err) {
    throw new Error(`${label}: ${err.message} | page errors: ${JSON.stringify(diag.errors.slice(0, 8))} | failed requests: ${JSON.stringify(diag.failed.slice(0, 8))}`);
  }
}

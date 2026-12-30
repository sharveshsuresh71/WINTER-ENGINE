// Robust cleanup for browser integration tests. Wraps server.close() and browser.close() in
// promises with timeouts, so a hung Chrome or a kept-alive HTTP connection cannot leave a test
// (or the whole suite) stuck past its timeout. Every browser test should register its server and
// browser with t.after using these helpers, and wrap serve()+launchChrome() in try/finally so a
// failed Chrome launch still closes the server.

// Closes an HTTP server, resolving when all connections have ended or rejecting after `timeoutMs`.
// `server.close()` is callback-based and does not return a promise; this wraps it in one.
export function closeServer(server, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`server.close() did not complete within ${timeoutMs}ms`));
    }, timeoutMs);
    server.close((err) => {
      clearTimeout(timer);
      if (err) reject(err); else resolve();
    });
  });
}

// Closes a browser, rejecting after `timeoutMs` if Chrome does not shut down in time.
// The underlying close() keeps running; we stop waiting so the test suite is not blocked.
export async function closeBrowser(browser, timeoutMs = 10000) {
  await Promise.race([
    browser.close(),
    new Promise((_, reject) => {
      setTimeout(() => reject(new Error(`browser.close() did not complete within ${timeoutMs}ms`)), timeoutMs);
    }),
  ]);
}

// Starts an HTTP server and launches Chrome, registering robust cleanup with t.after. If Chrome
// fails to launch, the server is still closed. `serve` returns an http.Server; `launch` returns a
// Puppeteer Browser. Returns { server, port, browser, newPage } where newPage() creates a page
// whose close() is automatically registered with t.after.
export async function serveAndLaunch(t, serve, launch) {
  const server = await serve();
  const { port } = server.address();
  let browser;
  try {
    browser = await launch();
  } catch (err) {
    // Chrome failed to launch: close the server we already opened, then rethrow.
    try { await closeServer(server); } catch { /* best effort */ }
    throw err;
  }
  t.after(async () => {
    try { await closeBrowser(browser); } catch { /* best effort: browser may already be dead */ }
    try { await closeServer(server); } catch { /* best effort: server may already be closed */ }
  });
  const newPage = async () => {
    const page = await browser.newPage();
    t.after(async () => {
      try { await page.close().catch(() => {}); } catch { /* best effort */ }
    });
    return page;
  };
  return { server, port, browser, newPage };
}

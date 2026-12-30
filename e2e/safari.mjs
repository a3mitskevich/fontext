/** Only the local Safari supplied with macOS. No browser substitution or settings changes. */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { Worker } from "node:worker_threads";
import { caseResult, selectCases } from "./manifest.ts";

const DRIVER_PATH = "/usr/bin/safaridriver";
const SETUP_HELP =
  "Check that safaridriver is installed and remote automation is allowed. Run safaridriver --enable once on this Mac.";
const CASE_TIMEOUT_MS = 120_000;
const POLL_MS = 250;

// Use a free loopback port instead of silently adopting someone else's session server.
async function freePort() {
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address();
  socket.close();
  await once(socket, "close");
  return port;
}

async function webdriver(port, method, path, body, signal) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal,
    redirect: "error",
  });
  const { value } = await response.json();
  if (!response.ok || value === undefined || value?.error) {
    throw new Error("WebDriver command failed");
  }
  return value;
}

async function waitForDriver(request, driver, signal) {
  while (!signal.aborted && driver.exitCode === null && driver.signalCode === null) {
    try {
      const status = await request("GET", "/status", undefined, signal);
      if (status?.ready === true) {
        return;
      }
    } catch {
      // The port may not be listening yet.
    }
    await sleep(POLL_MS, undefined, { signal });
  }
  throw new Error("safaridriver did not start");
}

async function runCase(request, session, baseUrl, id, signal) {
  await request("POST", `${session}/url`, { url: `${baseUrl}?case=${id}` }, signal);
  while (!signal.aborted) {
    const page = await request(
      "POST",
      `${session}/execute/sync`,
      {
        script: "return globalThis.fontextE2E?.done ? globalThis.fontextE2E : null;",
        args: [],
      },
      signal,
    );
    if (page !== null) {
      return page;
    }
    await sleep(POLL_MS, undefined, { signal });
  }
  throw new Error("Page timeout");
}

/** The CLI filter and the IDs recorded in the report always describe the same run. */
export function safariCases(manifest, requested) {
  const cases = selectCases(manifest.cases, requested);
  return { cases, selected: cases.map((item) => item.id) };
}

/** Save only checks and the browser version. Driver errors and capabilities can contain local paths. */
export async function runSession(request, baseUrl, { cases, report, save }, signal) {
  let session;
  let stage = `Cannot start the Safari session. ${SETUP_HELP}`;
  try {
    const { sessionId, capabilities } = await request(
      "POST",
      "/session",
      {
        capabilities: { alwaysMatch: { browserName: "safari" } },
      },
      AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
    );
    if (typeof sessionId !== "string" || !sessionId) {
      throw new Error(stage);
    }
    session = `/session/${encodeURIComponent(sessionId)}`;
    stage = "Expected a macOS Safari session with a browser version";
    if (
      capabilities?.browserName?.toLowerCase() !== "safari" ||
      (capabilities.platformName !== undefined &&
        !/^mac(?:os| os x)?$/iu.test(capabilities.platformName)) ||
      typeof capabilities.browserVersion !== "string" ||
      !/^\d+(?:\.\d+)*$/u.test(capabilities.browserVersion)
    ) {
      throw new Error(stage);
    }
    report.safari = capabilities.browserVersion;
    save();
    for (const item of cases) {
      const { id } = item;
      stage = `${id} timed out or the WebDriver command failed`;
      const page = await runCase(
        request,
        session,
        baseUrl,
        id,
        AbortSignal.any([signal, AbortSignal.timeout(CASE_TIMEOUT_MS)]),
      );
      stage = `${id} returned a page error, stale or incomplete checks`;
      const result = caseResult(page, item, report.revision);
      report.cases.push(result);
      save();
      for (const check of result.checks) {
        if (!check.passed || check.measurement?.expect === "diagnostic") {
          console.log(`${id} ${check.name}: ${check.detail}`);
        }
      }
    }
  } catch (error) {
    report.error ??= stage;
    throw error;
  } finally {
    if (session) {
      try {
        await request("DELETE", session, undefined, AbortSignal.timeout(5000));
      } catch {
        report.error ??= "Could not close the Safari session";
      }
    }
  }
  if (report.error) {
    throw new Error(report.error);
  }
}

export async function runSafari(run) {
  const { report } = run;
  const controller = new AbortController();
  const abort = () => controller.abort();
  const interrupt = () => {
    report.error = "Safari run interrupted";
    abort();
  };
  const server = new Worker(new URL("preview.mjs", import.meta.url), { execArgv: [] });
  server.once("error", abort);
  server.once("exit", abort);
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  let driver;
  try {
    const [baseUrl] = await once(server, "message", {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]),
    });
    const port = await freePort();
    driver = spawn(DRIVER_PATH, ["--port", String(port)], { stdio: "ignore" });
    driver.once("error", abort);
    driver.once("exit", abort);
    const request = webdriver.bind(null, port);
    await waitForDriver(
      request,
      driver,
      AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
    );
    await runSession(request, baseUrl, run, controller.signal);
  } catch (error) {
    report.error ??= driver
      ? `Cannot start safaridriver. ${SETUP_HELP}`
      : "Cannot start the local preview";
    throw error;
  } finally {
    try {
      if (driver?.kill()) {
        // Keep the signal handlers installed until the owned child has actually exited.
        const force = setTimeout(() => {
          report.error ??= "safaridriver did not exit after session cleanup";
          driver.kill("SIGKILL");
        }, 2000);
        try {
          await once(driver, "close");
        } finally {
          clearTimeout(force);
        }
      }
    } finally {
      await server.terminate();
      process.off("SIGINT", interrupt);
      process.off("SIGTERM", interrupt);
    }
  }
}

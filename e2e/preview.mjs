/** Vite installs a SIGTERM handler that calls process.exit(). Keep it out of the driver process. */
import { fileURLToPath } from "node:url";
import { parentPort } from "node:worker_threads";
import { preview } from "vite";

const server = await preview({
  configFile: fileURLToPath(new URL("vite.config.ts", import.meta.url)),
  logLevel: "warn",
  preview: { host: "127.0.0.1", port: 0 },
});
parentPort.postMessage(server.resolvedUrls.local[0], []);

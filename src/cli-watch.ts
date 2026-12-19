import { watch } from "node:fs";
import path from "node:path";

/** Watch parent directories to survive editors replacing files atomically. Coalesce rapid writes. */
export function watchInputs(
  paths: string[],
  run: () => Promise<void>,
  onError: (error: Error) => void,
) {
  const inputs = new Set(paths.map((file) => path.resolve(file)));
  const dirs = new Set([...inputs].map((file) => path.dirname(file)));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending = Promise.resolve();
  const watchers = [...dirs].map((dir) => {
    const watcher = watch(dir, (_event, name) => {
      if (name !== null && !inputs.has(path.join(dir, name))) {
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(() => {
        pending = pending.then(run).catch(onError);
      }, 200);
    });
    watcher.on("error", onError);
    return watcher;
  });
  return () => {
    clearTimeout(timer);
    for (const watcher of watchers) {
      watcher.close();
    }
  };
}

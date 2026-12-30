// A static import would propagate HarfBuzz's top-level await and break require().
const load = () => import("harfbuzzjs");

/*
 * Node 22 keeps the first import's async context in its ESM module cache. Bind only the
 * import to the module's context. On newer Node the binding itself could retain a request.
 * The browser entry shares this loader without importing a Node builtin.
 */
const hooks =
  globalThis.process?.versions?.node?.startsWith("22.") &&
  globalThis.process.getBuiltinModule?.("async_hooks");
export const loadHarfBuzz = hooks ? hooks.AsyncResource.bind(load) : load;

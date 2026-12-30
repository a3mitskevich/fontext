import { describe, expect, it, vi } from "vitest";
import { caseResult, selectCases } from "../e2e/manifest.ts";
import { runSession } from "../e2e/safari.mjs";

// Exercise the actual Playwright registrations without building fonts, a server or a Mac.
const { cases, register } = vi.hoisted(() => ({
  cases: ["font", "split", "browser", "merge", "font"].map((kind, index) => ({
    kind,
    id: `case-${index}`,
    title: `Case ${index}`,
  })),
  register: vi.fn(),
}));
vi.mock(import("@playwright/test"), () => ({ test: register }));
vi.mock(import("node:fs"), () => ({ readFileSync: () => JSON.stringify({ cases }) }));
vi.mock(import("vite"), () => ({ preview: vi.fn() }));

const check = { name: "shape", passed: true, detail: "matches" };
const page = (id) => ({
  done: true,
  revision: "head",
  selected: [id],
  cases: [{ id, checks: [check] }],
});
const session = {
  sessionId: "private",
  capabilities: { browserName: "Safari", browserVersion: "26.0", other: "private" },
};

function sessionRequest() {
  let active;
  return vi.fn((method, path, body) => {
    if (path === "/session") {
      return session;
    }
    if (path.endsWith("/url")) {
      active = new URL(body.url).searchParams.get("case");
    }
    return path.endsWith("/sync") ? page(active) : null;
  });
}

function run(request, selected) {
  const report = { revision: "head", selected, cases: [] };
  const save = vi.fn();
  const promise = runSession(
    request,
    "http://localhost/",
    report,
    save,
    new AbortController().signal,
  );
  return { report, save, promise };
}

describe("shared browser checks", () => {
  it("registers every manifest case once in Playwright and opens it once in Safari", async () => {
    await import("../e2e/fontext.e2e.ts");
    await import("../e2e/merge.e2e.ts");
    const selected = selectCases(cases).map((item) => item.id);
    const request = sessionRequest();
    const { report, promise } = run(request, selected);
    await promise;
    expect(register.mock.calls.map(([title]) => title).toSorted()).toEqual(
      cases.map((item) => item.title),
    );
    expect(report.cases.map((item) => item.id)).toEqual(cases.map((item) => item.id));
    expect(report.safari).toBe("26.0");
    expect(JSON.stringify(report)).not.toContain("private");
    expect(selectCases(cases, ["case-4"])).toEqual([cases[4]]);
  });

  it.each([
    [[], []],
    [[cases[0], cases[0]], []],
    [cases, [""]],
    [cases, ["case-1", "unknown"]],
    [cases, ["case-1", "case-1"]],
  ])("rejects empty or ambiguous selections %#", (items, filter) => {
    expect(() => selectCases(items, filter)).toThrow(/case/iu);
  });

  it.each([
    { done: false },
    { cases: [{ id: "x", checks: [{ ...check, measurement: { covered: 0 } }] }] },
    { revision: "old" },
    { selected: [] },
    { cases: [] },
    { cases: [{ id: "page", checks: [check] }] },
    { cases: [{ id: "x", checks: [] }] },
    { cases: [{ id: "x", checks: [{ ...check, passed: "false" }] }] },
  ])("rejects a stale, empty or malformed page %#", (change) => {
    expect(() => caseResult({ ...page("x"), ...change }, "x", "head")).toThrow(/Page/u);
  });

  it("retains completed checks and closes the session after a driver failure", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(page("x"))
      .mockRejectedValueOnce(new Error("/Users/private/driver"))
      .mockResolvedValueOnce(null);
    const { promise, report, save } = run(request, ["x", "y"]);
    await expect(promise).rejects.toThrow(/driver/u);
    expect(report.cases).toEqual(page("x").cases);
    expect(report.error).toContain("y timed out");
    expect(JSON.stringify(report)).not.toContain("private");
    expect(save).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenLastCalledWith(
      "DELETE",
      "/session/private",
      undefined,
      expect.any(AbortSignal),
    );
  });

  it("rejects a session without a Safari version and releases it", async () => {
    const request = vi.fn().mockResolvedValueOnce({ ...session, capabilities: {} });
    const { promise } = run(request, ["x"]);
    await expect(promise).rejects.toThrow(/version/u);
    expect(request).toHaveBeenCalledTimes(2);
  });
});

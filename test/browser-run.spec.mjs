import { describe, expect, it, vi } from "vitest";
import { caseResult, selectCases } from "../e2e/manifest.ts";
import { runSession, safariCases } from "../e2e/safari.mjs";

// Exercise the actual Playwright registrations without building fonts, a server or a Mac.
const { cases, register } = vi.hoisted(() => ({
  cases: ["font", "split", "browser", "merge", "font"].map((kind, index) => ({
    kind,
    id: `case-${index}`,
    title: `Case ${index}`,
    samples: [{ text: "AV", expect: "match" }],
    outputs: { ttf: "font.ttf" },
    fonts: { source: "source.ttf" },
    calls: [{ name: "createFont" }],
  })),
  register: vi.fn(),
}));
vi.mock(import("@playwright/test"), () => ({ test: register }));
vi.mock(import("node:fs"), () => ({ readFileSync: () => JSON.stringify({ cases }) }));

const check = {
  name: "ttf shape",
  passed: true,
  detail: "matches",
  measurement: {
    expect: "match",
    size: 400,
    topShift: 0,
    widthDelta: 0,
    boxShift: 0,
    mismatch: 0,
    covered: 1,
    matches: true,
  },
};
const input = { id: "x", kind: "split" };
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
    const result = page(active);
    if (cases.find((item) => item.id === active)?.kind === "browser") {
      result.cases[0].checks.push({ name: "module loads", passed: true, detail: "" });
    }
    return path.endsWith("/sync") ? result : null;
  });
}

function run(request, selection) {
  const { cases: items, selected } = safariCases({ cases: selection }, []);
  const report = { revision: "head", selected, cases: [] };
  const save = vi.fn();
  const promise = runSession(
    request,
    "http://localhost/",
    { cases: items, report, save },
    new AbortController().signal,
  );
  return { report, save, promise };
}

describe("shared browser checks", () => {
  it("registers every manifest case once in Playwright and opens it once in Safari", async () => {
    await import("../e2e/fontext.e2e.ts");
    await import("../e2e/merge.e2e.ts");
    const request = sessionRequest();
    const { report, promise } = run(request, cases);
    await promise;
    expect(register.mock.calls.map(([title]) => title).toSorted()).toEqual(
      cases.map((item) => item.title),
    );
    expect(report.cases.map((item) => item.id)).toEqual(cases.map((item) => item.id));
    expect(report.safari).toBe("26.0");
    expect(JSON.stringify(report)).not.toContain("private");
    expect(safariCases({ cases }, ["case-4"]).selected).toEqual(["case-4"]);
  });

  it.each([
    [[], []],
    [[{ id: "browser-entry", kind: "browser", calls: [] }], []],
    [[{ id: "empty-font", kind: "font", samples: [] }], []],
    [[{ id: "empty-merge", kind: "merge", samples: [] }], []],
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
    expect(() => caseResult({ ...page("x"), ...change }, input, "head")).toThrow(/Page/u);
  });

  it("rejects a successful font load without its required raster measurements", () => {
    const item = { ...cases[0], id: "x", outputs: { ttf: "font.ttf", woff2: "font.woff2" } };
    const response = page("x");
    response.cases[0].checks = [{ name: "ttf loads", passed: true, detail: "" }];
    expect(() => caseResult(response, item, "head")).toThrow(/incomplete/u);
    expect(() => caseResult(page("x"), item, "head")).toThrow(/incomplete/u);
  });

  it("keeps local failure details out of the report", () => {
    const response = page("x");
    response.cases[0].checks = [
      { name: "source loads", passed: false, detail: "~/fonts user=alice config=private" },
    ];
    expect(caseResult(response, input, "head").checks).toEqual([
      { name: "source loads", passed: false, detail: "Local detail omitted" },
    ]);
  });

  it("rejects a mobile Safari session", async () => {
    const request = vi.fn().mockResolvedValueOnce({
      ...session,
      capabilities: { ...session.capabilities, platformName: "iOS" },
    });
    const { promise } = run(request, [input]);
    await expect(promise).rejects.toThrow(/macOS/u);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("retains completed checks and closes the session after a driver failure", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(session)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(page("x"))
      .mockRejectedValueOnce(new Error("/Users/private/driver"))
      .mockResolvedValueOnce(null);
    const { promise, report, save } = run(request, [input, { ...input, id: "y" }]);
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
    const { promise } = run(request, [input]);
    await expect(promise).rejects.toThrow(/version/u);
    expect(request).toHaveBeenCalledTimes(2);
  });
});

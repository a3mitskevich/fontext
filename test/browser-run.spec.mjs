import { describe, expect, it, vi } from "vitest";
import { caseResult, kerningRowsFor, ranges, reportCheck, selectCases } from "../e2e/manifest.ts";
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
    calls: [{ label: "createFont" }],
  })),
  register: vi.fn(),
}));
vi.mock(import("@playwright/test"), () => ({ test: register }));
vi.mock(import("node:fs"), () => ({ readFileSync: () => JSON.stringify({ cases }) }));

const check = {
  name: 'ttf shape "AV"',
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
function diagnostic(id, profile) {
  const rows = kerningRowsFor({ profile });
  const fonts = Object.fromEntries(rows.map(({ font }) => [font, `${font}.ttf`]));
  return { id, title: id, kind: "kerning", profile, fonts };
}
const kerningCase = diagnostic("merge-kerning");
const realCase = diagnostic("merge-real-diagnostics", "rubik");
cases.push(kerningCase, realCase);
const pass = (name) => ({ name, passed: true, detail: "" });
function checksFor(id) {
  const item = cases.find((entry) => entry.id === id);
  switch (item?.kind) {
    case "browser": {
      return [pass("fontext/browser loads"), pass("browser entry createFont")];
    }
    case "merge": {
      return [pass('source advance "AV"')];
    }
    case "kerning": {
      return kerningRowsFor(item).map(({ name, direction, kerning, size, texts }) => ({
        name,
        passed: true,
        detail: "",
        kerning: {
          observedDirection: direction,
          observedKerning: kerning,
          widths: Object.fromEntries(texts.map((text) => [text, size])),
        },
      }));
    }
    case "font": {
      return [pass("ttf loads"), check, pass('ttf advance "AV"')];
    }
    default: {
      return ranges.map((range) => pass(range.name));
    }
  }
}
const realRow = (font) => checksFor(realCase.id).find((c) => c.name.startsWith(`${font} `));
const page = (id) => ({
  done: true,
  revision: "head",
  selected: [id],
  cases: [{ id, checks: checksFor(id) }],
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
    [[{ ...kerningCase, fonts: { source: "source.ttf" } }], []],
    [[{ ...kerningCase, fonts: { ...kerningCase.fonts, merged: "source.ttf" } }], []],
    [[{ ...realCase, fonts: { ...realCase.fonts, plexGPOS: undefined } }], []],
    [[{ ...cases[3], samples: [...cases[3].samples, { text: "fi", fonts: [] }] }], []],
    [[cases[0], cases[0]], []],
    [cases, [""]],
    [cases, ["case-1", "unknown"]],
    [cases, ["case-1", "case-1"]],
  ])("rejects empty or ambiguous selections %#", (items, filter) => {
    expect(() => selectCases(items, filter)).toThrow(/case/iu);
  });

  it.each([
    { done: false },
    { revision: "old" },
    { selected: [] },
    { cases: [] },
    { cases: [{ id: "page", checks: [check] }] },
    { cases: [{ id: "x", checks: [] }] },
    { cases: [{ id: "x", checks: [{ ...check, passed: "false" }] }] },
  ])("rejects a stale, empty or malformed page %#", (change) => {
    expect(() => caseResult({ ...page("x"), ...change }, input, "head")).toThrow(/Page/u);
  });

  it("rejects an otherwise valid measurement with no covered pixels", () => {
    const response = page(cases[0].id);
    response.cases[0].checks[1] = { ...check, measurement: { ...check.measurement, covered: 0 } };
    expect(() => caseResult(response, cases[0], "head")).toThrow(/invalid measurement/u);
  });

  it.each([
    [kerningCase, 216, 1512],
    [realCase, 459, 2916],
  ])("keeps all $0.id measurements in the Safari report", async (item, rows, widths) => {
    const { report, promise } = run(sessionRequest(), [item]);
    await promise;
    const { checks } = report.cases[0];
    expect(checks).toEqual(checksFor(item.id));
    expect(new Set(checks.map(({ name }) => name)).size).toBe(rows);
    expect(checks.flatMap(({ kerning }) => Object.values(kerning.widths))).toHaveLength(widths);
  });

  it("requires only covered pairs for each font in the real case", () => {
    expect(Object.keys(realRow("rubikKern").kerning.widths)).toEqual(["AV", "AW", "בל", "לב"]);
    expect(Object.keys(realRow("plexGPOS").kerning.widths)).toEqual(["To", "oT", "T\u0301o", "ГА"]);
    for (const text of ["בל", "T\u0301o"]) {
      const merged = realRow("fromKernMerge");
      delete merged.kerning.widths[text];
      expect(() => reportCheck(merged)).toThrow(/invalid kerning/u);
    }
  });

  it("rejects partial, reordered or invalid kerning measurements", () => {
    const response = page(kerningCase.id);
    const { checks } = response.cases[0];
    const validate = () => caseResult(response, kerningCase, "head");
    checks.reverse();
    expect(validate).toThrow(/incomplete/u);
    checks.reverse();
    const [first] = checks;
    const { kerning } = first;
    delete first.kerning;
    expect(validate).toThrow(/incomplete/u);
    first.kerning = kerning;
    delete kerning.widths.AV;
    expect(validate).toThrow(/invalid kerning/u);
    kerning.widths.AV = 0;
    expect(validate).toThrow(/invalid kerning/u);
    kerning.widths.AV = Number.POSITIVE_INFINITY;
    expect(validate).toThrow(/invalid kerning/u);
  });

  it("accepts a path-like sample after the page redacts its name", () => {
    const item = { ...cases[0], samples: [{ text: "/A/V", expect: "match" }] };
    const response = page(item.id);
    response.cases[0].checks = response.cases[0].checks.map((entry) =>
      reportCheck({ ...entry, name: entry.name.replace("AV", "/A/V") }),
    );
    expect(caseResult(response, item, "head")).toEqual(response.cases[0]);
    expect(JSON.stringify(response)).not.toContain("/A/V");
  });

  it("rejects a successful font load without its required raster measurements", () => {
    const item = { ...cases[0], id: "x", outputs: { ttf: "font.ttf", woff2: "font.woff2" } };
    const response = page("x");
    response.cases[0].checks = [{ name: "ttf loads", passed: true, detail: "" }];
    expect(() => caseResult(response, item, "head")).toThrow(/incomplete/u);
    response.cases[0].checks = checksFor("case-0");
    expect(() => caseResult(response, item, "head")).toThrow(/incomplete/u);
  });

  it.each([
    [cases[1], [pass("Load U+31")]],
    [cases[2], [pass("fontext/browser loads"), pass("fontext/browser loads")]],
    [cases[3], [pass("merged loads")]],
    [cases[0], [pass("ttf loads"), check, pass('ttf advance "VA"')]],
  ])("rejects missing or substituted assertions for $kind %#", (item, checks) => {
    const response = page(item.id);
    response.cases[0].checks = checks;
    expect(() => caseResult(response, item, "head")).toThrow(/incomplete/u);
  });

  it("accepts a measured space advance with explicitly blank shapes in both formats", () => {
    const item = {
      ...cases[0],
      samples: [{ text: " ", expect: "match" }],
      outputs: { ttf: "font.ttf", woff2: "font.woff2" },
    };
    const response = page(item.id);
    response.cases[0].checks = ["ttf", "woff2"].flatMap((label) => [
      pass(`${label} loads`),
      { ...pass(`${label} shape " "`), detail: "blank space" },
      pass(`${label} advance " "`),
    ]);
    expect(caseResult(response, item, "head")).toEqual(response.cases[0]);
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

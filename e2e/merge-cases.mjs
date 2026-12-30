import { FontIo } from "ot-builder";
import { extract, findMissingCodePoints, mergeFonts } from "../dist/index.js";
import { sparseCmap, withGposKern, withPairValues, withRtlPairs } from "../test/merge-fixtures.ts";
import { realKerningTexts } from "./manifest.ts";

async function subset(primary, selection) {
  const result = await extract(primary, {
    fontName: "Browser",
    engine: "subset",
    formats: ["ttf"],
    ...selection,
  });
  return result.ttf;
}

function withoutTables(bytes, ...tags) {
  const font = FontIo.readSfntOtf(bytes);
  for (const tag of tags) {
    if (!font.tables.delete(tag)) {
      throw new Error(`Missing ${tag} in the kerning fixture`);
    }
  }
  return FontIo.writeSfntOtf(font);
}

async function realKerning(asset, add) {
  const rubikBoth = asset("corpus/Rubik-Kerning.ttf");
  const rubikKern = withoutTables(rubikBoth, "GPOS");
  const rubikGPOS = withoutTables(rubikBoth, "kern");
  const plexGPOS = asset("corpus/IBMPlexSans-Regular.ttf");
  const primary = "AVWבל";
  const withDonor = (input) =>
    subset(input, { characters: `${primary}T\u0301oГА`, donor: { input: plexGPOS } });
  const fromKernMerge = await mergeFonts(rubikKern, plexGPOS);
  const fromKernSubset = await withDonor(rubikKern);
  const fonts = {
    rubikBoth,
    rubikKern,
    rubikGPOS,
    rubikNeither: withoutTables(rubikBoth, "kern", "GPOS"),
    plexGPOS,
    plexNoGPOS: withoutTables(plexGPOS, "GPOS"),
    fromKernMerge,
    fromKernSubset,
    mergeOnlyKern: withoutTables(fromKernMerge, "GPOS"),
    mergeOnlyGPOS: withoutTables(fromKernMerge, "kern"),
    mergeNeither: withoutTables(fromKernMerge, "kern", "GPOS"),
    subsetNeither: withoutTables(fromKernSubset, "GPOS"),
    fromGPOSMerge: await mergeFonts(rubikGPOS, plexGPOS),
    fromGPOSSubset: await withDonor(rubikGPOS),
    fromBothMerge: await mergeFonts(rubikBoth, plexGPOS),
    fromBothSubset: await withDonor(rubikBoth),
    fromBothNoDonor: await subset(rubikBoth, { characters: primary }),
  };
  for (const [label, texts] of Object.entries(realKerningTexts)) {
    const missing = await findMissingCodePoints(fonts[label], texts.join(""));
    if (missing.length > 0) {
      throw new Error(`${label} lacks kerning sample code points: ${missing.join(", ")}`);
    }
  }

  const legacy = ["fromKernMerge", "fromKernSubset"];
  const modern = ["fromGPOSMerge", "fromGPOSSubset"];
  const both = ["fromBothMerge", "fromBothSubset"];
  const positioned = [...legacy, ...modern, ...both, "mergeOnlyGPOS"];
  const plain = ["mergeNeither", "subsetNeither"];
  // Both sources use 1000 units per em. See test/corpus.spec.ts for the table values.
  const paths = add(
    "merge-real-kerning",
    "Rubik and IBM Plex Sans kerning with isolated tables and a donor",
    fonts,
    [
      { text: "AW", expected: 1438, fonts: ["rubikKern", "mergeOnlyKern"] },
      { text: "AV", expected: "rubikKern", fonts: ["mergeOnlyKern"] },
      ...[
        ["AW", 1438, 1472],
        ["AV", 1280, 1327],
      ].flatMap(([text, expected, unkerned]) => [
        { text, expected, fonts: ["rubikBoth", "rubikGPOS", ...positioned, "fromBothNoDonor"] },
        { text, expected: unkerned, fonts: ["rubikNeither", ...plain] },
      ]),
      // Subsetting Rubik with both tables can lose the Hebrew pair. Track it in the diagnostic.
      ...[
        ["בל", 1043],
        ["לב", 1077],
      ].flatMap(([text, expected]) => [
        { text, expected, fonts: ["mergeOnlyGPOS"] },
        { text, expected: "rubikKern", fonts: [...legacy, "mergeOnlyKern"] },
        { text, expected: "rubikGPOS", fonts: modern },
        { text, expected: "rubikBoth", fonts: ["fromBothMerge"] },
        { text, expected: 1077, fonts: ["rubikNeither", ...plain] },
      ]),
      ...[
        ["To", 1067, 1132],
        ["oT", 1062, 1132],
        ["T\u0301o", 1067, 1132],
        ["ГА", 1057, 1140],
      ].flatMap(([text, expected, unkerned]) => [
        { text, expected, fonts: ["plexGPOS", ...positioned] },
        { text, expected: unkerned, fonts: ["plexNoGPOS", "mergeOnlyKern", ...plain] },
      ]),
    ],
  );
  return {
    kind: "kerning",
    profile: "rubik",
    id: "merge-real-diagnostics",
    title: "Rubik and IBM Plex Sans kerning diagnostics by table and direction",
    fonts: paths,
  };
}

/** Expected advances at 1000px, either fixed or measured with the named source in this browser. */
export async function buildMergeCases(asset, writeFont) {
  const cases = [];
  function add(id, title, fonts, samples) {
    const paths = Object.fromEntries(
      Object.entries(fonts).map(([label, bytes]) => [label, writeFont(id, label, bytes)]),
    );
    cases.push({ kind: "merge", id, title, fonts: paths, samples });
    return paths;
  }

  const scripts = asset("font-scripts.ttf");
  const multi = asset("font-multi-ligature-lookups.ttf");
  const pairs = withGposKern(multi);
  const home = await subset(asset("font.ttf"), { characters: "home" });
  const fi = await subset(scripts, { characters: "fi" });
  add(
    "merge-features",
    "Merged fonts keep primary ligatures and kerning alongside donor features",
    {
      source: scripts,
      mergedFi: await mergeFonts(fi, home),
      subsetFi: await subset(fi, { ligatures: ["fi", "home"], donor: { input: home } }),
      mergedKern: await mergeFonts(scripts, pairs),
      subsetKern: await subset(scripts, { characters: "AVbc", donor: { input: pairs } }),
    },
    [
      { text: "AV", expected: 1120, fonts: ["source"] },
      { text: "fi", expected: 600, fonts: ["mergedFi", "subsetFi"] },
      { text: "home", expected: 1000, fonts: ["mergedFi", "subsetFi"] },
      { text: "AV", expected: "source", fonts: ["mergedKern", "subsetKern"] },
      { text: "bc", expected: 1150, fonts: ["mergedKern", "subsetKern"] },
    ],
  );

  const rtl = withRtlPairs(scripts);
  const rtlMerged = await mergeFonts(rtl, pairs);
  const rtlSubset = await subset(rtl, { characters: "AV\u0301bcאבاد", donor: { input: pairs } });
  const rtlPaths = add(
    "merge-rtl",
    "Legacy kerning survives combining marks and right-to-left runs",
    { source: rtl, merged: rtlMerged, subset: rtlSubset },
    ["A\u0301V", "בא", "אב", "دا", "اد"].map((text) => ({
      text,
      expected: "source",
      fonts: ["merged", "subset"],
    })),
  );

  // Isolate each positioning table using the exact same inputs as the strict comparison.
  const id = "merge-kerning";
  const control = (label, bytes, ...tags) => writeFont(id, label, withoutTables(bytes, ...tags));
  cases.push({
    kind: "kerning",
    id,
    title: "Canvas kerning diagnostics for legacy kern and GPOS",
    fonts: {
      ...rtlPaths,
      sourceNoKern: control("sourceNoKern", rtl, "kern"),
      mergedNoGPOS: control("mergedNoGPOS", rtlMerged, "GPOS"),
      mergedNoKern: control("mergedNoKern", rtlMerged, "kern"),
      mergedNoBoth: control("mergedNoBoth", rtlMerged, "GPOS", "kern"),
      subsetNoGPOS: control("subsetNoGPOS", rtlSubset, "GPOS"),
    },
  });

  const real = await realKerning(asset, add);
  cases.push(real);

  const mixed = withPairValues(scripts, "mixed");
  add(
    "merge-overlap",
    "Overlapping pairs retain their original spacing in the browser",
    {
      input: mixed,
      merged: await mergeFonts(multi, mixed),
      subset: await subset(multi, { characters: "AVb", donor: { input: mixed } }),
    },
    [
      { text: "AVA", expected: 1715 },
      { text: "AAV", expected: 1800 },
    ],
  );

  add(
    "merge-sparse",
    "Browsers load sparse merged maps larger than a format 4 subtable",
    {
      merged: await mergeFonts(sparseCmap(scripts, 0x34_00), sparseCmap(scripts, 0x60_00)),
    },
    [{ text: "\u3400\u6000", expected: 1200 }],
  );

  const source = FontIo.readSfntOtf(scripts);
  source.tables.delete("post");
  const noPost = FontIo.writeSfntOtf(source);
  add(
    "merge-no-post",
    "Browsers can load merged fonts when the primary lacks post",
    {
      merged: await mergeFonts(noPost, multi),
      subset: await subset(noPost, { characters: "Ab", donor: { input: multi } }),
    },
    [{ text: "Ab", expected: 1200 }],
  );

  const space = await subset(scripts, { characters: " " });
  const cap = await subset(scripts, { characters: "A" });
  add(
    "merge-space",
    "Merged fonts containing only a space load and retain its advance",
    {
      merged: await mergeFonts(space, space),
      subset: await subset(cap, { characters: " ", donor: { input: space } }),
    },
    [{ text: " ", expected: 600 }],
  );

  const primary = asset("font-variable.ttf");
  const symbol = "\uEB3E";
  const input = await subset(asset("font.ttf"), { characters: symbol });
  add(
    "merge-variable",
    "A variable primary preserves a donor icon's advance at a nonzero origin",
    {
      input,
      merged: await mergeFonts(primary, input),
      subset: await subset(primary, { characters: `A${symbol}`, donor: { input } }),
    },
    [{ text: symbol, expected: 1000 }],
  );
  return cases;
}

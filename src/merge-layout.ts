import type { Data, Ot } from "ot-builder";
import { type KernLoss, type KernPair, kernPairs, readKerning } from "./font/kern";
import { MalformedFontError } from "./font/reader";
import { marksForKerning } from "./merge-classes";
import { scriptsOf } from "./scripts";

type Layout<L> = Data.Maybe<Ot.GsubGpos.TableT<L>>;

// For Common text such as "123", HarfBuzz can reach latn when no default script exists.
function fallbackScript<L>({ scripts }: Ot.GsubGpos.TableT<L>) {
  return scripts.get("DFLT") ?? scripts.get("dflt") ?? scripts.get("latn");
}

// A newer script tag takes precedence over the old one for the entire merged font.
// Use the original table's most specific available tag before falling back to DFLT.
const scriptVersions = [
  ["bng3", "bng2", "beng"],
  ["dev3", "dev2", "deva"],
  ["gjr3", "gjr2", "gujr"],
  ["gur3", "gur2", "guru"],
  ["knd3", "knd2", "knda"],
  ["mlm3", "mlm2", "mlym"],
  ["ory3", "ory2", "orya"],
  ["tml3", "tml2", "taml"],
  ["tel3", "tel2", "telu"],
  ["mym2", "mymr"],
];

function resolveScript<L>(table: Ot.GsubGpos.TableT<L>, tag: string) {
  const versions = scriptVersions.find((group) => group.includes(tag));
  return (
    table.scripts.get(tag) ??
    versions?.map((key) => table.scripts.get(key)).find(Boolean) ??
    fallbackScript(table)
  );
}

function extendLanguages<L>(script: Ot.GsubGpos.ScriptT<L>, other: Ot.GsubGpos.ScriptT<L>) {
  const { defaultLanguage } = script;
  const languages = new Map(script.languages);
  if (defaultLanguage) {
    for (const language of other.languages.keys()) {
      if (!languages.has(language)) {
        languages.set(language, defaultLanguage);
      }
    }
  }
  return { defaultLanguage, languages };
}

/** Resolve both sides against their original scripts, before any fallback is materialized. */
function alignScripts<L>(first: Layout<L>, second: Layout<L>): void {
  if (!first || !second) {
    return;
  }
  const left = new Map(first.scripts);
  const right = new Map(second.scripts);
  for (const tag of new Set([...left.keys(), ...right.keys()])) {
    const a = resolveScript(first, tag);
    const b = resolveScript(second, tag);
    if (a && b) {
      left.set(tag, extendLanguages(a, b));
      right.set(tag, extendLanguages(b, a));
    }
  }
  first.scripts = left;
  second.scripts = right;
}

const hasKern = (font: Ot.Font) => font.gpos?.features.some(({ tag }) => tag === "kern");

// OpenType tags of scripts with a right-to-left horizontal direction in HarfBuzz.
// https://github.com/harfbuzz/harfbuzz/blob/main/src/hb-common.cc#L520
const rtlTags = new Map([
  ["adlam", "adlm"],
  ["arabic", "arab"],
  ["avestan", "avst"],
  ["chorasmian", "chrs"],
  ["cypriot", "cprt"],
  ["elymaic", "elym"],
  ["garay", "gara"],
  ["hanifi_rohingya", "rohg"],
  ["hatran", "hatr"],
  ["hebrew", "hebr"],
  ["imperial_aramaic", "armi"],
  ["inscriptional_pahlavi", "phli"],
  ["inscriptional_parthian", "prti"],
  ["kharoshthi", "khar"],
  ["lydian", "lydi"],
  ["mandaic", "mand"],
  ["manichaean", "mani"],
  ["mende_kikakui", "mend"],
  ["meroitic_cursive", "merc"],
  ["meroitic_hieroglyphs", "mero"],
  ["nabataean", "nbat"],
  ["nko", "nko "],
  ["old_north_arabian", "narb"],
  ["old_sogdian", "sogo"],
  ["old_south_arabian", "sarb"],
  ["old_turkic", "orkh"],
  ["old_uyghur", "ougr"],
  ["palmyrene", "palm"],
  ["phoenician", "phnx"],
  ["psalter_pahlavi", "phlp"],
  ["samaritan", "samr"],
  ["sidetic", "sidt"],
  ["sogdian", "sogd"],
  ["syriac", "syrc"],
  ["thaana", "thaa"],
  ["yezidi", "yezi"],
]);

/** Legacy pairs are in visual order. PairPos matches the logical order of the run. */
function legacyFeature(
  primary: Ot.Font,
  pairs: KernPair[],
  marks: Set<Ot.Glyph>,
  rtl: boolean,
  Gpos: typeof Ot.Gpos,
) {
  const lookup = new Gpos.Pair();
  lookup.ignoreGlyphs = marks;
  const order = primary.glyphs.decideOrder();
  for (const { left, right, value } of pairs) {
    // In RTL the first glyph is on the right, so move its ink with its advance.
    const change = { ...Gpos.ZeroAdjustment, dWidth: value, dX: rtl ? value : 0 };
    lookup.adjustments.set(
      [order.at(rtl ? right : left)],
      [order.at(rtl ? left : right)],
      [change, Gpos.ZeroAdjustment],
    );
  }
  return { tag: "kern", lookups: [lookup] };
}

/** Shapers stop using the legacy kern table when GPOS supplies kerning. */
function addLegacyPairs(
  primary: Ot.Font,
  secondary: Ot.Font,
  pairs: KernPair[],
  ot: typeof Ot,
): void {
  if (pairs.length === 0) {
    return;
  }
  // A malformed kern becomes a warning. Leave the other layout tables intact in that case.
  const count = primary.glyphs.decideOrder().length;
  const invalid = pairs.find(({ left, right }) => left >= count || right >= count);
  if (invalid) {
    throw new MalformedFontError(
      `Malformed kern table: invalid glyph in pair ${invalid.left}, ${invalid.right}`,
    );
  }
  const gpos = primary.gpos ?? new ot.Gpos.Table();
  const fallback = fallbackScript(gpos) ?? { defaultLanguage: null, languages: new Map() };
  gpos.scripts.set("DFLT", fallback);
  const rtl = new Set(rtlTags.values());
  // Give RTL text an explicit script even when it would normally share DFLT with Latin.
  const points = Array.from(primary.cmap?.unicode.entries() ?? [], ([cp]) => cp);
  for (const script of new Set(scriptsOf(points))) {
    const tag = rtlTags.get(script);
    if (tag && !gpos.scripts.has(tag)) {
      gpos.scripts.set(tag, fallback);
    }
  }
  const marks = marksForKerning(primary, secondary, ot);
  const features = new Map<boolean, Ot.Gpos.Feature>();
  for (const [tag, script] of gpos.scripts) {
    const reverse = rtl.has(tag);
    const kern = features.get(reverse) ?? legacyFeature(primary, pairs, marks, reverse, ot.Gpos);
    features.set(reverse, kern);
    // Default and named languages can be shared across scripts of different directions.
    const add = (lang: Data.Maybe<Ot.Gpos.Language>) => ({
      requiredFeature: lang?.requiredFeature,
      features: [...(lang?.features ?? []), kern],
    });
    gpos.scripts.set(tag, {
      defaultLanguage: add(script.defaultLanguage),
      languages: new Map([...script.languages].map(([key, lang]) => [key, add(lang)])),
    });
  }
  for (const feature of features.values()) {
    gpos.features.push(feature);
    gpos.lookups.push(...feature.lookups);
  }
  primary.gpos = gpos;
}

export function prepareLayout(
  primary: Ot.Font,
  secondary: Ot.Font,
  kern: Buffer | undefined,
  ot: typeof Ot,
): KernLoss | MalformedFontError | undefined {
  // HarfBuzz can leave an empty GPOS in a subset. Even an empty table disables fallback positioning.
  if (!primary.gpos && secondary.gpos?.lookups.length === 0) {
    secondary.gpos = null;
  }
  let loss: KernLoss | MalformedFontError | undefined;
  if (kern && !hasKern(primary) && hasKern(secondary)) {
    try {
      const kerning = readKerning(kern);
      addLegacyPairs(primary, secondary, kernPairs(kerning), ot);
      loss = {
        isApple: kerning.isApple,
        skippedSubtables: kerning.skippedSubtables,
        unmatchedPairs: 0,
      };
    } catch (error) {
      if (!(error instanceof MalformedFontError)) {
        throw error;
      }
      loss = error;
    }
  }
  alignScripts(primary.gsub, secondary.gsub);
  alignScripts(primary.gpos, secondary.gpos);
  return loss;
}

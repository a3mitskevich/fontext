import type { Data, Ot } from "ot-builder";
import { type KernLoss, type KernPair, kernPairs, readKerning } from "./font/kern";
import { MalformedFontError } from "./font/reader";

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

/**
 * Shapers stop using the legacy kern table when GPOS supplies kerning. Make the primary's
 * horizontal pairs part of that feature, restricted to the primary glyphs.
 */
function addLegacyPairs(primary: Ot.Font, pairs: KernPair[], Gpos: typeof Ot.Gpos): void {
  if (pairs.length === 0) {
    return;
  }
  const order = primary.glyphs.decideOrder();
  const lookup = new Gpos.Pair();
  for (const { left, right, value } of pairs) {
    if (left >= order.length || right >= order.length) {
      throw new MalformedFontError(`Malformed kern table: invalid glyph in pair ${left}, ${right}`);
    }
    lookup.adjustments.set(
      [order.at(left)],
      [order.at(right)],
      [{ ...Gpos.ZeroAdjustment, dWidth: value }, Gpos.ZeroAdjustment],
    );
  }
  const feature = { tag: "kern", lookups: [lookup] };
  const gpos = primary.gpos ?? new Gpos.Table();
  gpos.lookups.push(lookup);
  gpos.features.push(feature);
  for (const script of gpos.scripts.values()) {
    script.defaultLanguage ??= { requiredFeature: null, features: [] };
    for (const language of [script.defaultLanguage, ...script.languages.values()]) {
      language.features.push(feature);
    }
  }
  if (!gpos.scripts.has("DFLT")) {
    gpos.scripts.set(
      "DFLT",
      fallbackScript(gpos) ?? {
        defaultLanguage: { requiredFeature: null, features: [feature] },
        languages: new Map(),
      },
    );
  }
  primary.gpos = gpos;
}

export function prepareLayout(
  primary: Ot.Font,
  secondary: Ot.Font,
  kern: Buffer | undefined,
  Gpos: typeof Ot.Gpos,
): KernLoss | MalformedFontError | undefined {
  // HarfBuzz can leave an empty GPOS in a subset. Even an empty table disables fallback positioning.
  if (!primary.gpos && secondary.gpos?.lookups.length === 0) {
    secondary.gpos = null;
  }
  let loss: KernLoss | MalformedFontError | undefined;
  if (kern && !hasKern(primary) && hasKern(secondary)) {
    try {
      const kerning = readKerning(kern);
      addLegacyPairs(primary, kernPairs(kerning), Gpos);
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

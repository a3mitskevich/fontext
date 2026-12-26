import type { Data, Ot } from "ot-builder";
import { type KernLoss, type KernPair, kernPairs, readKerning } from "./font/kern";
import { MalformedFontError } from "./font/reader";

type Layout<L> = Data.Maybe<Ot.GsubGpos.TableT<L>>;

// For Common text such as "123", HarfBuzz can reach latn when no default script exists.
function fallbackScript<L>({ scripts }: Ot.GsubGpos.TableT<L>) {
  return scripts.get("DFLT") ?? scripts.get("dflt") ?? scripts.get("latn");
}

/**
 * An explicit script in either font masks DFLT in the other. The same applies to a named
 * language and the script's default language. Resolve each side's fallbacks before combining
 * features, sharing lookups but never adding languages to the fallback script itself.
 */
function extendScripts<L>(table: Layout<L>, other: Layout<L>): void {
  if (!table || !other) {
    return;
  }
  const fallback = fallbackScript(table);
  for (const [tag, incoming] of other.scripts) {
    const script = table.scripts.get(tag) ?? fallback;
    if (script) {
      const languages = new Map(script.languages);
      for (const language of incoming.languages.keys()) {
        if (script.defaultLanguage && !languages.has(language)) {
          languages.set(language, script.defaultLanguage);
        }
      }
      table.scripts.set(tag, { defaultLanguage: script.defaultLanguage, languages });
    }
  }
}

function alignScripts<L>(first: Layout<L>, second: Layout<L>): void {
  extendScripts(first, second);
  extendScripts(second, first);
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

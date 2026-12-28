import type { Data, Ot } from "ot-builder";

type Layout<L> = Data.Maybe<Ot.GsubGpos.TableT<L>>;
type Language<L> = Data.Maybe<Ot.GsubGpos.LanguageT<L>>;
type Feature<L> = Ot.GsubGpos.FeatureT<L>;

/** The merger groups optional features by tag within a language, separately from required ones. */
function primaryFeatures<L>(primary: Ot.GsubGpos.TableT<L>, merged: Ot.GsubGpos.TableT<L>) {
  const sources = new Map<Feature<L>, Feature<L>[]>();
  function match(before: Language<L>, after: Language<L>) {
    if (!before || !after) {
      return;
    }
    if (before.requiredFeature && after.requiredFeature) {
      sources.set(after.requiredFeature, [before.requiredFeature]);
    }
    for (const feature of after.features) {
      if (!sources.has(feature)) {
        sources.set(
          feature,
          before.features.filter(({ tag }) => tag === feature.tag),
        );
      }
    }
  }
  for (const [tag, script] of primary.scripts) {
    const result = merged.scripts.get(tag);
    if (result) {
      match(script.defaultLanguage, result.defaultLanguage);
      for (const [language, system] of script.languages) {
        match(system, result.languages.get(language));
      }
    }
  }
  return sources;
}

/**
 * The merger rebuilds features without their parameters. Only primary parameters reference
 * the output's name table. The donor is static, so also keep the original variation conditions
 * and first-match order, attaching substitutions to the new features with donor lookups intact.
 */
export function preserveFeatures<L>(primary: Layout<L>, donor: Layout<L>) {
  if (!donor) {
    return;
  }
  // If only the donor has this table, the merger reuses its features verbatim.
  if (!primary) {
    for (const feature of donor.features) {
      feature.params = undefined;
    }
    return;
  }
  const variations = primary.featureVariations;
  if (!variations?.length && !primary.features.some((feature) => feature.params)) {
    return;
  }
  primary.featureVariations = null;
  const donorLookups = new Set(donor.lookups);
  return (merged: Layout<L>) => {
    if (!merged) {
      throw new Error("Missing layout table for merged features");
    }
    const sources = primaryFeatures(primary, merged);
    for (const [feature, originals] of sources) {
      feature.params = originals[0]?.params;
    }
    if (!variations?.length) {
      return;
    }
    merged.featureVariations = variations.map(({ conditions, substitutions }) => {
      const replacements = new Map<Feature<L>, Feature<L>>();
      for (const [feature, originals] of sources) {
        if (originals.some((source) => substitutions.has(source))) {
          const alternates = originals.map((source) => substitutions.get(source) ?? source);
          const lookups = alternates.flatMap((source) => source.lookups);
          const extra = feature.lookups.filter((lookup) => donorLookups.has(lookup));
          replacements.set(feature, {
            ...feature,
            params: alternates[0]?.params,
            lookups: [...new Set([...lookups, ...extra])],
          });
        }
      }
      return { conditions, substitutions: replacements };
    });
  };
}

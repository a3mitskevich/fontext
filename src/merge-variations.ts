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
 * The ot-builder merger partitions variation regions, losing single-coordinate conditions and
 * the first-match order. The donor is static, so keep the original conditions verbatim
 * and attach each substitution to the new features with their donor lookups intact.
 */
export function preserveVariations<L>(primary: Layout<L>, donor: Layout<L>) {
  const variations = primary?.featureVariations;
  if (!primary || !donor || !variations?.length) {
    return;
  }
  primary.featureVariations = null;
  const donorLookups = new Set(donor.lookups);
  return (merged: Layout<L>) => {
    if (!merged) {
      throw new Error("Missing layout table for feature variations");
    }
    const sources = primaryFeatures(primary, merged);
    merged.featureVariations = variations.map(({ conditions, substitutions }) => {
      const replacements = new Map<Feature<L>, Feature<L>>();
      for (const [feature, originals] of sources) {
        if (originals.some((source) => substitutions.has(source))) {
          const lookups = originals.flatMap(
            (source) => (substitutions.get(source) ?? source).lookups,
          );
          const extra = feature.lookups.filter((lookup) => donorLookups.has(lookup));
          replacements.set(feature, { ...feature, lookups: [...new Set([...lookups, ...extra])] });
        }
      }
      return { conditions, substitutions: replacements };
    });
  };
}

import type { Data, Ot } from "ot-builder";

type Layout<L> = Data.Maybe<Ot.GsubGpos.TableT<L>>;
type Language<L> = Data.Maybe<Ot.GsubGpos.LanguageT<L>>;
type Feature<L> = Ot.GsubGpos.FeatureT<L>;

/**
 * HarfBuzz can encode an unconditional rule or a no-op substitution as a null offset.
 * The ot-builder reader needs explicit tables. Keep both records in first-match order.
 * https://learn.microsoft.com/typography/opentype/spec/chapter2#featurevariations-table
 */
function expandRecords(data: Buffer, tag: string): Buffer {
  const start = data.readUInt32BE() === 0x00_01_00_01 ? data.readUInt32BE(10) : 0;
  if (!start) {
    return data;
  }
  const count = start + 8 <= data.length ? data.readUInt32BE(start + 4) : 0;
  if (start + 8 + count * 8 > data.length) {
    throw new Error(`Malformed ${tag} feature variation records`);
  }
  let copy: Buffer | undefined;
  for (let i = 0; i < count; i++) {
    const record = start + 8 + 8 * i;
    const condition = data.readUInt32BE(record);
    const substitution = data.readUInt32BE(record + 4);
    if (!condition || !substitution) {
      // Empty ConditionSet followed by FeatureTableSubstitution 1.0 with no records.
      copy ??= Buffer.concat([data, Buffer.from([0, 0, 0, 1, 0, 0, 0, 0])]);
      copy.writeUInt32BE(condition || data.length - start, record);
      copy.writeUInt32BE(substitution || data.length - start + 2, record + 4);
    }
  }
  return copy ?? data;
}

export function expandNullVariations(tables: Map<string, Buffer>): void {
  for (const tag of ["GSUB", "GPOS"]) {
    const data = tables.get(tag);
    if (data) {
      tables.set(tag, expandRecords(data, tag));
    }
  }
}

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
    // FeatureTableSubstitution records must follow the final FeatureList indices.
    // The writer stably sorts that list by tag but emits the Map in insertion order.
    const ordered = merged.features.toSorted((a, b) => {
      if (a.tag === b.tag) {
        return 0;
      }
      return a.tag < b.tag ? -1 : 1;
    });
    merged.featureVariations = variations.map(({ conditions, substitutions }) => {
      const replacements = new Map<Feature<L>, Feature<L>>();
      for (const feature of ordered) {
        const originals = sources.get(feature);
        if (originals?.some((source) => substitutions.has(source))) {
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

/** Source files live in assets/corpus alongside their licenses. */
export function corpusSources(asset) {
  const corpus = (file) => ({ file: `corpus/${file}`, bytes: asset(`corpus/${file}`) });
  return {
    plex: corpus("IBMPlexSans-Regular.ttf"),
    adobe: corpus("SourceSans3-Regular.otf"),
    sil: corpus("ScheherazadeNew-Regular.ttf"),
    noto: corpus("NotoSansDevanagari[wdth,wght].ttf"),
    mono: corpus("JetBrainsMono-Regular.ttf"),
  };
}

export function corpusCases(sample) {
  function corpus(id, title, source, characters, option = {}, expect = "match", text = characters) {
    return {
      id,
      title,
      source,
      engine: "subset",
      option: { characters, formats: ["ttf", "woff2"], ...option },
      samples: [sample(text, { expect, exactAdvance: true })],
    };
  }

  const NFD_CASES = ["И\u0306", "Е\u0308", "A\u0301"].flatMap((text) => {
    const nfc = text.normalize("NFC");
    const id = `plex-u${nfc.codePointAt(0).toString(16)}`;
    const title = `IBM Plex Sans: decomposed ${nfc}`;
    return [
      corpus(
        `${id}-characters`,
        `${title}, characters (diagnostic)`,
        "plex",
        text,
        {},
        "diagnostic",
      ),
      corpus(`${id}-ligatures`, `${title}, explicit ligature`, "plex", text, { ligatures: [text] }),
      corpus(`${id}-nfc`, `${title}, include NFC`, "plex", text + nfc, {}, "match", text),
    ];
  });

  const OPERATORS = "x != y => z";
  return [
    ...NFD_CASES,
    ...[
      ["plex", "IBM Plex Sans"],
      ["mono", "JetBrains Mono"],
      ["noto", "Noto Sans Devanagari"],
      ["sil", "Scheherazade New"],
    ].map(([source, family]) => corpus(`${source}-space`, `${family}: space only`, source, " ")),
    corpus("source-sans", "Source Sans 3: CFF ligature", "adobe", "office", {
      desubroutinize: true,
    }),
    corpus("scheherazade", "Scheherazade New: Arabic marks", "sil", "السَّلَامُ"),
    corpus("devanagari", "Noto Sans Devanagari: conjuncts", "noto", "कृषि क्षेत्र"),
    corpus("mono", "JetBrains Mono: contextual operators", "mono", OPERATORS),
    corpus(
      "mono-no-gsub",
      "JetBrains Mono: missing GSUB (control)",
      "mono",
      OPERATORS,
      { dropTables: ["GSUB"] },
      "mismatch",
    ),
  ];
}

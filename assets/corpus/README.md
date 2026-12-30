# Open fonts for regression tests

Five unmodified fonts and one Rubik subset total 1,714,684 bytes. Each font and its linked
notice is distributed under the [SIL Open Font License 1.1](https://openfontlicense.org/open-font-license-official-text/).
The notices retain the upstream copyrights, trademarks and reserved names.
The repository's MIT license covers the test code. The npm package excludes this directory.

| Font and version | Bytes | Copyright and notice | What the test exercises |
| --- | ---: | --- | --- |
| [Source Sans 3 Regular 3.052][adobe] | 334,924 | [Adobe](SourceSans3-OFL.txt) | CFF cubic outlines, the ff ligature in “office” and WOFF2 conversion |
| [IBM Plex Sans Regular 3.006][ibm] | 207,768 | [IBM Corp.](IBMPlexSans-OFL.txt) | AV kerning, Cyrillic composition, currencies and TrueType donor outlines |
| [Scheherazade New Regular 4.500][sil] | 331,504 | [SIL Global](ScheherazadeNew-OFL.txt) | Arabic right-to-left clusters, joining and vowel mark offsets |
| [Noto Sans Devanagari 2.007][noto] | 564,240 | [The Noto Project Authors](NotoSansDevanagari-OFL.txt) | Conjuncts and vowel placement after pinning weight and width |
| [JetBrains Mono Regular 2.304][mono] | 273,900 | [The JetBrains Mono Project Authors](JetBrainsMono-OFL.txt) | Contextual operator outlines at unchanged cell widths and priority over a donor |
| [Rubik Regular 1.002][rubik] (subset) | 2,348 | [Hubert & Fischer and Meir Sadan](Rubik-OFL.txt) | Latin and Hebrew pairs in both legacy `kern` and GPOS |

## Exact sources

[SHA256SUMS](SHA256SUMS) pins every font and local notice. For ZIP downloads,
use the following members verbatim. License files use LF with trailing whitespace removed.

| Download | Font path | License path |
| --- | --- | --- |
| [Adobe 3.052R][adobe] | `OTF/SourceSans3-Regular.otf` | [LICENSE.md][adobe-license] |
| [IBM @ibm/plex-sans@1.3.6 ZIP][ibm] | `ibm-plex-sans/fonts/complete/ttf/IBMPlexSans-Regular.ttf` | `ibm-plex-sans/fonts/complete/ttf/license.txt` |
| [SIL 4.500 ZIP][sil] | `ScheherazadeNew-4.500/ScheherazadeNew-Regular.ttf` | `ScheherazadeNew-4.500/OFL.txt` |
| [NotoSansDevanagari-v2.007 ZIP][noto] | `NotoSansDevanagari/unhinted/variable-ttf/NotoSansDevanagari[wdth,wght].ttf` | `OFL.txt` |
| [JetBrains v2.304][mono] | `fonts/ttf/JetBrainsMono-Regular.ttf` | [OFL.txt][mono-license] |
| [Rubik 1.002][rubik] | `1_initial_vfb_sources/ttf/Rubik-Regular.ttf` | [OFL.txt][rubik-license] |

The Adobe and IBM notices date from 2010–2022 and 2017 respectively.
The fonts also carry “© 2023 Adobe” and “Copyright 2018 IBM Corp. All rights reserved.”
in their name tables. Keep both sets of notices.

### Rebuild the Rubik subset

The [initial Rubik file][rubik] has both kerning tables. The later file under
`4_fonts/` lacks `kern`. Download the initial file in a temporary directory.
Check its SHA-256 before subsetting. Only this regeneration step uses fontTools.

```sh
echo 'c17737eba7fa3f4854f4cd50226e75a9e954b4fc460d805b22e5c31a04b0261d  Rubik-Regular.ttf' | sha256sum -c -
uvx --from fonttools==4.60.1 pyftsubset Rubik-Regular.ttf \
  --unicodes=0041,0056,0057,05D1,05DC --legacy-kern --no-hinting \
  --name-IDs='*' --no-harfbuzz-repacker --output-file=Rubik-Kerning.ttf
```

The subset keeps A, V, W, bet and lamed, the original name and license records,
and both tables' pair values. No pairs or character mappings were added.
Verify `Rubik-Kerning.ttf` against [SHA256SUMS](SHA256SUMS) before copying it here.

## Verification and updates

Run `sha256sum -c SHA256SUMS` here or run `npm test -- test/corpus.spec.ts`
at the repository root. The [tests](../../test/corpus.spec.ts) read local files only.
HarfBuzz compares outlines and positions across glyph renumbering. Each pair
shares an em size. The variable test uses a corner of the design space to avoid
rounding interpolated coordinates. The IBM test requests `И\u0306` explicitly
in `ligatures` so Unicode composition can select Й before shaping.

To update a sample, check the new release's license and embedded notices first.
Copy just the selected binary and its license, update the links, versions and
sizes above, then regenerate the manifest here with
`sha256sum *.otf *.ttf *.txt > SHA256SUMS`. Review the changes to the hashes.
Run `npm test`, `npm run build` and `npm run test:dist` from the root.
Check that disabling the relevant features still affects each source and
that removing GSUB still changes the operator outlines.

[adobe]: https://raw.githubusercontent.com/adobe-fonts/source-sans/ed1808970eb3c7301c9a523bee26473ba0bb62fa/OTF/SourceSans3-Regular.otf
[adobe-license]: https://raw.githubusercontent.com/adobe-fonts/source-sans/ed1808970eb3c7301c9a523bee26473ba0bb62fa/LICENSE.md
[ibm]: https://github.com/IBM/plex/releases/download/%40ibm/plex-sans%401.3.6/ibm-plex-sans.zip
[sil]: https://software.sil.org/downloads/r/scheherazade/ScheherazadeNew-4.500.zip
[noto]: https://github.com/notofonts/devanagari/releases/download/NotoSansDevanagari-v2.007/NotoSansDevanagari-v2.007.zip
[mono]: https://raw.githubusercontent.com/JetBrains/JetBrainsMono/cd5227bd1f61dff3bbd6c814ceaf7ffd95e947d9/fonts/ttf/JetBrainsMono-Regular.ttf
[mono-license]: https://raw.githubusercontent.com/JetBrains/JetBrainsMono/cd5227bd1f61dff3bbd6c814ceaf7ffd95e947d9/OFL.txt
[rubik]: https://raw.githubusercontent.com/meirsadan/rubik-hebrew/9369945729b55ca93b759e268c07f666b1657385/1_initial_vfb_sources/ttf/Rubik-Regular.ttf
[rubik-license]: https://raw.githubusercontent.com/meirsadan/rubik-hebrew/9369945729b55ca93b759e268c07f666b1657385/OFL.txt

# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/), and this project adheres to [Semantic Versioning](https://semver.org/).

## [2.3.0](https://github.com/a3mitskevich/fontext/compare/fontext-v2.2.0...fontext-v2.3.0) (2026-12-31)


### Features

* **cache:** reuse font operations on disk across Node processes ([45ab474](https://github.com/a3mitskevich/fontext/commit/45ab474362f3e222603729c41f04fb686ce68789))
* **subset:** add a geometry preset for static outlines ([9ea286d](https://github.com/a3mitskevich/fontext/commit/9ea286df5ec94dd1948ac112db3d805165658030))
* **subset:** limit donor characters and report input coverage ([4b43340](https://github.com/a3mitskevich/fontext/commit/4b4334073cfa31ee6abbe226a8826e1a91ace328))


### Bug Fixes

* **bench:** resolve installed package versions on Node 22.13 ([54fdb09](https://github.com/a3mitskevich/fontext/commit/54fdb09ab2ea4c9d65c5beb44a2f6c803d94be9d))
* **cache:** normalize string keys and release async request contexts ([1b1a3d3](https://github.com/a3mitskevich/fontext/commit/1b1a3d3911700d50666ca49a741eda70f6c938ab))
* **font:** avoid retaining HarfBuzz table blobs in WASM ([d6464f9](https://github.com/a3mitskevich/fontext/commit/d6464f924bb2887738c40fc9c7407ae2594ae6bb))
* **font:** limit HarfBuzz memory growth during repeated reads ([67e6ca3](https://github.com/a3mitskevich/fontext/commit/67e6ca3e361a4b50199442c7eaba98d9486fef6f))
* **font:** reject unsupported WOFF flavors before opening the font ([9748b2f](https://github.com/a3mitskevich/fontext/commit/9748b2fb1eed8239f95598c471400a96fb9f599e))
* **font:** release request contexts after lazy HarfBuzz loading ([bf91480](https://github.com/a3mitskevich/fontext/commit/bf91480240806c499c4feb39673e29ff2853aa46))
* **scan:** keep cache writes out of source selection and Vite HMR ([c28df68](https://github.com/a3mitskevich/fontext/commit/c28df685d361cbb05a00984007150dbb06fb4a9b))
* **subset:** bound Hebrew fallback kerning to the primary font ([4690e28](https://github.com/a3mitskevich/fontext/commit/4690e282a2b3de87d2569194bb929553896489fb))
* **subset:** check requested ligatures when dropping GDEF ([5aec550](https://github.com/a3mitskevich/fontext/commit/5aec5508c8c61bacc75f65fd90bab0dedc95bb55))
* **subset:** clarify geometry options and diagnose dropped GDEF ([9a5b1cd](https://github.com/a3mitskevich/fontext/commit/9a5b1cda0aee61a07e77512b45ddccfd5f1de44e))
* **subset:** detect ligature loss when shaping hides a selector ([bcbc9f7](https://github.com/a3mitskevich/fontext/commit/bcbc9f7e9ebe018bef5f62f69accce85145b68cd))
* **subset:** detect unencoded intermediate glyphs left by partial layout ([99efe53](https://github.com/a3mitskevich/fontext/commit/99efe53c03d3adf00c6698a8cf6325bb226005fc))
* **subset:** distinguish lookalike glyphs after layout filtering ([8107c8c](https://github.com/a3mitskevich/fontext/commit/8107c8c4e34432c9b94c56f2d63a79e1c336636c))
* **subset:** keep common glyphs reached through ligature layout ([7ce514e](https://github.com/a3mitskevich/fontext/commit/7ce514e2b8f945486effad210dd37de5371f4069))
* **subset:** keep Hebrew fallback pairs when GPOS lacks a Hebrew script ([3cdbcd9](https://github.com/a3mitskevich/fontext/commit/3cdbcd96fc4c7842b0044d43b5f5e466348e2e82))
* **subset:** keep partial compositions with excluded marks ([928cb4b](https://github.com/a3mitskevich/fontext/commit/928cb4bfdba863f42d1ecb1ee8816704a8f0c00e))
* **subset:** omit script chunks with no mapped ligature letters ([5348a27](https://github.com/a3mitskevich/fontext/commit/5348a27bcf99cff0b5ae70782d0086fa12584c59))
* **subset:** preserve alternate ligatures under donor restrictions ([3e699a8](https://github.com/a3mitskevich/fontext/commit/3e699a802031bb8c53c708327f6df2f526b0fbf6))
* **subset:** retain partial compositions across missing marks ([ea2c035](https://github.com/a3mitskevich/fontext/commit/ea2c035fb7ebf0c5a53d10bc48009930011a13c0))
* **subset:** track selector consumption across transforms and script splits ([baca233](https://github.com/a3mitskevich/fontext/commit/baca233ee00d35cf8a638afd664dec13f8882e93))
* **subset:** verify filtered ligatures with original glyph IDs ([89586b7](https://github.com/a3mitskevich/fontext/commit/89586b785786bace91a34d7131d4031cc5ad802f))
* **woff2:** preserve empty outlines and validate the table directory ([1c7bfcc](https://github.com/a3mitskevich/fontext/commit/1c7bfcc39b102fb9286ba92e2eaf04a0704c4938))
* **woff2:** release completed codec results and load WebAssembly on demand ([de0b259](https://github.com/a3mitskevich/fontext/commit/de0b259f941a09efff4feebb7b1b340903f3567c))


### Performance Improvements

* **font:** build the reverse cmap on first glyph lookup ([aa7aa6c](https://github.com/a3mitskevich/fontext/commit/aa7aa6c76f042a2d624492057339dc74c19b8fe5))
* **font:** release code points from detached reverse lookups ([78492be](https://github.com/a3mitskevich/fontext/commit/78492bef8a1080afdeab47b569f46dfd0a0860c0))
* isolate font preparation and defer the TrueType merge implementation ([2fc7981](https://github.com/a3mitskevich/fontext/commit/2fc79818e057102fb1f73f06c038fea35af98f35))
* **subset:** check transformed glyphs before encoding each result ([d654234](https://github.com/a3mitskevich/fontext/commit/d654234a72bff0beabe7c6da900dde8ad162b716))
* **subset:** reuse opened fonts and classify each donor gap once ([6609e5f](https://github.com/a3mitskevich/fontext/commit/6609e5f6aadda84841bd3a68158597df3d9823bb))
* **subset:** reuse the checked merge for splits and warnings ([4ce7764](https://github.com/a3mitskevich/fontext/commit/4ce77641bce2b77a751986e57c244dd8b245d15c))

## [2.2.0](https://github.com/a3mitskevich/fontext/compare/fontext-v2.1.0...fontext-v2.2.0) (2026-12-28)


### Features

* merge TrueType fonts and fill subset gaps from a donor ([1f9fdd1](https://github.com/a3mitskevich/fontext/commit/1f9fdd1e03695b536e620b7cb1d782ab90b2820e))


### Bug Fixes

* handle null feature variation offsets and short OS/2 tables in font merges ([29897e6](https://github.com/a3mitskevich/fontext/commit/29897e68f7d0172b8c3f95e68cb88b8b3c1d61f2))
* handle truncated optional tables before merging and pinning font axes ([3f04a8b](https://github.com/a3mitskevich/fontext/commit/3f04a8b28e43f9bd9cc2731856f18414bd09b7cd))
* preserve composite origins and validate rounded TrueType bounds ([f9033ed](https://github.com/a3mitskevich/fontext/commit/f9033ed995ca0909ef1c3ed536929e87f6b1d208))
* preserve donor vertical metrics and ligature mark anchors ([2f2b1cd](https://github.com/a3mitskevich/fontext/commit/2f2b1cde79d278865a01e4125f7f927d66a3af32))
* preserve glyph classes and default Unicode variants across font merges ([de6c68d](https://github.com/a3mitskevich/fontext/commit/de6c68dc576697dbc593405d62af6603893802a9))
* preserve GSUB glyph classes and directional kerning in TrueType merges ([c19656d](https://github.com/a3mitskevich/fontext/commit/c19656d25d265bc3422189b37b7b76044280ae6e))
* preserve implicit glyph names and avoid repeated suffix searches when merging ([616781d](https://github.com/a3mitskevich/fontext/commit/616781dc207c14a9be8e27277e1263aac9dc94ec))
* preserve large Unicode maps, overlapping pairs and variable metadata in TTF merges ([d77d63d](https://github.com/a3mitskevich/fontext/commit/d77d63de3fbf769c1c15d6ad74058517dad5da58))
* preserve layout and glyph mappings when merging TrueType fonts ([711c8d7](https://github.com/a3mitskevich/fontext/commit/711c8d724340ba8da2ef8bf094a39c4877c0e88b))
* preserve ligatures, glyph names and metrics in TrueType merges ([2550ea2](https://github.com/a3mitskevich/fontext/commit/2550ea2228af32e8719c658a08f37128d0d28f18))
* preserve many-to-one Unicode ranges and normalize cmap before subsetting ([7dbdd90](https://github.com/a3mitskevich/fontext/commit/7dbdd90e54587ced08e063823c88d266c6a21e41))
* preserve mark filters, glyph origins and required tables in TTF merges ([0329d23](https://github.com/a3mitskevich/fontext/commit/0329d231000592180b3ae52cfbf12f2acfea3775))
* preserve primary font names, feature labels and mark positioning in TTF merges ([7a4f455](https://github.com/a3mitskevich/fontext/commit/7a4f4553dd2d3cb97dd57e55980e67bebbe4e515))
* preserve signed and variable ligature carets and vertical GPOS deltas ([673a45f](https://github.com/a3mitskevich/fontext/commit/673a45f40288a686388e6722bee5c824664b7147))
* preserve TrueType shaping and reject unrepresentable glyphs and names ([3edf584](https://github.com/a3mitskevich/fontext/commit/3edf58428d8df8a4b8841abd6a22bcb6a4dee987))
* preserve Unicode composition for requested ligatures with a subset donor ([c20e203](https://github.com/a3mitskevich/fontext/commit/c20e203770f696147441d2fac3f6f9ecd8d0b95d))
* preserve Unicode coverage and GSUB exceptions in TrueType merges ([90cd7b1](https://github.com/a3mitskevich/fontext/commit/90cd7b14c2b16bb0d5713acba5f3531a23a4f492))
* **subset:** preserve legacy cmap encoding records when selecting donor glyphs ([3650d09](https://github.com/a3mitskevich/fontext/commit/3650d0932a67005ddba2996218d243adf19b978f))
* **subset:** preserve ligatures formed from normalized input when adding a donor ([c843ca0](https://github.com/a3mitskevich/fontext/commit/c843ca00b44c0ed96effb6ab35e46dd9c6e705cb))
* **subset:** retain intermediate glyphs for multi-step Unicode composition ([e974f06](https://github.com/a3mitskevich/fontext/commit/e974f062d3429a24331def62637616f58edd649c))
* tolerate unreadable optional tables and keep merge types portable ([96b9acd](https://github.com/a3mitskevich/fontext/commit/96b9acd20e2d712c8fb89d8ad80761eda51b73b4))
* validate donor variation sequences and merged font metrics and order feature substitutions ([0100049](https://github.com/a3mitskevich/fontext/commit/0100049d766655b2e56a7a94b85ff85b48a1eaf0))
* validate scaled layout coordinates and respect ignored donor selectors ([02ebf71](https://github.com/a3mitskevich/fontext/commit/02ebf7159c653acb37640f327e4ef067b3b0c007))

## [2.1.0](https://github.com/a3mitskevich/fontext/compare/fontext-v2.0.0...fontext-v2.1.0) (2026-12-20)


### Features

* cli flag to split fonts by script ([0d92ac6](https://github.com/a3mitskevich/fontext/commit/0d92ac695be608298709bfe0225e37470abb7fde))
* cli flags for axes, names and tables ([bf8bcb6](https://github.com/a3mitskevich/fontext/commit/bf8bcb6cc6a2c6677407e4357a785aaf78de5502))
* CLI flags for optimization options and `--preset` ([1c98383](https://github.com/a3mitskevich/fontext/commit/1c983839834bebc1fe87613c9615d08ea4805337))
* **cli:** support source globs, icon metrics and generated files ([81bc687](https://github.com/a3mitskevich/fontext/commit/81bc6870ca421864bc6dafca7e9e5e1fdbe93d17))
* **convert:** retain glyph IDs for indexed source tables ([e249b90](https://github.com/a3mitskevich/fontext/commit/e249b905c5ab29c26fe909650cb59d1ed9c54f09))
* desubroutinize option for CFF fonts ([f92bd86](https://github.com/a3mitskevich/fontext/commit/f92bd86245f0249220c90d07df31eaad1a149503))
* drop gasp without hinting and keep glyph names on request ([3177c08](https://github.com/a3mitskevich/fontext/commit/3177c0852b6bf5b22c09a8480452668af0142467))
* drop STAT from a font with every axis pinned ([391a815](https://github.com/a3mitskevich/fontext/commit/391a8152c14f27019ab883609be3505780a9484b))
* find code points a font does not map ([06ab575](https://github.com/a3mitskevich/fontext/commit/06ab5756419a9ef24c6a5ece13c26062d12f68ca))
* **icon:** preserve source advances and line metrics on request ([2d4233a](https://github.com/a3mitskevich/fontext/commit/2d4233a17d5fe3e41b6be0226306da644290229b))
* keep tables that do not refer to glyph ids ([16021fc](https://github.com/a3mitskevich/fontext/commit/16021fcb60a89bca99a5b3a89f662bf76098d832))
* keep the outline of .notdef on request ([5f468c0](https://github.com/a3mitskevich/fontext/commit/5f468c066be0ee124aa2c767b23d1d8a6cce9f22))
* leave control characters out of the missing characters on request ([84d0edb](https://github.com/a3mitskevich/fontext/commit/84d0edbd8cec2c40bc245331eba22f65b688f7c0))
* name languages to keep ([668286b](https://github.com/a3mitskevich/fontext/commit/668286b19e5f6c5b14861fcd72130ad459606d73))
* optimization options for hinting, layout features, names and tables ([a718dd8](https://github.com/a3mitskevich/fontext/commit/a718dd89032d8ccaa3094cf125e2471f5a2ae41f))
* pin and narrow variation axes ([23af4cf](https://github.com/a3mitskevich/fontext/commit/23af4cf4a81d046dfde3fd47fd178240c0808160))
* pin axes at their defaults ([4a6d95c](https://github.com/a3mitskevich/fontext/commit/4a6d95cef369aa82dead4ffdcfe64531f014ead0))
* add `web-font` and `outline-render` presets for font optimization ([e99692f](https://github.com/a3mitskevich/fontext/commit/e99692f4c6b3a0ccf8038673ca3fedea22ab2b61))
* read and write the name table ([531134c](https://github.com/a3mitskevich/fontext/commit/531134c0c312b24f7e23fd047d49e6b25c78f404))
* rename the output font ([805a397](https://github.com/a3mitskevich/fontext/commit/805a397429ff5a1664bcc95179036fcea95ed5a6))
* report the pinned and variable axes ([f37a0d4](https://github.com/a3mitskevich/fontext/commit/f37a0d46bd1b8c04a8fadcf90502367d3cde3cb6))
* scan icon usage and generate styles, types and SVG assets ([6ad88b5](https://github.com/a3mitskevich/fontext/commit/6ad88b5282d58a27968c9a37f1933ab3680459e7))
* split subset and convert output by script ([7af08c1](https://github.com/a3mitskevich/fontext/commit/7af08c15f9ce3321cd8d68100ee5f4b856ebc04c))
* table sizes in the report ([9c2d26d](https://github.com/a3mitskevich/fontext/commit/9c2d26dc29821f4a2f5d9a8779009d8794b85c9a))
* allow explicit optimization options to override preset defaults ([bf4de44](https://github.com/a3mitskevich/fontext/commit/bf4de44ac5f1a1d437430c1bec1221bfd1b49548))
* transform hook for the final TrueType font ([a120c29](https://github.com/a3mitskevich/fontext/commit/a120c293470d33133ee211e421ea79447ef3621b))
* **vite:** build icon fonts and update virtual CSS on edits ([0e0fd1b](https://github.com/a3mitskevich/fontext/commit/0e0fd1ba17afb8ae68a79b43672fcb85af189f32))
* warn about characters the font does not map ([d2dc783](https://github.com/a3mitskevich/fontext/commit/d2dc7832b42dce744e34cbf9ad525db67e60dc05))


### Bug Fixes

* **extract:** reject obsolete options and broken ligatures ([9054880](https://github.com/a3mitskevich/fontext/commit/905488061175966de7dd20d5af95a34e6982164b))
* keep only the requested ligatures in the subset engine ([cb5e3b6](https://github.com/a3mitskevich/fontext/commit/cb5e3b6abcff26719c5e845ac24c018ed36cac3a))
* reject dropping tables every font needs ([bd354c1](https://github.com/a3mitskevich/fontext/commit/bd354c1a3f2e17ce5c69237a85cc2b365fbbbba0))
* reject invalid input and options instead of throwing ([984464e](https://github.com/a3mitskevich/fontext/commit/984464ea0ae81fc4a3a5d2951f901b3a94dfc7e8))
* reject subset ligatures the kept layout features no longer form ([9c85193](https://github.com/a3mitskevich/fontext/commit/9c85193be450a3977ae92fb4c7fc5a9b57b35eb0))
* **rename:** synchronize internal CFF names with OpenType names ([cb12dd0](https://github.com/a3mitskevich/fontext/commit/cb12dd03a336ffc0c0cff335541524102efb2249))


### Performance Improvements

* build icon fonts at the source units per em ([c378aee](https://github.com/a3mitskevich/fontext/commit/c378aeee56218d38fcefb193d65ad6caf921038d))
* repack icon engine fonts through harfbuzz ([2eca7ef](https://github.com/a3mitskevich/fontext/commit/2eca7ef38c3163c96828118a5f405bb0dc91b921))

## [2.0.0](https://github.com/a3mitskevich/fontext/compare/fontext-v1.11.0...fontext-v2.0.0) (2026-09-28)


### ⚠ BREAKING CHANGES

* the withWhitespace option, the -w/--with-whitespace CLI flag and the withWhitespace config field are removed; extract() and the CLI config throw when they get it instead of ignoring it, and findMetaByLigatures() of fontext/browser takes no third argument. The icon engine never adds a space glyph; with the subset engine add a space to characters.
* the icon engine now rejects a ligature that doesn't shape into one glyph other than .notdef with 'Font does not contain a ligature for "<text>"', the same error raws give, and a selection that matches no glyph with "No glyphs match the selection: the font maps none of unicodeRanges <ranges>". The fontext/browser helpers findMetaByLigatures() and findMetaByCodePoints() still return what they find.
* the svg output of the icon and convert engines is written without the XML declaration and DOCTYPE and with one element per line, so its bytes and content hashes change; its glyphs, mappings, advances and outlines are the same. The internal createGlyphStream(), convertToSvgFont() and GlyphStream type are removed; no entry point exported them.
* SVG paths of glyphs whose contours start at an off-curve point change, so icon fonts built from such glyphs get new bytes and content hashes. fontext/browser is async now: createFont() and findLigaturesByRaws() return promises, and createFont() returns fontext's own Font interface instead of a fontkit Font. The browser entry rejects WOFF2 input; the Node entry still reads it. Malformed fonts fail with "Malformed <table>" errors, unknown data with "Unsupported font format".
* fontext is ESM only and requires Node.js >=22.13; Node.js 20 is no longer supported. CommonJS code can still load it with require("fontext").

### Features

* accept Uint8Array and ArrayBuffer font input in extract() ([69a112a](https://github.com/a3mitskevich/fontext/commit/69a112a1b8654da5691e28e0c519c6fb37517144))
* warn about legacy kern kerning the subset can't keep ([c6acbe9](https://github.com/a3mitskevich/fontext/commit/c6acbe90ac55c89c7262f70d3ecfdcb19915d5e6))


### Bug Fixes

* announce --watch only once the watcher is attached ([5bdedb9](https://github.com/a3mitskevich/fontext/commit/5bdedb98fe76e8adca098b3f862b65c3e9d04d26))
* avoid call stack overflow on large code point sets ([9d84e17](https://github.com/a3mitskevich/fontext/commit/9d84e1700c270abf2b126d1c911657701308e766))
* correct exports map so ESM consumers get ESM types ([956396e](https://github.com/a3mitskevich/fontext/commit/956396e5679b2d2f198bf6be9e27365a70b20a29))
* **deps:** update dependencies and patch @xmldom/xmldom advisories ([1ea491c](https://github.com/a3mitskevich/fontext/commit/1ea491c6d788c9bfb17e27c26fc10ae5d5f8c3ea))
* keep the legacy kern pairs of the kept glyphs in subset output ([ab1ec51](https://github.com/a3mitskevich/fontext/commit/ab1ec5142b1540694aa512f34cd5c61f3b01f51b))
* keep watching the input after it is replaced ([8a5bc6a](https://github.com/a3mitskevich/fontext/commit/8a5bc6a7717873fda586bcb300a2420aef78861b))
* keep WOFF2 output and input intact across concurrent calls ([9c09273](https://github.com/a3mitskevich/fontext/commit/9c09273bacd18b29e51159cfce94fa1cfe3a12e6))
* make icon engine output deterministic ([f705add](https://github.com/a3mitskevich/fontext/commit/f705addec88f0203a05f3ae0637330a81a761dc2))
* print the report bar when an output is larger than the input ([63b9d64](https://github.com/a3mitskevich/fontext/commit/63b9d649e829e649a55b219500710404f687e8c9))
* reject font input that is not binary data ([ac18407](https://github.com/a3mitskevich/fontext/commit/ac18407b9204f2f8afcdea11d0524ef72532f076))
* reject fonts whose glyph tables run past the end of the data ([07d026c](https://github.com/a3mitskevich/fontext/commit/07d026ca06ec63c9e5ec5441b7e9b21dc9ebe460))
* reject icon ligatures and selections the font cannot form ([07867cc](https://github.com/a3mitskevich/fontext/commit/07867ccc7ae33d5a892118a52ef99489c4a2730f))
* resolve ligatures from every GSUB lookup and subtable ([178adb7](https://github.com/a3mitskevich/fontext/commit/178adb797e32e5ec861194563cf4fb659b77b1b0))
* resolve only ligatures that the default features form ([ac25640](https://github.com/a3mitskevich/fontext/commit/ac256406b2ee6826c187394bc8b8c991acba82d8))
* subset fonts whose other table records point past the end ([dea0fd8](https://github.com/a3mitskevich/fontext/commit/dea0fd8d5263b18bbb923c405cba3fed00e0d451))
* write the OTTO flavor into WOFF output of CFF fonts ([efc829c](https://github.com/a3mitskevich/fontext/commit/efc829cfd581243b5e936fa96889e8ce5b57e9ee))


### Performance Improvements

* encode WOFF2 with wawoff2 (WebAssembly) instead of the native ttf2woff2 addon, about 3 times faster and slightly smaller ([02356fc](https://github.com/a3mitskevich/fontext/commit/02356fc2ce0bb22fc714b75790c3c60825a997ea))


### Code Refactoring

* build the SVG font without svgicons2svgfont ([b254ef0](https://github.com/a3mitskevich/fontext/commit/b254ef0a8b6cd7c2c21503a07ee8d92dc31bd7ae))
* read fonts with harfbuzzjs instead of fontkit ([8a8953d](https://github.com/a3mitskevich/fontext/commit/8a8953da03820d709d741099f3852a6122fd8f12))
* remove the withWhitespace option ([a43d067](https://github.com/a3mitskevich/fontext/commit/a43d067e43fc8b84e301103c258f98c20791d3ca), [49363da](https://github.com/a3mitskevich/fontext/commit/49363da8e4fc185665ca8eb32dea6cd731a26c30))


### Build System

* ship ESM only and require Node.js &gt;=22.13 ([242282b](https://github.com/a3mitskevich/fontext/commit/242282bfd95edc1c7faa39b04e3d5eb2def82574))

## [1.11.0](https://github.com/a3mitskevich/fontext/compare/fontext-v1.10.0...fontext-v1.11.0) (2026-03-23)


### Features

* add convert engine for format conversion without minification ([45c3684](https://github.com/a3mitskevich/fontext/commit/45c3684d82e156960b7970c734724cbbc8a3aae9))
* add safariFix option for cross-platform font compatibility ([f654690](https://github.com/a3mitskevich/fontext/commit/f654690b82b8add8ea0d3be1873d67ba0bca8faf))
* add silent mode for CLI and API ([cbccfe1](https://github.com/a3mitskevich/fontext/commit/cbccfe165bf6a374e281e55e947f6aa8ceb7f12e))
* **cli:** add --dry-run flag to preview output without writing files ([cb08706](https://github.com/a3mitskevich/fontext/commit/cb08706446d6e5f049769bad3fe76644f2a496ad))
* **cli:** add --init wizard and regroup help by engine compatibility ([e9a3489](https://github.com/a3mitskevich/fontext/commit/e9a3489c89e18d58c61015f10dc0a7ebbfbf0daf))


### Bug Fixes

* improve robustness and update ROADMAP (Phase 12) ([78151c8](https://github.com/a3mitskevich/fontext/commit/78151c8bd7604118a3e7663325028b8a9cf61d71))

## [1.10.0](https://github.com/a3mitskevich/fontext/compare/fontext-v1.9.1...fontext-v1.10.0) (2026-03-22)


### Features

* **ci:** add commit message and pre-commit lint/format hooks ([b528167](https://github.com/a3mitskevich/fontext/commit/b528167124f243017f927addbe078f9d91185099))

## [1.9.1](https://github.com/a3mitskevich/fontext/compare/fontext-v1.9.0...fontext-v1.9.1) (2026-03-22)


### Bug Fixes

* update repository and homepage URLs to fontext ([d41e106](https://github.com/a3mitskevich/fontext/commit/d41e106cabe325864d0a8e1a009bc2d2b7faa05f))

## [1.9.0](https://github.com/a3mitskevich/fontext/compare/fontext-v1.8.0...fontext-v1.9.0) (2026-03-22)


### Features

* add browser-compatible entry point ([91693c6](https://github.com/a3mitskevich/fontext/commit/91693c655fb80d91327984f6989dc3e8d588f409))
* add dual engine architecture with subset support ([aca7927](https://github.com/a3mitskevich/fontext/commit/aca7927172c9b4ce6c90aed77a149a8bb6777ad5))

## [1.8.0](https://github.com/a3mitskevich/fontext/compare/fontext-v1.7.0...fontext-v1.8.0) (2026-03-22)


### Features

* add --json flag for machine-readable CLI output ([6cd6aba](https://github.com/a3mitskevich/fontext/commit/6cd6abacee22fb7b40c6c98921162b5baeba5b4b))
* add --watch mode for auto re-extraction ([54e81e3](https://github.com/a3mitskevich/fontext/commit/54e81e3139db47ea9ccca9cbc279a278f986e3a7))
* add .fontextrc.json config file support ([162aa7f](https://github.com/a3mitskevich/fontext/commit/162aa7ff77bccffe576a2b06a9e87740e5307e31))
* add animated spinner during extraction ([50d01f0](https://github.com/a3mitskevich/fontext/commit/50d01f0f6d28a89b7dbbad340eb5c577b7266a72))
* add batch mode for processing multiple fonts ([91f5431](https://github.com/a3mitskevich/fontext/commit/91f5431657497941c0f45c90481de350aac21a15))
* add CLI interface ([bfddbca](https://github.com/a3mitskevich/fontext/commit/bfddbcae773e0b8d118b1729ac9408a90eb7fb72))
* add extracting by raws ([f1e6c92](https://github.com/a3mitskevich/fontext/commit/f1e6c92603feee55749b6d222c0cd4fa7d459c7e))
* add meta info to result ([1db9a25](https://github.com/a3mitskevich/fontext/commit/1db9a255561c3a3035d81dc77c767870cd202da5))
* add optimization report with size savings ([69a42b5](https://github.com/a3mitskevich/fontext/commit/69a42b5e35a769bf2d2e617b23e589347cf68eee))
* add unicode range extraction ([9f5a236](https://github.com/a3mitskevich/fontext/commit/9f5a2366c8cf7550d3c2b0379d023eb63b541183))
* colorful CLI output with progress bars ([69e7b6f](https://github.com/a3mitskevich/fontext/commit/69e7b6fd75e52e8ef9e44fd537af0dfd7d2cd0bb))


### Bug Fixes

* add error handling to SVG font stream conversion ([7598523](https://github.com/a3mitskevich/fontext/commit/75985232109b0fb8ddc5dba4850d45224fc7f32f))
* add input validation for extract options ([44328ab](https://github.com/a3mitskevich/fontext/commit/44328ab24f91d2e0b1dd5bdb18143febf4c83a48))
* add proper Ligature type and remove any from GSUB parsing ([744be7d](https://github.com/a3mitskevich/fontext/commit/744be7d4a430e5a23a2b8212687f38a4393bd11c))
* clean up fontkit type augmentation ([5099b90](https://github.com/a3mitskevich/fontext/commit/5099b90cdb6ef0c68eed4d128cfb963958f29eac))
* exports ([972930d](https://github.com/a3mitskevich/fontext/commit/972930d3c815ca5c1d646d17314bcd9b9349a276))
* index exports ([27fba87](https://github.com/a3mitskevich/fontext/commit/27fba87c91641fa01ab8ba7e9ab19f5d3b3d3f4f))
* move @tsconfig/node20 to devDependencies and fix supported formats docs ([75cb1cd](https://github.com/a3mitskevich/fontext/commit/75cb1cd9d76f20799683a989ae11e195f171e5a7))
* remove unsafe _metrics access on fontkit Glyph ([1b8f9e0](https://github.com/a3mitskevich/fontext/commit/1b8f9e044b6fab732ac25dab6dfc9edb030bb7d0))
* replace console.error with thrown errors ([9b908f1](https://github.com/a3mitskevich/fontext/commit/9b908f14612b61239bdab741f60c3e5ac0cc3389))
* use absolute paths and align CLI output columns ([3211923](https://github.com/a3mitskevich/fontext/commit/32119233f2b8db76a0b4b8179b9aa634b9aece49))


### Performance Improvements

* cache SVG template compilation ([7cb9d4f](https://github.com/a3mitskevich/fontext/commit/7cb9d4f6f070c7c7d5310e0997b173b792869191))
* optimize stream buffering in convertToSvgFont ([fe39d6c](https://github.com/a3mitskevich/fontext/commit/fe39d6c2a46dacb526d580ac1c76bafa9eed6ab3))
* parallelize format conversion with Promise.all ([aa1198d](https://github.com/a3mitskevich/fontext/commit/aa1198ddaae4dbdee34cc333bd3c14e64d2e528d))

## [1.7.0](https://github.com/a3mitskevich/fontext/compare/fontext-v1.6.0...fontext-v1.7.0) (2026-03-22)


### Features

* add --json flag for machine-readable CLI output ([decbf47](https://github.com/a3mitskevich/fontext/commit/decbf478408b792e505729af4c4e8cfe314dad9f))
* add --watch mode for auto re-extraction ([ce86dde](https://github.com/a3mitskevich/fontext/commit/ce86ddedd2d2b51a54fb3be87d2a06033658665d))
* add .fontextrc.json config file support ([85b821f](https://github.com/a3mitskevich/fontext/commit/85b821f8a2e0f0fc26891ae0c1effd9388861e6f))
* add animated spinner during extraction ([c2e3408](https://github.com/a3mitskevich/fontext/commit/c2e340827d950ba441bb351fd22eb6900b83a3df))
* add batch mode for processing multiple fonts ([96747f3](https://github.com/a3mitskevich/fontext/commit/96747f30c8cb501a73dd2db1d9f1fdf5731bf9a4))
* add unicode range extraction ([13592da](https://github.com/a3mitskevich/fontext/commit/13592da43f482665751318abd37dd65911406416))


### Bug Fixes

* move @tsconfig/node20 to devDependencies and fix supported formats docs ([681af35](https://github.com/a3mitskevich/fontext/commit/681af357180116b9399eb828581e05aa86f4745b))


### Performance Improvements

* optimize stream buffering in convertToSvgFont ([d1964af](https://github.com/a3mitskevich/fontext/commit/d1964af2dc10c9c6b63bb31ac4dec2a4de4bb862))
* parallelize format conversion with Promise.all ([43bcea5](https://github.com/a3mitskevich/fontext/commit/43bcea5401f9ae02d930487af817e41f5bf6bfa9))

## [1.6.0](https://github.com/a3mitskevich/fontext/compare/fontext-v1.5.0...fontext-v1.6.0) (2026-03-22)


### Features

* add optimization report with size savings ([64faba1](https://github.com/a3mitskevich/fontext/commit/64faba1f3c2bf12855d62448ce6ff98262318218))
* colorful CLI output with progress bars ([2f07dd0](https://github.com/a3mitskevich/fontext/commit/2f07dd090c0be869b8f41ce3708b4cf66c108671))


### Bug Fixes

* use absolute paths and align CLI output columns ([ad88acd](https://github.com/a3mitskevich/fontext/commit/ad88acd7e77aaa4a000f944d80c9ce42dd0b98f8))

## [1.5.0](https://github.com/a3mitskevich/fontext/compare/fontext-v1.4.0...fontext-v1.5.0) (2026-03-22)


### Features

* add CLI interface ([43923cd](https://github.com/a3mitskevich/fontext/commit/43923cd4810e2d399078f3ab65bc70f997542ef5))

## [1.4.0](https://github.com/a3mitskevich/fontext/compare/07e2ffb141dda9b9282ef62cd7b9631f6daaaf62...fontext-v1.4.0) (2026-03-22)


### Features

* add extracting by raws ([f1e6c92](https://github.com/a3mitskevich/fontext/commit/f1e6c92603feee55749b6d222c0cd4fa7d459c7e))
* add meta info to result ([1db9a25](https://github.com/a3mitskevich/fontext/commit/1db9a255561c3a3035d81dc77c767870cd202da5))


### Bug Fixes

* add error handling to SVG font stream conversion ([7598523](https://github.com/a3mitskevich/fontext/commit/75985232109b0fb8ddc5dba4850d45224fc7f32f))
* add input validation for extract options ([44328ab](https://github.com/a3mitskevich/fontext/commit/44328ab24f91d2e0b1dd5bdb18143febf4c83a48))
* add proper Ligature type and remove any from GSUB parsing ([744be7d](https://github.com/a3mitskevich/fontext/commit/744be7d4a430e5a23a2b8212687f38a4393bd11c))
* clean up fontkit type augmentation ([5099b90](https://github.com/a3mitskevich/fontext/commit/5099b90cdb6ef0c68eed4d128cfb963958f29eac))
* exports ([972930d](https://github.com/a3mitskevich/fontext/commit/972930d3c815ca5c1d646d17314bcd9b9349a276))
* index exports ([27fba87](https://github.com/a3mitskevich/fontext/commit/27fba87c91641fa01ab8ba7e9ab19f5d3b3d3f4f))
* remove unsafe _metrics access on fontkit Glyph ([1b8f9e0](https://github.com/a3mitskevich/fontext/commit/1b8f9e044b6fab732ac25dab6dfc9edb030bb7d0))
* replace console.error with thrown errors ([9b908f1](https://github.com/a3mitskevich/fontext/commit/9b908f14612b61239bdab741f60c3e5ac0cc3389))


### Performance Improvements

* cache SVG template compilation ([7cb9d4f](https://github.com/a3mitskevich/fontext/commit/7cb9d4f6f070c7c7d5310e0997b173b792869191))

## [1.3.0] - 2026-03-22

### Fixed
- Stream errors in SVG font conversion now properly reject the promise instead of hanging
- Silent `console.error` failures replaced with thrown errors for missing GSUB table and non-existent ligatures
- Input validation now provides specific error messages instead of generic "Illegal option"
- Invalid format values are now validated against the Format enum

### Changed
- SVG template is now cached after first load instead of reading from disk on every glyph

## [1.2.0] - 2026-03-22

### Changed
- Restructured README with clear value proposition, API docs, and badges
- Added ROADMAP.md with phased improvement plan
- Replaced ESLint with Oxlint for faster linting
- Added Oxfmt as project formatter
- Updated TypeScript to 5.9, tsup to 8.5, Jest to 30.3
- Updated CI workflow with lint and format check jobs

## [1.1.2] - 2024-01-09

### Fixed
- Fixed package exports configuration

## [1.1.1] - 2024-01-09

### Fixed
- Added `extract` as a named export

## [1.1.0] - 2024-01-08

### Added
- Glyph metadata (`meta`) in `ExtractedResult` — includes name, unicode mappings, and SVG for each glyph

### Changed
- Refactored ESLint, tsconfig, and Jest configuration

## [1.0.10] - 2023-07-29

### Added
- Initial release — extract glyphs by ligatures from font files
- Output formats: SVG, TTF, WOFF, WOFF2, EOT
- Handlebars-based SVG templating

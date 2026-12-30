import { checkGlyphTables, sfntTable } from "./font/sfnt";

const TRUETYPE = 0x00_01_00_00;
const UNSUPPORTED = ["CFF ", "CFF2", "COLR", "SVG ", "sbix", "CBDT", "EBDT", "morx", "mort"];
const REQUIRED = ["head", "maxp", "cmap", "hhea", "hmtx", "glyf", "loca"];
const REQUIRED_PRIMARY = [...REQUIRED, "name", "OS/2"];
type FontRole = "first" | "second" | "primary" | "donor" | "merged";

/** Reject unsupported outlines and glyph-indexed artwork before a subset can discard them. */
export function assertMergeInput(bytes: Buffer, role: FontRole): void {
  if (
    bytes.length < 12 ||
    (bytes.readUInt32BE(0) !== TRUETYPE && bytes.toString("latin1", 0, 4) !== "true")
  ) {
    throw new Error(`The ${role} font must be a single uncompressed TrueType (glyf) TTF`);
  }
  checkGlyphTables(bytes);
  const unsupported = UNSUPPORTED.find((tag) => sfntTable(bytes, tag));
  if (unsupported) {
    throw new Error(`Cannot merge the ${role} font with a ${unsupported.trim()} table`);
  }
  const required = role === "second" || role === "donor" ? REQUIRED : REQUIRED_PRIMARY;
  for (const tag of required) {
    if (!sfntTable(bytes, tag)) {
      throw new Error(`Cannot merge the ${role} font without its ${tag} table`);
    }
  }
}

// Post format 2 reserves indices 0..257 for the standard Macintosh names.
const MAX_CUSTOM_NAMES = 0x1_00_00 - 258;

/** Count the Pascal strings emitted by the writer, which wraps overflowing indices. */
export function checkPostNames(post: Buffer | undefined): void {
  if (!post || post.readUInt16BE() !== 2) {
    return;
  }
  const glyphs = post.readUInt16BE(32);
  if (glyphs > MAX_CUSTOM_NAMES) {
    let offset = 34 + glyphs * 2;
    for (let i = 0; offset < post.length; i++) {
      if (i >= MAX_CUSTOM_NAMES) {
        throw new Error(
          `Too many custom glyph names for post format 2 (maximum ${MAX_CUSTOM_NAMES})`,
        );
      }
      offset += 1 + post[offset];
    }
  }
}

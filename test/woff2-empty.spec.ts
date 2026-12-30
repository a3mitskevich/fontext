import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compress, decompress } from "wawoff2";
import type { FontTransform } from "../src";
import {
  packSfnt,
  readSfnt,
  requiredSfntTable,
  sfntTable,
  tagNumber,
  withTable,
} from "../src/font/sfnt";
import { glyphCount } from "../src/font/tables";
import { createFont } from "../src/glyphs";
import { extract } from "./setup";

const corpus = (name: string) => readFileSync(new URL(`../assets/corpus/${name}`, import.meta.url));
const plex = corpus("IBMPlexSans-Regular.ttf");
const subset = { fontName: "Spaces", engine: "subset" } as const;
const split = { ...subset, characters: " ", split: "scripts" } as const;

function onCommon(transform: FontTransform): FontTransform {
  return (ttf, context) => (context?.script === "common" ? transform(ttf) : ttf);
}

const appendLoca = (tail: number[]): FontTransform =>
  onCommon((ttf) =>
    withTable(ttf, "loca", Buffer.concat([requiredSfntTable(ttf, "loca"), Buffer.from(tail)])),
  );

describe("WOFF2 with empty outlines", () => {
  it("rejects a duplicate table tag introduced only in the common chunk", async () => {
    const result = extract(plex, {
      ...split,
      formats: ["woff2"],
      transform: onCommon((ttf) => {
        const { flavor, tables } = readSfnt(ttf);
        const gpos = tables.find(({ tag }) => tag === tagNumber("GPOS"));
        expect.assert(gpos);
        gpos.tag = tagNumber("GSUB");
        return packSfnt(flavor, tables);
      }),
    });
    await expect(result).rejects.toThrow("duplicate table tag");
  });

  it.each([false, true])(
    "ignores only the two alignment bytes in a common chunk with notdefOutline=%s",
    async (notdefOutline) => {
      const option = { ...split, notdefOutline };
      const control = await extract(plex, option);
      const padded = { ...option, transform: appendLoca([0, 0]) };
      const result = await extract(plex, padded);
      const otherFormats = await extract(plex, { ...padded, formats: ["ttf", "woff"] });
      expect(result.woff2).toStrictEqual(control.woff2);
      expect.assert(result.chunks);
      const [common] = result.chunks;
      expect.assert(common.ttf);
      expect.assert(common.woff);
      expect.assert(common.woff2);
      expect(requiredSfntTable(common.ttf, "loca")).toHaveLength(8);
      expect(common.ttf).toStrictEqual(otherFormats.chunks?.[0].ttf);
      expect(common.woff).toStrictEqual(otherFormats.chunks?.[0].woff);
      const reference = control.chunks?.[0].woff2;
      expect.assert(reference);
      const decoded = Buffer.from(await decompress(common.woff2));
      expect(decoded).toStrictEqual(Buffer.from(await decompress(reference)));
      expect(requiredSfntTable(decoded, "glyf").length).toBeGreaterThan(0);
      expect(requiredSfntTable(decoded, "loca")).toHaveLength(6);
    },
  );

  it.each([[0, 1], [0], [0, 0, 0, 0]])("rejects invalid loca padding %#", async (...tail) => {
    await expect(extract(plex, { ...split, transform: appendLoca(tail) })).rejects.toThrow(
      "Malformed loca table",
    );
  });

  it.each([
    "IBMPlexSans-Regular.ttf",
    "JetBrainsMono-Regular.ttf",
    "NotoSansDevanagari[wdth,wght].ttf",
    "ScheherazadeNew-Regular.ttf",
  ])("preserves the NBSP alone and its exact advance in %s", async (file) => {
    const bytes = corpus(file);
    const source = await createFont(bytes);
    const { woff2 } = await extract(bytes, {
      ...subset,
      characters: "\u00a0",
      preset: "web-font",
      formats: ["woff2"],
    });
    expect.assert(woff2);
    const decoded = Buffer.from(await decompress(woff2));
    const font = await createFont(decoded);
    expect(requiredSfntTable(decoded, "glyf").length).toBeGreaterThan(0);
    expect(font.codePoints).toEqual([0xa0]);
    const before = source.glyphForCodePoint(0xa0);
    const after = font.glyphForCodePoint(0xa0);
    expect.assert(before);
    expect.assert(after);
    expect(font.advanceWidth(after)).toBe(source.advanceWidth(before));
    expect(font.svgPath(after)).toBe("");
  });

  it("keeps just the space and empty .notdef in the subset and its chunk after donor filtering", async () => {
    const option = {
      ...subset,
      characters: " ش",
      donor: { input: corpus("ScheherazadeNew-Regular.ttf"), characters: "" },
      coverage: true,
      split: "scripts",
      notdefOutline: false,
    } as const;
    const result = await extract(plex, option);
    const control = await extract(plex, { ...option, formats: ["ttf", "woff"] });
    expect(result.report.coverage?.excluded).toEqual([0x6_34]);
    expect(result.chunks).toMatchObject([{ script: "common", codePoints: [0x20] }]);
    expect.assert(result.chunks);
    expect.assert(control.chunks);
    for (const [output, expected] of [
      [result, control],
      [result.chunks[0], control.chunks[0]],
    ]) {
      expect(output.ttf).toStrictEqual(expected.ttf);
      expect(output.woff).toStrictEqual(expected.woff);
      expect.assert(output.woff2);
      expect.assert(output.ttf);
      const decoded = Buffer.from(await decompress(output.woff2));
      const font = await createFont(decoded);
      expect(requiredSfntTable(decoded, "glyf").length).toBeGreaterThan(0);
      expect(glyphCount(requiredSfntTable(decoded, "maxp"))).toBe(2);
      expect(font.codePoints).toEqual([0x20]);
      expect(font.svgPath(0)).toBe("");
      for (const tag of ["loca", "hmtx", "hhea", "OS/2"]) {
        expect(requiredSfntTable(decoded, tag)).toEqual(requiredSfntTable(output.ttf, tag));
      }
    }
  });

  it("keeps a zero-contour record with hints and long loca offsets", async () => {
    // Two empty glyphs. The second has a 10-byte header, instruction length and PUSHB 0, POP.
    const glyf = Buffer.from("000000000000000000000003b0002100", "hex");
    const { woff2 } = await extract(plex, {
      ...subset,
      characters: " ",
      transform: (ttf) => {
        const head = Buffer.from(requiredSfntTable(ttf, "head"));
        head.writeUInt16BE(1, 50);
        const loca = Buffer.alloc(12);
        loca.writeUInt32BE(glyf.length, 8);
        const font = withTable(withTable(ttf, "head", head), "loca", loca);
        return withTable(font, "glyf", glyf);
      },
    });
    expect.assert(woff2);
    const decoded = Buffer.from(await decompress(woff2));
    expect(requiredSfntTable(decoded, "glyf")).toEqual(glyf);
  });

  it("pads an unpadded empty glyf and preserves custom tables except DSIG", async () => {
    const custom = Buffer.alloc(16_384, 1);
    const { woff2 } = await extract(plex, {
      ...subset,
      characters: " ",
      transform: (ttf) => {
        const empty = withTable(ttf, "glyf", new Uint8Array());
        return withTable(withTable(empty, "DSIG", new Uint8Array(8)), "TEST", custom);
      },
    });
    expect.assert(woff2);
    const decoded = Buffer.from(await decompress(woff2));
    expect(requiredSfntTable(decoded, "glyf")).toEqual(Buffer.alloc(1));
    expect(requiredSfntTable(decoded, "TEST")).toEqual(custom);
    expect(sfntTable(decoded, "DSIG")).toBeUndefined();
  });

  it.each([{ characters: " A" }, { characters: " ", notdefOutline: true }])(
    "keeps the usual compression when any glyph has an outline (%j)",
    async (selection) => {
      const { ttf, woff2 } = await extract(plex, { ...subset, ...selection });
      expect.assert(ttf);
      expect(woff2).toStrictEqual(Buffer.from(await compress(ttf)));
    },
  );
});

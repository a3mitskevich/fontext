import { describe, it, expect } from "vitest";
import { cffNames, readDict, readIndex } from "./cff-utils";
import { cffFont, extract } from "./setup";
import { requiredSfntTable, withTable } from "../src/font/sfnt";
import { renameCff } from "../src/font/cff-names";
import { createFont } from "../src/glyphs";

describe("CFF naming", () => {
  it.each([true, false])(
    "should relocate CFF outlines and subroutines (inline %s)",
    async (desubroutinize) => {
      const option = { engine: "subset", characters: "fixyz", desubroutinize } as const;
      const family = "New family ".repeat(30).trim();
      const build = async (rename?: { family: string; style: string }) => {
        const { ttf } = await extract(cffFont, {
          ...option,
          fontName: "test",
          formats: ["ttf"],
          rename,
        });
        expect.assert(ttf, "Missing TTF");
        return ttf;
      };
      const before = await createFont(await build());
      const renamed = await build({ family, style: "Medium" });
      expect(cffNames(renamed)).toMatchObject({ family, full: `${family} Medium` });
      const after = await createFont(renamed);
      const glyphs = (font: typeof before) =>
        font.shape("fixyz").map(({ id }) => [font.svgPath(id), font.advanceWidth(id)]);
      expect(glyphs(after)).toStrictEqual(glyphs(before));
    },
  );

  it("inserts missing names and relocates both sides of a CID Font DICT INDEX", () => {
    // A compact CFF layout with FDSelect before FDArray and a Private DICT after it.
    // The DICTs use one-byte operands for offsets. Rewriting them grows both INDEXes.
    const data = Buffer.concat([
      Buffer.from([1, 0, 4, 1]),
      Buffer.from([0, 1, 1, 1, 2, 65]),
      Buffer.from([0, 1, 1, 1, 7, 139 + 27, 12, 36, 139 + 25, 12, 37]),
      Buffer.alloc(4),
      Buffer.alloc(2),
      Buffer.from([0, 1, 1, 1, 4, 139 + 2, 139 + 35, 18]),
      Buffer.from([139, 20]),
    ]);
    const result = renameCff(data, "NewName", "New", "New Name");
    const names = readIndex(result, 4);
    const top = readIndex(result, names.end);
    const dict = readDict(top.items[0]);
    const strings = readIndex(result, top.end);
    const fd = readIndex(result, Number(dict.get(0x0c_24)?.[0]));
    expect(dict.get(0x0c_25)).toStrictEqual([strings.end + 2]);
    expect(readDict(fd.items[0]).get(18)).toStrictEqual([2, fd.end]);
    expect(result.subarray(fd.end)).toEqual(data.subarray(35));
    expect(cffNames(withTable(cffFont, "CFF ", result))).toStrictEqual({
      postScript: "NewName",
      family: "New",
      full: "New Name",
    });
    data[15] = 140;
    expect(() => renameCff(data, "A", "B", "C")).toThrow("invalid INDEX offset");
  });

  it("rejects malformed CFF indexes and leaves shared strings intact", () => {
    const cff = requiredSfntTable(cffFont, "CFF ");
    expect(() => renameCff(cff.subarray(0, 10), "A", "B", "C")).toThrow("Malformed CFF");
    const twice = renameCff(renameCff(cff, "Short", "x", "x"), "Longer", "Brand", "Brand Regular");
    expect(cffNames(withTable(cffFont, "CFF ", twice)).family).toBe("Brand");
  });
});

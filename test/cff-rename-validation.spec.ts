import { describe, expect, it } from "vitest";
import { renameCff } from "../src/font/cff-names";
import { MalformedFontError } from "../src/font/reader";

const header = [1, 0, 4, 1];
const index = (item: number[]) => [0, 1, 1, 1, item.length + 1, ...item];
const empty = [0, 0];
const withDict = (dict: number[], tail: number[] = []) => [
  ...header,
  ...index([65]),
  ...index(dict),
  ...empty,
  ...empty,
  ...tail,
];
const rename = (bytes: number[]) =>
  renameCff(Buffer.from(bytes), "Family-Regular", "Family", "Family Regular");

describe("CFF name rewriting", () => {
  it.each([
    [[2, 0, 5, 1], "expected a CFF1 header"],
    [[...header, ...empty], "invalid INDEX offset"],
    [[...header, 0, 1, 0], "invalid INDEX header"],
    [[...header, 0, 1, 1, 1, 0], "invalid INDEX length"],
    [[...header, ...empty, ...empty, ...empty], "expected one OpenType font"],
    [withDict([12]), "truncated DICT operator"],
    [withDict([28, 1]), "truncated DICT integer"],
    [withDict([29, 1, 2, 3]), "truncated DICT integer"],
    [withDict([30, 0x12]), "unterminated DICT real"],
    [withDict([255]), "invalid DICT operand"],
    [withDict([139]), "missing DICT operator"],
    [withDict([140, 17]), "invalid absolute offset"],
    [withDict([138, 139, 18]), "invalid DICT offset or SID"],
    [withDict([139 + 22, 12, 36], empty), "invalid FDArray"],
  ] as const)("rejects an invalid CFF structure %j (%s)", (input, message) => {
    expect(() => rename([...input])).toThrow(MalformedFontError);
    expect(() => rename([...input])).toThrow(message);
  });

  it("preserves DICT reals, signed integers and empty Private data", () => {
    const bbox = [30, 0x1a, 0x5f, 251, 0, 28, 0, 110, 29, 0, 0, 1, 0, 5];
    const output = rename(withDict([...bbox, 139, 139, 18]));
    expect(output.indexOf(Buffer.from(bbox))).toBeGreaterThan(0);
    expect(output.indexOf(Buffer.from([29, 0, 0, 0, 0, 29, 0, 0, 0, 0, 18]))).toBeGreaterThan(0);
  });

  it("relocates the FDArray and its Private data past the resized indexes", () => {
    // The FDArray starts at 22 and contains one Private DICT of size 2 at offset 30.
    const privateBytes = [139, 20];
    const input = withDict([139 + 22, 12, 36], [...index([141, 139 + 30, 18]), ...privateBytes]);
    const output = rename(input);
    const fd = output.readUInt32BE(output.indexOf(Buffer.from([12, 36])) - 4);
    expect([...output.subarray(fd, fd + 5)]).toStrictEqual([0, 1, 1, 1, 12]);
    const offset = output.readUInt32BE(fd + 11);
    expect(offset).toBe(fd + 16);
    expect([...output.subarray(offset)]).toStrictEqual(privateBytes);
  });
});

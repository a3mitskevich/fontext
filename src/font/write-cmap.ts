/** A format 12 group maps a consecutive run of code points to consecutive glyph IDs. */
export function fullEncoding(
  points: readonly number[],
  glyphFor: (cp: number) => number | undefined,
): Buffer {
  const data = Buffer.alloc(16 + 12 * points.length);
  data.writeUInt16BE(12);
  let length = 16;
  let lastCode = -1;
  let lastGlyph = -1;
  for (const cp of points) {
    const id = glyphFor(cp);
    if (id) {
      if (length === 16 || cp !== lastCode + 1 || id !== lastGlyph + 1) {
        data.writeUInt32BE(cp, length);
        data.writeUInt32BE(id, length + 8);
        length += 12;
      }
      data.writeUInt32BE(cp, length - 8);
      lastCode = cp;
      lastGlyph = id;
    }
  }
  data.writeUInt32BE(length, 4);
  data.writeUInt32BE((length - 16) / 12, 12);
  return data.subarray(0, length);
}

export function fullCmap(unicode: Buffer, variants?: Uint8Array): Buffer {
  const count = variants ? 3 : 2;
  const directory = Buffer.alloc(4 + 8 * count);
  directory.writeUInt16BE(count, 2);
  // Unicode, full repertoire
  directory.writeUInt16BE(4, 6);
  directory.writeUInt32BE(directory.length, 8);
  if (variants) {
    // Unicode variation sequences
    directory.writeUInt16BE(5, 14);
    directory.writeUInt32BE(directory.length + unicode.length, 16);
  }
  // Windows, full repertoire
  directory.writeUInt16BE(3, directory.length - 8);
  directory.writeUInt16BE(10, directory.length - 6);
  directory.writeUInt32BE(directory.length, directory.length - 4);
  return Buffer.concat(variants ? [directory, unicode, variants] : [directory, unicode]);
}

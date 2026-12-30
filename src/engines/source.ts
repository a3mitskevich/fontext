import type { Axes, TableSizes } from "../types";
import { toSfnt } from "../font/container";
import { openFont, openNominalFont, type OpenedFont, type VariationAxis } from "../font/font";
import { prepareSource } from "../font/prepare";
import { toBuffer } from "../input";
import { decodeWoff2 } from "../woff2";
import type { InstanceAxes } from "./hb-subset";
import { instanceFont, resolveAxes } from "./instance";
import { tableSizes } from "./report";

/** The font an engine reads, and the input the report compares the output with. */
export interface SourceFont {
  /** The input uncompressed, instanced when axes are set. */
  readonly content: Buffer;
  /** The input as given. */
  readonly input: Buffer;
  /** The tables of the input, decompressed, before instancing. */
  readonly inputTables: TableSizes;
  /** The variation axes of the input; none for a static font. */
  readonly inputAxes: readonly VariationAxis[];
  /**
   * The axes the content was instanced at, "default" and `"*"` resolved to values; empty when it
   * was not instanced.
   */
  readonly axes: InstanceAxes;
}

/** Coverage uses the original cmap, before table repairs and axis pinning. */
export interface OpenedInput {
  readonly input: Buffer;
  readonly sfnt: Uint8Array;
  readonly font: OpenedFont;
}

export async function readInput(input: Buffer): Promise<OpenedInput> {
  const sfnt = await toSfnt(input, decodeWoff2);
  return { input, sfnt, font: await openFont(sfnt) };
}

/** Prepare the source from raw bytes or the input already opened for coverage. */
export async function loadSource(
  data: Buffer | OpenedInput,
  axes: Axes | undefined,
): Promise<SourceFont> {
  const {
    input,
    sfnt,
    font = await openNominalFont(sfnt),
  } = Buffer.isBuffer(data) ? { input: data, sfnt: await toSfnt(data, decodeWoff2) } : data;
  const { axes: inputAxes } = font;
  const inputTables = tableSizes(sfnt);
  const source = prepareSource(sfnt, font, inputTables);
  const isInstanced = axes !== undefined && Object.keys(axes).length > 0;
  const instanceAxes = isInstanced ? resolveAxes(inputAxes, axes) : {};
  return {
    input,
    inputTables,
    inputAxes,
    axes: instanceAxes,
    content: toBuffer(isInstanced ? await instanceFont(source, instanceAxes) : source),
  };
}

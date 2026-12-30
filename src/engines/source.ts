import type { Axes, TableSizes } from "../types";
import { toSfnt } from "../font/container";
import { openFont, type VariationAxis } from "../font/font";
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

/** Reads the input once: WOFF and WOFF2 are decompressed, a variable font instanced. */
export async function loadSource(input: Buffer, axes: Axes | undefined): Promise<SourceFont> {
  const sfnt = await toSfnt(input, decodeWoff2);
  const font = await openFont(sfnt);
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

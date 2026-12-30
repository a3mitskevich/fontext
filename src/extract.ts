import {
  type ConvertOption,
  type ExtractedResult,
  type FontInput,
  Format,
  type IconOption,
  type MinifyOption,
  type SubsetOption,
} from "./types";
import { extractIcon } from "./engines/icon";
import { extractSubset } from "./engines/subset";
import { extractConvert } from "./engines/convert";
import { assertOptimizationOptions, resolveOptimization } from "./optimization";
import { assertSplit } from "./engines/split";
import { assertAxesOption } from "./engines/instance";
import { toBuffer } from "./input";

export const TARGET_REMOVED =
  'target was replaced by preset: use "web-font" or "outline-render" and set formats separately';
// Removed in 2.0.0; untyped callers and config files would otherwise lose the space silently
export const WITH_WHITESPACE_REMOVED =
  'withWhitespace was removed: add " " to characters to keep the space (subset engine), the icon engine never extracts it';

// Async so that invalid input and options reject the returned promise instead of throwing
export default async function extract(
  input: FontInput,
  option: MinifyOption,
): Promise<ExtractedResult> {
  const content = toBuffer(input);
  const { fontName = "" } = option;
  const engine = option.engine ?? "icon";

  if (!fontName) {
    throw new Error("fontName is required");
  }

  if (!["icon", "subset", "convert"].includes(engine)) {
    throw new Error(`Invalid engine: ${JSON.stringify(engine)}. Use icon, subset or convert`);
  }
  if ("target" in option) {
    throw new Error(TARGET_REMOVED);
  }
  if ("coverage" in option && option.coverage !== undefined) {
    if (engine !== "subset") {
      throw new Error("coverage is only available in the subset engine");
    }
    if (typeof option.coverage !== "boolean") {
      throw new TypeError("coverage must be a boolean");
    }
  }
  if ("donor" in option && option.donor !== undefined) {
    if (engine !== "subset") {
      throw new Error("donor is only available in the subset engine");
    }
    const { donor } = option;
    if (!donor || typeof donor !== "object" || !("input" in donor)) {
      throw new TypeError("donor must specify a font in donor.input");
    }
    toBuffer(donor.input);
    if (donor.characters !== undefined && typeof donor.characters !== "string") {
      throw new TypeError("donor.characters must be a string");
    }
    assertAxesOption(donor.axes, "subset");
  }
  if ("preserveMetrics" in option && option.preserveMetrics !== undefined) {
    if (typeof option.preserveMetrics !== "boolean") {
      throw new TypeError("preserveMetrics must be a boolean");
    }
    if (engine !== "icon" && option.preserveMetrics) {
      throw new Error("preserveMetrics is only available in the icon engine");
    }
  }
  if ("withWhitespace" in option) {
    throw new Error(WITH_WHITESPACE_REMOVED);
  }

  if (engine !== "convert") {
    const ligatures = "ligatures" in option ? (option.ligatures ?? []) : [];
    const raws = "raws" in option ? (option.raws ?? []) : [];
    const unicodeRanges = "unicodeRanges" in option ? (option.unicodeRanges ?? []) : [];
    const characters = "characters" in option ? option.characters : undefined;

    const hasGlyphSelection =
      ligatures.length > 0 ||
      raws.length > 0 ||
      unicodeRanges.length > 0 ||
      (characters !== undefined && characters.length > 0);

    if (!hasGlyphSelection) {
      throw new Error(
        "At least one of ligatures, raws, unicodeRanges, or characters must be provided",
      );
    }
  }

  // Axes first: rename names the style after them
  assertAxesOption(option.axes, engine);
  assertOptimizationOptions(option as unknown as Record<string, unknown>);
  assertSplit("split" in option ? option.split : undefined, engine);
  const ignoreControls = "ignoreControls" in option ? option.ignoreControls : undefined;
  if (ignoreControls !== undefined && typeof ignoreControls !== "boolean") {
    throw new TypeError("ignoreControls must be a boolean");
  }
  const optimization = resolveOptimization(option);
  const { formats } = optimization;

  if (formats.length === 0) {
    throw new Error("At least one output format must be specified");
  }

  const validFormats = new Set(Object.values(Format));
  const invalidFormats = formats.filter((f) => !validFormats.has(f));
  if (invalidFormats.length > 0) {
    throw new Error(
      `Invalid format(s): ${invalidFormats.join(", ")}. Valid formats: ${[...validFormats].join(", ")}`,
    );
  }

  // Each engine reads the font with loadSource() after the checks it makes without it
  if (engine === "convert") {
    return await extractConvert(content, option as ConvertOption, optimization);
  }

  if (engine === "subset") {
    return await extractSubset(content, option as SubsetOption, optimization);
  }

  return await extractIcon(content, option as IconOption, optimization);
}

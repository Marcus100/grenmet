// Reads the two facts the display-font test needs from a WOFF2 file: which
// characters it covers (cmap) and its variation axes (fvar). Used by tests
// only; nothing here ships to the browser. Format: W3C WOFF2 and the OpenType
// cmap and fvar table specifications.

import { brotliDecompressSync } from "node:zlib";

const WOFF2_SIGNATURE = "wOF2";
const HEADER_LENGTH = 48;
const TABLE_COUNT_OFFSET = 12;
const TAG_LENGTH = 4;
const TAG_BITS = 64;
const CUSTOM_TAG = 63;
const CONTINUATION = 128;
// Positions of the tags this reader needs in the WOFF2 known-tag list.
const KNOWN_TAGS: Record<number, string> = {
  0: "cmap",
  5: "name",
  10: "glyf",
  11: "loca",
  47: "fvar",
};
const UINT16_RANGE = 65_536;
const FIXED_ONE = 65_536;
const MAX_CODE_POINT = 0x10_ff_ff;
const NAME_RECORD_LENGTH = 12;
const NAME_PLATFORM_WINDOWS = 3;
const NAME_ENCODING_UNICODE_BMP = 1;

export interface FontAxis {
  max: number;
  min: number;
  tag: string;
}

export interface FontFacts {
  axes: FontAxis[];
  codePoints: Set<number>;
  /** Name-table strings by name ID (Windows Unicode records), such as 1 for the family. */
  names: Map<number, string>;
}

function readBase128(data: Buffer, start: number) {
  let value = 0;
  let offset = start;
  let byte = CONTINUATION;
  while (byte >= CONTINUATION) {
    byte = data.readUInt8(offset);
    offset += 1;
    value = value * CONTINUATION + (byte % CONTINUATION);
  }
  return { value, offset };
}

/** Splits a WOFF2 file into its decompressed tables, by tag. */
function readTables(file: Buffer): Map<string, Buffer> {
  if (file.toString("latin1", 0, TAG_LENGTH) !== WOFF2_SIGNATURE) {
    throw new Error("Not a WOFF2 file");
  }
  const tableCount = file.readUInt16BE(TABLE_COUNT_OFFSET);
  const entries: { tag: string; length: number }[] = [];
  let offset = HEADER_LENGTH;
  for (let index = 0; index < tableCount; index += 1) {
    const flags = file.readUInt8(offset);
    offset += 1;
    const tagIndex = flags % TAG_BITS;
    const transformVersion = Math.floor(flags / TAG_BITS);
    let tag = KNOWN_TAGS[tagIndex] ?? `known-${tagIndex}`;
    if (tagIndex === CUSTOM_TAG) {
      tag = file.toString("latin1", offset, offset + TAG_LENGTH);
      offset += TAG_LENGTH;
    }
    const original = readBase128(file, offset);
    offset = original.offset;
    let length = original.value;
    // glyf and loca are transformed at version 0, every other table at any
    // other version; a transformed table stores its own length.
    const transformed =
      tag === "glyf" || tag === "loca"
        ? transformVersion === 0
        : transformVersion !== 0;
    if (transformed) {
      const stored = readBase128(file, offset);
      offset = stored.offset;
      length = stored.value;
    }
    entries.push({ tag, length });
  }
  const data = brotliDecompressSync(file.subarray(offset));
  const tables = new Map<string, Buffer>();
  let position = 0;
  for (const entry of entries) {
    tables.set(entry.tag, data.subarray(position, position + entry.length));
    position += entry.length;
  }
  return tables;
}

function readSegmentSubtable(cmap: Buffer, start: number, into: Set<number>) {
  const segments = cmap.readUInt16BE(start + 6) / 2;
  const endCodes = start + 14;
  const startCodes = endCodes + segments * 2 + 2;
  const deltas = startCodes + segments * 2;
  const rangeOffsets = deltas + segments * 2;
  for (let segment = 0; segment < segments; segment += 1) {
    const last = cmap.readUInt16BE(endCodes + segment * 2);
    const first = cmap.readUInt16BE(startCodes + segment * 2);
    const delta = cmap.readUInt16BE(deltas + segment * 2);
    const rangeOffsetAt = rangeOffsets + segment * 2;
    const rangeOffset = cmap.readUInt16BE(rangeOffsetAt);
    for (let code = first; code <= last && code < UINT16_RANGE - 1; code += 1) {
      let glyph = (code + delta) % UINT16_RANGE;
      if (rangeOffset !== 0) {
        // idDelta applies to a glyph read from the array, but not to 0 (unmapped).
        const indexed = cmap.readUInt16BE(
          rangeOffsetAt + rangeOffset + (code - first) * 2
        );
        glyph = indexed === 0 ? 0 : (indexed + delta) % UINT16_RANGE;
      }
      if (glyph !== 0) {
        into.add(code);
      }
    }
  }
}

function readGroupSubtable(cmap: Buffer, start: number, into: Set<number>) {
  const groups = cmap.readUInt32BE(start + 12);
  for (let group = 0; group < groups; group += 1) {
    const at = start + 16 + group * 12;
    const first = cmap.readUInt32BE(at);
    const last = Math.min(cmap.readUInt32BE(at + 4), MAX_CODE_POINT);
    const startGlyph = cmap.readUInt32BE(at + 8);
    for (let code = first; code <= last; code += 1) {
      // Glyph 0 is the "missing" glyph, so a group that maps to it covers nothing.
      if (startGlyph + (code - first) !== 0) {
        into.add(code);
      }
    }
  }
}

function readCodePoints(cmap: Buffer): Set<number> {
  const codePoints = new Set<number>();
  const subtables = cmap.readUInt16BE(2);
  for (let index = 0; index < subtables; index += 1) {
    const start = cmap.readUInt32BE(4 + index * 8 + 4);
    const format = cmap.readUInt16BE(start);
    if (format === 4) {
      readSegmentSubtable(cmap, start, codePoints);
    } else if (format === 12) {
      readGroupSubtable(cmap, start, codePoints);
    }
  }
  return codePoints;
}

function readAxes(fvar: Buffer | undefined): FontAxis[] {
  if (!fvar) {
    return [];
  }
  const axesStart = fvar.readUInt16BE(4);
  const axisCount = fvar.readUInt16BE(8);
  const axisSize = fvar.readUInt16BE(10);
  const axes: FontAxis[] = [];
  for (let index = 0; index < axisCount; index += 1) {
    const at = axesStart + index * axisSize;
    axes.push({
      tag: fvar.toString("latin1", at, at + TAG_LENGTH),
      min: fvar.readInt32BE(at + 4) / FIXED_ONE,
      max: fvar.readInt32BE(at + 12) / FIXED_ONE,
    });
  }
  return axes;
}

/** Decodes big-endian UTF-16 without touching the table's bytes. */
function readUtf16Be(data: Buffer, start: number, length: number): string {
  let text = "";
  for (let at = start; at + 1 < start + length; at += 2) {
    text += String.fromCharCode(data.readUInt16BE(at));
  }
  return text;
}

/** Format 0 name table: Windows Unicode (UTF-16BE) strings, by name ID. */
function readNames(name: Buffer | undefined): Map<number, string> {
  const names = new Map<number, string>();
  if (!name) {
    return names;
  }
  const count = name.readUInt16BE(2);
  const stringsStart = name.readUInt16BE(4);
  for (let index = 0; index < count; index += 1) {
    const at = 6 + index * NAME_RECORD_LENGTH;
    const platform = name.readUInt16BE(at);
    const encoding = name.readUInt16BE(at + 2);
    if (
      platform !== NAME_PLATFORM_WINDOWS ||
      encoding !== NAME_ENCODING_UNICODE_BMP
    ) {
      continue;
    }
    const nameId = name.readUInt16BE(at + 6);
    const length = name.readUInt16BE(at + 8);
    const start = stringsStart + name.readUInt16BE(at + 10);
    if (!names.has(nameId)) {
      names.set(nameId, readUtf16Be(name, start, length));
    }
  }
  return names;
}

export function readFontFacts(file: Buffer): FontFacts {
  const tables = readTables(file);
  const cmap = tables.get("cmap");
  if (!cmap) {
    throw new Error("Font has no cmap table");
  }
  return {
    axes: readAxes(tables.get("fvar")),
    codePoints: readCodePoints(cmap),
    names: readNames(tables.get("name")),
  };
}

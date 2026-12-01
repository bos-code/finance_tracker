import type {
  StatementColumnMapping,
  StatementFileFormat,
  StatementMimeType,
} from "@/contracts/backend";

import { inflateRawBytes, sha256HexBytes } from "./crypto-utils.ts";

export const MAX_STATEMENT_BYTES = 15 * 1024 * 1024;
export const MAX_ZIP_ENTRY_BYTES = 25 * 1024 * 1024;
export const MAX_ZIP_ENTRIES = 256;

export type StatementTemplateInput = {
  columnMapping?: StatementColumnMapping;
  dateFormat?: "DMY" | "MDY" | "YMD" | null;
  delimiter?: string | null;
  headerRowIndex?: number | null;
  sheetName?: string | null;
};

export type StatementUploadValidation =
  | {
      fileHash: string;
      format: StatementFileFormat;
      mimeType: StatementMimeType;
      safeFileName: string;
      size: number;
      valid: true;
    }
  | {
      message: string;
      reason: string;
      valid: false;
    };

export type ExtractedStatementRow = {
  amount?: string;
  balance?: string;
  credit?: string;
  date: string;
  debit?: string;
  description: string;
  direction?: string;
  formulaNeutralized: boolean;
  rawDescription: string;
  rowIndex: number;
  valueDate?: string;
};

export type StructuredParseResult =
  | {
      delimiter?: string;
      headers: string[];
      ok: true;
      rows: ExtractedStatementRow[];
      sheetName?: string;
      sheetNames?: string[];
    }
  | {
      message: string;
      ok: false;
      reason: string;
      status: "failed" | "unsupported";
    };

const HEADER_ALIASES: Record<keyof StatementColumnMapping, readonly string[]> = {
  date: [
    "date",
    "txn date",
    "tx date",
    "transaction date",
    "trans date",
    "posting date",
    "posted date",
    "post date",
    "entry date",
  ],
  valueDate: ["value date", "val date", "settlement date", "effective date"],
  description: [
    "description",
    "narration",
    "particulars",
    "remarks",
    "details",
    "memo",
    "transaction details",
    "reference",
  ],
  debit: [
    "debit",
    "debits",
    "withdrawal",
    "withdrawals",
    "outflow",
    "dr",
    "debit amount",
    "money out",
  ],
  credit: [
    "credit",
    "credits",
    "deposit",
    "deposits",
    "inflow",
    "cr",
    "credit amount",
    "money in",
  ],
  amount: ["amount", "transaction amount", "value", "net amount"],
  direction: ["dr/cr", "cr/dr", "type", "dc", "polarity", "direction"],
  balance: ["balance", "running balance", "closing balance", "bal", "ledger balance"],
};

function sanitizeFileStem(fileName: string, ext: StatementFileFormat): string {
  const withoutExt = fileName.replace(/\.[^.]+$/, "");
  const stem =
    withoutExt
      .normalize("NFKD")
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "statement";
  return `${stem}.${ext}`;
}

export function sanitizeSpreadsheetCellText(raw: string): {
  formulaNeutralized: boolean;
  text: string;
} {
  const strippedControl = raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/[\t\r\n]+/g, " ")
    .trim();

  if (/^[=+\-@]/.test(strippedControl)) {
    const neutralized = strippedControl.replace(/^[=+\-@]+/, "").trim();
    return {
      formulaNeutralized: true,
      text: neutralized || "[formula]",
    };
  }

  return {
    formulaNeutralized: false,
    text: strippedControl.replace(/\s+/g, " "),
  };
}

function isPdfMagic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

function isZipMagic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
      (bytes[2] === 0x05 && bytes[3] === 0x06))
  );
}

function isBinarySignature(bytes: Uint8Array): boolean {
  if (isPdfMagic(bytes) || isZipMagic(bytes)) return true;
  if (bytes.length >= 2 && bytes[0] === 0x4d && bytes[1] === 0x5a) return true; // MZ exe
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x7f &&
    bytes[1] === 0x45 &&
    bytes[2] === 0x4c &&
    bytes[3] === 0x46
  ) {
    return true; // ELF
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return true; // PNG
  }
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return true; // JPEG
  }
  const sampleLen = Math.min(bytes.length, 4096);
  for (let i = 0; i < sampleLen; i += 1) {
    if (bytes[i] === 0x00) return true;
  }
  return false;
}

type ZipEntryRecord = {
  compressedData: Uint8Array;
  compressedSize: number;
  compressionMethod: number;
  fileName: string;
  uncompressedSize: number;
};

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

function parseZipEntries(bytes: Uint8Array): Map<string, ZipEntryRecord> {
  const minEocdOffset = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minEocdOffset; i -= 1) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error("Invalid XLSX archive: missing central directory.");
  }

  const totalEntries = readUint16LE(bytes, eocdOffset + 10);
  const centralSize = readUint32LE(bytes, eocdOffset + 12);
  const centralOffset = readUint32LE(bytes, eocdOffset + 16);

  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error("XLSX archive exceeds entry safety limit.");
  }
  if (centralOffset + centralSize > bytes.length) {
    throw new Error("Corrupted XLSX central directory.");
  }

  const decoder = new TextDecoder("utf-8");
  const entries = new Map<string, ZipEntryRecord>();
  let cursor = centralOffset;

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > bytes.length || readUint32LE(bytes, cursor) !== 0x02014b50) {
      throw new Error("Corrupted XLSX central directory entry.");
    }
    const compressionMethod = readUint16LE(bytes, cursor + 10);
    const compressedSize = readUint32LE(bytes, cursor + 20);
    const uncompressedSize = readUint32LE(bytes, cursor + 24);
    const nameLength = readUint16LE(bytes, cursor + 28);
    const extraLength = readUint16LE(bytes, cursor + 30);
    const commentLength = readUint16LE(bytes, cursor + 32);
    const localHeaderOffset = readUint32LE(bytes, cursor + 42);

    const fileName = decoder.decode(
      bytes.subarray(cursor + 46, cursor + 46 + nameLength),
    );
    cursor += 46 + nameLength + extraLength + commentLength;

    if (fileName.includes("..")) {
      throw new Error("Unsafe path traversal in XLSX archive.");
    }
    if (uncompressedSize > MAX_ZIP_ENTRY_BYTES) {
      throw new Error("XLSX entry exceeds uncompressed safety limit.");
    }
    if (
      localHeaderOffset + 30 > bytes.length ||
      readUint32LE(bytes, localHeaderOffset) !== 0x04034b50
    ) {
      throw new Error("Corrupted XLSX local file header.");
    }

    const localNameLen = readUint16LE(bytes, localHeaderOffset + 26);
    const localExtraLen = readUint16LE(bytes, localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.length) {
      throw new Error("Truncated XLSX entry data.");
    }

    entries.set(fileName, {
      compressedData: bytes.subarray(dataStart, dataEnd),
      compressedSize,
      compressionMethod,
      fileName,
      uncompressedSize,
    });
  }

  return entries;
}

async function readZipEntryText(
  entries: Map<string, ZipEntryRecord>,
  path: string,
): Promise<string | null> {
  const entry = entries.get(path);
  if (!entry) return null;
  let bytes: Uint8Array;
  if (entry.compressionMethod === 0) {
    bytes = entry.compressedData;
  } else if (entry.compressionMethod === 8) {
    bytes = await inflateRawBytes(entry.compressedData, MAX_ZIP_ENTRY_BYTES);
  } else {
    throw new Error(`Unsupported ZIP compression method ${entry.compressionMethod}.`);
  }
  return new TextDecoder("utf-8").decode(bytes);
}

export async function validateStatementUpload({
  bytes,
  declaredMimeType,
  fileName,
}: {
  bytes: Uint8Array;
  declaredMimeType?: string | null;
  fileName: string;
}): Promise<StatementUploadValidation> {
  const trimmedName = fileName.trim();
  if (!trimmedName || trimmedName.length > 255) {
    return {
      message: "Choose a statement filename between 1 and 255 characters.",
      reason: "invalid_filename",
      valid: false,
    };
  }

  if (bytes.byteLength <= 0) {
    return {
      message: "The selected statement file is empty.",
      reason: "empty_file",
      valid: false,
    };
  }
  if (bytes.byteLength > MAX_STATEMENT_BYTES) {
    return {
      message: "Statement files must be 15 MB or smaller.",
      reason: "file_too_large",
      valid: false,
    };
  }

  const extMatch = trimmedName.toLowerCase().match(/\.([a-z0-9]+)$/);
  const ext = extMatch?.[1] ?? "";
  const normalizedDeclared = declaredMimeType?.toLowerCase().trim() ?? null;

  if (ext === "xlsm" || ext === "xls" || ext === "exe" || ext === "js") {
    return {
      message: "Macro-enabled or legacy executable statement files are not allowed.",
      reason: "macro_or_unsupported_extension",
      valid: false,
    };
  }

  if (ext === "pdf") {
    if (!isPdfMagic(bytes)) {
      return {
        message: "The file contents do not match a valid PDF document.",
        reason: "magic_byte_mismatch",
        valid: false,
      };
    }
    if (
      normalizedDeclared &&
      normalizedDeclared !== "application/octet-stream" &&
      normalizedDeclared !== "application/pdf"
    ) {
      return {
        message: "Declared MIME type does not match PDF contents.",
        reason: "mime_mismatch",
        valid: false,
      };
    }
    return {
      fileHash: sha256HexBytes(bytes),
      format: "pdf",
      mimeType: "application/pdf",
      safeFileName: sanitizeFileStem(trimmedName, "pdf"),
      size: bytes.byteLength,
      valid: true,
    };
  }

  if (ext === "xlsx") {
    if (!isZipMagic(bytes)) {
      return {
        message: "The file contents do not match a valid XLSX workbook.",
        reason: "magic_byte_mismatch",
        valid: false,
      };
    }
    if (
      normalizedDeclared &&
      normalizedDeclared !== "application/octet-stream" &&
      normalizedDeclared !==
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    ) {
      return {
        message: "Declared MIME type does not match XLSX contents.",
        reason: "mime_mismatch",
        valid: false,
      };
    }
    try {
      const entries = parseZipEntries(bytes);
      for (const entryName of entries.keys()) {
        if (entryName.toLowerCase().endsWith("vbaproject.bin")) {
          return {
            message: "Macro-enabled XLSX workbooks are blocked for security.",
            reason: "macro_enabled_workbook_blocked",
            valid: false,
          };
        }
      }
      if (!entries.has("xl/workbook.xml")) {
        return {
          message: "The XLSX archive is missing workbook metadata.",
          reason: "invalid_xlsx_structure",
          valid: false,
        };
      }
    } catch (error) {
      return {
        message:
          error instanceof Error ? error.message : "Invalid XLSX archive.",
        reason: "invalid_xlsx_archive",
        valid: false,
      };
    }
    return {
      fileHash: sha256HexBytes(bytes),
      format: "xlsx",
      mimeType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      safeFileName: sanitizeFileStem(trimmedName, "xlsx"),
      size: bytes.byteLength,
      valid: true,
    };
  }

  if (ext === "csv" || ext === "txt") {
    if (isBinarySignature(bytes)) {
      return {
        message: "The selected CSV file contains binary or non-CSV signatures.",
        reason: "magic_byte_mismatch",
        valid: false,
      };
    }
    if (
      normalizedDeclared &&
      normalizedDeclared !== "application/octet-stream" &&
      normalizedDeclared !== "text/csv" &&
      normalizedDeclared !== "text/plain" &&
      normalizedDeclared !== "application/csv" &&
      normalizedDeclared !== "application/vnd.ms-excel"
    ) {
      return {
        message: "Declared MIME type does not match CSV contents.",
        reason: "mime_mismatch",
        valid: false,
      };
    }
    return {
      fileHash: sha256HexBytes(bytes),
      format: "csv",
      mimeType: "text/csv",
      safeFileName: sanitizeFileStem(trimmedName, "csv"),
      size: bytes.byteLength,
      valid: true,
    };
  }

  return {
    message: "Choose a CSV, XLSX, or text-based PDF bank statement.",
    reason: "unsupported_extension",
    valid: false,
  };
}

function detectCsvDelimiter(text: string): string {
  const candidates = [",", ";", "\t"] as const;
  const sampleLines: string[] = [];
  let inQuotes = false;
  let current = "";
  for (let i = 0; i < text.length && sampleLines.length < 15; i += 1) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        current += '""';
        i += 1;
      } else {
        inQuotes = !inQuotes;
        current += ch;
      }
    } else if ((ch === "\n" || ch === "\r") && !inQuotes) {
      if (current.trim().length > 0) sampleLines.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0 && sampleLines.length < 15) {
    sampleLines.push(current);
  }

  let bestDelimiter = ",";
  let bestScore = -1;

  for (const delim of candidates) {
    const counts = sampleLines.map((line) => {
      let count = 1;
      let quoted = false;
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (ch === '"') {
          quoted = !quoted;
        } else if (ch === delim && !quoted) {
          count += 1;
        }
      }
      return count;
    });

    const multiColCounts = counts.filter((c) => c >= 3);
    if (multiColCounts.length === 0) continue;
    const freq = new Map<number, number>();
    for (const c of multiColCounts) freq.set(c, (freq.get(c) ?? 0) + 1);
    const topFreq = Math.max(...freq.values());
    const maxCols = Math.max(...multiColCounts);
    const score = topFreq * 100 + maxCols;
    if (score > bestScore) {
      bestScore = score;
      bestDelimiter = delim;
    }
  }

  return bestDelimiter;
}

function parseDelimitedGrid(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      row.push(cell);
      cell = "";
    } else if ((ch === "\n" || ch === "\r") && !inQuotes) {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell);
      if (row.some((value) => value.trim().length > 0)) {
        rows.push(row);
      }
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.some((value) => value.trim().length > 0)) {
      rows.push(row);
    }
  }

  return rows;
}

function normalizeHeaderName(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9/ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function resolveMappingIndex(
  headers: string[],
  specifier: string | number | undefined,
): number | undefined {
  if (typeof specifier === "number" && Number.isInteger(specifier) && specifier >= 0) {
    return specifier < headers.length ? specifier : undefined;
  }
  if (typeof specifier === "string" && specifier.trim()) {
    const target = normalizeHeaderName(specifier);
    const idx = headers.findIndex((h) => normalizeHeaderName(h) === target);
    if (idx !== -1) return idx;
  }
  return undefined;
}

type ResolvedColumnIndices = Partial<Record<keyof StatementColumnMapping, number>>;

function detectHeaderAndColumns(
  grid: string[][],
  template?: StatementTemplateInput,
): {
  columns: ResolvedColumnIndices;
  headerRowIndex: number;
  headers: string[];
} | null {
  const maxScan = Math.min(grid.length, 25);
  let bestRowIdx = -1;
  let bestScore = -1;
  let bestColumns: ResolvedColumnIndices = {};

  const startIdx =
    template?.headerRowIndex != null && template.headerRowIndex >= 0
      ? template.headerRowIndex
      : 0;
  const endIdx =
    template?.headerRowIndex != null && template.headerRowIndex >= 0
      ? Math.min(grid.length, template.headerRowIndex + 1)
      : maxScan;

  for (let rowIdx = startIdx; rowIdx < endIdx; rowIdx += 1) {
    const row = grid[rowIdx];
    const normalizedCells = row.map(normalizeHeaderName);
    const columns: ResolvedColumnIndices = {};
    let score = 0;

    if (template?.columnMapping) {
      for (const [field] of Object.entries(HEADER_ALIASES) as [
        keyof StatementColumnMapping,
        readonly string[],
      ][]) {
        const mapped = resolveMappingIndex(row, template.columnMapping[field]);
        if (mapped !== undefined) {
          columns[field] = mapped;
          score += 3;
        }
      }
    }

    for (let colIdx = 0; colIdx < normalizedCells.length; colIdx += 1) {
      const cell = normalizedCells[colIdx];
      if (!cell) continue;
      for (const [field, aliases] of Object.entries(HEADER_ALIASES) as [
        keyof StatementColumnMapping,
        readonly string[],
      ][]) {
        if (columns[field] !== undefined) continue;
        if (aliases.includes(cell)) {
          columns[field] = colIdx;
          score += 2;
        }
      }
    }

    const hasDate = columns.date !== undefined;
    const hasDesc = columns.description !== undefined;
    const hasAmount =
      columns.amount !== undefined ||
      columns.debit !== undefined ||
      columns.credit !== undefined;

    if (hasDate && (hasDesc || hasAmount) && score > bestScore) {
      bestScore = score;
      bestRowIdx = rowIdx;
      bestColumns = columns;
    }
  }

  if (bestRowIdx === -1) return null;
  return {
    columns: bestColumns,
    headerRowIndex: bestRowIdx,
    headers: grid[bestRowIdx].map((cell) => sanitizeSpreadsheetCellText(cell).text),
  };
}

function buildRowsFromGrid(
  grid: string[][],
  headerRowIndex: number,
  columns: ResolvedColumnIndices,
): ExtractedStatementRow[] {
  const rows: ExtractedStatementRow[] = [];

  for (let i = headerRowIndex + 1; i < grid.length; i += 1) {
    const rawRow = grid[i];
    const getRaw = (idx: number | undefined): string =>
      idx !== undefined && idx < rawRow.length ? rawRow[idx].trim() : "";

    const rawDate = getRaw(columns.date);
    const rawDesc = getRaw(columns.description);
    const rawDebit = getRaw(columns.debit);
    const rawCredit = getRaw(columns.credit);
    const rawAmount = getRaw(columns.amount);
    const rawBalance = getRaw(columns.balance);
    const rawDirection = getRaw(columns.direction);
    const rawValueDate = getRaw(columns.valueDate);

    if (!rawDate && !rawDesc && !rawDebit && !rawCredit && !rawAmount) {
      continue;
    }
    if (!rawDate && /^(closing|opening|total|summary|page\s+\d+)/i.test(rawDesc)) {
      continue;
    }
    if (!rawDate) continue;

    const sanitizedDesc = sanitizeSpreadsheetCellText(rawDesc);

    rows.push({
      amount: rawAmount || undefined,
      balance: rawBalance || undefined,
      credit: rawCredit || undefined,
      date: sanitizeSpreadsheetCellText(rawDate).text,
      debit: rawDebit || undefined,
      description: sanitizedDesc.text,
      direction: rawDirection ? sanitizeSpreadsheetCellText(rawDirection).text : undefined,
      formulaNeutralized: sanitizedDesc.formulaNeutralized,
      rawDescription: rawDesc,
      rowIndex: rows.length,
      valueDate: rawValueDate
        ? sanitizeSpreadsheetCellText(rawValueDate).text
        : undefined,
    });
  }

  return rows;
}

export function parseCsvStatement(
  input: string | Uint8Array,
  options: { template?: StatementTemplateInput } = {},
): StructuredParseResult {
  const decoded =
    typeof input === "string"
      ? input
      : new TextDecoder("utf-8", { fatal: false }).decode(input);
  const text = decoded.replace(/^\uFEFF/, "");

  if (!text.trim()) {
    return {
      message: "The CSV statement contains no readable rows.",
      ok: false,
      reason: "empty_csv",
      status: "failed",
    };
  }

  const delimiter = options.template?.delimiter || detectCsvDelimiter(text);
  const grid = parseDelimitedGrid(text, delimiter);
  const detected = detectHeaderAndColumns(grid, options.template);

  if (!detected) {
    return {
      message:
        "Could not detect statement Date and Amount/Narration columns. Map columns manually or choose a saved bank template.",
      ok: false,
      reason: "missing_statement_headers",
      status: "failed",
    };
  }

  const rows = buildRowsFromGrid(
    grid,
    detected.headerRowIndex,
    detected.columns,
  );

  return {
    delimiter,
    headers: detected.headers,
    ok: true,
    rows,
  };
}

function decodeXmlEntities(value: string): string {
  return value.replace(
    /&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g,
    (_m, entity: string) => {
      if (entity === "amp") return "&";
      if (entity === "lt") return "<";
      if (entity === "gt") return ">";
      if (entity === "quot") return '"';
      if (entity === "apos") return "'";
      if (entity.startsWith("#x")) {
        const code = Number.parseInt(entity.slice(2), 16);
        return Number.isFinite(code) ? String.fromCodePoint(code) : "";
      }
      if (entity.startsWith("#")) {
        const code = Number.parseInt(entity.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : "";
      }
      return "";
    },
  );
}

function parseXmlAttributes(rawAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z0-9_:-]+)\s*=\s*"([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(rawAttrs)) !== null) {
    attrs[match[1]] = decodeXmlEntities(match[2]);
  }
  return attrs;
}

function columnLettersToIndex(letters: string): number {
  let index = 0;
  for (let i = 0; i < letters.length; i += 1) {
    index = index * 26 + (letters.charCodeAt(i) - 64);
  }
  return index - 1;
}

function excelSerialToIsoDate(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2958465) return null;
  // Excel 1900 date system includes fictitious 1900-02-29 at serial 60.
  const wholeDays = Math.floor(serial);
  const adjustedDays = wholeDays > 59 ? wholeDays - 1 : wholeDays;
  const epochMs = Date.UTC(1899, 11, 31) + adjustedDays * 86_400_000;
  const date = new Date(epochMs);
  if (Number.isNaN(date.getTime())) return null;
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseSharedStringsXml(xml: string | null): string[] {
  if (!xml) return [];
  const items: string[] = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let siMatch: RegExpExecArray | null;
  while ((siMatch = siRe.exec(xml)) !== null) {
    const inner = siMatch[1];
    const parts: string[] = [];
    const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tRe.exec(inner)) !== null) {
      parts.push(decodeXmlEntities(tMatch[1]));
    }
    items.push(parts.join(""));
  }
  return items;
}

function parseDateStyleIndices(stylesXml: string | null): Set<number> {
  const dateStyles = new Set<number>();
  if (!stylesXml) return dateStyles;

  const customDateNumFmtIds = new Set<number>();
  const numFmtRe = /<numFmt\b([^>]*)\/?>/g;
  let nfMatch: RegExpExecArray | null;
  while ((nfMatch = numFmtRe.exec(stylesXml)) !== null) {
    const attrs = parseXmlAttributes(nfMatch[1]);
    const id = Number.parseInt(attrs.numFmtId ?? "", 10);
    const code = (attrs.formatCode ?? "").toLowerCase();
    if (
      Number.isInteger(id) &&
      /[yd]/.test(code.replace(/"[^"]*"/g, ""))
    ) {
      customDateNumFmtIds.add(id);
    }
  }

  const cellXfsMatch = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml);
  if (!cellXfsMatch) return dateStyles;

  const xfRe = /<xf\b([^>]*)(?:\/>|>[\s\S]*?<\/xf>)/g;
  let xfMatch: RegExpExecArray | null;
  let idx = 0;
  while ((xfMatch = xfRe.exec(cellXfsMatch[1])) !== null) {
    const attrs = parseXmlAttributes(xfMatch[1]);
    const numFmtId = Number.parseInt(attrs.numFmtId ?? "0", 10);
    const isBuiltInDate =
      (numFmtId >= 14 && numFmtId <= 22) || (numFmtId >= 45 && numFmtId <= 47);
    if (isBuiltInDate || customDateNumFmtIds.has(numFmtId)) {
      dateStyles.add(idx);
    }
    idx += 1;
  }

  return dateStyles;
}

function parseWorkbookSheets(
  workbookXml: string,
  relsXml: string | null,
): { name: string; path: string }[] {
  const relTargets = new Map<string, string>();
  if (relsXml) {
    const relRe = /<Relationship\b([^>]*)\/?>/g;
    let relMatch: RegExpExecArray | null;
    while ((relMatch = relRe.exec(relsXml)) !== null) {
      const attrs = parseXmlAttributes(relMatch[1]);
      if (attrs.Id && attrs.Target) {
        const cleanTarget = attrs.Target.replace(/^\/+/, "");
        relTargets.set(
          attrs.Id,
          cleanTarget.startsWith("xl/") ? cleanTarget : `xl/${cleanTarget}`,
        );
      }
    }
  }

  const sheets: { name: string; path: string }[] = [];
  const sheetRe = /<sheet\b([^>]*)\/?>/g;
  let sheetMatch: RegExpExecArray | null;
  let fallbackIndex = 1;
  while ((sheetMatch = sheetRe.exec(workbookXml)) !== null) {
    const attrs = parseXmlAttributes(sheetMatch[1]);
    const name = attrs.name ?? `Sheet${fallbackIndex}`;
    const rId = attrs["r:id"];
    const path =
      (rId ? relTargets.get(rId) : undefined) ??
      `xl/worksheets/sheet${fallbackIndex}.xml`;
    sheets.push({ name, path });
    fallbackIndex += 1;
  }
  return sheets;
}

function extractWorksheetGrid(
  sheetXml: string,
  sharedStrings: string[],
  dateStyleIndices: Set<number>,
): string[][] {
  const grid: string[][] = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rowMatch: RegExpExecArray | null;

  while ((rowMatch = rowRe.exec(sheetXml)) !== null) {
    const rowCells: string[] = [];
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cellMatch: RegExpExecArray | null;

    while ((cellMatch = cellRe.exec(rowMatch[1])) !== null) {
      const attrs = parseXmlAttributes(cellMatch[1]);
      const inner = cellMatch[2] ?? "";
      const refMatch = /^([A-Z]+)\d+$/i.exec(attrs.r ?? "");
      const colIndex = refMatch
        ? columnLettersToIndex(refMatch[1].toUpperCase())
        : rowCells.length;

      const cellType = attrs.t ?? "n";
      const styleIdx = Number.parseInt(attrs.s ?? "-1", 10);

      let value = "";
      if (cellType === "inlineStr") {
        const parts: string[] = [];
        const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
        let tMatch: RegExpExecArray | null;
        while ((tMatch = tRe.exec(inner)) !== null) {
          parts.push(decodeXmlEntities(tMatch[1]));
        }
        value = parts.join("");
      } else {
        // Note: <f> formula nodes are intentionally ignored (zero formula evaluation).
        const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner);
        const rawV = vMatch ? decodeXmlEntities(vMatch[1]) : "";
        if (cellType === "s") {
          const strIdx = Number.parseInt(rawV, 10);
          value = Number.isInteger(strIdx) ? (sharedStrings[strIdx] ?? "") : "";
        } else if (cellType === "b") {
          value = rawV === "1" ? "TRUE" : "FALSE";
        } else if (cellType === "str" || cellType === "e") {
          value = rawV;
        } else if (rawV && dateStyleIndices.has(styleIdx)) {
          const serial = Number(rawV);
          value = excelSerialToIsoDate(serial) ?? rawV;
        } else {
          value = rawV;
        }
      }

      while (rowCells.length <= colIndex) rowCells.push("");
      rowCells[colIndex] = value;
    }

    if (rowCells.some((cell) => cell.trim().length > 0)) {
      grid.push(rowCells);
    }
  }

  return grid;
}

export async function parseXlsxStatement(
  bytes: Uint8Array,
  options: { template?: StatementTemplateInput } = {},
): Promise<StructuredParseResult> {
  let entries: Map<string, ZipEntryRecord>;
  try {
    entries = parseZipEntries(bytes);
  } catch (error) {
    return {
      message:
        error instanceof Error ? error.message : "Could not read XLSX archive.",
      ok: false,
      reason: "invalid_xlsx_archive",
      status: "failed",
    };
  }

  for (const key of entries.keys()) {
    if (key.toLowerCase().endsWith("vbaproject.bin")) {
      return {
        message: "Macro-enabled Excel workbooks are blocked for security.",
        ok: false,
        reason: "macro_enabled_workbook_blocked",
        status: "unsupported",
      };
    }
  }

  const workbookXml = await readZipEntryText(entries, "xl/workbook.xml");
  if (!workbookXml) {
    return {
      message: "Workbook metadata missing from XLSX file.",
      ok: false,
      reason: "missing_workbook_xml",
      status: "failed",
    };
  }

  const relsXml = await readZipEntryText(entries, "xl/_rels/workbook.xml.rels");
  const sharedStringsXml = await readZipEntryText(entries, "xl/sharedStrings.xml");
  const stylesXml = await readZipEntryText(entries, "xl/styles.xml");

  const sharedStrings = parseSharedStringsXml(sharedStringsXml);
  const dateStyleIndices = parseDateStyleIndices(stylesXml);
  const sheets = parseWorkbookSheets(workbookXml, relsXml);
  const sheetNames = sheets.map((sheet) => sheet.name);

  if (sheets.length === 0) {
    return {
      message: "No worksheets were found in this XLSX workbook.",
      ok: false,
      reason: "empty_workbook",
      status: "failed",
    };
  }

  const targetSheetName = options.template?.sheetName;
  const candidateSheets = targetSheetName
    ? sheets.filter((s) => s.name === targetSheetName)
    : sheets;

  if (targetSheetName && candidateSheets.length === 0) {
    return {
      message: `Sheet "${targetSheetName}" was not found in this workbook.`,
      ok: false,
      reason: "sheet_not_found",
      status: "failed",
    };
  }

  for (const sheet of candidateSheets) {
    const sheetXml = await readZipEntryText(entries, sheet.path);
    if (!sheetXml) continue;
    const grid = extractWorksheetGrid(sheetXml, sharedStrings, dateStyleIndices);
    const detected = detectHeaderAndColumns(grid, options.template);
    if (detected) {
      return {
        headers: detected.headers,
        ok: true,
        rows: buildRowsFromGrid(
          grid,
          detected.headerRowIndex,
          detected.columns,
        ),
        sheetName: sheet.name,
        sheetNames,
      };
    }
  }

  return {
    message:
      "Could not detect statement Date and Amount/Narration columns in any worksheet.",
    ok: false,
    reason: "missing_statement_headers",
    status: "failed",
  };
}

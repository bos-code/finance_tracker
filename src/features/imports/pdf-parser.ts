import type { StatementColumnMapping } from "@/contracts/backend";

import { inflateZlibBytes } from "./crypto-utils.ts";
import {
  sanitizeSpreadsheetCellText,
  type ExtractedStatementRow,
  type StatementTemplateInput,
} from "./structured-parser.ts";

export type PdfParseResult =
  | {
      headers: string[];
      ok: true;
      pageCount: number;
      rows: ExtractedStatementRow[];
      status: "parsed";
    }
  | {
      message: string;
      ok: false;
      reason:
        | "invalid_pdf"
        | "encrypted_pdf"
        | "scanned_or_image_only_pdf"
        | "missing_statement_headers";
      status: "failed" | "unsupported";
    };

type PdfIndirectObject = {
  body: string;
  dict: string;
  id: number;
  isFlate: boolean;
  streamBytes: Uint8Array | null;
};

type TextSpan = {
  page: number;
  text: string;
  x: number;
  y: number;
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
  ],
  valueDate: ["value date", "val date", "settlement date"],
  description: [
    "description",
    "narration",
    "particulars",
    "remarks",
    "details",
    "memo",
    "transaction details",
  ],
  debit: ["debit", "debits", "withdrawal", "withdrawals", "outflow", "dr"],
  credit: ["credit", "credits", "deposit", "deposits", "inflow", "cr"],
  amount: ["amount", "transaction amount", "value"],
  direction: ["dr/cr", "cr/dr", "type", "dc"],
  balance: ["balance", "running balance", "closing balance", "bal"],
};

function bytesToLatin1(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let result = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    result += String.fromCharCode(...slice);
  }
  return result;
}

function latin1ToBytes(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i += 1) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

function parseIndirectObjects(pdfLatin1: string): Map<number, PdfIndirectObject> {
  const objects = new Map<number, PdfIndirectObject>();
  const objRe = /(\d+)\s+\d+\s+obj\b([\s\S]*?)endobj/g;
  let match: RegExpExecArray | null;

  while ((match = objRe.exec(pdfLatin1)) !== null) {
    const id = Number.parseInt(match[1], 10);
    const body = match[2];
    const streamIdx = body.indexOf("stream");
    let dict = body;
    let streamBytes: Uint8Array | null = null;

    if (streamIdx !== -1) {
      dict = body.slice(0, streamIdx);
      let dataStart = streamIdx + 6;
      if (body[dataStart] === "\r" && body[dataStart + 1] === "\n") {
        dataStart += 2;
      } else if (body[dataStart] === "\n" || body[dataStart] === "\r") {
        dataStart += 1;
      }

      const lenMatch = /\/Length\s+(\d+)\b/.exec(dict);
      const endStreamIdx = body.lastIndexOf("endstream");
      if (lenMatch) {
        const declaredLen = Number.parseInt(lenMatch[1], 10);
        if (
          Number.isFinite(declaredLen) &&
          declaredLen >= 0 &&
          dataStart + declaredLen <= body.length
        ) {
          streamBytes = latin1ToBytes(
            body.slice(dataStart, dataStart + declaredLen),
          );
        }
      }
      if (!streamBytes && endStreamIdx > dataStart) {
        let dataEnd = endStreamIdx;
        if (body[dataEnd - 1] === "\n") dataEnd -= 1;
        if (body[dataEnd - 1] === "\r") dataEnd -= 1;
        streamBytes = latin1ToBytes(body.slice(dataStart, dataEnd));
      }
    }

    const isFlate = /\/Filter\s*(?:\[\s*)?\/FlateDecode\b/.test(dict);
    objects.set(id, { body, dict, id, isFlate, streamBytes });
  }

  return objects;
}

function collectOrderedPageIds(
  objects: Map<number, PdfIndirectObject>,
  pdfLatin1: string,
): number[] {
  const rootMatch = /\/Root\s+(\d+)\s+\d+\s+R/.exec(pdfLatin1);
  if (rootMatch) {
    const rootObj = objects.get(Number.parseInt(rootMatch[1], 10));
    const pagesMatch = rootObj ? /\/Pages\s+(\d+)\s+\d+\s+R/.exec(rootObj.dict) : null;
    if (pagesMatch) {
      const ordered: number[] = [];
      const visited = new Set<number>();

      const walk = (nodeId: number) => {
        if (visited.has(nodeId)) return;
        visited.add(nodeId);
        const node = objects.get(nodeId);
        if (!node) return;
        const kidsMatch = /\/Kids\s*\[([^\]]*)\]/.exec(node.dict);
        if (kidsMatch) {
          const refRe = /(\d+)\s+\d+\s+R/g;
          let ref: RegExpExecArray | null;
          while ((ref = refRe.exec(kidsMatch[1])) !== null) {
            walk(Number.parseInt(ref[1], 10));
          }
        } else if (/\/Type\s*\/Page\b/.test(node.dict)) {
          ordered.push(nodeId);
        }
      };

      walk(Number.parseInt(pagesMatch[1], 10));
      if (ordered.length > 0) return ordered;
    }
  }

  const fallback: number[] = [];
  for (const [id, obj] of objects) {
    if (/\/Type\s*\/Page\b(?!s)/.test(obj.dict)) {
      fallback.push(id);
    }
  }
  return fallback;
}

function resolvePageContentIds(pageObj: PdfIndirectObject): number[] {
  const arrayMatch = /\/Contents\s*\[([^\]]*)\]/.exec(pageObj.dict);
  if (arrayMatch) {
    const ids: number[] = [];
    const refRe = /(\d+)\s+\d+\s+R/g;
    let ref: RegExpExecArray | null;
    while ((ref = refRe.exec(arrayMatch[1])) !== null) {
      ids.push(Number.parseInt(ref[1], 10));
    }
    return ids;
  }
  const singleMatch = /\/Contents\s+(\d+)\s+\d+\s+R/.exec(pageObj.dict);
  return singleMatch ? [Number.parseInt(singleMatch[1], 10)] : [];
}

function decodePdfLiteralString(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    i += 1;
    if (i >= raw.length) break;
    const esc = raw[i];
    if (esc === "n") out += "\n";
    else if (esc === "r") out += "\r";
    else if (esc === "t") out += "\t";
    else if (esc === "b") out += "\b";
    else if (esc === "f") out += "\f";
    else if (esc === "(" || esc === ")" || esc === "\\") out += esc;
    else if (esc === "\r") {
      if (raw[i + 1] === "\n") i += 1;
    } else if (esc === "\n") {
      // line continuation
    } else if (esc >= "0" && esc <= "7") {
      let oct = esc;
      for (let k = 0; k < 2 && i + 1 < raw.length; k += 1) {
        const next = raw[i + 1];
        if (next >= "0" && next <= "7") {
          oct += next;
          i += 1;
        } else {
          break;
        }
      }
      out += String.fromCharCode(Number.parseInt(oct, 8));
    } else {
      out += esc;
    }
  }
  return out;
}

function decodePdfHexString(hexRaw: string): string {
  const hex = hexRaw.replace(/\s+/g, "");
  const padded = hex.length % 2 === 1 ? `${hex}0` : hex;
  const bytes: number[] = [];
  for (let i = 0; i < padded.length; i += 2) {
    bytes.push(Number.parseInt(padded.slice(i, i + 2), 16));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return out;
  }
  return bytes.map((b) => String.fromCharCode(b)).join("");
}

type Matrix6 = [number, number, number, number, number, number];

function multiplyMatrix(m1: Matrix6, m2: Matrix6): Matrix6 {
  return [
    m1[0] * m2[0] + m1[1] * m2[2],
    m1[0] * m2[1] + m1[1] * m2[3],
    m1[2] * m2[0] + m1[3] * m2[2],
    m1[2] * m2[1] + m1[3] * m2[3],
    m1[4] * m2[0] + m1[5] * m2[2] + m2[4],
    m1[4] * m2[1] + m1[5] * m2[3] + m2[5],
  ];
}

type PdfToken =
  | { kind: "string"; value: string }
  | { kind: "number"; value: number }
  | { kind: "array"; items: PdfToken[] }
  | { kind: "op"; value: string };

function tokenizeContentStream(stream: string): PdfToken[] {
  const tokens: PdfToken[] = [];
  let i = 0;

  const skipWsAndComments = () => {
    while (i < stream.length) {
      const ch = stream[i];
      if (ch === "%") {
        while (i < stream.length && stream[i] !== "\n" && stream[i] !== "\r") {
          i += 1;
        }
      } else if (/\s/.test(ch)) {
        i += 1;
      } else {
        break;
      }
    }
  };

  const readLiteral = (): string => {
    i += 1; // skip '('
    let depth = 1;
    let raw = "";
    while (i < stream.length && depth > 0) {
      const ch = stream[i];
      if (ch === "\\") {
        raw += ch;
        i += 1;
        if (i < stream.length) {
          raw += stream[i];
          i += 1;
        }
        continue;
      }
      if (ch === "(") depth += 1;
      else if (ch === ")") {
        depth -= 1;
        if (depth === 0) {
          i += 1;
          break;
        }
      }
      raw += ch;
      i += 1;
    }
    return decodePdfLiteralString(raw);
  };

  const readToken = (): PdfToken | null => {
    skipWsAndComments();
    if (i >= stream.length) return null;
    const ch = stream[i];

    if (ch === "(") {
      return { kind: "string", value: readLiteral() };
    }
    if (ch === "<") {
      if (stream[i + 1] === "<") {
        i += 2;
        return { kind: "op", value: "<<" };
      }
      const end = stream.indexOf(">", i + 1);
      if (end === -1) {
        i = stream.length;
        return null;
      }
      const hex = stream.slice(i + 1, end);
      i = end + 1;
      return { kind: "string", value: decodePdfHexString(hex) };
    }
    if (ch === "[") {
      i += 1;
      const items: PdfToken[] = [];
      while (i < stream.length) {
        skipWsAndComments();
        if (i >= stream.length || stream[i] === "]") {
          i += 1;
          break;
        }
        const item = readToken();
        if (item) items.push(item);
      }
      return { kind: "array", items };
    }
    if (ch === "/" || ch === ">" || ch === "]") {
      let word = ch;
      i += 1;
      while (i < stream.length && !/[\s()<>[\]{}/%]/.test(stream[i])) {
        word += stream[i];
        i += 1;
      }
      return { kind: "op", value: word };
    }

    let word = "";
    while (i < stream.length && !/[\s()<>[\]{}/%]/.test(stream[i])) {
      word += stream[i];
      i += 1;
    }
    if (!word) {
      i += 1;
      return null;
    }
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(word)) {
      return { kind: "number", value: Number(word) };
    }
    return { kind: "op", value: word };
  };

  while (i < stream.length) {
    const token = readToken();
    if (token) tokens.push(token);
  }

  return tokens;
}

function extractTextSpansFromStream(stream: string, page: number): TextSpan[] {
  const tokens = tokenizeContentStream(stream);
  const spans: TextSpan[] = [];
  const operands: PdfToken[] = [];

  const ctmStack: Matrix6[] = [];
  let ctm: Matrix6 = [1, 0, 0, 1, 0, 0];
  let tm: Matrix6 = [1, 0, 0, 1, 0, 0];
  let tlm: Matrix6 = [1, 0, 0, 1, 0, 0];
  let leading = 12;

  const numArg = (offsetFromEnd: number): number => {
    const tok = operands[operands.length - offsetFromEnd];
    return tok && tok.kind === "number" ? tok.value : 0;
  };

  const emitText = (rawText: string) => {
    const cleaned = rawText.replace(/\u0000/g, "").replace(/\s+/g, " ").trim();
    if (!cleaned) return;
    const effective = multiplyMatrix(ctm, tm);
    spans.push({
      page,
      text: cleaned,
      x: Number(effective[4].toFixed(2)),
      y: Number(effective[5].toFixed(2)),
    });
  };

  for (const token of tokens) {
    if (token.kind !== "op") {
      operands.push(token);
      continue;
    }

    const op = token.value;
    if (op === "q") {
      ctmStack.push([...ctm]);
    } else if (op === "Q") {
      const prev = ctmStack.pop();
      if (prev) ctm = prev;
    } else if (op === "cm" && operands.length >= 6) {
      const m: Matrix6 = [
        numArg(6),
        numArg(5),
        numArg(4),
        numArg(3),
        numArg(2),
        numArg(1),
      ];
      ctm = multiplyMatrix(ctm, m);
    } else if (op === "BT") {
      tm = [1, 0, 0, 1, 0, 0];
      tlm = [1, 0, 0, 1, 0, 0];
    } else if (op === "TL" && operands.length >= 1) {
      leading = numArg(1);
    } else if (op === "Tm" && operands.length >= 6) {
      tm = [
        numArg(6),
        numArg(5),
        numArg(4),
        numArg(3),
        numArg(2),
        numArg(1),
      ];
      tlm = [...tm];
    } else if (op === "Td" && operands.length >= 2) {
      const tx = numArg(2);
      const ty = numArg(1);
      tlm = multiplyMatrix([1, 0, 0, 1, tx, ty], tlm);
      tm = [...tlm];
    } else if (op === "TD" && operands.length >= 2) {
      const tx = numArg(2);
      const ty = numArg(1);
      leading = -ty;
      tlm = multiplyMatrix([1, 0, 0, 1, tx, ty], tlm);
      tm = [...tlm];
    } else if (op === "T*") {
      tlm = multiplyMatrix([1, 0, 0, 1, 0, -leading], tlm);
      tm = [...tlm];
    } else if (op === "Tj" && operands.length >= 1) {
      const arg = operands[operands.length - 1];
      if (arg.kind === "string") emitText(arg.value);
    } else if (op === "TJ" && operands.length >= 1) {
      const arg = operands[operands.length - 1];
      if (arg.kind === "array") {
        let joined = "";
        for (const item of arg.items) {
          if (item.kind === "string") {
            joined += item.value;
          } else if (item.kind === "number" && item.value <= -100) {
            if (!joined.endsWith(" ")) joined += " ";
          }
        }
        emitText(joined);
      }
    } else if (op === "'" && operands.length >= 1) {
      tlm = multiplyMatrix([1, 0, 0, 1, 0, -leading], tlm);
      tm = [...tlm];
      const arg = operands[operands.length - 1];
      if (arg.kind === "string") emitText(arg.value);
    } else if (op === '"' && operands.length >= 3) {
      tlm = multiplyMatrix([1, 0, 0, 1, 0, -leading], tlm);
      tm = [...tlm];
      const arg = operands[operands.length - 1];
      if (arg.kind === "string") emitText(arg.value);
    }

    operands.length = 0;
  }

  return spans;
}

type VisualLine = {
  page: number;
  spans: TextSpan[];
  y: number;
};

function groupSpansIntoLines(spans: TextSpan[]): VisualLine[] {
  const byPage = new Map<number, TextSpan[]>();
  for (const span of spans) {
    const list = byPage.get(span.page) ?? [];
    list.push(span);
    byPage.set(span.page, list);
  }

  const lines: VisualLine[] = [];
  const pages = [...byPage.keys()].sort((a, b) => a - b);

  for (const page of pages) {
    const pageSpans = (byPage.get(page) ?? []).sort((a, b) =>
      Math.abs(b.y - a.y) > 2.5 ? b.y - a.y : a.x - b.x,
    );
    for (const span of pageSpans) {
      const last = lines[lines.length - 1];
      if (last && last.page === page && Math.abs(last.y - span.y) <= 2.5) {
        last.spans.push(span);
      } else {
        lines.push({ page, spans: [span], y: span.y });
      }
    }
  }

  for (const line of lines) {
    line.spans.sort((a, b) => a.x - b.x);
  }
  return lines;
}

function normalizeHeader(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9/ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

type ColumnAnchor = {
  field: keyof StatementColumnMapping;
  headerText: string;
  x: number;
};

function detectHeaderLine(
  lines: VisualLine[],
  template?: StatementTemplateInput,
): { anchors: ColumnAnchor[]; lineIndex: number } | null {
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const anchors: ColumnAnchor[] = [];
    const usedFields = new Set<keyof StatementColumnMapping>();

    for (const span of line.spans) {
      const normalized = normalizeHeader(span.text);
      if (!normalized) continue;

      if (template?.columnMapping) {
        for (const [field, spec] of Object.entries(template.columnMapping) as [
          keyof StatementColumnMapping,
          string | number | undefined,
        ][]) {
          if (
            typeof spec === "string" &&
            !usedFields.has(field) &&
            normalizeHeader(spec) === normalized
          ) {
            anchors.push({ field, headerText: span.text, x: span.x });
            usedFields.add(field);
          }
        }
      }

      for (const [field, aliases] of Object.entries(HEADER_ALIASES) as [
        keyof StatementColumnMapping,
        readonly string[],
      ][]) {
        if (usedFields.has(field)) continue;
        if (aliases.includes(normalized)) {
          anchors.push({ field, headerText: span.text, x: span.x });
          usedFields.add(field);
          break;
        }
      }
    }

    const hasDate = usedFields.has("date");
    const hasAmountOrDesc =
      usedFields.has("description") ||
      usedFields.has("debit") ||
      usedFields.has("credit") ||
      usedFields.has("amount");

    if (hasDate && hasAmountOrDesc && anchors.length >= 2) {
      anchors.sort((a, b) => a.x - b.x);
      return { anchors, lineIndex: i };
    }
  }

  return null;
}

function isRepeatingHeaderLine(
  line: VisualLine,
  anchors: ColumnAnchor[],
): boolean {
  if (line.spans.length < 2) return false;
  let matches = 0;
  for (const span of line.spans) {
    const norm = normalizeHeader(span.text);
    if (anchors.some((a) => normalizeHeader(a.headerText) === norm)) {
      matches += 1;
    }
  }
  return matches >= Math.min(anchors.length, 3);
}

function isPageNoiseLine(lineText: string): boolean {
  return /^(page\s+\d+(\s+of\s+\d+)?|statement\s+period|account\s+(number|no)|opening\s+balance|closing\s+balance|continued\s+on\s+next\s+page)/i.test(
    lineText.trim(),
  );
}

function assignSpanToField(
  span: TextSpan,
  anchors: ColumnAnchor[],
): keyof StatementColumnMapping {
  let bestField = anchors[0].field;
  let bestDist = Infinity;

  for (let i = 0; i < anchors.length; i += 1) {
    const anchor = anchors[i];
    const nextX = i + 1 < anchors.length ? anchors[i + 1].x : Infinity;
    if (span.x >= anchor.x - 20 && span.x < (anchor.x + nextX) / 2 + 15) {
      return anchor.field;
    }
    const dist = Math.abs(span.x - anchor.x);
    if (dist < bestDist) {
      bestDist = dist;
      bestField = anchor.field;
    }
  }

  return bestField;
}

function looksLikeDateCell(value: string): boolean {
  const trimmed = value.trim();
  return (
    /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(trimmed) ||
    /^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/.test(trimmed) ||
    /^\d{1,2}[-\s/][A-Za-z]{3,9}[-\s/]\d{2,4}$/.test(trimmed)
  );
}

export async function parsePdfStatement(
  bytes: Uint8Array,
  options: { template?: StatementTemplateInput } = {},
): Promise<PdfParseResult> {
  if (
    bytes.length < 5 ||
    bytes[0] !== 0x25 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x44 ||
    bytes[3] !== 0x46 ||
    bytes[4] !== 0x2d
  ) {
    return {
      message: "The file is not a valid PDF document.",
      ok: false,
      reason: "invalid_pdf",
      status: "failed",
    };
  }

  const pdfLatin1 = bytesToLatin1(bytes);
  if (/\/Encrypt\b/.test(pdfLatin1)) {
    return {
      message:
        "Password-protected or encrypted PDFs cannot be parsed automatically. Export an unlocked CSV/XLSX/PDF or enter transactions manually.",
      ok: false,
      reason: "encrypted_pdf",
      status: "unsupported",
    };
  }

  const objects = parseIndirectObjects(pdfLatin1);
  const pageIds = collectOrderedPageIds(objects, pdfLatin1);
  if (pageIds.length === 0) {
    return {
      message: "No readable pages were found in this PDF document.",
      ok: false,
      reason: "invalid_pdf",
      status: "failed",
    };
  }

  const allSpans: TextSpan[] = [];
  let hasImageOperators = false;

  for (let pIdx = 0; pIdx < pageIds.length; pIdx += 1) {
    const pageObj = objects.get(pageIds[pIdx]);
    if (!pageObj) continue;
    const contentIds = resolvePageContentIds(pageObj);
    if (/\/XObject\b/.test(pageObj.dict) && /\/Image\b/.test(pdfLatin1)) {
      hasImageOperators = true;
    }

    for (const contentId of contentIds) {
      const contentObj = objects.get(contentId);
      if (!contentObj?.streamBytes) continue;
      let streamBytes = contentObj.streamBytes;
      if (contentObj.isFlate) {
        try {
          streamBytes = await inflateZlibBytes(streamBytes);
        } catch {
          continue;
        }
      }
      const decodedStream = bytesToLatin1(streamBytes);
      if (/\bDo\b/.test(decodedStream) && !/\bBT\b/.test(decodedStream)) {
        hasImageOperators = true;
      }
      allSpans.push(...extractTextSpansFromStream(decodedStream, pIdx + 1));
    }
  }

  const totalChars = allSpans.reduce((acc, s) => acc + s.text.trim().length, 0);
  if (totalChars === 0 || (totalChars < 12 && hasImageOperators)) {
    return {
      message:
        "This PDF appears to be a scanned or image-only document with no selectable text layer. Export a digital CSV/XLSX/text PDF from your bank or enter manually.",
      ok: false,
      reason: "scanned_or_image_only_pdf",
      status: "unsupported",
    };
  }

  const lines = groupSpansIntoLines(allSpans);
  const headerInfo = detectHeaderLine(lines, options.template);
  if (!headerInfo) {
    return {
      message:
        "Could not detect transaction table columns in this text PDF. Try CSV/XLSX export or map columns manually.",
      ok: false,
      reason: "missing_statement_headers",
      status: "failed",
    };
  }

  const { anchors, lineIndex } = headerInfo;
  const rows: ExtractedStatementRow[] = [];

  for (let i = lineIndex + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (isRepeatingHeaderLine(line, anchors)) continue;

    const joinedLine = line.spans.map((s) => s.text).join(" ");
    if (isPageNoiseLine(joinedLine)) continue;

    const bucket: Partial<Record<keyof StatementColumnMapping, string>> = {};
    for (const span of line.spans) {
      const field = assignSpanToField(span, anchors);
      bucket[field] = bucket[field] ? `${bucket[field]} ${span.text}` : span.text;
    }

    const rawDate = (bucket.date ?? "").trim();
    const rawDesc = (bucket.description ?? "").trim();
    const rawDebit = (bucket.debit ?? "").trim();
    const rawCredit = (bucket.credit ?? "").trim();
    const rawAmount = (bucket.amount ?? "").trim();
    const rawBalance = (bucket.balance ?? "").trim();
    const rawDirection = (bucket.direction ?? "").trim();
    const rawValueDate = (bucket.valueDate ?? "").trim();

    if (looksLikeDateCell(rawDate)) {
      const sanitized = sanitizeSpreadsheetCellText(rawDesc);
      rows.push({
        amount: rawAmount || undefined,
        balance: rawBalance || undefined,
        credit: rawCredit || undefined,
        date: rawDate,
        debit: rawDebit || undefined,
        description: sanitized.text,
        direction: rawDirection || undefined,
        formulaNeutralized: sanitized.formulaNeutralized,
        rawDescription: rawDesc,
        rowIndex: rows.length,
        valueDate: rawValueDate || undefined,
      });
    } else if (
      rows.length > 0 &&
      !rawDate &&
      !rawDebit &&
      !rawCredit &&
      !rawAmount &&
      !rawBalance
    ) {
      const continuationText = (rawDesc || joinedLine).trim();
      if (
        continuationText &&
        !isPageNoiseLine(continuationText) &&
        !/^[A-Z0-9\s]+BANK STATEMENT$/i.test(continuationText)
      ) {
        const prev = rows[rows.length - 1];
        const mergedRaw = `${prev.rawDescription} ${continuationText}`.trim();
        const sanitized = sanitizeSpreadsheetCellText(mergedRaw);
        prev.rawDescription = mergedRaw;
        prev.description = sanitized.text;
        prev.formulaNeutralized =
          prev.formulaNeutralized || sanitized.formulaNeutralized;
      }
    }
  }

  return {
    headers: anchors.map((a) => a.headerText),
    ok: true,
    pageCount: pageIds.length,
    rows,
    status: "parsed",
  };
}

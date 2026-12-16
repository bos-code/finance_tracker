import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import crypto from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import zlib from "node:zlib";

import {
  TRANSACTION_SOURCES,
  formatTransactionSourceLabel,
  isTransactionSource,
} from "../../src/contracts/backend.ts";
import { categorizeStatementRow } from "../../src/features/imports/category-rules.ts";
import {
  inflateRawPure,
  sha256HexBytes,
} from "../../src/features/imports/crypto-utils.ts";
import {
  computeRowFingerprint,
  reconcileStatementRows,
} from "../../src/features/imports/deduplication.ts";
import { parseAndReconcileStatement } from "../../src/features/imports/index.ts";
import {
  parseStatementAmount,
  parseStatementDate,
  verifyRunningBalances,
} from "../../src/features/imports/normalizer.ts";
import { parsePdfStatement } from "../../src/features/imports/pdf-parser.ts";
import {
  parseCsvStatement,
  parseXlsxStatement,
  sanitizeSpreadsheetCellText,
  validateStatementUpload,
} from "../../src/features/imports/structured-parser.ts";

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.name, "utf8");
    const rawData = Buffer.isBuffer(entry.data)
      ? entry.data
      : Buffer.from(entry.data, "utf8");
    const compressed = entry.store
      ? rawData
      : zlib.deflateRawSync(rawData);
    const method = entry.store ? 0 : 8;
    const crc = crc32(rawData);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBytes.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBytes, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBytes.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBytes);
    offset += localHeader.length + nameBytes.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return new Uint8Array(Buffer.concat([...localParts, centralDir, eocd]));
}

function buildMinimalXlsx({ sheets, sharedStrings = [], includeMacros = false }) {
  const entries = [
    {
      name: "[Content_Types].xml",
      data: `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
</Types>`,
    },
    {
      name: "_rels/.rels",
      data: `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
    },
    {
      name: "xl/workbook.xml",
      data: `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${sheets
      .map(
        (sheet, idx) =>
          `<sheet name="${sheet.name}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`,
      )
      .join("")}
  </sheets>
</workbook>`,
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheets
    .map(
      (_sheet, idx) =>
        `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`,
    )
    .join("")}
  <Relationship Id="rId99" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
</Relationships>`,
    },
    {
      name: "xl/sharedStrings.xml",
      data: `<?xml version="1.0" encoding="UTF-8"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">
  ${sharedStrings.map((text) => `<si><t>${text}</t></si>`).join("")}
</sst>`,
    },
    {
      name: "xl/styles.xml",
      data: `<?xml version="1.0" encoding="UTF-8"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0"/>
    <xf numFmtId="14" fontId="0"/>
  </cellXfs>
</styleSheet>`,
    },
    ...sheets.map((sheet, idx) => ({
      name: `xl/worksheets/sheet${idx + 1}.xml`,
      data: sheet.xml,
    })),
  ];

  if (includeMacros) {
    entries.push({ name: "xl/vbaProject.bin", data: Buffer.from("MACRO_DATA") });
  }

  return buildZipBuffer(entries);
}

function buildTextPdf(pageStreams, { encrypted = false } = {}) {
  const objects = [];
  const addObj = (body) => {
    const id = objects.length + 1;
    objects.push({ id, body });
    return id;
  };

  const catalogId = addObj(""); // 1
  const pagesId = addObj(""); // 2
  const fontId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const pageIds = [];

  for (const streamText of pageStreams) {
    const compressed = zlib.deflateSync(Buffer.from(streamText, "latin1"));
    const contentId = addObj(
      Buffer.concat([
        Buffer.from(`<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`, "latin1"),
        compressed,
        Buffer.from("\nendstream", "latin1"),
      ]),
    );
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> >> /MediaBox [0 0 612 792] /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }

  objects[catalogId - 1].body = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1].body = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

  let encryptId = null;
  if (encrypted) {
    encryptId = addObj("<< /Filter /Standard /V 2 /R 3 /Length 128 >>");
  }

  const chunks = [Buffer.from("%PDF-1.4\n", "latin1")];
  const offsets = [0];
  let cursor = chunks[0].length;

  for (const obj of objects) {
    offsets.push(cursor);
    const head = Buffer.from(`${obj.id} 0 obj\n`, "latin1");
    const body = Buffer.isBuffer(obj.body)
      ? obj.body
      : Buffer.from(obj.body, "latin1");
    const tail = Buffer.from("\nendobj\n", "latin1");
    chunks.push(head, body, tail);
    cursor += head.length + body.length + tail.length;
  }

  const xrefStart = cursor;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i < offsets.length; i += 1) {
    xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R${
    encryptId ? ` /Encrypt ${encryptId} 0 R` : ""
  } >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(Buffer.from(xrefLines.join("") + trailer, "latin1"));

  return new Uint8Array(Buffer.concat(chunks));
}

function buildScannedImagePdf() {
  const imageStream = "<< /Type /XObject /Subtype /Image /Width 100 /Height 100 /Length 4 >>\nstream\nABCD\nendstream";
  const contentStream = "q 500 0 0 700 50 50 cm /Im1 Do Q";
  const raw = `%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im1 5 0 R >> >> /MediaBox [0 0 612 792] /Contents 4 0 R >>
endobj
4 0 obj
<< /Length ${contentStream.length} >>
stream
${contentStream}
endobj
5 0 obj
${imageStream}
endobj
trailer
<< /Size 6 /Root 1 0 R >>
startxref
0
%%EOF`;
  return new Uint8Array(Buffer.from(raw, "latin1"));
}

test("#46 upload validation enforces magic bytes, extension integrity, macro blocking, and formula sanitization", async () => {
  const fakePdfAsCsv = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
  const badCsv = await validateStatementUpload({
    bytes: fakePdfAsCsv,
    declaredMimeType: "text/csv",
    fileName: "statement.csv",
  });
  assert.equal(badCsv.valid, false);

  const macroXlsx = buildMinimalXlsx({
    includeMacros: true,
    sheets: [{ name: "Sheet1", xml: `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>` }],
  });
  const badMacro = await validateStatementUpload({
    bytes: macroXlsx,
    declaredMimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    fileName: "statement.xlsx",
  });
  assert.equal(badMacro.valid, false);
  assert.match(badMacro.reason, /macro/i);

  const payloads = [
    "=CMD|'/C calc'!A0",
    "+SUM(A1:A5)",
    "-2+3+cmd|' /C calc'!A0",
    "@SUM(1+1)*cmd|' /C calc'!A0",
    "\t=HYPERLINK(\"http://evil.example\")",
  ];
  for (const payload of payloads) {
    const sanitized = sanitizeSpreadsheetCellText(payload);
    assert.equal(sanitized.formulaNeutralized, true);
    assert.ok(!sanitized.text.startsWith("="));
    assert.ok(!sanitized.text.startsWith("+"));
    assert.ok(!sanitized.text.startsWith("-"));
    assert.ok(!sanitized.text.startsWith("@"));
    assert.ok(!sanitized.text.startsWith("\t"));
  }
});

test("#46/#47 encrypted and scanned/image-only PDFs fail cleanly into explicit unsupported state", async () => {
  const encryptedPdf = buildTextPdf(["BT /F1 10 Tf 50 700 Td (Date Description) Tj ET"], {
    encrypted: true,
  });
  const encryptedResult = await parsePdfStatement(encryptedPdf);
  assert.equal(encryptedResult.ok, false);
  assert.equal(encryptedResult.status, "unsupported");
  assert.equal(encryptedResult.reason, "encrypted_pdf");

  const scannedPdf = buildScannedImagePdf();
  const scannedResult = await parsePdfStatement(scannedPdf);
  assert.equal(scannedResult.ok, false);
  assert.equal(scannedResult.status, "unsupported");
  assert.equal(scannedResult.reason, "scanned_or_image_only_pdf");
});

test("#47 Layer 1 CSV parser handles BOM, semicolon/tab delimiters, quoted multiline narration, formulas, and templates", () => {
  const csvWithBom =
    "\uFEFF" +
    "Account Statement - GTBank\n" +
    "Posting Date;Narration;Debit;Credit;Running Balance\n" +
    '15/11/2026;"POS PURCHASE\nCHICKEN REPUBLIC LEKKI";5,500.00;;94,500.00\n' +
    '16/11/2026;"=CMD|\'/C calc\'!A0";1,000.00;;93,500.00\n' +
    "17/11/2026;SALARY NOVEMBER;;250,000.00;343,500.00\n";

  const parsed = parseCsvStatement(csvWithBom);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.delimiter, ";");
  assert.equal(parsed.rows.length, 3);
  assert.match(parsed.rows[0].description, /POS PURCHASE\s+CHICKEN REPUBLIC LEKKI/);
  assert.equal(parsed.rows[1].formulaNeutralized, true);
  assert.ok(!parsed.rows[1].description.startsWith("="));
  assert.match(parsed.rows[1].description, /CMD/);

  const tabCsv =
    "Txn Date\tDetails\tOutflow\tInflow\tBal\n" +
    "2026-11-18\tUber Trip\t3200\t\t340300\n";
  const templated = parseCsvStatement(tabCsv, {
    template: {
      columnMapping: {
        balance: "Bal",
        credit: "Inflow",
        date: "Txn Date",
        debit: "Outflow",
        description: "Details",
      },
      delimiter: "\t",
    },
  });
  assert.equal(templated.ok, true);
  assert.equal(templated.delimiter, "\t");
  assert.equal(templated.rows[0].debit, "3200");
});

test("#47 Layer 1 pure-TS XLSX parser extracts multi-sheet OOXML workbooks without executing formulas", async () => {
  const xlsxBytes = buildMinimalXlsx({
    sharedStrings: [
      "Date",
      "Description",
      "Debit",
      "Credit",
      "Balance",
      "POS Chicken Republic",
      "=CMD|'/C calc'!A0",
      "November Payroll",
    ],
    sheets: [
      {
        name: "Summary",
        xml: `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="A1" t="inlineStr"><is><t>Account Summary Only</t></is></c></row>
  </sheetData>
</worksheet>`,
      },
      {
        name: "Transactions",
        xml: `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="s"><v>0</v></c>
      <c r="B1" t="s"><v>1</v></c>
      <c r="C1" t="s"><v>2</v></c>
      <c r="D1" t="s"><v>3</v></c>
      <c r="E1" t="s"><v>4</v></c>
    </row>
    <row r="2">
      <c r="A2" s="1"><v>46341</v></c>
      <c r="B2" t="s"><v>5</v></c>
      <c r="C2"><v>5000</v></c>
      <c r="E2"><v>95000</v></c>
    </row>
    <row r="3">
      <c r="A3" t="inlineStr"><is><t>16-Nov-2026</t></is></c>
      <c r="B3" t="s"><v>6</v></c>
      <c r="C3"><f>CMD|'/C calc'!A0</f><v>1200</v></c>
      <c r="E3"><v>93800</v></c>
    </row>
    <row r="4">
      <c r="A4" t="inlineStr"><is><t>17/11/2026</t></is></c>
      <c r="B4" t="s"><v>7</v></c>
      <c r="D4"><v>100000</v></c>
      <c r="E4"><v>193800</v></c>
    </row>
  </sheetData>
</worksheet>`,
      },
    ],
  });

  const parsed = await parseXlsxStatement(xlsxBytes, {
    template: { sheetName: "Transactions" },
  });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.sheetName, "Transactions");
  assert.deepEqual(parsed.sheetNames, ["Summary", "Transactions"]);
  assert.equal(parsed.rows.length, 3);
  assert.equal(parsed.rows[0].date, "2026-11-15");
  assert.equal(parsed.rows[0].debit, "5000");
  assert.equal(parsed.rows[1].formulaNeutralized, true);
  assert.ok(!parsed.rows[1].description.startsWith("="));
  assert.equal(parsed.rows[2].credit, "100000");
});

test("#47 Layer 2 PDF parser extracts multi-page FlateDecode streams, strips repeating headers, and stitches wrapped narration", async () => {
  const page1 = [
    "BT /F1 10 Tf",
    "1 0 0 1 40 740 Tm (ZENITH BANK STATEMENT) Tj",
    "1 0 0 1 40 700 Tm (Date) Tj",
    "1 0 0 1 130 700 Tm (Narration) Tj",
    "1 0 0 1 350 700 Tm (Debit) Tj",
    "1 0 0 1 430 700 Tm (Credit) Tj",
    "1 0 0 1 510 700 Tm (Balance) Tj",
    "1 0 0 1 40 675 Tm (15-Nov-2026) Tj",
    "1 0 0 1 130 675 Tm [(POS PURCHASE) -120 ( SHOPRITE)] TJ",
    "1 0 0 1 350 675 Tm (12,500.00) Tj",
    "1 0 0 1 510 675 Tm (87,500.00) Tj",
    "1 0 0 1 130 660 Tm (VICTORIA ISLAND LAGOS) Tj",
    "1 0 0 1 40 40 Tm (Page 1 of 2) Tj",
    "ET",
  ].join("\n");

  const page2 = [
    "BT /F1 10 Tf",
    "1 0 0 1 40 740 Tm (ZENITH BANK STATEMENT) Tj",
    "1 0 0 1 40 700 Tm (Date) Tj",
    "1 0 0 1 130 700 Tm (Narration) Tj",
    "1 0 0 1 350 700 Tm (Debit) Tj",
    "1 0 0 1 430 700 Tm (Credit) Tj",
    "1 0 0 1 510 700 Tm (Balance) Tj",
    "1 0 0 1 40 675 Tm (16-Nov-2026) Tj",
    "1 0 0 1 130 675 Tm (NIP TRANSFER SALARY) Tj",
    "1 0 0 1 430 675 Tm (150,000.00) Tj",
    "1 0 0 1 510 675 Tm (237,500.00) Tj",
    "1 0 0 1 40 40 Tm (Page 2 of 2) Tj",
    "ET",
  ].join("\n");

  const pdfBytes = buildTextPdf([page1, page2]);
  const parsed = await parsePdfStatement(pdfBytes);

  assert.equal(parsed.ok, true);
  assert.equal(parsed.pageCount, 2);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].date, "15-Nov-2026");
  assert.equal(parsed.rows[0].debit, "12,500.00");
  assert.equal(parsed.rows[0].balance, "87,500.00");
  assert.match(parsed.rows[0].description, /POS PURCHASE SHOPRITE/);
  assert.match(parsed.rows[0].description, /VICTORIA ISLAND LAGOS/);
  assert.equal(parsed.rows[1].date, "16-Nov-2026");
  assert.equal(parsed.rows[1].credit, "150,000.00");
  assert.equal(parsed.rows[1].balance, "237,500.00");
});

test("#48/#49 normalizer handles date ambiguity, Dr/Cr/parentheses amounts, and ascending/descending balance verification", () => {
  assert.deepEqual(parseStatementDate("25/11/2026"), {
    isoDate: "2026-11-25",
    ok: true,
  });
  assert.deepEqual(parseStatementDate("15-Nov-2026"), {
    isoDate: "2026-11-15",
    ok: true,
  });
  assert.deepEqual(parseStatementDate("2026-11-15"), {
    isoDate: "2026-11-15",
    ok: true,
  });
  const ambiguous = parseStatementDate("03/04/2026");
  assert.equal(ambiguous.ok, false);
  assert.equal(ambiguous.reason, "ambiguous_date");

  assert.deepEqual(parseStatementDate("03/04/2026", { dateOrder: "DMY" }), {
    isoDate: "2026-04-03",
    ok: true,
  });
  assert.deepEqual(parseStatementDate("03/04/2026", { dateOrder: "MDY" }), {
    isoDate: "2026-03-04",
    ok: true,
  });

  assert.deepEqual(parseStatementAmount("(1,250.55)"), {
    amount: 1250.55,
    isNegative: true,
    minorUnits: 125055,
    ok: true,
    polarityHint: "debit",
  });
  assert.deepEqual(parseStatementAmount("₦42,000.10 Cr"), {
    amount: 42000.1,
    isNegative: false,
    minorUnits: 4200010,
    ok: true,
    polarityHint: "credit",
  });

  const descendingVerified = verifyRunningBalances([
    {
      balanceMinor: 23750000,
      creditMinor: 15000000,
      debitMinor: 0,
      rowIndex: 0,
      transactionDate: "2026-11-16",
    },
    {
      balanceMinor: 8750000,
      creditMinor: 0,
      debitMinor: 1250000,
      rowIndex: 1,
      transactionDate: "2026-11-15",
    },
  ]);
  assert.equal(descendingVerified.status, "verified");
  assert.equal(descendingVerified.order, "descending");

  const mismatchCheck = verifyRunningBalances([
    {
      balanceMinor: 100000,
      creditMinor: 0,
      debitMinor: 5000,
      rowIndex: 0,
      transactionDate: "2026-11-15",
    },
    {
      balanceMinor: 90000,
      creditMinor: 0,
      debitMinor: 5000,
      rowIndex: 1,
      transactionDate: "2026-11-16",
    },
  ]);
  assert.equal(mismatchCheck.status, "failed");
  assert.equal(mismatchCheck.mismatches.length, 1);

  const missingBalances = verifyRunningBalances([
    {
      balanceMinor: null,
      creditMinor: 0,
      debitMinor: 5000,
      rowIndex: 0,
      transactionDate: "2026-11-15",
    },
    {
      balanceMinor: 90000,
      creditMinor: 0,
      debitMinor: 5000,
      rowIndex: 1,
      transactionDate: "2026-11-16",
    },
  ]);
  assert.equal(missingBalances.status, "incomplete");
});

test("#50/#51 1-to-1 deduplication preserves legitimate same-day duplicates and matches overlapping periods identically", async () => {
  const csvPeriod1 =
    "Date,Description,Debit,Credit,Balance\n" +
    "2026-11-10,POS Chicken Republic,5000,,95000\n" +
    "2026-11-10,POS Chicken Republic,5000,,90000\n" +
    "2026-11-11,Bolt Ride,2500,,87500\n";

  const firstImport = await parseAndReconcileStatement({
    accountId: "acc-1",
    bytes: new TextEncoder().encode(csvPeriod1),
    currencyCode: "NGN",
    existingTransactions: [
      {
        account_id: "acc-1",
        amount: 5000,
        id: "tx-manual-1",
        note: "Chicken Republic",
        transaction_date: "2026-11-10",
        type: "Expenditure",
      },
    ],
    fileName: "nov-1-15.csv",
    mimeType: "text/csv",
  });

  assert.equal(firstImport.ok, true);
  assert.equal(firstImport.balanceCheck.status, "verified");
  assert.equal(firstImport.rows.length, 3);
  assert.equal(firstImport.rows[0].occurrenceIndex, 1);
  assert.equal(firstImport.rows[1].occurrenceIndex, 2);
  assert.notEqual(firstImport.rows[0].fingerprint, firstImport.rows[1].fingerprint);
  // 1-to-1: only one manual transaction exists, so row 0 matches it and row 1 stays new!
  assert.equal(firstImport.rows[0].matchStatus, "matched");
  assert.equal(firstImport.rows[0].matchedTransactionId, "tx-manual-1");
  assert.equal(firstImport.rows[1].matchStatus, "new");
  assert.equal(firstImport.rows[2].matchStatus, "new");

  // Now simulate overlapping statement period (Nov 10 - Nov 20) after all 3 were imported
  const csvOverlapping =
    "Date,Description,Debit,Credit,Balance\n" +
    "2026-11-10,POS Chicken Republic,5000,,95000\n" +
    "2026-11-10,POS Chicken Republic,5000,,90000\n" +
    "2026-11-11,Bolt Ride,2500,,87500\n" +
    "2026-11-18,Ikeja Electric,15000,,72500\n";

  const secondImport = await parseAndReconcileStatement({
    accountId: "acc-1",
    bytes: new TextEncoder().encode(csvOverlapping),
    currencyCode: "NGN",
    existingTransactions: [
      {
        account_id: "acc-1",
        amount: 5000,
        fingerprint: firstImport.rows[0].fingerprint,
        id: "tx-manual-1",
        note: "Chicken Republic",
        transaction_date: "2026-11-10",
        type: "Expenditure",
      },
      {
        account_id: "acc-1",
        amount: 5000,
        fingerprint: firstImport.rows[1].fingerprint,
        id: "tx-import-2",
        note: "POS Chicken Republic",
        transaction_date: "2026-11-10",
        type: "Expenditure",
      },
      {
        account_id: "acc-1",
        amount: 2500,
        fingerprint: firstImport.rows[2].fingerprint,
        id: "tx-import-3",
        note: "Bolt Ride",
        transaction_date: "2026-11-11",
        type: "Expenditure",
      },
    ],
    fileName: "nov-10-20.csv",
    mimeType: "text/csv",
  });

  assert.equal(secondImport.ok, true);
  assert.equal(secondImport.rows[0].matchStatus, "matched");
  assert.equal(secondImport.rows[0].matchedTransactionId, "tx-manual-1");
  assert.equal(secondImport.rows[1].matchStatus, "matched");
  assert.equal(secondImport.rows[1].matchedTransactionId, "tx-import-2");
  assert.equal(secondImport.rows[2].matchStatus, "matched");
  assert.equal(secondImport.rows[2].matchedTransactionId, "tx-import-3");
  assert.equal(secondImport.rows[3].matchStatus, "new");

  // Also check probable match and conflict states directly
  const fpExisting = computeRowFingerprint({
    accountId: "acc-1",
    amountMinor: 500000,
    normalizedNarration: "pos chicken republic",
    occurrenceIndex: 1,
    transactionDate: "2026-11-10",
    type: "Expenditure",
  });

  const reconciled = reconcileStatementRows({
    accountId: "acc-1",
    existingTransactions: [
      {
        account_id: "acc-1",
        amount: 8000,
        id: "tx-lag",
        note: "Lunch",
        transaction_date: "2026-11-12",
        type: "Expenditure",
      },
      {
        account_id: "acc-1",
        amount: 7500,
        fingerprint: fpExisting,
        id: "tx-conflict",
        note: "POS Chicken Republic",
        transaction_date: "2026-11-10",
        type: "Expenditure",
      },
    ],
    rows: [
      {
        amount: 8000,
        amountMinor: 800000,
        balance: null,
        balanceMinor: null,
        currencyCode: "NGN",
        dateAmbiguous: false,
        narration: "Cafe Neo",
        normalizedMerchant: "cafe neo",
        rawDescription: "Cafe Neo",
        rowIndex: 0,
        transactionDate: "2026-11-14",
        type: "Expenditure",
        validationFlags: [],
        valueDate: null,
      },
      {
        amount: 5000,
        amountMinor: 500000,
        balance: null,
        balanceMinor: null,
        currencyCode: "NGN",
        dateAmbiguous: false,
        narration: "POS Chicken Republic",
        normalizedMerchant: "pos chicken republic",
        rawDescription: "POS Chicken Republic",
        rowIndex: 1,
        transactionDate: "2026-11-10",
        type: "Expenditure",
        validationFlags: [],
        valueDate: null,
      },
    ],
    statementOrder: "ascending",
  });

  assert.equal(reconciled[0].matchStatus, "probable_match");
  assert.equal(reconciled[0].matchedTransactionId, "tx-lag");
  assert.equal(reconciled[1].matchStatus, "conflict");
  assert.equal(reconciled[1].matchedTransactionId, "tx-conflict");
});

test("#53 rule-only categorizer prioritizes user keyword rules over learned frequency mappings and falls back to uncategorized", () => {
  const userRules = [
    {
      category_id: "utilities",
      is_active: true,
      match_type: "contains",
      pattern: "chicken republic",
      priority: 1,
      transaction_type: "Expenditure",
    },
  ];
  const learnedMappings = {
    "chicken republic": { eat: 12, shopping: 2 },
    "ikeja mall": { shopping: 5, entertainment: 1 },
  };

  const ruleHit = categorizeStatementRow({
    learnedMappings,
    narration: "POS CHICKEN REPUBLIC LEKKI",
    normalizedMerchant: "chicken republic",
    type: "Expenditure",
    userRules,
  });
  assert.equal(ruleHit.categoryId, "utilities");
  assert.equal(ruleHit.source, "user_rule");

  const learnedHit = categorizeStatementRow({
    learnedMappings,
    narration: "IKEJA MALL STORE",
    normalizedMerchant: "ikeja mall",
    type: "Expenditure",
    userRules,
  });
  assert.equal(learnedHit.categoryId, "shopping");
  assert.equal(learnedHit.source, "learned");

  const unknownHit = categorizeStatementRow({
    learnedMappings,
    narration: "TRF TO 0099112233",
    normalizedMerchant: "trf to 0099112233",
    type: "Expenditure",
    userRules,
  });
  assert.equal(unknownHit.categoryId, "uncategorized");
  assert.equal(unknownHit.source, "fallback");
});

test("#57 SQL migration defines additive statement_import source, private bucket, scoped uniqueness, and RLS", async () => {
  const sql = await readFile(
    new URL("../../supabase/migrations/20261206001500_statement_imports.sql", import.meta.url),
    "utf8",
  );

  assert.match(sql, /'statement_import'/);
  assert.doesNotMatch(sql, /sms_capture|notification_capture/i);
  assert.doesNotMatch(sql, /drop table\s+(if exists\s+)?public\.transactions/i);

  for (const table of [
    "bank_statement_templates",
    "statement_imports",
    "statement_import_rows",
    "category_rules",
    "reconciliation_links",
  ]) {
    assert.match(sql, new RegExp(`create table if not exists public\\.${table}`, "i"));
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`, "i"));
  }

  assert.match(sql, /unique\s*\(\s*user_id\s*,\s*account_id\s*,\s*file_hash\s*\)/i);
  assert.match(sql, /'statement-imports'/);
  assert.match(sql, /public\s*=\s*false/i);
  assert.match(sql, /is_workspace_member/i);
  assert.equal(TRANSACTION_SOURCES.includes("statement_import"), true);
  assert.equal(isTransactionSource("statement_import"), true);
  assert.equal(formatTransactionSourceLabel("statement_import"), "Statement import");
});

test("pure-TS SHA-256 and RFC 1951 inflate fallback match Node crypto/zlib and pipeline flags ambiguous dates", async () => {
  const sample = new TextEncoder().encode(
    "Nigerian bank statement payload with repeated text: POS CHICKEN REPUBLIC 12345 POS CHICKEN REPUBLIC 12345",
  );
  const expectedHash = crypto.createHash("sha256").update(sample).digest("hex");
  assert.equal(sha256HexBytes(sample), expectedHash);

  const deflated = zlib.deflateRawSync(sample);
  const inflated = inflateRawPure(new Uint8Array(deflated));
  assert.deepEqual(inflated, sample);

  const ambiguousCsv =
    "Date,Description,Debit,Credit,Balance\n" +
    "03/04/2026,POS Shoprite,2000,,48000\n" +
    "04/04/2026,Bolt Ride,1500,,46500\n";

  const unconfirmed = await parseAndReconcileStatement({
    accountId: "acc-1",
    bytes: new TextEncoder().encode(ambiguousCsv),
    currencyCode: "NGN",
    fileName: "ambiguous.csv",
    mimeType: "text/csv",
  });
  assert.equal(unconfirmed.ok, true);
  assert.equal(unconfirmed.requiresDateOrderConfirmation, true);
  assert.equal(unconfirmed.status, "parsed");
  assert.equal(unconfirmed.invalidRows.length, 1);

  const confirmed = await parseAndReconcileStatement({
    accountId: "acc-1",
    bytes: new TextEncoder().encode(ambiguousCsv),
    currencyCode: "NGN",
    dateOrder: "DMY",
    fileName: "ambiguous.csv",
    mimeType: "text/csv",
  });
  assert.equal(confirmed.ok, true);
  assert.equal(confirmed.requiresDateOrderConfirmation, false);
  assert.equal(confirmed.status, "ready_for_review");
  assert.equal(confirmed.rows[0].transactionDate, "2026-04-03");
  assert.equal(confirmed.balanceCheck.status, "verified");
});

test("offsetting unreadable statement rows cannot verify or stage an incomplete import", async () => {
  const input = {
    accountId: "acc-1",
    bytes: new TextEncoder().encode(
      "Date,Description,Debit,Credit,Balance\n" +
      "2026-11-01,Salary,,10000,10000\n" +
      "bad date,Debit,2000,,8000\n" +
      "bad date,Refund,,2000,10000\n" +
      "2026-11-04,Coffee,500,,9500\n"
    ),
    currencyCode: "NGN",
    fileName: "offsetting.csv",
    mimeType: "text/csv",
    openingBalanceMinor: 0,
  };
  const preview = await parseAndReconcileStatement(input);
  assert.equal(preview.ok, true);
  assert.equal(preview.counts.invalidRowCount, 2);
  assert.equal(preview.balanceCheck.status, "incomplete");
  assert.equal(preview.balanceCheck.reason, "unparsed_statement_rows");
  assert.ok(preview.rows.every((row) => !row.balanceVerified));

  const stage = await parseAndReconcileStatement({ ...input, forStaging: true });
  assert.equal(stage.ok, false);
  assert.equal(stage.reason, "unparsed_statement_rows");
  assert.match(stage.message, /2 transaction rows/);

  const corrected = await parseAndReconcileStatement({
    ...input,
    bytes: new TextEncoder().encode(
      "Date,Description,Debit,Credit,Balance\n" +
      "2026-11-01,Salary,,10000,10000\n" +
      "2026-11-02,Debit,2000,,8000\n" +
      "2026-11-03,Refund,,2000,10000\n" +
      "2026-11-04,Coffee,500,,9500\n"
    ),
    forStaging: true,
  });
  assert.equal(corrected.ok, true);
  assert.equal(corrected.balanceCheck.status, "verified");
  assert.equal(corrected.rows.length, 4);
});

test("opening balance checks the first chronological transaction in either statement order", () => {
  const rows = [
    { balanceMinor: 9900, creditMinor: 0, debitMinor: 10000, rowIndex: 0, transactionDate: "2026-11-01" },
    { balanceMinor: 9700, creditMinor: 0, debitMinor: 200, rowIndex: 1, transactionDate: "2026-11-02" },
  ];
  for (const [ordered, order] of [[rows, "ascending"], [[...rows].reverse(), "descending"]]) {
    const incorrect = verifyRunningBalances(ordered, { openingBalanceMinor: 10000 });
    assert.equal(incorrect.status, "failed");
    assert.equal(incorrect.order, order);
    assert.equal(incorrect.checkedTransitions, 2);
    assert.equal(incorrect.mismatches[0].rowIndex, 0);
    assert.equal(incorrect.mismatches[0].expectedBalanceMinor, 0);

    const correct = verifyRunningBalances(ordered, { openingBalanceMinor: 19900 });
    assert.equal(correct.status, "verified");
    assert.equal(correct.checkedTransitions, 2);
  }
  assert.equal(verifyRunningBalances([rows[0]], { openingBalanceMinor: 19900 }).status, "verified");
  assert.equal(verifyRunningBalances([rows[0]]).status, "incomplete");
});

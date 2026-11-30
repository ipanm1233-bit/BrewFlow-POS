/**
 * Zero-dependency OOXML (.xlsx) and CSV/TSV reader for browser and Node.js.
 * Supports PKZIP STORE (method 0) and DEFLATE (method 8 via standard Web DecompressionStream),
 * sharedStrings, inlineStr, numeric cells, and Excel serial dates.
 * Includes zip-bomb / file-size / row-count / prototype-pollution safeguards.
 */

export interface ParsedSheetRow {
  rowNumber: number; // 1-indexed spreadsheet row number (header is typically row 1, data starts row 2)
  values: Record<string, string>;
}

export interface ParsedWorksheet {
  name: string;
  headers: string[];
  rows: ParsedSheetRow[];
}

export interface ParsedWorkbook {
  fileType: 'xlsx' | 'csv';
  sheets: ParsedWorksheet[];
}

export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_DECOMPRESSED_ENTRY_BYTES = 25 * 1024 * 1024; // 25 MB zip-bomb guard
const MAX_ZIP_ENTRIES = 200;
const MAX_ROWS_PER_SHEET = 10000;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeHeaderKey(raw: string): string {
  const cleaned = raw.replace(/^\uFEFF/, '').replace(/\s+/g, ' ').trim();
  if (!cleaned || FORBIDDEN_KEYS.has(cleaned.toLowerCase())) {
    return '';
  }
  return cleaned;
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

function columnLettersToIndex(letters: string): number {
  let index = 0;
  const upper = letters.toUpperCase();
  for (let i = 0; i < upper.length; i += 1) {
    const code = upper.charCodeAt(i);
    if (code < 65 || code > 90) continue;
    index = index * 26 + (code - 64);
  }
  return Math.max(0, index - 1);
}

/**
 * Converts an Excel serial date number (1900 date system) into YYYY-MM-DD or YYYY-MM-DD HH:mm.
 */
export function excelSerialToDateString(serial: number): string {
  if (!Number.isFinite(serial) || serial <= 0) return '';
  // Excel 1900 epoch starts at 1899-12-30 due to the Lotus 1-2-3 leap year bug
  const wholeDays = Math.floor(serial);
  const fractionalDay = serial - wholeDays;
  const utcMs = Date.UTC(1899, 11, 30) + wholeDays * 86400000;
  const date = new Date(utcMs);
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');

  if (fractionalDay > 0.0001) {
    const totalMinutes = Math.round(fractionalDay * 24 * 60);
    const hh = String(Math.floor(totalMinutes / 60) % 24).padStart(2, '0');
    const mm = String(totalMinutes % 60).padStart(2, '0');
    return `${y}-${m}-${d} ${hh}:${mm}`;
  }
  return `${y}-${m}-${d}`;
}

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('Browser tidak mendukung dekompresi file .xlsx (DecompressionStream).');
  }

  const stream = new DecompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  const chunkCopy = new Uint8Array(compressed.byteLength);
  chunkCopy.set(compressed);
  const writePromise = writer.write(chunkCopy).then(() => writer.close());

  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let totalLength = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        totalLength += value.byteLength;
        if (totalLength > MAX_DECOMPRESSED_ENTRY_BYTES) {
          throw new Error('Ukuran isi file Excel terlalu besar (melebihi batas aman 25 MB).');
        }
        chunks.push(value);
      }
    }
    await writePromise;
  } finally {
    reader.releaseLock();
  }

  const output = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

interface ZipCentralEntry {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

async function extractZipEntries(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8');

  // Find End of Central Directory (EOCD) signature 0x06054b50 from end of buffer
  const minOffset = Math.max(0, bytes.byteLength - 65557);
  let eocdOffset = -1;
  for (let i = bytes.byteLength - 22; i >= minOffset; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('File bukan dokumen Excel (.xlsx) yang valid.');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const centralDirSize = view.getUint32(eocdOffset + 12, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);

  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error('Struktur file Excel terlalu banyak entri dan tidak dapat diproses.');
  }
  if (centralDirOffset + centralDirSize > bytes.byteLength) {
    throw new Error('File Excel rusak atau tidak lengkap.');
  }

  const centralEntries: ZipCentralEntry[] = [];
  let cursor = centralDirOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > bytes.byteLength || view.getUint32(cursor, true) !== 0x02014b50) {
      break;
    }
    const compressionMethod = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);
    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLen);
    const name = decoder.decode(nameBytes).replace(/^\/+/, '');

    if (uncompressedSize > MAX_DECOMPRESSED_ENTRY_BYTES) {
      throw new Error('Ukuran data di dalam file Excel melebihi batas aman 25 MB.');
    }

    centralEntries.push({
      name,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });

    cursor += 46 + nameLen + extraLen + commentLen;
  }

  const files = new Map<string, Uint8Array>();
  for (const entry of centralEntries) {
    if (entry.name.endsWith('/')) continue;
    const lh = entry.localHeaderOffset;
    if (lh + 30 > bytes.byteLength || view.getUint32(lh, true) !== 0x04034b50) {
      continue;
    }
    const localNameLen = view.getUint16(lh + 26, true);
    const localExtraLen = view.getUint16(lh + 28, true);
    const dataStart = lh + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > bytes.byteLength) continue;

    const rawSlice = bytes.subarray(dataStart, dataEnd);
    if (entry.compressionMethod === 0) {
      files.set(entry.name, rawSlice);
    } else if (entry.compressionMethod === 8) {
      const inflated = await inflateRawBytes(rawSlice);
      files.set(entry.name, inflated);
    }
  }

  return files;
}

function getXmlAttr(tag: string, attrName: string): string | null {
  const regex = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const match = regex.exec(tag);
  if (!match) return null;
  return decodeXmlEntities(match[1] ?? match[2] ?? '');
}

function parseSharedStringsXml(xml: string): string[] {
  const strings: string[] = [];
  const siRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/gi;
  let siMatch: RegExpExecArray | null;
  while ((siMatch = siRegex.exec(xml)) !== null) {
    const body = siMatch[1];
    const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/gi;
    let combined = '';
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tRegex.exec(body)) !== null) {
      combined += decodeXmlEntities(tMatch[1]);
    }
    strings.push(combined);
  }
  return strings;
}

const BUILTIN_DATE_FORMAT_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

function isDateFormatCode(formatCode: string): boolean {
  const stripped = formatCode
    .replace(/"[^"]*"/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .toLowerCase();
  return /[ymd]/.test(stripped) && !stripped.includes('#') && !stripped.includes('0.00');
}

function parseDateStyleIndexes(stylesXml: string): Set<number> {
  const customDateFmtIds = new Set<number>();
  const numFmtRegex = /<numFmt\b[^>]*>/gi;
  let nfMatch: RegExpExecArray | null;
  while ((nfMatch = numFmtRegex.exec(stylesXml)) !== null) {
    const idRaw = getXmlAttr(nfMatch[0], 'numFmtId');
    const codeRaw = getXmlAttr(nfMatch[0], 'formatCode');
    const id = idRaw ? Number.parseInt(idRaw, 10) : NaN;
    if (Number.isFinite(id) && codeRaw && isDateFormatCode(codeRaw)) {
      customDateFmtIds.add(id);
    }
  }

  const dateStyleIndexes = new Set<number>();
  const cellXfsMatch = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/i.exec(stylesXml);
  if (!cellXfsMatch) return dateStyleIndexes;

  const xfRegex = /<xf\b[^>]*>/gi;
  let xfMatch: RegExpExecArray | null;
  let idx = 0;
  while ((xfMatch = xfRegex.exec(cellXfsMatch[1])) !== null) {
    const numFmtIdRaw = getXmlAttr(xfMatch[0], 'numFmtId');
    const numFmtId = numFmtIdRaw ? Number.parseInt(numFmtIdRaw, 10) : 0;
    if (BUILTIN_DATE_FORMAT_IDS.has(numFmtId) || customDateFmtIds.has(numFmtId)) {
      dateStyleIndexes.add(idx);
    }
    idx += 1;
  }

  return dateStyleIndexes;
}

function parseWorksheetXml(
  sheetName: string,
  xml: string,
  sharedStrings: string[],
  dateStyleIndexes: Set<number>
): ParsedWorksheet {
  const rawRows: Array<{ rowNumber: number; cells: string[] }> = [];
  const rowRegex = /<row\b([^>]*)>([\s\S]*?)<\/row>/gi;
  let rowMatch: RegExpExecArray | null;

  while ((rowMatch = rowRegex.exec(xml)) !== null) {
    if (rawRows.length >= MAX_ROWS_PER_SHEET + 5) break;
    const rowAttrs = rowMatch[1];
    const rowBody = rowMatch[2];
    const rAttr = getXmlAttr(rowAttrs, 'r');
    const rowNumber = rAttr ? Number.parseInt(rAttr, 10) : rawRows.length + 1;

    const cells: string[] = [];
    const cellRegex = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gi;
    let cellMatch: RegExpExecArray | null;
    let sequentialCol = 0;

    while ((cellMatch = cellRegex.exec(rowBody)) !== null) {
      const attrs = cellMatch[1];
      const body = cellMatch[2] ?? '';
      const ref = getXmlAttr(attrs, 'r');
      let colIdx = sequentialCol;
      if (ref) {
        const lettersMatch = /^([A-Za-z]+)/.exec(ref);
        if (lettersMatch) {
          colIdx = columnLettersToIndex(lettersMatch[1]);
        }
      }
      sequentialCol = colIdx + 1;

      const cellType = (getXmlAttr(attrs, 't') ?? '').toLowerCase();
      const styleIdxRaw = getXmlAttr(attrs, 's');
      const styleIdx = styleIdxRaw ? Number.parseInt(styleIdxRaw, 10) : -1;

      let value = '';
      if (cellType === 'inlinestr') {
        const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/gi;
        let tMatch: RegExpExecArray | null;
        while ((tMatch = tRegex.exec(body)) !== null) {
          value += decodeXmlEntities(tMatch[1]);
        }
      } else {
        const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/i.exec(body);
        const rawV = vMatch ? decodeXmlEntities(vMatch[1]) : '';
        if (cellType === 's') {
          const strIdx = Number.parseInt(rawV, 10);
          value = Number.isFinite(strIdx) ? sharedStrings[strIdx] ?? '' : '';
        } else if (cellType === 'b') {
          value = rawV === '1' ? 'TRUE' : 'FALSE';
        } else if (cellType === 'str' || cellType === 'e') {
          value = rawV;
        } else {
          // Numeric (or Excel serial date when style uses a date numFmt)
          const numeric = Number(rawV);
          if (
            rawV !== '' &&
            Number.isFinite(numeric) &&
            styleIdx >= 0 &&
            dateStyleIndexes.has(styleIdx) &&
            numeric > 25000 &&
            numeric < 80000
          ) {
            value = excelSerialToDateString(numeric);
          } else {
            value = rawV;
          }
        }
      }

      // Strip leading apostrophe added by spreadsheet formula neutralization when reading back
      if (value.startsWith("'") && /^'[=+\-@]/.test(value)) {
        value = value.slice(1);
      }

      while (cells.length <= colIdx) {
        cells.push('');
      }
      cells[colIdx] = value.trim();
    }

    if (cells.some((c) => c !== '')) {
      rawRows.push({ rowNumber, cells });
    }
  }

  if (rawRows.length === 0) {
    return { name: sheetName, headers: [], rows: [] };
  }

  const headerRow = rawRows[0];
  const headers = headerRow.cells.map((cell, idx) => {
    const clean = sanitizeHeaderKey(cell);
    return clean || `Kolom_${idx + 1}`;
  });

  const rows: ParsedSheetRow[] = [];
  for (let i = 1; i < rawRows.length && rows.length < MAX_ROWS_PER_SHEET; i += 1) {
    const entry = rawRows[i];
    const record: Record<string, string> = {};
    let hasAnyValue = false;
    for (let col = 0; col < headers.length; col += 1) {
      const header = headers[col];
      if (!header || FORBIDDEN_KEYS.has(header.toLowerCase())) continue;
      const val = (entry.cells[col] ?? '').trim();
      if (val !== '') hasAnyValue = true;
      record[header] = val;
    }
    if (hasAnyValue) {
      rows.push({ rowNumber: entry.rowNumber, values: record });
    }
  }

  return { name: sheetName, headers, rows };
}

export async function parseXlsxBytes(bytes: Uint8Array): Promise<ParsedWorkbook> {
  if (bytes.byteLength > MAX_IMPORT_FILE_BYTES) {
    throw new Error('Ukuran file Excel melebihi batas maksimal 5 MB.');
  }

  const decoder = new TextDecoder('utf-8');
  const entries = await extractZipEntries(bytes);

  const workbookBytes = entries.get('xl/workbook.xml');
  if (!workbookBytes) {
    throw new Error('Struktur workbook Excel tidak ditemukan (xl/workbook.xml).');
  }
  const workbookXml = decoder.decode(workbookBytes);

  const relsBytes = entries.get('xl/_rels/workbook.xml.rels');
  const relsMap = new Map<string, string>();
  if (relsBytes) {
    const relsXml = decoder.decode(relsBytes);
    const relRegex = /<Relationship\b[^>]*>/gi;
    let relMatch: RegExpExecArray | null;
    while ((relMatch = relRegex.exec(relsXml)) !== null) {
      const id = getXmlAttr(relMatch[0], 'Id');
      const target = getXmlAttr(relMatch[0], 'Target');
      if (id && target) {
        const cleanTarget = target.replace(/^\/+/, '').replace(/^xl\//i, '');
        relsMap.set(id, cleanTarget.startsWith('xl/') ? cleanTarget : `xl/${cleanTarget}`);
      }
    }
  }

  const sharedStringsBytes = entries.get('xl/sharedStrings.xml');
  const sharedStrings = sharedStringsBytes
    ? parseSharedStringsXml(decoder.decode(sharedStringsBytes))
    : [];

  const stylesBytes = entries.get('xl/styles.xml');
  const dateStyleIndexes = stylesBytes
    ? parseDateStyleIndexes(decoder.decode(stylesBytes))
    : new Set<number>();

  const sheetSpecs: Array<{ name: string; targetPath: string }> = [];
  const sheetTagRegex = /<sheet\b[^>]*>/gi;
  let sheetMatch: RegExpExecArray | null;
  let fallbackIndex = 1;
  while ((sheetMatch = sheetTagRegex.exec(workbookXml)) !== null) {
    const name = getXmlAttr(sheetMatch[0], 'name') || `Sheet${fallbackIndex}`;
    const rId = getXmlAttr(sheetMatch[0], 'r:id') || getXmlAttr(sheetMatch[0], 'id');
    const targetPath = (rId && relsMap.get(rId)) || `xl/worksheets/sheet${fallbackIndex}.xml`;
    sheetSpecs.push({ name, targetPath });
    fallbackIndex += 1;
  }

  const sheets: ParsedWorksheet[] = [];
  for (const spec of sheetSpecs) {
    const wsBytes = entries.get(spec.targetPath);
    if (!wsBytes) continue;
    const wsXml = decoder.decode(wsBytes);
    sheets.push(parseWorksheetXml(spec.name, wsXml, sharedStrings, dateStyleIndexes));
  }

  return { fileType: 'xlsx', sheets };
}

function detectCsvDelimiter(firstLine: string): string {
  const semicolons = (firstLine.match(/;/g) || []).length;
  const commas = (firstLine.match(/,/g) || []).length;
  const tabs = (firstLine.match(/\t/g) || []).length;
  if (tabs > commas && tabs > semicolons) return '\t';
  if (semicolons > commas) return ';';
  return ',';
}

export function parseCsvText(rawText: string, sheetName = 'CSV'): ParsedWorkbook {
  const text = rawText.replace(/^\uFEFF/, '');
  const lines: string[][] = [];
  const firstNewline = text.indexOf('\n');
  const sampleLine = firstNewline >= 0 ? text.slice(0, firstNewline) : text;
  const delimiter = detectCsvDelimiter(sampleLine);

  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      currentRow.push(currentField.trim());
      currentField = '';
    } else if (ch === '\r' && next === '\n') {
      currentRow.push(currentField.trim());
      if (currentRow.some((c) => c !== '')) lines.push(currentRow);
      currentRow = [];
      currentField = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      currentRow.push(currentField.trim());
      if (currentRow.some((c) => c !== '')) lines.push(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    if (currentRow.some((c) => c !== '')) lines.push(currentRow);
  }

  if (lines.length === 0) {
    return { fileType: 'csv', sheets: [{ name: sheetName, headers: [], rows: [] }] };
  }

  const headers = lines[0].map((h, idx) => sanitizeHeaderKey(h) || `Kolom_${idx + 1}`);
  const rows: ParsedSheetRow[] = [];
  for (let i = 1; i < lines.length && rows.length < MAX_ROWS_PER_SHEET; i += 1) {
    const cells = lines[i];
    const values: Record<string, string> = {};
    let hasValue = false;
    for (let col = 0; col < headers.length; col += 1) {
      const key = headers[col];
      if (!key || FORBIDDEN_KEYS.has(key.toLowerCase())) continue;
      let val = (cells[col] ?? '').trim();
      if (val.startsWith("'") && /^'[=+\-@]/.test(val)) {
        val = val.slice(1);
      }
      if (val !== '') hasValue = true;
      values[key] = val;
    }
    if (hasValue) {
      rows.push({ rowNumber: i + 1, values });
    }
  }

  return { fileType: 'csv', sheets: [{ name: sheetName, headers, rows }] };
}

export async function parseSpreadsheetFile(file: File): Promise<ParsedWorkbook> {
  if (file.size > MAX_IMPORT_FILE_BYTES) {
    throw new Error('Ukuran file melebihi batas maksimal 5 MB.');
  }

  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith('.csv') || lowerName.endsWith('.tsv') || lowerName.endsWith('.txt')) {
    const text = await file.text();
    return parseCsvText(text, file.name.replace(/\.[^.]+$/, '') || 'CSV');
  }

  if (lowerName.endsWith('.xlsx')) {
    const buffer = await file.arrayBuffer();
    return parseXlsxBytes(new Uint8Array(buffer));
  }

  throw new Error('Format file belum didukung. Gunakan file Excel (.xlsx) atau CSV (.csv).');
}

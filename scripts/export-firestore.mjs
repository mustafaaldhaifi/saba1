#!/usr/bin/env node

// Read-only Firestore export: one worksheet per collection path type.
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import XLSX from 'xlsx';

const MAX_ROWS = 1_048_576;
const MAX_COLUMNS = 16_384;
const MAX_CELL_LENGTH = 32_767;
const READ_BATCH = 250;
const SUBCOLLECTION_CONCURRENCY = 20;
const scriptDir = dirname(fileURLToPath(import.meta.url));

async function listDocumentPage(collection, projectId, credential, pageToken, request) {
  const resource = `projects/${projectId}/databases/(default)/documents/${collection.path}`;
  const url = new URL(`https://firestore.googleapis.com/v1/${resource.split('/').map(encodeURIComponent).join('/')}`);
  url.searchParams.set('pageSize', String(READ_BATCH));
  url.searchParams.set('showMissing', 'true');
  // Only the document names are needed here; the Admin SDK reads complete data below.
  url.searchParams.set('mask.fieldPaths', '__export_ids_only_unused_field');
  if (pageToken) url.searchParams.set('pageToken', pageToken);

  for (let attempt = 0; attempt < 4; attempt++) {
    const token = await credential.getAccessToken();
    let response;
    try {
      response = await request(url, {
        headers: { Authorization: `Bearer ${token.access_token}` },
        signal: AbortSignal.timeout(45000),
      });
    } catch (error) {
      if (attempt === 3) throw new Error(`Could not list ${collection.path}: ${error.message}`);
      await new Promise(resolveDelay => setTimeout(resolveDelay, 1000 * 2 ** attempt));
      continue;
    }
    if (response.ok) return response.json();
    if (![429, 500, 502, 503, 504].includes(response.status) || attempt === 3) {
      throw new Error(`Could not list ${collection.path}: Firestore HTTP ${response.status}`);
    }
    await new Promise(resolveDelay => setTimeout(resolveDelay, 1000 * 2 ** attempt));
  }
}

function argumentsFrom(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    if (!['--project', '--output'].includes(argv[i]) || !argv[i + 1]) {
      throw new Error('Usage: node scripts/export-firestore.mjs --project PROJECT_ID [--output FILE.xlsx]');
    }
    options[argv[i].slice(2)] = argv[++i];
  }
  return options;
}

function isTimestamp(value) {
  return value && typeof value.toDate === 'function'
    && Number.isInteger(value.seconds) && Number.isInteger(value.nanoseconds);
}

function normalized(value) {
  if (value === null || value === undefined) return value;
  if (isTimestamp(value)) return { seconds: value.seconds, nanoseconds: value.nanoseconds };
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return { base64: Buffer.from(value).toString('base64') };
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'object' && typeof value.path === 'string' && typeof value.get === 'function') {
    return { reference: value.path };
  }
  if (typeof value === 'object' && Number.isFinite(value.latitude) && Number.isFinite(value.longitude)) {
    return { latitude: value.latitude, longitude: value.longitude };
  }
  if (Array.isArray(value)) return value.map(normalized);
  if (typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalized(item)]));
  return value;
}

function cellValue(value) {
  if (value === undefined) return undefined;
  if (value === null) return 'null';
  const safe = normalized(value);
  const result = typeof safe === 'object' ? JSON.stringify(safe) : safe;
  if (typeof result === 'string' && result.length > MAX_CELL_LENGTH) {
    throw new Error(`A field is longer than Excel's ${MAX_CELL_LENGTH}-character cell limit. Export stopped to avoid losing data.`);
  }
  return result;
}

function readableDate(value, fieldName) {
  if (isTimestamp(value)) return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  const dateField = /(?:date|time|timestamp|_at|At$|تاريخ)/i.test(fieldName);
  if (!dateField) return undefined;
  let date;
  if (typeof value === 'string' && /^\d{4}-\d\d-\d\d(?:T|$)/.test(value)) date = new Date(value);
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (Math.abs(value) >= 1e12 && Math.abs(value) <= 8.64e15) date = new Date(value);
    else if (Math.abs(value) >= 1e9 && Math.abs(value) < 1e11) date = new Date(value * 1000);
  }
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : undefined;
}

function flatten(data, prefix = '', result = {}) {
  for (const [key, value] of Object.entries(data)) {
    const escaped = key.replaceAll('\\', '\\\\').replaceAll('.', '\\.');
    const name = prefix ? `${prefix}.${escaped}` : escaped;
    if (Object.hasOwn(result, name)) throw new Error(`Column name collision: ${name}`);
    if (value && typeof value === 'object' && !Array.isArray(value) && !isTimestamp(value) && !(value instanceof Date)
      && !Buffer.isBuffer(value) && !(value instanceof Uint8Array)
      && !(typeof value.path === 'string' && typeof value.get === 'function')
      && !(Number.isFinite(value.latitude) && Number.isFinite(value.longitude))) {
      const keys = Object.keys(value);
      if (keys.length) flatten(value, name, result);
      else result[name] = '{}';
    } else {
      result[name] = cellValue(value);
      const readable = readableDate(value, key);
      if (readable) {
        if (Object.hasOwn(result, `${name}_readable_utc`)) {
          throw new Error(`Column name collision: ${name}_readable_utc`);
        }
        result[`${name}_readable_utc`] = readable;
      }
    }
  }
  return result;
}

function collectionPattern(path) {
  return path.split('/').map((segment, index) => index % 2 ? '*' : segment).join('/');
}

function worksheetName(pattern, used) {
  const leaf = pattern.split('/').filter(segment => segment !== '*').join('_');
  const base = (leaf.replace(/[\\/?*\[\]:]/g, '_').replace(/^'+|'+$/g, '')
    .slice(0, 31) || 'collection');
  let name = base;
  for (let number = 2; used.has(name.toLowerCase()); number++) {
    const suffix = `_${number}`;
    name = base.slice(0, 31 - suffix.length) + suffix;
  }
  if (name.toLowerCase() === 'history') return worksheetName(`${pattern}_data`, used);
  used.add(name.toLowerCase());
  return name;
}

export async function exportDatabase(db, outputPath, projectId, log = console.log,
  { credential, request = fetch } = {}) {
  if (!credential) throw new Error('A Google credential is required for paged export.');
  const groups = new Map();
  log('Discovering root collections...');
  const queue = [...await db.listCollections()].sort((a, b) => a.path.localeCompare(b.path));
  let total = 0;

  while (queue.length) {
    const collection = queue.shift();
    const pattern = collectionPattern(collection.path);
    if (!groups.has(pattern)) groups.set(pattern, { rows: [], fields: new Set() });
    const group = groups.get(pattern);
    let stage = 'counting documents';
    let processed = 0;
    let expectedCount;
    let written = 0;
    const started = Date.now();
    const status = () => {
      const elapsed = Math.floor((Date.now() - started) / 1000);
      const progress = expectedCount === undefined ? 'total pending'
        : `${written}/${expectedCount} (${expectedCount ? Math.min(100, Math.floor(written * 100 / expectedCount)) : 100}%)`;
      log(`[${collection.path}] ${stage}: ${progress}, ${processed} IDs checked, ${elapsed}s elapsed`);
    };
    status();
    const heartbeat = setInterval(status, 5000);
    try {
      expectedCount = (await collection.count().get()).data().count;
      stage = 'reading pages';
      status();
      let pageToken;
      do {
        const page = await listDocumentPage(collection, projectId, credential, pageToken, request);
        const prefix = `projects/${projectId}/databases/(default)/documents/${collection.path}/`;
        const references = (page.documents || []).map(item => {
          if (!item.name?.startsWith(prefix)) throw new Error(`Unexpected document path in ${collection.path}`);
          const id = item.name.slice(prefix.length);
          if (!id || id.includes('/')) throw new Error(`Unexpected document ID in ${collection.path}`);
          return collection.doc(id);
        });
        const documents = references.length ? await db.getAll(...references) : [];
        for (const doc of documents) {
          if (doc.exists) {
            const fields = flatten(doc.data());
            for (const reserved of ['__document_id', '__document_path', '__created_at', '__updated_at',
              '__created_at_readable_utc', '__updated_at_readable_utc']) {
              if (Object.hasOwn(fields, reserved)) {
                throw new Error(`Field ${reserved} conflicts with an export metadata column in ${doc.ref.path}`);
              }
            }
            const row = {
              __document_id: doc.id,
              __document_path: doc.ref.path,
              ...fields,
            };
            for (const [field, value] of [['__created_at', doc.createTime], ['__updated_at', doc.updateTime]]) {
              if (value) {
                row[field] = cellValue(value);
                row[`${field}_readable_utc`] = readableDate(value, field);
              }
            }
            group.rows.push(row);
            Object.keys(row).forEach(field => group.fields.add(field));
            total++;
            written++;
          }
        }
        stage = 'checking nested collections';
        for (let index = 0; index < documents.length; index += SUBCOLLECTION_CONCURRENCY) {
          const children = await Promise.all(documents.slice(index, index + SUBCOLLECTION_CONCURRENCY)
            .map(doc => doc.ref.listCollections()));
          for (const nested of children) queue.push(...nested);
        }
        processed += references.length;
        stage = 'reading pages';
        status();
        if (page.nextPageToken && page.nextPageToken === pageToken) {
          throw new Error(`Repeated pagination token in ${collection.path}`);
        }
        pageToken = page.nextPageToken;
      } while (pageToken);
      stage = 'complete';
      status();
    } finally {
      clearInterval(heartbeat);
    }
  }

  const workbook = XLSX.utils.book_new();
  const used = new Set(['__index']);
  const index = [['Collection path (* = parent document ID)', 'Worksheet', 'Documents']];
  for (const [pattern, group] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const sheetName = worksheetName(pattern, used);
    const headers = ['__document_id', '__document_path', ...[...group.fields]
      .filter(name => name !== '__document_id' && name !== '__document_path')];
    if (headers.length > MAX_COLUMNS || group.rows.length + 1 > MAX_ROWS) {
      throw new Error(`Collection ${pattern} exceeds Excel's row or column limit. No incomplete export was saved.`);
    }
    const sheet = XLSX.utils.aoa_to_sheet([headers]);
    for (let offset = 0; offset < group.rows.length; offset += READ_BATCH) {
      const rows = group.rows.slice(offset, offset + READ_BATCH)
        .map(row => headers.map(header => row[header]));
      XLSX.utils.sheet_add_aoa(sheet, rows, { origin: offset + 1 });
    }
    sheet['!autofilter'] = { ref: `A1:${XLSX.utils.encode_col(headers.length - 1)}${group.rows.length + 1}` };
    XLSX.utils.book_append_sheet(workbook, sheet, sheetName);
    index.push([pattern, sheetName, group.rows.length]);
  }
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(index), '__index');
  workbook.SheetNames = ['__index', ...workbook.SheetNames.filter(name => name !== '__index')];
  log(`Saving Excel: ${total} documents across ${groups.size} collection types...`);
  mkdirSync(dirname(outputPath), { recursive: true });
  const tempPath = `${outputPath}.partial`;
  try {
    XLSX.writeFile(workbook, tempPath, { bookType: 'xlsx' });
    renameSync(tempPath, outputPath);
  } catch (error) {
    rmSync(tempPath, { force: true });
    throw error;
  }
  return { total, collections: groups.size, outputPath, projectId };
}

async function main() {
  const options = argumentsFrom(process.argv.slice(2));
  const projectId = options.project || process.env.GOOGLE_CLOUD_PROJECT
    || process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID;
  if (!projectId) throw new Error('Specify --project PROJECT_ID (or set GOOGLE_CLOUD_PROJECT).');
  const name = `firestore-all-${projectId}-${new Date().toISOString().replace(/[:.]/g, '-')}.xlsx`;
  const outputPath = resolve(options.output || join(scriptDir, '..', 'exports', name));
  if (!outputPath.toLowerCase().endsWith('.xlsx')) throw new Error('Output file must end in .xlsx');
  const { initializeApp, applicationDefault } = await import('firebase-admin/app');
  const { getFirestore } = await import('firebase-admin/firestore');
  const credential = applicationDefault();
  const app = initializeApp({ credential, projectId });
  try {
    console.log(`Reading every Firestore collection in project: ${projectId}`);
    const result = await exportDatabase(getFirestore(app), outputPath, projectId, console.log, { credential });
    console.log(`Finished: ${result.total} documents in ${result.collections} collection types.`);
    console.log(`Excel file: ${result.outputPath}`);
  } finally {
    await app.delete();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error('Export failed:', error.message); process.exitCode = 1; });
}

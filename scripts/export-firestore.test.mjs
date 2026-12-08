import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import XLSX from 'xlsx';
import { exportDatabase } from './export-firestore.mjs';

test('exports all root and nested collections with progress for each collection', async () => {
  const exportsPath = fileURLToPath(new URL('../exports/', import.meta.url));
  mkdirSync(exportsPath, { recursive: true });
  const root = mkdtempSync(join(exportsPath, 'test-'));
  const output = join(root, 'sample.xlsx');
  const timestamp = {
    seconds: 1_735_689_600, nanoseconds: 0,
    toDate() { return new Date(this.seconds * 1000); },
  };
  const createDoc = (path, data, children = []) => ({
    id: path.split('/').at(-1),
    exists: data !== null,
    ref: { path, listCollections: async () => children },
    data: () => data,
    createTime: data ? timestamp : undefined,
    updateTime: data ? timestamp : undefined,
  });
  const collection = (path, documents) => ({
    id: path,
    path,
    doc: id => documents.find(doc => doc.id === id)?.ref,
    count: () => ({ get: async () => ({ data: () => ({ count: documents.filter(doc => doc.exists).length }) }) }),
  });
  const branch = createDoc('branches/b', { branchName: 'West' });
  const extraBranches = Array.from({ length: 250 }, (_, i) =>
    createDoc(`branches/b${i + 1}`, { branchName: `Branch ${i + 1}` }));
  const nestedDoc = createDoc('activities/ghost/logs/entry', { message: 'nested' });
  const logs = collection('activities/ghost/logs', [nestedDoc]);
  const ghost = createDoc('activities/ghost', null, [logs]);
  const activity = createDoc('activities/a', {
    name: 'Sample', createdAt: timestamp,
    customer: { name: 'A' }, entries: [1, { item: 'B' }],
  });
  const activities = collection('activities', [activity, ghost]);
  const branches = collection('branches', [branch, ...extraBranches]);
  const extra = createDoc('products/p', { name: 'Item' });
  const products = collection('products', [extra]);
  const snapshots = new Map([activity, ghost, branch, ...extraBranches, extra, nestedDoc]
    .map(doc => [doc.ref.path, doc]));
  const documentsByCollection = new Map([
    ['activities', [activity, ghost]], ['branches', [branch, ...extraBranches]],
    ['products', [extra]], ['activities/ghost/logs', [nestedDoc]],
  ]);
  const progress = [];
  const requestedPages = [];
  const db = {
    listCollections: async () => [branches, products, activities],
    getAll: async (...refs) => refs.map(ref => snapshots.get(ref.path)),
  };
  const credential = { getAccessToken: async () => ({ access_token: 'test-token' }) };
  const request = async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    assert.equal(url.searchParams.get('showMissing'), 'true');
    assert.equal(url.searchParams.get('pageSize'), '250');
    const path = decodeURIComponent(url.pathname).split('/documents/')[1];
    const all = documentsByCollection.get(path);
    assert.ok(all, `Unexpected collection: ${path}`);
    const offset = Number(url.searchParams.get('pageToken') || 0);
    requestedPages.push(`${path}:${offset}`);
    const page = all.slice(offset, offset + 250);
    const nextPageToken = offset + 250 < all.length ? String(offset + 250) : undefined;
    return {
      ok: true,
      json: async () => ({
        documents: page.map(doc => ({ name: `projects/test-project/databases/(default)/documents/${doc.ref.path}` })),
        nextPageToken,
      }),
    };
  };
  try {
    const result = await exportDatabase(db, output, 'test-project', message => progress.push(message),
      { credential, request });
    assert.equal(result.total, 254);
    assert.equal(result.collections, 4);
    assert.ok(progress.some(line => line.includes('[branches]') && line.includes('250/251')));
    assert.ok(progress.some(line => line.includes('[branches] complete: 251/251 (100%)')));
    assert.ok(progress.some(line => line.includes('[activities/ghost/logs] complete: 1/1 (100%)')));
    assert.deepEqual(requestedPages, ['activities:0', 'branches:0', 'branches:250', 'products:0',
      'activities/ghost/logs:0']);
    const workbook = XLSX.readFile(output);
    const index = XLSX.utils.sheet_to_json(workbook.Sheets.__index);
    assert.equal(index.length, 4);
    const activitySheet = index.find(row => row['Collection path (* = parent document ID)'] === 'activities').Worksheet;
    const branchSheet = index.find(row => row['Collection path (* = parent document ID)'] === 'branches').Worksheet;
    const logsSheet = index.find(row => row['Collection path (* = parent document ID)'] === 'activities/*/logs').Worksheet;
    const activityRows = XLSX.utils.sheet_to_json(workbook.Sheets[activitySheet]);
    assert.equal(activityRows.length, 1);
    assert.equal(activityRows[0].__document_path, 'activities/a');
    assert.equal(activityRows[0]['customer.name'], 'A');
    assert.equal(activityRows[0].entries, '[1,{"item":"B"}]');
    assert.equal(activityRows[0].createdAt_readable_utc, '2025-01-01T00:00:00.000Z');
    const headers = XLSX.utils.sheet_to_json(workbook.Sheets[activitySheet], { header: 1 })[0];
    assert.equal(headers[headers.indexOf('createdAt') + 1], 'createdAt_readable_utc');
    const branchRows = XLSX.utils.sheet_to_json(workbook.Sheets[branchSheet]);
    assert.equal(branchRows[0].__document_path, 'branches/b');
    assert.equal(branchRows.length, 251);
    const logRows = XLSX.utils.sheet_to_json(workbook.Sheets[logsSheet]);
    assert.equal(logRows[0].__document_path, 'activities/ghost/logs/entry');
    assert.deepEqual(workbook.SheetNames.sort(), ['__index', 'activities', 'activities_logs', 'branches', 'products']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

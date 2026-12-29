#!/usr/bin/env node
/**
 * Injects the script sources under scripts/postman/scripts/ into the
 * collection JSON.
 *
 * Every managed script event carries a marker comment as its first line:
 *
 *   // @script <path relative to scripts/postman/scripts/>
 *
 * The build replaces everything after the marker with the referenced
 * file's contents; the marker itself is preserved, so the build is
 * idempotent. Events without a marker are left untouched (inline scripts
 * keep working).
 *
 * Usage:
 *   node scripts/postman/build-postman-collection.mjs          # inject + format
 *   node scripts/postman/build-postman-collection.mjs --check  # fail if out of sync
 *
 * After building, re-import the collection into Postman.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = dirname(dirname(here));
const collectionPath = join(here, 'encrypt-api-v10.postman_collection.json');
const MARKER = /^\/\/ @script (.+)$/;

const checkOnly = process.argv.includes('--check');

const collection = JSON.parse(readFileSync(collectionPath, 'utf8'));
const missing = [];
let injected = 0;

function injectEvents(events) {
  for (const ev of events ?? []) {
    const exec = ev?.script?.exec;
    if (!Array.isArray(exec) || typeof exec[0] !== 'string') continue;
    const m = MARKER.exec(exec[0]);
    if (!m) continue;
    const srcPath = join(here, 'scripts', m[1]);
    if (!existsSync(srcPath)) {
      missing.push(`${ev.listen ?? 'event'} -> ${m[1]}`);
      continue;
    }
    const lines = readFileSync(srcPath, 'utf8').replace(/\n$/, '').split('\n');
    ev.script.exec = [exec[0], ...lines];
    injected += 1;
  }
}

injectEvents(collection.event);
function walk(items) {
  for (const item of items ?? []) {
    if (Array.isArray(item.item)) walk(item.item);
    else injectEvents(item.event);
  }
}
walk(collection.item);

if (missing.length) {
  console.error('missing script sources:');
  for (const m of missing) console.error(`  ${m}`);
  process.exit(1);
}

if (checkOnly) {
  const onDisk = JSON.parse(readFileSync(collectionPath, 'utf8'));
  const inSync = JSON.stringify(onDisk) === JSON.stringify(collection);
  if (inSync) {
    console.log(`collection in sync with ${injected} marked script events`);
  } else {
    console.error(
      'collection OUT OF SYNC with script sources — run: node scripts/postman/build-postman-collection.mjs',
    );
  }
  process.exit(inSync ? 0 : 1);
}

writeFileSync(
  collectionPath,
  `${JSON.stringify(collection, null, 2)}\n`,
  'utf8',
);
execFileSync('npx', ['prettier', '--write', collectionPath], {
  cwd: repoRoot,
  stdio: 'inherit',
});
console.log(
  `injected ${injected} script events into encrypt-api-v10.postman_collection.json`,
);

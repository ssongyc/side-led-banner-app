'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const appFile = 'app.json';
const lockPath = path.join(root, '.release-version.lock');
const codeLimit = 2100000000;

function fail(message) {
  throw new Error(message);
}

function integer(value) {
  if (!/^(0|[1-9]\d*)$/.test(String(value))) fail('Expected an integer build number.');
  const number = Number(value);
  if (!Number.isSafeInteger(number)) fail('Build number exceeds safe integer range.');
  return number;
}

function versionParts(version) {
  if (!/^(0|[1-9]\d*)(\.(0|[1-9]\d*))+$/.test(version)) {
    fail('Expected a dotted numeric Android version name.');
  }
  return version.split('.').map(integer);
}

function compareVersions(left, right) {
  const a = versionParts(left);
  const b = versionParts(right);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference) return Math.sign(difference);
  }
  return 0;
}

const sourceReads = new Map();

function read(name) {
  if (!sourceReads.has(name)) {
    sourceReads.set(name, fs.readFileSync(path.join(root, name), 'utf8'));
  }
  return sourceReads.get(name);
}

function replaceOnce(text, pattern, replacement) {
  if (Array.from(text.matchAll(new RegExp(pattern.source, 'g' + pattern.flags.replace('g', '')))).length !== 1) {
    fail('Version field is missing or ambiguous.');
  }
  return text.replace(pattern, replacement);
}

class Update {
  constructor() {
    this.files = [];
  }

  add(name, before, after) {
    if (before !== after) this.files.push({ file: path.join(root, name), before, after });
  }

  json(name, mutate) {
    const before = read(name);
    const isCrLf = before.includes('\r\n');
    const value = JSON.parse(before);
    mutate(value);
    const after = JSON.stringify(value, null, 2) + '\n';
    this.add(name, before, isCrLf ? after.replaceAll('\n', '\r\n') : after);
  }

  apply() {
    for (const entry of this.files) {
      if (fs.readFileSync(entry.file, 'utf8') !== entry.before) fail('Source changed during version update.');
    }
    const written = [];
    try {
      for (const entry of this.files) {
        if (fs.readFileSync(entry.file, 'utf8') !== entry.before) fail('Source changed during version update.');
        atomicWrite(entry.file, entry.after);
        written.push(entry);
      }
    } catch (error) {
      for (const entry of written.reverse()) {
        if (fs.readFileSync(entry.file, 'utf8') === entry.after) atomicWrite(entry.file, entry.before);
      }
      throw error;
    }
  }
}

function atomicWrite(file, content) {
  const temporary = file + '.version-' + process.pid + '.tmp';
  fs.writeFileSync(temporary, content, { flag: 'wx' });
  try {
    fs.renameSync(temporary, file);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

function androidStatus(currentName, currentCode, builtName, builtCode) {
  if (currentName === builtName && currentCode === builtCode) return 'current';
  if (currentCode > builtCode && compareVersions(currentName, builtName) > 0) return 'advanced';
  fail('Android source version differs from the verified AAB; source preserved.');
}

function planAndroid(adapter, name, code, nextName, nextCode) {
  const update = new Update();
  const expo = JSON.parse(read(appFile)).expo;
  const source = expo.android;
  const currentName = source.version;
  if (androidStatus(currentName, integer(source.versionCode), name, code) === 'advanced') {
    return { update, status: 'advanced' };
  }
  update.json(appFile, ({ expo: target }) => {
    const android = target.android;
    android.versionCode = nextCode;
    android.version = nextName;

  });
  return { update, status: 'updated' };
}

function main() {
  const [platform, adapter, version, number, recordPath, identity] = process.argv.slice(2);
  if (platform !== 'android' || adapter !== 'ledpop' || !recordPath ||
      !/^[a-fA-F0-9]{64}$/.test(identity || '')) {
    fail('Invalid verified AAB identity or version arguments.');
  }
  const build = integer(number);
  if (build < 1 || build >= codeLimit) fail('Android version code cannot be advanced.');
  const parts = versionParts(version);
  const last = parts.length - 1;
  parts[last] = integer(parts[last] + 1);
  const nextVersion = parts.join('.');
  const artifact = identity.toLowerCase();
  const lock = fs.openSync(lockPath, 'wx');
  try {
    const record = path.resolve(recordPath);
    const previous = fs.existsSync(record) ? JSON.parse(fs.readFileSync(record, 'utf8')) : null;
    if (previous && (previous.artifact !== artifact || previous.platform !== platform || previous.built?.version !== version || previous.built?.build !== build)) fail('Release advancement record identity conflict.');
    const result = planAndroid(adapter, version, build, nextVersion, build + 1);
    if (previous && result.status === 'updated') fail('Version was already advanced for this artifact; source preserved.');
    result.update.apply();
    if (!previous) atomicWrite(record, JSON.stringify({
      platform, artifact, built: { version, build }, next: { version: nextVersion, build: build + 1 },
      status: result.status,
    }, null, 2) + '\n');
    console.log('Next release version status: ' + result.status + '.');
  } finally {
    fs.closeSync(lock);
    fs.unlinkSync(lockPath);
  }
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const settings = {"id":"6749168042","bundle":"com.sunnyinnolab.ledpop","mode":"json","source":"app.json","requiresMigration":false};
const lockFile = path.join(root, '.release-version.lock');
const apiRoot = 'https://api.appstoreconnect.apple.com/v1/';
const migrationFile = path.join(root, 'scripts/ios-version-migration.json');

function fail(message) {
  throw new Error(message);
}

function buildNumber(value) {
  if (!/^[1-9]\d*$/.test(String(value)) || !Number.isSafeInteger(Number(value))) {
    fail('iOS build number must be a positive integer.');
  }
  return Number(value);
}

function versionParts(version) {
  if (!/^\d+(?:\.\d+){1,2}$/.test(version ?? '')) fail('Invalid iOS marketing version.');
  return version.split('.').map(Number);
}

function compareVersions(a, b) {
  const first = versionParts(a);
  const second = versionParts(b);
  for (let i = 0; i < 3; i++) {
    const difference = (first[i] ?? 0) - (second[i] ?? 0);
    if (difference) return Math.sign(difference);
  }
  return 0;
}

function readSource() {
  const file = path.join(root, settings.source);
  const before = fs.readFileSync(file, 'utf8');
  if (settings.mode === 'native') {
    const numbers = [...before.matchAll(/^([ \t]*CURRENT_PROJECT_VERSION = )(\d+);/gm)];
    const versions = [...before.matchAll(/^[ \t]*MARKETING_VERSION = ([^;]+);/gm)];
    const identities = [...before.matchAll(/^[ \t]*PRODUCT_BUNDLE_IDENTIFIER = ([^;]+);/gm)];
    if (numbers.length !== 2 || versions.length !== 2 ||
        identities.filter(row => row[1] === settings.bundle).length !== 2 ||
        numbers.some(row => row[2] !== numbers[0][2]) || versions.some(row => row[1] !== versions[0][1])) {
      fail('The native iOS release version or target is ambiguous.');
    }
    return { file, before, version: versions[0][1], build: buildNumber(numbers[0][2]),
      change: next => before.replace(/^([ \t]*CURRENT_PROJECT_VERSION = )\d+;/gm, (_, prefix) => prefix + next + ';') };
  }
  const pattern = settings.mode === 'dynamic'
    ? /(ios:\s*\{[\s\S]*?buildNumber:\s*')(\d+)(')/g
    : /("ios"\s*:\s*\{[\s\S]*?"buildNumber"\s*:\s*")(\d+)(")/g;
  const fields = [...before.matchAll(pattern)];
  if (fields.length !== 1) fail('The iOS build number in Expo source is ambiguous.');
  const version = settings.mode === 'dynamic'
    ? before.match(/^[ \t]*version:\s*'([^']+)'/m)?.[1]
    : JSON.parse(before).expo.version;
  return { file, before, version, build: buildNumber(fields[0][2]),
    change: next => before.replace(pattern, (_, prefix, old, suffix) => prefix + next + suffix) };
}

function read(name) {
  return fs.readFileSync(path.join(root, name), 'utf8');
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
  const temporary = file + '.ios-version-' + process.pid + '.tmp';
  fs.writeFileSync(temporary, content, { flag: 'wx' });
  try {
    fs.renameSync(temporary, file);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

function assertLocalVersionSource() {
  const eas = JSON.parse(fs.readFileSync(path.join(root, 'eas.json'), 'utf8'));
  if (eas.cli?.appVersionSource !== 'local' || Object.values(eas.build ?? {}).some(profile =>
    profile.autoIncrement || profile.ios?.autoIncrement)) fail('iOS must use the checked-in build number without EAS auto-increment.');
}

function pendingMigration() {
  return settings.requiresMigration && JSON.parse(fs.readFileSync(migrationFile, 'utf8')).pending === true;
}

async function get(url) {
  const token = process.env.APP_STORE_CONNECT_API_TOKEN;
  if (!token) fail('An authorized App Store Connect API token is required.');
  const destination = new URL(url, apiRoot);
  if (destination.origin !== 'https://api.appstoreconnect.apple.com' ||
      !destination.pathname.startsWith('/v1/')) fail('Unexpected App Store Connect URL.');
  const response = await fetch(destination, {
    headers: { Authorization: 'Bearer ' + token },
    signal: AbortSignal.timeout(20000),
    redirect: 'error',
  });
  if (!response.ok) fail('App Store Connect returned HTTP ' + response.status + '.');
  return response.json();
}

async function pages(endpoint) {
  const result = [];
  for (let next = endpoint; next;) {
    if (result.length >= 50) fail('Too many App Store Connect pages.');
    const page = await get(next);
    result.push(page);
    next = page.links?.next;
  }
  return result;
}

async function appIdentity() {
  if (settings.id) {
    const app = (await get('apps/' + settings.id)).data;
    if (app.id !== settings.id || app.attributes.bundleId !== settings.bundle) fail('Unexpected App Store Connect app.');
    return app.id;
  }
  const query = new URLSearchParams({ 'filter[bundleId]': settings.bundle, limit: '2' });
  const result = await get('apps?' + query);
  if (result.links?.next || result.data.length !== 1 ||
      result.data[0].attributes.bundleId !== settings.bundle) fail('App Store Connect app identity is ambiguous.');
  return result.data[0].id;
}

async function iosBuilds(appId, build) {
  const query = new URLSearchParams({ 'filter[app]': appId, include: 'preReleaseVersion', limit: '200' });
  if (build) query.set('filter[version]', String(build));
  const rows = await pages('builds?' + query);
  const trains = new Map(rows.flatMap(row => row.included ?? [])
    .filter(row => row.type === 'preReleaseVersions').map(row => [row.id, row.attributes]));
  return rows.flatMap(row => row.data).flatMap(row => {
    const train = trains.get(row.relationships?.preReleaseVersion?.data?.id);
    if (!train) fail('Apple did not identify the build version train.');
    return train.platform === 'IOS' ? [{ id: row.id, version: train.version,
      build: buildNumber(row.attributes.version), state: row.attributes.processingState }] : [];
  });
}

async function preflight(source) {
  if (pendingMigration()) fail('Confirm the latest registered TestFlight build with --initialize before building.');
  const appId = await appIdentity();
  const builds = await iosBuilds(appId);
  if (builds.some(row => row.build >= source.build)) fail('The local iOS build number overlaps App Store Connect history.');
  const versions = await pages('apps/' + appId + '/appStoreVersions?filter%5Bplatform%5D=IOS&limit=200');
  const open = new Set(['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED', 'METADATA_REJECTED', 'INVALID_BINARY']);
  if (versions.flatMap(page => page.data).some(({ attributes }) => {
    const comparison = compareVersions(attributes.versionString, source.version);
    return comparison >= 0 && !open.has(attributes.appVersionState ?? attributes.appStoreState);
  })) fail('The iOS marketing version needs an open App Store Connect version train.');
  console.log('Verified next iOS candidate ' + source.version + ' (' + source.build + ').');
}

function nextVersion(version) {
  if (!/^\d+(?:\.\d+){1,2}$/.test(version ?? '')) fail('Invalid release version.');
  const parts = version.split('.');
  parts[parts.length - 1] = String(buildNumber(Number(parts.at(-1)) + 1));
  return parts.join('.');
}

function advanceConfirmedRelease(record, identity, ios, android, plan) {
  const prior = fs.existsSync(record) ? JSON.parse(fs.readFileSync(record, 'utf8')) : null;
  if (prior && Object.entries(identity).some(([key, value]) => prior[key] !== value)) {
    fail('TestFlight receipt conflicts with the confirmed build.');
  }
  if (prior && prior.pending !== true) {
    console.log('Exact TestFlight registration was already recorded.');
    return;
  }

  const same = (left, right) => left.version === right.version && left.build === right.build;
  const currentIos = { version: identity.version, build: identity.build };
  const nextIos = { version: nextVersion(identity.version), build: buildNumber(identity.build + 1) };
  const currentAndroid = prior?.android.current ?? android;
  if (currentAndroid.build < 1 || currentAndroid.build >= 2100000000) fail('Invalid Android version code.');
  const nextAndroid = { version: nextVersion(currentAndroid.version), build: buildNumber(currentAndroid.build + 1) };

  if ((!same(ios, currentIos) && !(prior && same(ios, nextIos))) ||
      (!same(android, currentAndroid) && !same(android, nextAndroid))) {
    fail('Release source differs from the confirmed version update; source preserved.');
  }

  const update = new Update();
  plan(update, nextIos, nextAndroid, currentAndroid);
  const receipt = { ...identity, nextVersion: nextIos.version, nextBuild: nextIos.build,
    android: { current: currentAndroid, next: nextAndroid } };
  if (!prior) atomicWrite(record, JSON.stringify({ ...receipt, pending: true }, null, 2) + '\n');
  update.apply();
  atomicWrite(record, JSON.stringify(receipt, null, 2) + '\n');
  console.log('Exact TestFlight registration confirmed. Next iOS and Android versions recorded.');
}

async function confirm(version, number, destination, initialize) {
  versionParts(version);
  const build = buildNumber(number);
  if (!destination) fail('Provide a receipt file in the retained release directory.');
  const appId = await appIdentity();
  const builds = await iosBuilds(appId, initialize ? undefined : build);
  const matches = builds.filter(row => row.build === build && compareVersions(row.version, version) === 0 && row.state === 'VALID');
  if (matches.length !== 1) fail('Apple has not confirmed the exact TestFlight build as valid.');
  if (initialize && builds.some(row => row.build > build)) fail('Use the highest registered iOS build for migration.');
  const record = path.resolve(destination);
  fs.accessSync(path.dirname(record), fs.constants.W_OK);
  const lock = fs.openSync(lockFile, 'wx');
  try {
    if (initialize) fail('This app uses a local version source without migration.');
    const before = read(settings.source);
    const { expo } = JSON.parse(before);
    if (expo.ios.bundleIdentifier !== settings.bundle) fail('iOS source identity differs.');
    const ios = { version: expo.version, build: buildNumber(expo.ios.buildNumber) };
    const android = { version: expo.android.version, build: buildNumber(expo.android.versionCode) };
    advanceConfirmedRelease(record, { appId, bundleId: settings.bundle, appleBuildId: matches[0].id, version, build },
      ios, android, (update, nextIos, nextAndroid) => {
        update.json(settings.source, ({ expo: target }) => {
          target.version = nextIos.version;
          target.ios.buildNumber = String(nextIos.build);
          target.android.version = nextAndroid.version;
          target.android.versionCode = nextAndroid.build;
        });
      });
  } finally {
    fs.closeSync(lock);
    fs.unlinkSync(lockFile);
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--eas-source-check') {
    if (process.env.EAS_BUILD_PLATFORM !== 'ios') return;
    assertLocalVersionSource();
    if (pendingMigration()) fail('Confirm the latest Apple TestFlight registration before the first local-version build.');
    const source = readSource();
    versionParts(source.version);
    return;
  }
  assertLocalVersionSource();
  if (args[0] === '--preflight' && args.length === 1) return preflight(readSource());
  const initialize = args[0] === '--initialize';
  if (initialize) args.shift();
  if (args.length !== 3) fail('Expected --preflight or [--initialize] <version> <build> <receipt.json>.');
  return confirm(...args, initialize);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

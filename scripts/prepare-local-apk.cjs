// Called by the signing-verified wrapper. Never runs a build or downloads credentials.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const target = path.join(root, 'artifacts', 'b');
const statePath = path.join(target, '.source-state.json');
const planPath = path.join(target, '.source-plan.json');
const phase = process.argv[2];
const dependencyHashSchema = 3;
const nativeHashSchema = 5;
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const git = args => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
// Only generated directories listed in .gitignore are excluded; user source/assets are inventoried.
const excluded = name => /^(?:artifacts|node_modules|android|ios|\.git|\.expo|dist|web-build|credentials)(?:\/|$)/.test(name) ||
  /(?:^|\/)(?:\.env(?:\..*)?|credentials\.json)$/.test(name) && name !== '.env.example' ||
  /\.(?:jks|keystore|p12|p8|pem|key|mobileprovision)$/.test(name);
function safePath(base, name) {
  if (!name || path.isAbsolute(name) || name.includes('\\') || name.split('/').some(p => p === '..' || p === '.')) throw Error('Invalid source path');
  const full = path.resolve(base, name);
  if (!full.startsWith(base + path.sep) || excluded(name)) throw Error('Source path outside managed scope');
  let cursor = base;
  for (const part of name.split('/')) {
    cursor = path.join(cursor, part);
    if (fs.existsSync(cursor) && fs.lstatSync(cursor).isSymbolicLink()) throw Error('Linked paths cannot be synchronized');
  }
  return full;
}
for (const dir of [root, path.join(root, 'artifacts'), target]) {
  if (fs.existsSync(dir) && fs.lstatSync(dir).isSymbolicLink()) throw Error('Build root must not be a link');
}
if (phase !== 'prepare') {
  if (!['install-start', 'native-start', 'installed', 'native-ready'].includes(phase)) throw Error('Unknown preparation phase');
  const state = readJson(statePath);
  const plan = readJson(planPath);
  if (phase === 'install-start') {
    state.dependencyHash = null;
    state.dependencyHashSchema = null;
  }
  else if (phase === 'native-start') {
    state.nativeHash = null;
    state.nativeHashSchema = null;
    state.adProfile = null;
  }
  else if (phase === 'installed') {
    state.dependencyHash = plan.dependencyHash;
    state.dependencyHashSchema = plan.dependencyHashSchema;
  }
  else {
    state.nativeHash = plan.nativeHash;
    state.nativeHashSchema = plan.nativeHashSchema;
    state.adProfile = plan.adProfile;
  }
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
  process.exit(0);
}
fs.mkdirSync(target, { recursive: true });
const requestedRevision = process.env.LEDPOP_BUILD_REVISION;
const sourceRevision = requestedRevision ? git(['rev-parse', '--verify', requestedRevision + '^{commit}']).trim() : null;
const sourceOverrides = JSON.parse(process.env.LEDPOP_BUILD_OVERRIDES || '[]');
if (!Array.isArray(sourceOverrides) || sourceOverrides.some(n => typeof n !== 'string')) throw Error('Invalid source overrides');
sourceOverrides.forEach(n => safePath(root, n));
// Read committed blobs in bounded batches; preserve binary bytes and pinned revisions.
const tree = sourceRevision ? git(['ls-tree', '-r', '-l', '-z', sourceRevision]).split('\0').filter(Boolean).map(entry => {
  const match = /^(\d+) (\w+) ([a-f0-9]+) +([\d-]+)\t([\s\S]+)$/.exec(entry);
  if (!match) throw Error('Invalid Git source inventory');
  return { mode: match[1], type: match[2], oid: match[3], size: Number(match[4]), name: match[5] };
}).filter(entry => !excluded(entry.name)) : [];
const committed = new Map();
let batch = [], batchBytes = 0;
function readBatch() {
  if (!batch.length) return;
  const output = execFileSync('git', ['-C', root, 'cat-file', '--batch'], {
    input: batch.map(entry => entry.oid + '\n').join(''), maxBuffer: batchBytes + batch.length * 128,
  });
  let offset = 0;
  for (const entry of batch) {
    const end = output.indexOf(10, offset);
    if (end < 0 || output.toString('ascii', offset, end) !== `${entry.oid} blob ${entry.size}`) throw Error('Git blob header mismatch');
    offset = end + 1;
    const next = offset + entry.size;
    if (next >= output.length || output[next] !== 10) throw Error('Truncated Git blob');
    committed.set(entry.name, Buffer.from(output.subarray(offset, next)));
    offset = next + 1;
  }
  if (offset !== output.length) throw Error('Unexpected Git batch output');
  batch = []; batchBytes = 0;
}
for (const entry of tree) {
  safePath(root, entry.name);
  if (entry.type !== 'blob' || !['100644', '100755'].includes(entry.mode) || !Number.isSafeInteger(entry.size) || entry.size < 0 || entry.size > 64 * 1024 * 1024) throw Error('Unsupported source entry: ' + entry.name);
  if (sourceOverrides.includes(entry.name)) continue;
  if (batch.length && batchBytes + entry.size > 32 * 1024 * 1024) readBatch();
  batch.push(entry); batchBytes += entry.size;
}
readBatch();
const sourceBytes = name => sourceRevision && !sourceOverrides.includes(name)
  ? committed.get(name) : fs.readFileSync(safePath(root, name));
const files = [...new Set(sourceRevision ? tree.map(entry => entry.name)
  : git(['ls-files', '--cached', '--others', '--exclude-standard', '-z']).split('\0'))]
  .filter(name => name && !excluded(name) && (sourceRevision || fs.existsSync(safePath(root, name)))).sort();
const app = JSON.parse(sourceBytes('app.json').toString('utf8'));
function androidNativeAppConfig(value) {
  const normalized = JSON.parse(JSON.stringify(value));
  delete normalized.expo.version;
  if (normalized.expo.android) {
    delete normalized.expo.android.version;
    delete normalized.expo.android.versionCode;
  }
  delete normalized.expo.ios;
  delete normalized.expo.web;
  return normalized;
}
const oldAppPath = path.join(target, 'app.json');
const versionCode = process.argv[3] ? Number(process.argv[3]) : app.expo.android.versionCode ??
  (fs.existsSync(oldAppPath) ? readJson(oldAppPath).expo.android.versionCode : undefined);
if (!Number.isSafeInteger(versionCode) || versionCode < 1) throw Error('Supply -VersionCode for the first local build');
app.expo.android.versionCode = versionCode;
app.expo.version = app.expo.android.version ?? app.expo.version;
const contents = new Map(files.map(name => [name, name === 'app.json'
  ? Buffer.from(JSON.stringify(app, null, 2) + '\n') : sourceBytes(name)]));
const dependencyNames = ['package.json', 'package-lock.json', '.npmrc', ...files.filter(n => n.startsWith('patches/'))];
const nativeAssets = new Set();
function collectAssets(value) {
  if (typeof value === 'string' && value.startsWith('./assets/')) nativeAssets.add(value.slice(2));
  else if (Array.isArray(value)) value.forEach(collectAssets);
  else if (value && typeof value === 'object') Object.values(value).forEach(collectAssets);
}
collectAssets(androidNativeAppConfig(app));
if (fs.existsSync(oldAppPath)) collectAssets(androidNativeAppConfig(readJson(oldAppPath)));
const nativeFile = name => /^(?:app\.config\.|react-native\.config\.|expo-module\.config\.)/.test(name) ||
  /^(?:plugins|modules|patches)\//.test(name) || nativeAssets.has(name);
const state = fs.existsSync(statePath) ? readJson(statePath) : null;
let previousFiles = state?.files;
let bootstrap = false;
if (!previousFiles) {
  const revisionPath = path.join(target, 'source-revision.txt');
  if (fs.existsSync(revisionPath)) {
    const revision = fs.readFileSync(revisionPath, 'utf8').trim();
    if (!/^[a-f0-9]{40}$/.test(revision)) throw Error('Invalid previous source revision');
    previousFiles = git(['ls-tree', '-r', '--name-only', '-z', revision]).split('\0').filter(n => n && !excluded(n));
    const logPath = path.join(target, 'gradle-release.log');
    bootstrap = fs.existsSync(logPath) && /BUILD SUCCESSFUL/.test(fs.readFileSync(logPath, 'utf8'));
  } else {
    if (fs.existsSync(oldAppPath) || fs.existsSync(path.join(target, 'android'))) throw Error('Existing build lacks a source inventory');
    previousFiles = [];
  }
}
dependencyNames.push(...previousFiles.filter(n => n.startsWith('patches/')));
const nativeNames = [...new Set(['app.json', 'advertising.config.json', ...dependencyNames, ...files.filter(nativeFile), ...previousFiles.filter(nativeFile)])].sort();
// Config/plugin changes conservatively invalidate native output. Dynamic config may read any asset.
if (files.some(n => n.startsWith('app.config.'))) nativeNames.push(...files.filter(n => n.startsWith('assets/')));
// Normalize only CRLF in known UTF-8 build-input text. Keep patches, binary assets,
// copied source bytes and source-inventory hashes exact.
function fingerprintContent(name, content) {
  if (name.startsWith('patches/') ||
      !(name === '.npmrc' || name === '.env.example' || /\.(?:json|[cm]?js|jsx|tsx?|kt|java|gradle|xml|properties|swift|podspec)$/.test(name))) return content;
  const text = content.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(content)) return content;
  return Buffer.from(text.replace(/\r\n/g, '\n'), 'utf8');
}
function digest(
  names,
  fromSource,
  normalizeNativeConfig = false,
  normalizeLineEndings = true,
  rootVersionNormalization = 'none',
) {
  return hash(JSON.stringify([...new Set(names)].sort().map(name => {
    const file = safePath(target, name);
    let content = fromSource ? contents.get(name) : fs.existsSync(file) ? fs.readFileSync(file) : undefined;
    if (name === 'app.json' && content) {
      const parsed = JSON.parse(content.toString());
      content = Buffer.from(JSON.stringify(normalizeNativeConfig ? androidNativeAppConfig(parsed) : parsed));
    }
    if (name === 'package.json' && content && rootVersionNormalization !== 'none') {
      const packageJson = JSON.parse(content.toString());
      delete packageJson.version;
      content = Buffer.from(JSON.stringify(packageJson));
    }
    if (name === 'package-lock.json' && content && rootVersionNormalization === 'package-and-lock') {
      const lock = JSON.parse(content.toString());
      delete lock.version;
      const rootPackage = lock.packages?.[''];
      if (rootPackage) delete rootPackage.version;
      content = Buffer.from(JSON.stringify(lock));
    }
    if (content && normalizeLineEndings) content = fingerprintContent(name, content);
    return [name, content ? hash(content) : null];
  })));
}
// Hash the preserved local environment without copying or logging values.
// .env.example is synchronized below; hash its incoming bytes, including addition/deletion.
// Actual local environment files are preserved and remain byte-sensitive.
const envNames = [...new Set([
  ...fs.readdirSync(target).filter(n => /^\.env(?:\..*)?$/.test(n) && n !== '.env.example'),
  ...(contents.has('.env.example') ? ['.env.example'] : []),
])].sort();
const environmentHash = hash(JSON.stringify(envNames.map(n => [n, hash(
  n === '.env.example' ? fingerprintContent(n, contents.get(n)) : fs.readFileSync(path.join(target, n)),
)])));
const sdkRoot = process.env.ANDROID_HOME || path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk');
const sdkMetadata = ['build-tools', 'platforms', 'ndk', 'cmake'].flatMap(group =>
  fs.readdirSync(path.join(sdkRoot, group), { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => path.join(sdkRoot, group, entry.name, 'source.properties'))
).sort();
const javaHome = process.env.JAVA_HOME;
if (!javaHome) throw Error('Set JAVA_HOME to a valid JDK before preparing the local build.');
const toolchainHash = hash(JSON.stringify([
  process.version,
  ...[path.join(javaHome, 'release'), ...sdkMetadata].map(file => {
    if (!fs.existsSync(file)) throw Error('Required local toolchain metadata is missing: ' + file);
    return [file, hash(fs.readFileSync(file))];
  }),
]));
const adProfile = process.env.LEDPOP_AD_PROFILE ?? 'production';
function dependencyFingerprint(fromSource, normalizeLineEndings = true, versions = 'package-and-lock') {
  return digest(dependencyNames, fromSource, false, normalizeLineEndings, versions);
}
function nativeFingerprint(fromSource, normalizeLineEndings = true, versions = 'package-and-lock') {
  return hash(digest(nativeNames, fromSource, true, normalizeLineEndings, versions) +
    environmentHash + toolchainHash + adProfile);
}
const dependencyHash = dependencyFingerprint(true);
const nativeHash = nativeFingerprint(true);
// Reproduce the stored hash from the preserved snapshot before translating a
// successful stamp. Old schemas differ in line endings and root version fields.
const dependencyMigration = new Map([
  [null, [false, 'none']],
  [1, [true, 'none']],
  [2, [true, 'package']],
]).get(state?.dependencyHashSchema ?? null);
let previousDependencyHash = null;
if (state?.dependencyHashSchema === dependencyHashSchema && state.dependencyHash) {
  previousDependencyHash = state.dependencyHash;
} else if (state?.dependencyHash && dependencyMigration &&
           dependencyFingerprint(false, ...dependencyMigration) === state.dependencyHash) {
  previousDependencyHash = dependencyFingerprint(false);
} else if (!state && bootstrap) {
  previousDependencyHash = dependencyFingerprint(false);
}
const previousPlan = fs.existsSync(planPath) ? readJson(planPath) : null;
const recordedProfile = state?.adProfile ??
  (state?.nativeHash && previousPlan?.nativeHash === state.nativeHash ? previousPlan.adProfile : null);
const nativeMigration = new Map([
  [2, [false, 'none']],
  [3, [true, 'none']],
  [4, [true, 'package']],
]).get(state?.nativeHashSchema);
let previousNativeHash = null;
if (state?.nativeHashSchema === nativeHashSchema && state.nativeHash) {
  previousNativeHash = state.nativeHash;
} else if (state?.nativeHash && nativeMigration && recordedProfile === adProfile &&
           fs.existsSync(path.join(target, 'android', 'app', 'build.gradle')) &&
           nativeFingerprint(false, ...nativeMigration) === state.nativeHash) {
  previousNativeHash = nativeFingerprint(false);
}
const plan = {
  adProfile,
  revision: sourceRevision ?? git(['rev-parse', 'HEAD']).trim(),
  dirty: sourceRevision ? sourceOverrides.length > 0 : git(['status', '--porcelain', '-z']).length > 0,
  sourceOverrides,
  versionCode, dependencyHash, dependencyHashSchema, nativeHash, nativeHashSchema,
  installRequired: dependencyHash !== previousDependencyHash || !fs.existsSync(path.join(target, 'node_modules', '.package-lock.json')),
  nativeRequired: nativeHash !== previousNativeHash || !fs.existsSync(path.join(target, 'android', 'app', 'build.gradle')) ||
    (Boolean(app.expo.android.adaptiveIcon?.foregroundImage) &&
      !fs.existsSync(path.join(target, 'android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml'))),
  changed: [], removed: [],
};
// Persist an inventory BEFORE mutation, retaining successful dependency/native stamps on failure.
fs.writeFileSync(statePath, JSON.stringify({ files: [...new Set([...previousFiles, ...files])], dependencyHash: previousDependencyHash, dependencyHashSchema: previousDependencyHash ? dependencyHashSchema : null, nativeHash: previousNativeHash, nativeHashSchema: previousNativeHash ? nativeHashSchema : null, adProfile: previousNativeHash ? adProfile : null }, null, 2));
for (const name of files) {
  const dest = safePath(target, name);
  const content = contents.get(name);
  if (fs.existsSync(dest) && hash(fs.readFileSync(dest)) === hash(content)) continue;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, content);
  plan.changed.push(name);
}
for (const name of previousFiles) {
  if (contents.has(name)) continue;
  const dest = safePath(target, name);
  if (fs.existsSync(dest)) { fs.unlinkSync(dest); plan.removed.push(name); }
}
fs.writeFileSync(statePath, JSON.stringify({ files, dependencyHash: previousDependencyHash, dependencyHashSchema: previousDependencyHash ? dependencyHashSchema : null, nativeHash: previousNativeHash, nativeHashSchema: previousNativeHash ? nativeHashSchema : null, adProfile: previousNativeHash ? adProfile : null }, null, 2));
fs.writeFileSync(planPath, JSON.stringify(plan, null, 2));
fs.writeFileSync(path.join(target, 'source-revision.txt'), plan.revision + '\n');
fs.writeFileSync(path.join(target, 'source-inputs.json'), JSON.stringify({ sourceOverrides: plan.sourceOverrides, adProfile: plan.adProfile, revision: plan.revision, dirty: plan.dirty, versionCode, files: Object.fromEntries([...contents].map(([n, b]) => [n, hash(b)])) }, null, 2));
console.log(JSON.stringify({ changed: plan.changed.length, removed: plan.removed.length, installRequired: plan.installRequired, nativeRequired: plan.nativeRequired, versionCode }));

const {withAppBuildGradle, withGradleProperties} = require('expo/config-plugins');
module.exports = config => withAppBuildGradle(withGradleProperties(config, mod => {
  for (const [key,value] of Object.entries({"org.gradle.caching":"true","org.gradle.workers.max":"2"})) {
    if (!mod.modResults.some(p => p.key === key)) mod.modResults.push({type:'property',key,value});
  }
  return mod;
}), mod => {
  const file = mod.modResults;
  if (!['groovy','kotlin'].includes(file.language)) throw Error('Unknown Gradle format');
  const applyLine = file.language === 'kotlin' ? "apply(from = rootProject.file(\"../scripts/android-optimizer.gradle\"))" : "apply from: rootProject.file(\"../scripts/android-optimizer.gradle\")";
  if (!file.contents.includes(applyLine)) file.contents += '\n' + applyLine + '\n';
  return mod;
});

function withSunnyArchive(mod) {
  const project = mod.modResults;
  const objects = project.hash.project.objects;
  const apps = Object.entries(objects.PBXNativeTarget).filter(([, target]) =>
    String(target.productType).replace(/"/g, '') === 'com.apple.product-type.application');
  if (apps.length !== 1) throw Error('Review Apple application targets');
  const [id, target] = apps[0];
  const title = 'Verify Apple SDK';
  const existing = target.buildPhases.filter(ref => {
    const cmd = objects.PBXShellScriptBuildPhase?.[ref.value]?.shellScript || '';
    return ref.comment === title || cmd.includes('verify-apple-sdk.py');
  });
  if (existing.length) {
    const phase = objects.PBXShellScriptBuildPhase?.[existing[0].value];
    if (existing.length !== 1 || !/verify-apple-sdk\.py.{0,4}\s+runner\b/.test(phase?.shellScript || '')) {
      throw Error('Review duplicate or incomplete Apple SDK checks');
    }
    return mod;
  }
  const script = [
    'set -e',
    'if [ "$ACTION" = install ] || { [ "$PLATFORM_NAME" = iphoneos ] && [ "$CONFIGURATION" = Release ]; }; then',
    '  python3 -B "$SRCROOT/../scripts/verify-apple-sdk.py" runner',
    'fi', '',
  ].join('\\n');
  project.addBuildPhase([], 'PBXShellScriptBuildPhase', title, id, {
    shellPath: '/bin/sh', shellScript: script,
    inputPaths: ['"$(SRCROOT)/../scripts/verify-apple-sdk.py"', '"$(SRCROOT)/../scripts/release_flow.py"'],
  });
  const ref = target.buildPhases.pop();
  objects.PBXShellScriptBuildPhase[ref.value].alwaysOutOfDate = 1;
  target.buildPhases.unshift(ref);
  return mod;
}
const androidMods = module.exports;
module.exports = config => require('expo/config-plugins').withXcodeProject(androidMods(config), withSunnyArchive);

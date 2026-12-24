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

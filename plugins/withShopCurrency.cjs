const { withAppBuildGradle } = require('expo/config-plugins');

module.exports = function withShopCurrency(config) {
  return withAppBuildGradle(config, mod => {
    const file = mod.modResults;
    if (file.language !== 'groovy') throw new Error('Verify Shop preflight for new Gradle language');
    if (!file.contents.includes('scripts/verify-shop-currency.cjs')) {
      file.contents += `
// Shop currency preflight
def shopCurrencyCheck = tasks.register("verifyShopCurrency", Exec) {
    workingDir rootProject.projectDir.parentFile
    commandLine "node", "scripts/verify-shop-currency.cjs"
}
tasks.named("preBuild").configure { dependsOn(shopCurrencyCheck) }
`;
    }
    return mod;
  });
};

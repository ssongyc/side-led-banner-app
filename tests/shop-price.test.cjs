const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');

const source = readFileSync(require.resolve('../utils/shopPrice.ts'), 'utf8');
const api = {};
runInNewContext(ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: api });

for (const [currency, price, expected] of [
  ['USD', '$1.99', 'US$1.99'],
  ['CAD', '$1.99', 'CA$1.99'],
  ['USD', 'US$1.99', 'US$1.99'],
  ['CAD', 'CA$1.99', 'CA$1.99'],
  ['CAD', '1,99\u00a0$', 'CA$1,99'],
  ['EUR', '1,99 €', '1,99 €'],
  ['', '$1.99', '$1.99'],
]) {
  test('Shop price ' + currency + ' ' + price, () => {
    assert.equal(api.formatShopPrice(price, currency), expected);
  });
}

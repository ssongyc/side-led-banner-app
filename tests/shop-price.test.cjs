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
  ['AUD', '$1.99', 'AU$1.99'],
  ['BBD', '$1.99', 'BB$1.99'],
  ['BMD', '$1.99', 'BM$1.99'],
  ['BND', '$1.99', 'BN$1.99'],
  ['BSD', '$1.99', 'BS$1.99'],
  ['BZD', '$1.99', 'BZ$1.99'],
  ['FJD', '$1.99', 'FJ$1.99'],
  ['GYD', '$1.99', 'GY$1.99'],
  ['HKD', '$1.99', 'HK$1.99'],
  ['JMD', '$1.99', 'JM$1.99'],
  ['KYD', '$1.99', 'KY$1.99'],
  ['LRD', '$1.99', 'LR$1.99'],
  ['NAD', '$1.99', 'NA$1.99'],
  ['NZD', '$1.99', 'NZ$1.99'],
  ['SBD', '$1.99', 'SB$1.99'],
  ['SGD', '$1.99', 'SG$1.99'],
  ['SRD', '$1.99', 'SR$1.99'],
  ['TTD', '$1.99', 'TT$1.99'],
  ['TWD', '$1.99', 'TW$1.99'],
  ['XCD', '$1.99', 'XC$1.99'],
  ['AUD', 'A$5.99', 'AU$5.99'],
  ['SGD', 'S$5.99', 'SG$5.99'],
  ['TWD', 'NT$190', 'TW$190'],
  ['NZD', '1\u202f234,50 NZD', 'NZ$1\u202f234,50'],
  ['HKD', 'HK$1.99', 'HK$1.99'],
  ['SGD', 'SGD ٥٫٩٩', 'SG$٥٫٩٩'],
  ['AUD', '—', '—'],
  ['BRL', 'R$ 9,90', 'R$ 9,90'],
  ['USD', '$.99', 'US$.99'],
  ['CAD', ',99 $', 'CA$,99'],
  ['XCD', 'EC$5.99', 'XC$5.99'],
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
    if (process.env.SHOP_CURRENCY_PROOF === '1' && price === '$1.99') {
      process.stdout.write('SHOP_PRICE_OK:' + currency + ':' + expected + '\n');
    }
  });
}

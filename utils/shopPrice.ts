// Use the quoted dollar currency, including XC for the shared East Caribbean dollar.
const dollarCurrencies = new Set([
  "AUD", "BBD", "BMD", "BND", "BSD", "BZD", "CAD", "FJD", "GYD", "HKD",
  "JMD", "KYD", "LRD", "NAD", "NZD", "SBD", "SGD", "SRD", "TTD", "TWD",
  "USD", "XCD",
]);
// Capture the localized amount without parsing, rounding or changing separators.
const dollarPrice = /^[\p{L}\p{M}\p{Cf}\s$＄.]*?([.,٫]?\p{Nd}(?:[\p{Nd}\p{Zs}.,'’٬٫]*\p{Nd})?)[\p{L}\p{M}\p{Cf}\s$＄.]*$/u;

export function formatShopPrice(displayPrice: string, currency: string) {
  if (!currency || !dollarCurrencies.has(currency)) return displayPrice;
  const amount = displayPrice.match(dollarPrice);
  return amount ? currency.slice(0, 2) + '$' + amount[1] : displayPrice;
}

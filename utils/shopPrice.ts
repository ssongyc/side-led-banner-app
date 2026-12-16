export function formatShopPrice(displayPrice: string, currency: string) {
  if (!/^[A-Z]{3}$/.test(currency)) return displayPrice;
  const prefix = currency === "USD" ? "US$" : currency === "CAD" ? "CA$" : `${currency}$`;
  const price = displayPrice.trim();
  const leadingDollar = /^(?:[A-Za-z]{1,3}\s*)?\$(?:\s*[A-Za-z]{2,3})?\s*(?=\d)/;
  const trailingDollar = /\s*(?:[A-Za-z]{1,3}\s*)?\$(?:\s*[A-Za-z]{2,3})?$/;
  if (leadingDollar.test(price)) return prefix + price.replace(leadingDollar, "");
  if (/^\d/.test(price) && trailingDollar.test(price)) return prefix + price.replace(trailingDollar, "");
  if (currency === "USD" || currency === "CAD") {
    const leadingCode = new RegExp(`^${currency}\\s*(?=\\d)`);
    const trailingCode = new RegExp(`\\s*${currency}$`);
    if (leadingCode.test(price)) return prefix + price.replace(leadingCode, "");
    if (/^\d/.test(price) && trailingCode.test(price)) return prefix + price.replace(trailingCode, "");
  }
  return displayPrice;
}

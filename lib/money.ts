const CURRENCY_SYMBOLS: Record<string, string> = {
  usd: "$",
  eur: "€",
  gbp: "£",
  chf: "CHF",
  rub: "₽",
  uah: "грн",
  kzt: "₸",
  try: "₺",
  cny: "¥",
  jpy: "¥",
  krw: "₩",
  inr: "₹",
  brl: "R$",
  cad: "C$",
  aud: "A$",
  sek: "kr",
  nok: "kr",
  dkk: "kr",
  pln: "zł",
  czk: "Kč",
  ils: "₪",
  zar: "R",
  mxn: "MX$",
};

export function formatMoney(
  totalCents: number,
  currency: string | null | undefined
): string {
  const units = Math.floor(Math.abs(totalCents) / 100);
  const grouped = String(units).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const body = `${totalCents < 0 ? "-" : ""}${grouped}`;
  const code = currency?.trim() ? currency.trim().toUpperCase() : null;
  if (!code) return body;
  const symbol = CURRENCY_SYMBOLS[code.toLowerCase()];
  return symbol ? `${body} ${symbol}` : `${body} ${code}`;
}
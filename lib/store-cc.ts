const STORE_CC_RE = /^[a-z]{2}$/;

export function normalizeSteamStoreCc(value?: string | null): string | undefined {
  if (value === undefined || value === null) return undefined;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return undefined;
  return STORE_CC_RE.test(normalized) ? normalized : undefined;
}

export function formatSteamStoreCc(value?: string | null): string {
  const normalized = normalizeSteamStoreCc(value);
  return normalized ? normalized.toUpperCase() : "";
}

// Steam prices per store region — exactly the regions the settings offer
// (STORE_CC_REGION_OPTIONS); any other region stays undefined so the counter
// renders a bare number instead of guessing a currency.
const STORE_CC_CURRENCY: Record<string, string> = {
  us: "USD",
  ua: "UAH",
  ru: "RUB",
  kz: "KZT",
};

export function steamStoreCurrencyCode(storeCc?: string | null): string | undefined {
  const normalized = normalizeSteamStoreCc(storeCc);
  return normalized ? STORE_CC_CURRENCY[normalized] : undefined;
}

export const STORE_CC_REGION_OPTIONS = [
  { value: "us", labelKey: "settings.storeCc.option.us" },
  { value: "ua", labelKey: "settings.storeCc.option.ua" },
  { value: "ru", labelKey: "settings.storeCc.option.ru" },
  { value: "kz", labelKey: "settings.storeCc.option.kz" },
] satisfies { value: string; labelKey: string }[];

export function buildStoreCcOptions(
  t: (key: string) => string,
  currentStoreCc: string
): { value: string; label: string }[] {
  return [
    { value: "", label: t("settings.storeCc.option.none") },
    ...(currentStoreCc &&
    !STORE_CC_REGION_OPTIONS.some((option) => option.value === currentStoreCc)
      ? [{ value: currentStoreCc, label: formatSteamStoreCc(currentStoreCc) }]
      : []),
    ...STORE_CC_REGION_OPTIONS.map((option) => ({
      value: option.value,
      label: t(option.labelKey),
    })),
  ];
}

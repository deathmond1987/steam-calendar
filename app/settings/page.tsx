import { redirect } from "next/navigation";
import {
  CALENDAR_BG_BLUR_DEFAULT_PCT,
  CALENDAR_BG_BLUR_OPTIONS_PCT,
  formatCalendarBgBlurPct,
  resolveCalendarBgBlurPct,
} from "@/lib/calendar-bg-blur";
import {
  CALENDAR_CARD_SCALE_DEFAULT_PCT,
  CALENDAR_CARD_SCALE_OPTIONS_PCT,
  formatCalendarCardScalePct,
  resolveCalendarCardScalePct,
} from "@/lib/calendar-card-scale";
import { getUserPreferences, getHomepageApiToken } from "@/lib/auth-store";
import { logDebug } from "@/lib/debug";
import { getLang, getT } from "@/lib/i18n";
import { requireSteamSession } from "@/lib/session";
import { buildStoreCcOptions, formatSteamStoreCc } from "@/lib/store-cc";
import { parseSavedTarget } from "@/lib/saved-targets";
import { TZ_OFFSET_OPTIONS_MINUTES, formatTzOffsetLabel } from "@/lib/tz-offset";
import { saveSettings } from "@/app/actions/settings";
import { createHomepageToken, revokeHomepageToken } from "@/app/actions/homepage-token";
import { AccountStatsButton } from "@/components/AccountStatsButton";
import { EarlyAccessBlacklistButton } from "@/components/EarlyAccessBlacklistButton";
import { ManualPinsButton } from "@/components/ManualPinsButton";
import { FlashParamCleanup } from "@/components/FlashParamCleanup";
import { getThemePreference, type ThemePreference } from "@/lib/theme-mode";

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireSteamSession();
  if (!session) {
    logDebug("settings.page.session_missing");
    redirect("/auth/login");
  }

  const [t, lang, sp, theme, prefs, homepageToken] = await Promise.all([
    getT(session.steamId),
    getLang(session.steamId),
    searchParams,
    getThemePreference(),
    getUserPreferences(session.steamId),
    getHomepageApiToken(session.steamId),
  ]);

  const experimentalCalendarBg = prefs?.experimentalCalendarBg === true;
  const bgBlurPct = resolveCalendarBgBlurPct(prefs?.calendarBgBlurPct);
  const cardScalePct = resolveCalendarCardScalePct(prefs?.calendarCardScalePct);
  const tzOffsetMinutes = prefs?.tzOffsetMinutes ?? null;
  const savedTarget = parseSavedTarget(sp.saved);
  logDebug("settings.page.render", { savedTarget });

  const currentStoreCc = session.storeCc ?? "";
  const storeCcOptions = buildStoreCcOptions(t, currentStoreCc);

  return (
    <section className="settings-page app-shell mt-3">
      <h1 className="text-scale-11 font-semibold">{t("settings.title")}</h1>
      <FlashParamCleanup param="saved" />
      {savedTarget === "settings-save-failed" && (
        <p className="text-xs text-red-600 dark:text-red-400">{t("settings.save.failed")}</p>
      )}

      <div className="settings-grid">
        <div className="settings-card">
          <h2>{t("settings.language.label")}</h2>
          <span className="settings-status">{t(`settings.language.${lang}`)}</span>
          <p>{t("settings.language.help")}</p>
          <form action="/auth/lang" method="post">
            <fieldset>
              <legend className="sr-only">{t("settings.language.label")}</legend>
              <label>
                <input type="radio" name="lang" value="ru" defaultChecked={lang === "ru"} />
                {t("settings.language.ru")}
              </label>
              <label>
                <input type="radio" name="lang" value="en" defaultChecked={lang === "en"} />
                {t("settings.language.en")}
              </label>
            </fieldset>
            {savedTarget === "lang" && (
              <span className="settings-applied settings-applied-save">
                {t("settings.applied")}
              </span>
            )}
            <button type="submit" className="settings-save-btn">
              {t("settings.language.save")}
            </button>
          </form>
        </div>

        <div className="settings-card">
          <h2>{t("settings.theme.label")}</h2>
          <span className="settings-status">{t(`theme.${theme}`)}</span>
          <p>{t("settings.theme.help")}</p>
          <form action="/theme" method="post">
            <fieldset>
              <legend className="sr-only">{t("settings.theme.label")}</legend>
              {(
                [
                  { value: "light" as const, label: t("theme.light") },
                  { value: "lightExperimental" as const, label: t("theme.lightExperimental") },
                  { value: "dark" as const, label: t("theme.dark") },
                  { value: "system" as const, label: t("theme.system") },
                ] satisfies { value: ThemePreference; label: string }[]
              ).map((option) => (
                <label key={option.value}>
                  <input
                    type="radio"
                    name="theme"
                    value={option.value}
                    defaultChecked={theme === option.value}
                  />
                  {option.label}
                </label>
              ))}
            </fieldset>
            {savedTarget === "theme" && (
              <span className="settings-applied settings-applied-save">
                {t("settings.applied")}
              </span>
            )}
            <button type="submit" className="settings-save-btn">
              {t("settings.theme.save")}
            </button>
          </form>
        </div>

        <div className="settings-card">
          <h2>{t("settings.experimentalCalendarBg.label")}</h2>
          <span className="settings-status">
            {experimentalCalendarBg
              ? t("settings.experimentalCalendarBg.on")
              : t("settings.experimentalCalendarBg.off")}
          </span>
          <p>{t("settings.experimentalCalendarBg.help")}</p>
          <form action="/auth/calendar-bg" method="post">
            <label>
              <input
                type="checkbox"
                name="enabled"
                value="1"
                defaultChecked={experimentalCalendarBg}
              />
              {t("settings.experimentalCalendarBg.enable")}
            </label>
            <label>
              <span>{t("settings.calendarBgBlur.field")}</span>
              <select
                id="calendarBgBlur"
                name="blur"
                defaultValue={bgBlurPct}
                className="settings-control"
              >
                {CALENDAR_BG_BLUR_OPTIONS_PCT.map((option) => (
                  <option key={option} value={option}>
                    {option === CALENDAR_BG_BLUR_DEFAULT_PCT
                      ? t("settings.calendarBgBlur.defaultOption")
                      : formatCalendarBgBlurPct(option)}
                  </option>
                ))}
              </select>
            </label>
            {savedTarget === "calendar-bg" && (
              <span className="settings-applied settings-applied-save">
                {t("settings.applied")}
              </span>
            )}
            <button type="submit" className="settings-save-btn">
              {t("settings.experimentalCalendarBg.save")}
            </button>
          </form>
        </div>

        <div className="settings-card">
          <h2>{t("settings.cardScale.label")}</h2>
          <span className="settings-status">
            {t("settings.cardScale.current")}: {formatCalendarCardScalePct(cardScalePct)}
          </span>
          <p>{t("settings.cardScale.help")}</p>
          <form action="/auth/calendar-card-scale" method="post">
            <select
              id="calendarCardScale"
              name="scale"
              defaultValue={cardScalePct}
              className="settings-control"
            >
              {CALENDAR_CARD_SCALE_OPTIONS_PCT.map((option) => (
                <option key={option} value={option}>
                  {option === CALENDAR_CARD_SCALE_DEFAULT_PCT
                    ? t("settings.cardScale.defaultOption")
                    : formatCalendarCardScalePct(option)}
                </option>
              ))}
            </select>
            {savedTarget === "card-scale" && (
              <span className="settings-applied settings-applied-save">
                {t("settings.applied")}
              </span>
            )}
            {savedTarget === "card-scale-failed" && (
              <span className="settings-applied settings-applied-save settings-applied-failed">
                {t("settings.save.failed")}
              </span>
            )}
            <button type="submit" className="settings-save-btn">
              {t("settings.cardScale.save")}
            </button>
          </form>
        </div>

        <div className="settings-card">
          <h2>{t("settings.tz.label")}</h2>
          <span className="settings-status">
            {tzOffsetMinutes === null
              ? t("settings.tz.auto")
              : `${t("settings.tz.current")}: ${formatTzOffsetLabel(tzOffsetMinutes)}`}
          </span>
          <p>{t("settings.tz.help")}</p>
          <form action="/auth/tz-offset" method="post">
            <select
              id="tzOffset"
              name="tzOffset"
              defaultValue={tzOffsetMinutes === null ? "auto" : String(tzOffsetMinutes)}
              className="settings-control"
            >
              <option value="auto">{t("settings.tz.autoOption")}</option>
              {TZ_OFFSET_OPTIONS_MINUTES.map((minutes) => (
                <option key={minutes} value={minutes}>
                  {formatTzOffsetLabel(minutes)}
                </option>
              ))}
            </select>
            {savedTarget === "tz-offset" && (
              <span className="settings-applied settings-applied-save">
                {t("settings.applied")}
              </span>
            )}
            {savedTarget === "tz-offset-failed" && (
              <span className="settings-applied settings-applied-save settings-applied-failed">
                {t("settings.save.failed")}
              </span>
            )}
            <button type="submit" className="settings-save-btn">
              {t("settings.tz.save")}
            </button>
          </form>
        </div>

        <div className="settings-card">
          <h2>{t("settings.apiKey.label")}</h2>
          <span className="settings-status">
            {session.apiKey ? t("settings.status.saved") : t("settings.status.notSet")}
          </span>
          <p>
            {t("settings.apiKey.help.before")}{" "}
            <a
              href="https://steamcommunity.com/dev/apikey"
              target="_blank"
              rel="noreferrer"
              data-external="true"
              className="underline"
            >
              steamcommunity.com/dev/apikey
            </a>
            {t("settings.apiKey.help.after")}
          </p>
          <form action={saveSettings}>
            <input
              id="steamApiKey"
              name="steamApiKey"
              type="password"
              defaultValue=""
              placeholder={t("settings.apiKey.placeholder")}
              className="settings-control"
            />
            {savedTarget === "steam-save" && (
              <span className="settings-applied settings-applied-save">
                {t("settings.applied")}
              </span>
            )}
            {savedTarget === "steam-save-failed" && (
              <span className="settings-applied settings-applied-save settings-applied-failed">
                {t("settings.save.failed")}
              </span>
            )}
            <button type="submit" className="settings-save-btn">
              {t("settings.apiKey.save")}
            </button>
          </form>
          {session.apiKey && (
            <form action={saveSettings}>
              {savedTarget === "steam-remove" && (
                <span className="settings-applied settings-applied-remove">
                  {t("settings.applied")}
                </span>
              )}
              {savedTarget === "steam-remove-failed" && (
                <span className="settings-applied settings-applied-remove settings-applied-failed">
                  {t("settings.save.failed")}
                </span>
              )}
              <button
                type="submit"
                name="remove"
                value="steam"
                className="settings-remove-btn"
              >
                {t("settings.apiKey.remove")}
              </button>
            </form>
          )}
        </div>

        <div className="settings-card">
          <h2>{t("settings.storeCc.label")}</h2>
          <span className="settings-status">
            {session.storeCc
              ? `${t("settings.status.saved")}: ${formatSteamStoreCc(session.storeCc)}`
              : t("settings.status.notSet")}
          </span>
          <p>{t("settings.storeCc.help")}</p>
          <form action={saveSettings}>
            <select
              id="storeCc"
              name="storeCc"
              defaultValue={currentStoreCc}
              className="settings-control"
            >
              {storeCcOptions.map((option) => (
                <option key={option.value || "none"} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            {savedTarget === "store-save" && (
              <span className="settings-applied settings-applied-save">
                {t("settings.applied")}
              </span>
            )}
            {savedTarget === "store-save-failed" && (
              <span className="settings-applied settings-applied-save settings-applied-failed">
                {t("settings.save.failed")}
              </span>
            )}
            <button type="submit" className="settings-save-btn">
              {t("settings.storeCc.save")}
            </button>
          </form>
          {session.storeCc && (
            <form action={saveSettings}>
              {savedTarget === "store-remove" && (
                <span className="settings-applied settings-applied-remove">
                  {t("settings.applied")}
                </span>
              )}
              {savedTarget === "store-remove-failed" && (
                <span className="settings-applied settings-applied-remove settings-applied-failed">
                  {t("settings.save.failed")}
                </span>
              )}
              <button
                type="submit"
                name="remove"
                value="store"
                className="settings-remove-btn"
              >
                {t("settings.storeCc.remove")}
              </button>
            </form>
          )}
        </div>

        <div className="settings-card">
          <h2>{t("settings.proxy.label")}</h2>
          <span className="settings-status">
            {session.proxyUrl ? t("settings.status.saved") : t("settings.status.notSet")}
          </span>
          <p>{t("settings.proxy.help")}</p>
          <form action={saveSettings}>
            <input
              id="proxyUrl"
              name="proxyUrl"
              type="text"
              defaultValue=""
              placeholder={t("settings.proxy.placeholder")}
              className="settings-control"
              autoComplete="off"
              spellCheck={false}
            />
            <input
              id="proxyUsername"
              name="proxyUsername"
              type="text"
              defaultValue=""
              placeholder={t("settings.proxy.username")}
              className="settings-control"
              autoComplete="off"
              spellCheck={false}
            />
            <input
              id="proxyPassword"
              name="proxyPassword"
              type="password"
              defaultValue=""
              placeholder={t("settings.proxy.password")}
              className="settings-control"
              autoComplete="off"
            />
            {savedTarget === "proxy-save" && (
              <span className="settings-applied settings-applied-save">
                {t("settings.applied")}
              </span>
            )}
            {savedTarget === "proxy-save-failed" && (
              <span className="settings-applied settings-applied-save settings-applied-failed">
                {t("settings.save.failed")}
              </span>
            )}
            {savedTarget === "proxy-invalid" && (
              <span className="settings-applied">{t("settings.proxy.invalid")}</span>
            )}
            <button type="submit" className="settings-save-btn">
              {t("settings.proxy.save")}
            </button>
          </form>
          {session.proxyUrl && (
            <form action={saveSettings}>
              {savedTarget === "proxy-remove" && (
                <span className="settings-applied settings-applied-remove">
                  {t("settings.applied")}
                </span>
              )}
              {savedTarget === "proxy-remove-failed" && (
                <span className="settings-applied settings-applied-remove settings-applied-failed">
                  {t("settings.save.failed")}
                </span>
              )}
              <button
                type="submit"
                name="remove"
                value="proxy"
                className="settings-remove-btn"
              >
                {t("settings.proxy.remove")}
              </button>
            </form>
          )}
        </div>

        <div className="settings-card">
          <h2>{t("settings.homepageToken.label")}</h2>
          <span className="settings-status">
            {homepageToken ? t("settings.status.saved") : t("settings.status.notSet")}
          </span>
          <p>{t("settings.homepageToken.help")}</p>
          {homepageToken && (
            <input
              readOnly
              defaultValue={homepageToken}
              className="settings-control"
              aria-label={t("settings.homepageToken.label")}
            />
          )}
          <p>{t("settings.homepageToken.usage")}</p>
          {savedTarget === "homepage-token-created" && (
            <span className="settings-applied settings-applied-save">
              {t("settings.homepageToken.created")}
            </span>
          )}
          {savedTarget === "homepage-token-revoked" && (
            <span className="settings-applied settings-applied-remove">
              {t("settings.homepageToken.revoked")}
            </span>
          )}
          {savedTarget === "homepage-token-failed" && (
            <span className="settings-applied settings-applied-save settings-applied-failed">
              {t("settings.homepageToken.failed")}
            </span>
          )}
          <form action={createHomepageToken}>
            <button type="submit" className="settings-save-btn">
              {homepageToken
                ? t("settings.homepageToken.regenerate")
                : t("settings.homepageToken.generate")}
            </button>
          </form>
          {homepageToken && (
            <form action={revokeHomepageToken}>
              <button type="submit" className="settings-remove-btn">
                {t("settings.homepageToken.revoke")}
              </button>
            </form>
          )}
        </div>

      </div>

      <div className="settings-footer">
        <EarlyAccessBlacklistButton lang={lang} />
        <ManualPinsButton lang={lang} />
        <AccountStatsButton lang={lang} />
      </div>
    </section>
  );
}

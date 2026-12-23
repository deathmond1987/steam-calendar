# Полный обзор кода проекта

Обзор создан по файлам исходного проекта. В обзор включены root-файлы, скрипты, Docker/CI, API routes, server actions, app pages/components, `lib` modules и tests. Каталог `.tmp-validation` описан отдельно в конце как временные артефакты проверки.

## Root-файлы и конфигурация

### `AGENTS.md`
Файл с предупреждением от Next.js о том, что в проекте используется нестандартная/новая версия Next.js, APIs и conventions могут отличаться от обычных обучающих данных, и агенту нужно читать `node_modules/next/dist/docs/` перед правками кода.

### `Dockerfile`
Многоэтапный production Docker build:
- `deps`: устанавливает зависимости через `npm ci` на `node:24-alpine`.
- `builder`: копирует исходники и зависимости, создаёт `public` и `data`, выполняет `npm run build`.
- `runner`: копирует standalone `server.js`, `.next/static`, `public`, `docker/entrypoint.mjs`, запускает приложение от пользователя `node` на порту `3000`.
- `builder` и `runner` принимают `STEAM_CALENDAR_VERSION` build arg и экспортируют его как runtime env для версии в UI.
- Задаёт runtime env: `NODE_ENV=production`, `HOSTNAME=0.0.0.0`, `PORT=3000`, `DB_SQLITE_PATH=/app/data/steam-calendar.sqlite`, `APP_DEBUG=1`.

### `README.md`
Основная документация проекта: локальная установка, dev/start/check, Docker build/run/compose, desktop-сборки Linux/Windows и пути артефактов в `./out`, GitHub Actions/GHCR, переменные окружения, описание debug-логов, SQLite volume, session secret, Steam OpenID, Steam keys, UI scale и календарных секций.

### `PLAN.md`
План/статус текущих рабочих этапов проекта: dark theme, Docker-скрипты для desktop-сборок, Linux `.deb`/AppImage/`.rpm`/Arch packaging, готовые артефакты в `./out`, Windows NSIS installer, собираемый из Linux через Docker и cross-compilation.

### `package.json`
Манифест npm-пакета:
- Name: `steam-calendar`, private; версия приложения разрешается через `scripts/release/version.mjs`, а `package.json` служит fallback-источником версии.
- `"type": "module"` для Node ESM, чтобы убрать `MODULE_TYPELESS_PACKAGE_JSON` warnings при Node tests.
- Зависимости: `next`, `react`, `react-dom`, `cheerio`, `iron-session`, `server-only`.
- Dev-зависимости: TypeScript, Tailwind/Turbopack, ESLint, Playwright, типы Node/React.
- Основные скрипты: `dev`, `build`, `start`, `lint`, `typegen`, `test`, `check`, локальные dev/install/start, Docker scripts, desktop Linux/Windows packaging scripts, простые `build:all`, `build:linux`, `build:windows`, `verify:calendar-session`, `measure:sqlite-latency`.
- `overrides` фиксирует проблемные версии транзитивных зависимостей для `typescript-eslint` и `cheerio`.



### `eslint.config.mjs`
ESLint flat config:
- использует `eslint-config-next/core-web-vitals` и `eslint-config-next/typescript`;
- переопределяет default ignores через `globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"])`.

### `next-env.d.ts`
Автогенерируемый Next.js типы bridge: reference directives к Next types и импорты `import("next").Params` / `import("next").RootParams`.

### `next.config.ts`
Next.js config:
- `output: "standalone"` для минимального Docker runtime;
- `allowedDevOrigins: ["192.168.189.126"]` для локальной разработки в LAN;
- `httpAgentOptions: { keepAlive: false }` — отключает keep-alive для внутренних HTTP agent запросов;
- Tailwind CSS rule для Turbopack через `@tailwindcss/turbopack`;
- image sizes/quality `[75]`;
- `remotePatterns` разрешает Steam CDN/avatars hosts.

### `tsconfig.json`
TypeScript config:
- strict mode, `noEmit`, ESM/bundler resolution, `allowImportingTsExtensions`;
- Next.js plugin, Tailwind/Next generated types includes;
- path alias `@/* -> ./*`.

### `types/node-sqlite.d.ts`
Локальные TypeScript declarations для built-in `node:sqlite`, потому что используемые версии TypeScript/Node types могут не иметь полноценных встроенных объявлений `DatabaseSync`/`StatementSync`.

## Docker и entrypoint

### `docker/entrypoint.mjs`
Entrypoint production контейнера:
- открывает SQLite `DB_SQLITE_PATH` с WAL, busy timeout, foreign keys, cache settings;
- создаёт схемы `app_settings`, `cache_entries`, `users`, `user_settings`, `sessions`, `calendar_feeds`;
- миграционно добавляет отсутствующую колонку `user_settings.store_cc`;
- при отсутствии `SESSION_PASSWORD` читает legacy `.session-secret.local` или генерирует 32-byte random secret, сохраняет его в `app_settings.session_secret`;
- если `DB_ENCRYPTION_KEY` не задан, выводит key из session secret через `scryptSync` и salt `steam-calendar:settings:v1`;
- запускает standalone Next `server.js` дочерним процессом и перенаправляет stdout/stderr child-процесса в stdout контейнера;
- корректно обрабатывает SIGINT/SIGTERM и коды выхода 130/143.

### `docker-compose.yml`
Compose service `app`:
- build из `.` и image `steam-calendar:latest`;
- host port `${PORT:-5000}` -> container `3000`;
- прокидывает env `AUTH_BASE_URL`, `APP_DEBUG`, `COOKIE_SECURE`, `DB_SQLITE_PATH`, `SESSION_PASSWORD`, `DB_ENCRYPTION_KEY`, `STEAM_API_KEY`;
- монтирует named volume `app_data:/app/data`;
- healthcheck делает fetch `http://localhost:3000/api/health`.

## Scripts

### `scripts/check.sh`
Локальная/CI проверка подряд:
`npm test`, `npm run typegen`, `npm run lint`, `npx tsc --noEmit`, `npm run build`.

### `scripts/dev.sh`
Запускает `next dev` с env defaults `HOSTNAME=0.0.0.0` и `PORT=3000`.

### `scripts/docker-build.sh`
Выполняет `docker build --tag "$IMAGE" .`, по умолчанию image `steam-calendar:latest`.

### `scripts/docker-run.sh`
Запускает собранный Docker image:
-Defaults `IMAGE=steam-calendar:latest`, `PORT=3000`, `VOLUME=steam-calendar-data`;
- монтирует volume в `/app/data`;
- передаёт `AUTH_BASE_URL`, `DB_SQLITE_PATH`, опционально `SESSION_PASSWORD`, `DB_ENCRYPTION_KEY`, `STEAM_API_KEY`;
- если `SESSION_PASSWORD` пуст, предупреждает, что entrypoint сгенерирует/сохранит session secret в SQLite volume.

### `scripts/install.sh`
Локальная подготовка проекта:
- `npm ci`, если есть `package-lock.json`, иначе `npm install`;
- копирует `.env.example` в `.env.local` с chmod `600`, если `.env.local` нет;
- создаёт директорию `data/`.

### `docs/examples/keyless_wishlist.py`
Вспомогательный Python-скрипт для экспериментов/проверки keyless Steam wishlist и enrichment flow; детали описаны в `docs/KEYLESS_WISHLIST.md`.

### `tools/measure/measure-sqlite-latency.ts`
Скрипт бенчмарка задержек SQLite `cache_entries` / cache access; запускается через `npm run measure:sqlite-latency`.

### `docs/examples/public_wishlist_api.py`
Эталонный Python-скрипт из `docs/KEYLESS_WISHLIST.md`: получает public Steam wishlist через `IWishlistService/GetWishlistItemCount` и `GetWishlist`, затем обогащает appdetails через public Store API.

### `scripts/start.sh`
Запускает локальный production standalone:
- выполняет `npm run build`;
- обновляет копии `public/` и `.next/static` внутри `.next/standalone`;
- запускает `node .next/standalone/server.js`;
- defaults `NODE_ENV=production`, `HOSTNAME=0.0.0.0`, `PORT=3000`, `DB_SQLITE_PATH=$PWD/data/steam-calendar.sqlite`.

### `scripts/release/version.mjs`
Единый version resolver:
- `get` печатает разрешенную версию без `v` prefix;
- `sync` записывает версию в `package.json`, `package-lock.json`, desktop Cargo config и Tauri configs;
- версия разрешается из `STEAM_CALENDAR_VERSION`, `APP_VERSION`, `VERSION_INPUT`, `VERSION`, GitHub Actions tag env, exact git tag at `HEAD` и fallback `package.json`.

### `lib/app-version.ts`
Server-side helper для версии в шапке UI:
- сначала читает `STEAM_CALENDAR_VERSION`, `APP_VERSION`, `VERSION_INPUT`, `VERSION`;
- затем GitHub tag environment (`GITHUB_REF_TYPE`, `GITHUB_REF_NAME`, `GITHUB_REF`);
- затем nearest local git tag через `git describe --tags --abbrev=0`, если git repository доступен;
- fallback на `package.json` и `unknown`.

### `tools/verify/verify-calendar-session.ts`
Diagnostic/verification script для проверки upcoming/calendar candidates и Steam appdetails flow с сессией/steam id; запускается через `npm run verify:calendar-session`.

### `tools/admin/seed-wishlist-memory.ts`
Админ-инструмент для снимка памяти вишлиста (`wishlistMemory:v1:<steamId>`): `list` показывает содержимое, `seed --appid <id> [--name <name>]` добавляет appid'ы, купленные ДО внедрения памяти (у таких пользователей снимок пуст, и DLC не появится сам). Пишет ту же строку `cache_entries`, что и приложение; безопасен при работающем приложении.

### Desktop scripts

- `desktop/build.sh`: desktop build entry point for `linux`, `windows` and all supported desktop platforms; writes artifacts into `out/linux` and `out/windows`.
- `desktop/scripts/build-base.sh`: builds the shared desktop builder base image from `desktop/Dockerfile.base`.
- `desktop/scripts/build-linux.sh`: builds the Linux desktop packaging image from `desktop/Dockerfile.linux`.
- `desktop/scripts/export-linux.sh`: exports Linux `.deb`, `.rpm`, AppImage and Arch `.pkg.tar.zst` artifacts into `out/linux`; `EXPORT_KIND=all` runs the full Linux packaging flow in one task.
- `desktop/scripts/package-arch.sh`: converts the exported `.deb` into an Arch package and optionally verifies it.
- `desktop/scripts/build-windows.sh`: builds the Windows cross-build image from `desktop/Dockerfile.windows` using `cargo-xwin` and NSIS.
- `desktop/scripts/export-windows.sh`: exports the NSIS installer into `out/windows`.

## GitHub Actions

### `.github/workflows/release.yml`
Workflow "Release desktop packages and container image from main tag":
- triggers: push tag `v*`; manual GitHub tag creation also triggers this `push: tags` event; optional `workflow_dispatch` run with required `tag` input can rebuild an existing tag;
- `preflight` job проверяет семантику тега `v...` и что коммит тега достижим из ветки `main`; для `workflow_dispatch` preflight загружает input tag из `origin` перед проверкой достижимости;
- `preflight` uses tag name as release version, marks pre-release when version contains `-`, и вычисляет `image_path` вида `<repository-owner>/steam-calendar`;
- `checks` job выполняет `npm ci` и `npm run check`, передавая release version в `STEAM_CALENDAR_VERSION`;
- `docker` job собирает production container image и публикует его в GHCR через встроенный `secrets.GITHUB_TOKEN` и `github.actor`, без внешних PAT или `GHCR_TOKEN`, и передает release version в `STEAM_CALENDAR_VERSION` как Docker build arg;
- `docker-bridge` job собирает образ моста Google Calendar из `bridge/Dockerfile` (context `bridge/`), передает release version в `BRIDGE_VERSION` как Docker build arg и публикует его в `ghcr.io/<repository-owner>/steam-calendar-bridge` с той же схемой тегов; release notes и summary содержат секцию bridge-образа;
- GitHub может автоматически связать GHCR-пакет с репозиторием и показать его в Packages главной страницы репозитория;
- `docker` job использует `linux/amd64`, `linux/arm64`, GHA cache и добавляет `latest` только для non-pre-release версий;
- `desktop` job использует matrix `linux`/`windows`, вызывает `bash desktop/build.sh <platform>` и загружает artifacts из `out/linux` или `out/windows`; desktop builder images собираются локально внутри этих задач и не публикуются в registry;
- Linux desktop task собирает все Linux-пакеты одной задачей в `desktop-linux-packages`: `.deb` для Debian/Ubuntu, `.rpm` для RHEL/Fedora, universal AppImage и Arch Linux `.pkg.tar.zst` из `out/linux`;
- Windows desktop task собирает `desktop-windows-packages` для Windows NSIS setup `.exe` из `out/windows`;
- `release` job скачивает desktop artifacts, создает или обновляет GitHub release, загружает desktop-пакеты как release assets и пишет GHCR image tags в release notes;
- workflow permissions содержит `contents: write` и `packages: write`; GitHub Packages publishing выполняется через встроенный `GITHUB_TOKEN`;
- summary job пишет release URL и image path.

## Docs

### `docs/BUILD_WARNINGS_WORKLIST.md`
Рабочий лист по build/test warnings:
- baseline `npm run check`, build, lint, tests;
- причина Node warnings `[MODULE_TYPELESS_PACKAGE_JSON]` из-за отсутствия `"type": "module"`;
- применён минимальный fix в `package.json`;
- зафиксировано, что тесты и build проходят после fix;
- далее есть большая секция dependency warnings baseline.

### `docs/KEYLESS_WISHLIST.md`
Документация о keyless public Steam wishlist endpoints:
- `GetWishlistItemCount` и `GetWishlist` дают полный appid-лист без API key;
- `wishlistdata/?p=0` без cookies ненадёжен и может вернуть HTML;
- metadata enrichment через `store.steampowered.com/api/appdetails`;
- описана эталонная Python-реализация в `docs/examples/public_wishlist_api.py`.

### `desktop/README.md`
Документация desktop-сборок: Linux packaging через Docker для `.deb`, AppImage, `.rpm` и Arch package, артефакты в `out/linux`, headless runtime check, sidecar behavior, Tauri WebView behavior для `DesktopExternalLinks`/`shell:default`, Windows cross-build через Docker/cargo-xwin и NSIS installer в `out/windows`.

## API routes

### `app/api/health/route.ts`
Простой dynamic GET health route `{"ok":true}` для Docker/Compose healthcheck.

### `app/api/wishlist-total/route.ts`
Dynamic wishlist total API:
- получает Steam session через `getSteamSession()`, preferences и resolved `tz`;
- при `refresh=1` (или legacy `k=...|refresh=1`) вызывает `getWishlistTotalForSession(session, { refresh: true, force: true })`;
- иначе читает кэш (`refresh: false`) и, если получил `reason:"not_cached"`, один раз добирает итог через `refresh: true`;
- остальные `reason` (`wishlist_private`, `no_prices`, `wishlist_failed`, `error`) отдаёт как есть — клиентский polling их не возобновляет;
- возвращает JSON от `lib/wishlist-total-cache.ts` с итоговой суммой/скидками; `signed_out` → 401.

### `app/api/early-access/route.ts`
Dynamic Early Access API:
- читает query-параметры `refresh`, `wait` и legacy `k=...|refresh=1`;
- по умолчанию вызывает non-blocking `getEarlyAccessSessionSnapshot(...)` (стартует фоновый расчёт и сразу возвращает `in_progress`);
- при `wait=1` вызывает blocking `getEarlyAccessSessionResult(...)` и ждёт финальный `EarlyAccessSessionResult`;
- перед ответом убирает заблокированные игры пользователя через `applyEarlyAccessBlacklist`.

Сборка идёт через `GetItems` (`lib/early-access-getitems.ts`): список купленных игр проверяется пачками по 200, флаг `release.is_early_access` сразу даёт готовый список за несколько секунд; статусы кэшируются по appid на сутки, а session result — на 10 минут.

### `app/api/early-access/blacklist/route.ts`
Персональный блеклист Early Access-игр (GET/POST/DELETE).
- Все методы требуют Steam session, без неё отдают `401 {"ok":false,"error":"signed_out"}`.
- `GET` возвращает `{ ok, entries: [{ appid, name, headerImage, createdAt }] }`.
- `POST` принимает `{ appid, name?, headerImage? }`; пишет в `early_access_blacklist` (upsert, привязано к `steam_id`).
- `DELETE` принимает `{ appids: number[] }` и удаляет их одним запросом `IN (...)` внутри транзакции.
- `GET /api/early-access` (и `wait=1`) дополнительно фильтрует заблокированные игры через `applyEarlyAccessBlacklist`; кэш при этом не меняется, поэтому разблокировка действует сразу.

### `app/api/release-date/route.ts`
Ручные даты релиза (GET/POST/DELETE), привязаны к пользователю.
- `GET` — список записей `{ appid, releaseDate, releaseTime, name, headerImage, createdAt }` (`releaseTime` — точное время релиза, может отсутствовать).
- `POST` — `{ appid, releaseDate: "YYYY-MM-DD", releaseTime?: string | null, name?, headerImage? }`; дата валидируется через `isValidReleaseDate` (реальная календарная дата), `releaseTime` принимается только строкой или `null`. Успешные `POST`/`DELETE` инвалидируют early-access кэш (`invalidateEarlyAccessStatusCache`).
- `DELETE` — `{ appid }` снимает дату.
- Записи используются `components/CalendarFeed.tsx`, счётчиком, ICS-экспортом `/calendar/ics` и bridge-пушем: `mergeManualReleaseDates` подменяет дату игры (`dateSource: "manual"`), новых игр добавляет в календарь.

### `app/api/manual-pins/route.ts`
Ручное добавление любых приложений Steam (игры или DLC) в календарь (GET/POST/DELETE).
- Все методы требуют Steam session, без неё отдают `401 {"ok":false,"error":"signed_out"}`.
- `GET` возвращает `{ ok, entries: [{ appid, createdAt, name, headerImage?, steamType?, releaseDate }] }` — пины с суммаризацией из Steam appdetails.
- `POST` принимает `{ input }`: appid или ссылку `store.steampowered.com/app/<id>/...`; валидирует через `parseManualPinInput` (`invalid_input`), existence (`not_found`), наличие даты (`no_release_date`) и то, что релиз ещё не прошёл (`already_released`); при успехе возвращает `{ ok: true, entry }`.
- `DELETE` принимает `{ appid }` и удаляет пин.
- Карточки пинов подмешиваются в общий feed через `mergeManualPinCards` (см. `lib/manual-pins.ts`); календарный SWR-кэш при этом не инвалидируется, поэтому добавление/удаление видно при следующей загрузке.

### `app/api/history/route.ts`
GET, история библиотеки для вкладки History: купленные игры плюс `GetItems` (дата первого выхода, полный релиз, тип объекта). Результат кэшируется на 30 минут по `apiKeyHash` и `storeCc`. Без API-ключа `reason: "no_api_key"`.

### `app/api/account-stats/route.ts`
GET, статистика аккаунта для окна «Статистика»: количество объектов по типам, игры в раннем доступе, даты, часы, блеклист, ручные даты, распределение по годам. Считается по `loadLibrary` и кэшируется на 30 минут. Без входа `401`, без API-ключа `ready: false`.

## Auth routes

### `app/auth/callback/route.ts`
Steam OpenID callback route:
- GET-параметры OpenID `id_res`, собирает подписанные параметры;
- проверяет ответ Steam `check_authentication` GET-запросом;
- поддерживает configurable timeout/attempts и retry только для network retryable errors, не для timeout;
- извлекает steam id, опционально подгружает Steam profile для avatar/display name;
- сохраняет session через `saveSteamSession(...)`;
- редиректит на `/calendar` с `Cache-Control: no-store`;
- ошибки редиректит на `/auth/error?reason=...`.

### `app/auth/error/page.tsx`
Страница ошибки авторизации:
- читает `searchParams.reason`;
- показывает локализованные подписи причин `bad_mode`, `openid_timeout`, `invalid_sig`, `no_steam_id`, `unknown`;
- предлагает retry login и переход к календарю.

### `app/auth/lang/route.ts`
POST lang switcher:
- получает `lang` из form data и нормализует в `ru`/`en`;
- сохраняет `LANG_COOKIE` на год;
- если есть Steam session, сохраняет язык через `saveUserLang(...)`;
- редиректит обратно на referer или корень.

### `app/auth/login/route.ts`
Steam OpenID login redirect:
- использует `getExternalOrigin(req)` для `return_to`/`realm`;
- строит OpenID `checkid_setup` params к `https://steamcommunity.com/openid/login`;
- отвечает redirect на Steam с `Cache-Control: no-store`.

### `app/auth/logout/route.ts`
POST logout:
- вызывает `destroySteamSession()`;
- редиректит на корень с внешним origin.

## Calendar API/feed routes

### `app/calendar/ics/route.ts`
Private ICS calendar export:
- поддерживает `?token=...` calendar feed token и обычную session cookie;
- валидирует feed token через `getSteamIdFromCalendarFeedToken` и восстанавливает `IdentifiedSession` из stored user data;
- без token и без session редиректит в `/auth/login`;
- собирает игры через `loadCalendarFeedDataUncached(...)` (общий загрузчик `lib/calendar-feed-data.ts`: `collectUpcoming(...)` + ручные даты релиза) и строит ICS через `buildIcsCalendar(...)`;
- отдаёт `text/calendar` с `no-store` и `Content-Disposition: attachment; filename=steam-calendar.ics`.

## Server actions

### `app/actions/calendar-feed.ts`
Server actions для приватного calendar feed:
- `createCalendarFeedLink(formData)`: требует session, создаёт feed token и редиректит обратно на `/calendar` с `feed=created`; при успешном создании токена добавляет `openGoogle=1`, чтобы `/calendar` показал локальную панель с явной ссылкой на Google Calendar и кнопкой возврата в приложение;
- `revokeCalendarFeedLink(formData)`: требует session и удаляет feed token, затем редирект на `/calendar` с `feed=revoked`.

### `app/actions/calendar-view.ts`
Server action `setCalendarView`:
- нормализует view через `parseView`;
- нормализует правую панель через `parseCalendarSide(String(formData.get("side") ?? ""))`;
- сохраняет только view cookie `VIEW_COOKIE` на год;
- если есть session — сохраняет `calendar_view` через `saveUserCalendarView(...)`;
- side не сохраняется в cookie/user settings, а только возвращается в URL как state выбранной правой панели;
- редирект на `/calendar?view=...&side=tbd|early-access&month=...`.

### `app/actions/settings.ts`
Server action `saveSettings`:
- требует Steam session;
- читает из формы `steamApiKey`, `storeCc`, `remove`;
- либо удаляет одно из сохранённых значений (`remove=steam|store`), либо обновляет непустые значения;
- сохраняет через `updateSessionSettings(...)`;
- если есть новый Steam API key и пока нет avatar, пытается загрузить Steam profile и обновить session displayName/avatar.

## App pages

### `app/favicon.ico`
Binary favicon приложения. Файл не описывается как исходный код, потому что это статический ассет Next.js App Router, доступный автоматически как site icon.

### `app/globals.css`
Глобальный Tailwind/global stylesheet, импортируемый в `app/layout.tsx`.
- Импорт `tailwindcss` и `@theme inline` bridge для Tailwind v4-style theme vars.
- CSS variables для background/foreground, Geist font vars, UI scale (`--ui-scale: 1.25`), ширины shell-области календаря, карточек релизов, compact grid, TBD column width, layout header/footer/main heights и bottom offsets.
- Media queries уменьшают `--ui-scale` на узких экранах и меняют размеры release cards.
- Dark mode — прежде всего классовый: inline `themeScript` в `app/layout.tsx` вешает на `<html>` классы `dark`/`light`/`theme-system`/`light-experimental` из cookie `ui_theme` до гидрации; `@media (prefers-color-scheme: dark)` для `html:not(.light)` — fallback системной темы.
- Описывает layout-классы: `.app-shell`, `.calendar-grid-shell`, `.calendar-grid-min`, `.calendar-grid-rows`, `.release-date-list`, `.release-date-scroll`, `.release-scroll-indicator`, `.calendar-feed-with-tbd`, `.calendar-side-panel`, `.calendar-side-tabs`, `.calendar-side-tabs > a`, `.calendar-side-section`, `.calendar-day-cell`, `.calendar-game-card`, `.compact-grid`, `.compact-game-card`, `.release-month-cards`, `.release-game-card`, `.wishlist-modal-cards`.
- `.calendar-side-panel` оставляет aside column min-width; `.calendar-side-tabs` делает два таба боковой панели горизонтальными через `display: flex`, а `.calendar-side-tabs > a` занимает `50%` ширины с ellipsis-текстом.
- contains large `@media (min-width: 1024px)` block for `html.calendar-fit-viewport`, который включает "fit viewport" layout для `/calendar`, чтобы календарь, year-only, side panel content и scrollable release list занимали оставшуюся высоту viewport без page scroll; aside column растягивается на всю высоту, а `.calendar-side-section` и `FitBlock` внутри panel получают `height: 100%`.

### `app/layout.tsx`
Root layout App Router.
- Импортирует `globals.css`, настраивает `Geist`/`Geist_Mono` CSS variables.
- `generateMetadata()` читает session/lang и возвращает локализованные `title`/`description` через `getT(session?.steamId)`.
- `RootLayout` получает Steam session, lang и theme preference; wishlist total в layout не считается — его загружает `AppHeader`.
- Оборачивает приложение в `<html lang={lang} className={themeClass(theme)}>` с inline `themeScript` (классы темы из cookie `ui_theme` до гидрации) и `suppressHydrationWarning`.
- В body рендерит `ViewportMetrics`, `TimezoneSync`, `DesktopExternalLinks`, `SystemThemeSync`, `<Suspense fallback={<HeaderSkeleton lang={lang} theme={theme} />}><AppHeader theme={theme} /></Suspense>` и `<main class="app-shell">`; footer в layout нет.

### `app/page.tsx`
Home page `/`.
- Параллельно получает translations и Steam session.
- Логирует debug-событие `home.page.render` с `hasSession`.
- Если session существует, редиректит на `/calendar`.
- Иначе показывает локализированный login CTA на `/auth/login`.

### `app/calendar/page.tsx`
Main calendar page `/calendar`, `dynamic = "force-dynamic"`.
- Требует Steam session через `requireSteamSession()`; при отсутствии редиректит `/auth/login`.
- Парсит `searchParams.month` в `{ year, month1 }`, default — текущий UTC месяц.
- Парсит `searchParams.side` через `parseCalendarSide`; query canonical values `tbd`/`early-access`, алиасы `earlyAccess` и `ea`, default `tbd`.
- Параллельно получает lang, translations и saved calendar view из cookie/user settings.
- View выбирается как `parseView(searchParams.view) ?? cookieView`.
- Side является только URL state правой панели `/calendar`; страница не сохраняет его в cookie/user settings.
- Читает request headers и external origin для calendar feed URL.
- Получает `calendarFeet token` через `getCalendarFeedToken(session.steamId)`.
- Показывает `CalendarSubscriptionMenu`: кнопку `calendar.subscribe.menu`, которая через `CalendarSubscriptionModalTrigger` открывает `CalendarSubscriptionPopover` (не общий `ModalShell`) с серверно подготовленным содержимым подписки.
- Если feed token уже есть, subscription modal показывает subscribe link к Google Calendar import URL (`?cid=feed:...`) или fallback `.ics`, readonly feed URL, `.ics` link и revoke form; внешние Google links помечаются `data-external="true"` для desktop interceptor.
- Если feed token нет, subscription modal показывает form, вызывающий `createCalendarFeedLink`, чтобы создать token и вернуться на локальную calendar страницу с `openGoogle=1`.
- Показывает локальную Google-open панель при `openGoogle=1` и известном feed URL: кнопка возврата на `calendarBackPath` и явная external link `data-external="true"`.
- Показывает flash сообщения `?feed=created` и `?feed=revoked`.
- Показывает `CalendarViewToggle` с текущим `side`; `CalendarExportButton` для `/calendar/ics` рендерится не на странице напрямую, а внутри `SubscriptionLinks` (меню/поповер подписки).
- Оборачивает `CalendarFeed` в `<Suspense fallback={<CalendarFeedSkeleton view={view} />}>`, чтобы тяжелая сборка upcoming games не блокировала rendering shell-страницы.
- Показывает третью кнопку переключения вида `history`; при ней вместо календаря рендерится `HistoryView`.
- Счётчик игр у кнопки «По датам» считает серверный компонент `CalendarUpcomingCount` внутри `<Suspense fallback={null}>`: он берёт тот же закэшированный `collectUpcoming` плюс ручные даты и отдаёт число всех будущих релизов, включая игры с одной лишь годовой датой. Так шапка не ждёт сбор данных.

### `app/calendar/loading.tsx`
Next.js loading boundary для `/calendar`.
- Используется при route-level loading/Suspense transitions.
- Рендерит `CalendarPageSkeleton view="grid"` как placeholder верхней панели календаря и feed skeleton.

### `app/settings/page.tsx`
Settings page `/settings`.
- Требует Steam session; при отсутствии редиректит `/auth/login`.
- Читает `searchParams.saved`, показывает green flash если settings сохранены.
- Рендерит выбор языка radio-формой `action="/auth/lang"` (`ru`/`en`) — language switcher живёт здесь, а не в Header.
- Рендерит отдельную theme form `action="/theme" method="post"` с radio options `light`, `lightExperimental`, `dark`, `system` и save button.
- Рендерит отдельные независимые forms с server action `saveSettings` для Steam API key и store country code.
- Показывает status badges для Steam API key и store country code (`saved`/`notSet`).
- Steam API key input всегда пустой (`defaultValue=""`) и type password.
- Store country code input limited to 2 letters и показывает formatted value через `formatSteamStoreCc`.
- Для каждого saved значения показывает отдельный remove form с submit button `name="remove"`, `value="steam"|"store"` для удаления из сохранённых settings.
- Подвал страницы: слева кнопка «Заблокированные игры» (`EarlyAccessBlacklistButton`), справа «Статистика» (`AccountStatsButton`).

### `app/theme/route.ts`
Route handler for POST `/theme`.
- Reads `theme` from form data and normalizes it through `parseThemePreference(...)`.
- Saves explicit `light`/`dark` preference in the `ui_theme` cookie; deletes the cookie for `system`.
- Redirects back to the referer origin when safe, otherwise to the external origin root.

## Components

### `components/AppHeader.tsx`
Server-only async header wrapper, рендерится в `app/layout.tsx` внутри `Suspense`.
- Собирает session, lang, user preferences, `wishlistTotal` (через `runWithProxyContext(session.proxyUrl, ...)`, `refresh: false`), масштабы card size и background blur, resolved `tz`.
- Передаёт всё пропсами в `Header` (`lang`, `theme`, `signedIn`, `displayName`, `avatar`, `storeCc`, `initialTotal`, `tz`) и рендерит CSS-переменные `--calendar-card-scale`/`--calendar-bg-blur-scale`.

### `components/HeaderSkeleton.tsx`
Skeleton шапки для `Suspense`-fallback в layout.
- Локализованный header placeholder с `ThemeToggleButton` и версией приложения; принимает `lang`/`theme`.

### `components/TimezoneSync.tsx`
Client component в layout.
- Публикует IANA-таймзону браузера в cookie `ui_tz` (max-age 1 год) и один раз делает `router.refresh()`, чтобы server-rendered время релизов соответствовало зоне посетителя.

### `components/SystemThemeSync.tsx`
Client component в layout.
- При `theme === "system"` применяет классы системной темы к `<html>` и следит за `prefers-color-scheme` через `watchSystemTheme`, переключая тёмную/светлую тему на лету.

### `components/Header.tsx`
Server component header, рендерится из `AppHeader` (который `app/layout.tsx` рендерит внутри `Suspense`).
- Локализует title/nav/lang/auth controls через `tFor(lang)`.
- Показывает links `/calendar` и `/settings`.
- Показывает версию сборки через `getAppVersion()` из `lib/app-version.ts`, а не через constant/hardcoded значение в компоненте.
- Рендерит `WishlistPriceCounter` с `key={counterKey}`, где key собран из signedIn, storeCc, ready status, total/discount/currency/counts, чтобы сбрасывать client state при смене session/settings/total.
- Lang switcher в Header больше нет: выбор языка переехал на `/settings` (radio-форма POST `/auth/lang`).
- Показывает `ThemeToggleButton` с `label={t("theme.toggle")}` как одну кнопку-иконку переключения `light`/`dark`.
- Если signed in, показывает avatar/display name и logout form POST `/auth/logout`.
- Если not signed in, показывает login link `/auth/login`.

### `components/NextReleaseCountdown.tsx`
Client-счётчик в шапке до ближайшего релиза с точной датой (`nextReleaseCandidates` из `lib/release-time-core.ts`, тикает каждую секунду, roll-over на следующий кандидат).
- Hover-поповерт под счётчиком: шапка игры, уменьшенная в 1.5 раза (`12.5rem × 5.833rem`, `sizes="200px"`; текст-only, если картинки нет), название и нижняя строка «дата выхода + время выхода» (`justify-content: space-between`: дата слева, время справа на её уровне).
- Время — момент `targetTs` в таймзоне пользователя тем же `formatReleaseTimeAt`, что и `ReleaseTimeBadge` календаря («at HH:MM» / «в HHч MMм»), жёлтым (`text-yellow-500 dark:text-yellow-400`, как в карточках календаря); если точный момент неизвестен (`approximate`: ручные даты, ранний доступ — цель 18:00 локально), перед временем стоит `~` (как и перед текстом самого счётчика).

### `components/ThemeToggleButton.tsx`
Client component single theme icon button used in `Header`.
- Renders one `<form action="/theme">` with a hidden `theme` input.
- The button submits explicit `light` or `dark`; for saved `system` preference the client reads `document.documentElement.classList.contains("dark")` and stores the opposite explicit theme in the hidden input on submit.
- Uses Tailwind dark variants on sun/moon SVG icons so one button shows the correct icon for the current dark/light state.

### `components/DesktopExternalLinks.tsx`
Client component with no rendered output, mounted in `app/layout.tsx`.
- Active only inside Tauri when `window.__TAURI__?.shell?.open` exists.
- Intercepts clicks on anchors marked `data-external="true"` and opens those `http(s)` URLs through `window.__TAURI__.shell.open`.
- Does not intercept local sidecar links or ordinary browser behavior outside Tauri.

### `components/CalendarExportButton.tsx`
Client export link used for `/calendar/ics`.
- Outside Tauri it behaves as a normal `<a download>` link.
- Inside Tauri it fetches the local `/calendar/ics` response, checks `text/calendar`/`BEGIN:VCALENDAR`, then invokes `save_calendar_export` so WebView download behavior does not depend on HTML `download` support.

### `components/CalendarSubscriptionMenu.tsx`
Server component for calendar feed subscription controls.
- Локализует subscription labels через `getT(steamId)`.
- Готовит существующее subscription content: Google import link при наличии `googleUrl`, readonly feed URL при наличии token, `.ics` link, `CalendarExportButton`, revoke form или create feed form при отсутствии token.
- Оборачивает content в `CalendarSubscriptionModalTrigger`, поэтому клик по кнопке открывает то же модальное окно, что и wishlist counter, но с подписным контентом.

### `components/WishlistPriceCounter.tsx`
Client component header wishlist total counter.
- Показывает label и formatted total из `initialTotal` или fetch `/api/wishlist-total?k=...`.
- `requestKey` включает pathname и `refreshKey` (`storeCc`), чтобы обновлять counter при смене country settings.
- Merge логика сохраняет уже известное ready total, если incoming response не ready.
- Если есть items/discounts, counter рендерится как button (`aria-haspopup="dialog"`) и открывает `WishlistDiscountsModal`; инлайн-спиннер при этом не показывается — индикация refresh живёт в заголовке модалки.
- Если items нет (нечего покупать), counter всё равно button: клик запускает только force-refresh без модалки; инлайн-спиннер слева от подписи (`{labels.label}:`) показывается при любом refresh (`(pending || refreshing) && items.length === 0` — `status.isWorking` тут не годится: у готового нуля `ready:true` и `isWorking=false`).

### `components/ModalShell.tsx`
Client shared modal shell used by the wishlist counter modal, account stats and early-access blacklist modals (subscription uses its own `CalendarSubscriptionPopover`).
- Рендерится через React portal в `document.body`.
- Имеет accessible dialog behavior: focus trap via `FOCUSABLE_SELECTOR`, Escape close, close on backdrop click, restore previous focus.
- Использует визуальную панель `wishlist-modal-panel fixed left-1/2 top-1/2 ...`, чтобы модалки выглядели одинаково.
- Принимает `title`, `subtitle`, `closeLabel`, `contentClassName` и `children`, поэтому разные страницы могут показывать свой контент внутри одинакового окна.

### `components/WishlistDiscountsModal.tsx`
Client modal wishlist games/discounts.
- Рендерит общий `ModalShell` с `titleId="wishlist-games-title"`.
- Показывает total savings через `discount.savings` translation.
- Преобразует `WishlistItemEntry` items из wishlist total API во временный `UpcomingGame` shape и рендерит каждый item как `GameCard variant="row"` с `disableNestedModal`, чтобы внутренний card modal не открывался поверх wishlist modal.

### `components/CalendarSubscriptionModalTrigger.tsx`
Client modal trigger for calendar subscription content.
- Рендерит button `label={t("calendar.subscribe.menu")}` с `aria-haspopup="dialog"` и `aria-expanded`.
- При клике открывает `CalendarSubscriptionPopover` и показывает серверно подготовленное subscription content passed as `children`; статус моста показывается через `CalendarBridgeStatusPopover`.
- Это отдельный popover-компонент, а не общий `ModalShell`: свой визуальный стиль и свой layout внутри контента.

### `components/CalendarSubscriptionPopover.tsx`
Client popover с содержимым подписки календаря.
- Открывается по клику через `CalendarSubscriptionModalTrigger` вместо общего `ModalShell`; показывает переданный серверный subscription content.

### `components/CalendarSidePanel.tsx`
Client component правой aside-панели `/calendar`.
- Получает `lang`, `view`, `side`, `year`, `month1`, `tbdGames`.
- Рендерит `<nav className="calendar-side-tabs">` с `aria-label={t("calendar.sidePanel.label")}` вместо generic group.
- Делает горизонтальные ссылки-табы: `hrefFor("tbd")` и `hrefFor("earlyAccess")` формируют `/calendar?month=...&view=...&side=tbd|early-access`, поэтому month и calendar view сохраняются при выборе правой панели.
- Подсвечивает active tab через `aria-current="page"` и синий active style; inactive tab использует обычный border style.
- Early Access загружается фоном через poll `/api/early-access`: пока `ready=false`/`in_progress`, в tab count показывается spinner вместо числа; найденные games сразу мапятся через `earlyAccessGameToUpcoming` и появляются в `EarlyAccessSection`.
- Рендерит `EarlyAccessSection`, если `side === "earlyAccess"`, иначе `TBDSection`.

### `components/HistoryView.tsx`
Client-компонент вкладки History (`view=history`).
- Слева колонка годов (от новых к старым) с числом игр в каждом плюс отдельная кнопка «Без даты»; годы делят высоту поровну и не скроллятся, при наведении/фокусе увеличиваются.
- Сверху кнопка поиска, превращающаяся в поле ввода; поиск идёт по названию по всей библиотеке.
- Справа прокручиваемая область: выбранный год разложен по месяцам, внутри — сетки компактных карточек с днём выхода в углу. Скроллбар скрыт, прокрутка колесом.
- Клик по игре открывает обычную модалку `GameCard` (переход на год по клику отключён).
- Данные берутся из `/api/history`; группировка по годам и месяцам считается на клиенте через `lib/history-core.ts`.

### `components/AccountStatsButton.tsx`
Клиентская кнопка «Статистика» в подвале `/settings`.
- Открывает `ModalShell` со списком метрик из `/api/account-stats` и гистограммой выходов по годам.
- Использует те же стили, что и кнопка блеклиста (`settings-blacklist-btn`), но стоит справа.

### `components/EarlyAccessBlacklistButton.tsx`
Клиентская кнопка «Заблокированные игры» в подвале `/settings`.
- Открывает `ModalShell` со списком блеклиста: картинка, название, чекбоксы, «Выбрать все».
- Разблокировка уходит `DELETE /api/early-access/blacklist` и при успехе сразу закрывает окно.

### `components/ManualPinsButton.tsx`
Клиентская кнопка «Добавить вручную» в подвале `/settings` (справа от кнопки блеклиста).
- Открывает `ModalShell` с полем ввода (appid или ссылка Steam), списком пинов (картинка, название, бейдж DLC, дата) и кнопкой удаления.
- Список грузит `GET /api/manual-pins`; добавление отправляет `POST` и оптимистично дописывает вернувшуюся `entry` без перезагрузки; удаление — `DELETE` с фильтрацией списка.
- Ошибки добавления мапятся по кодам `invalid_input | not_found | no_release_date | already_released | failed` на ключи `settings.manualPins.error.*`.

### `components/DayDropZone.tsx`
Клиентская зона сброса для дня календаря.
- Принимает `iso` даты и `lang`, оборачивает ячейку сетки.
- При перетаскивании карточки из Early Access подсвечивается и по `drop` сохраняет дату через `postDroppedReleaseDate` из `components/day-drop-save.ts`; `router.refresh()` только при успехе.
- При неудаче (нет ответа/ошибка) показывает inline-баннер ошибки (`role="alert"`, ключ `calendar.dropFailed`) на ~4 секунды.
- Экспортирует `DRAG_MIME` и `readDragGame`; MIME-тип данных — `application/x-steam-calendar-game`.

### `components/day-drop-save.ts`
- Тип `DragGamePayload` (`{ appid, name, headerImage?, releaseDate? }`) — payload перетаскиваемой карточки.
- `postDroppedReleaseDate(game, iso)` — `POST /api/release-date` и `boolean`-результат; сетевые ошибки ловятся внутри, без unhandled rejection.

### `components/drag-drop-state.ts`
Мини-модуль, различающий «карточку уронили в зону» и «утащили за пределы календаря».
- `markDropHandled()` вызывается зоной сброса, `consumeDropHandled()` — по `dragend` карточки.
- Позволяет отличить удаление даты (бросили вне сетки) от переноса на другой день.

### `components/CalendarFeed.tsx`
Server component with `import "server-only"`, core renderer для `/calendar` feed content.
- Принимает `session`, `lang`, `view`, `side`, `year`, `month1`, `bgExperimental` и `tz`.
- Данные загружает `loadCalendarFeedData(session, tz)` (`lib/calendar-feed-data.ts`): внутри `collectUpcoming`, `reconcileManualReleaseDates` (сверяет ручные даты со Steam и подменяет настоящей датой, если игра уже вышла), `mergeManualReleaseDates` и `mergeManualPinCards` (карточки ручных пинов); Early Access не ждёт.
- Результат переводит в локальную таймзону через `shiftReleaseDatesToLocal(games, tz)`.
- При `view === "history"` страница рендерит `HistoryView` вместо `CalendarFeed`; правый aside при этом не показывается.
- Логирует `view`, `side`, `year`, `month1`, count games/warnings/wishlistPrivate.
- Делит games на:
  - TBD: без exact `releaseDate` и без `releaseYear`;
  - year-only groups через `buildYearGroups(buildByYearMap(...))`;
  - date groups через `buildDateGroups(buildByDateMap(...))`.
- Для grid view отдельно находит games только выбранного года и рендерит `YearOnlySection`.
- Для list view собирает combined month/year groups через `buildCombinedReleaseGroups(...)` и labelит months/year blocks через `monthName`/`calendar.knownYear.title`.
- Показывает warning panel для `result.warnings` и private wishlist status, включая template `wishlistPartial` с shown/total counts.
- Для grid рендерит `CalendarGrid` с month grid, weekday names, navigation nodes `MonthSideNav` prev/next и `MonthTodayLink`.
- Для list рендерит `ScrollableReleaseList` внутри `ReleaseDateList`.
- В query для month navigation добавляет `side: calendarSideQueryValue(side)`, чтобы навигация месяца не теряла выбранную правую панель.
- Рендерит aside column `calendar-feed-with-tbd` через `CalendarSidePanel` с `tbdGames`; Early Access games подгружает сам client side panel.

### `components/CalendarFeedSkeleton.tsx`
Suspense fallback skeleton для `CalendarFeed`.
- Использует локальный `SkeletonBlock` с pulse placeholder.
- Для `view="grid"` показывает mock month nav и grid из weekday header plus 42 skeleton day cells.
- Для `view="list"` показывает 3 mock month sections по 2 date rows по 2 card blocks.
- Всегда показывает aside placeholder через `compact-grid tbd-grid`, потому что skeleton не знает финальный `side`; это generic loading-заполнение правой aside-панели.
- Реальный aside после загрузки `CalendarFeed` использует `CalendarSidePanel` с tabs и выбранным разделом `TBDSection`/`EarlyAccessSection`.
- `aria-hidden="true"`, потому что это декоративный loading state.

### `components/CalendarPageSkeleton.tsx`
Suspense fallback skeleton для всей calendar page.
- Показывает mock title/feed controls через `SkeletonBlock`.
- Под ним рендерит `CalendarFeedSkeleton view={view}`.
- Используется `app/calendar/loading.tsx` и частично как визуальная модель page loading state.

### `components/CalendarViewToggle.tsx`
Server component toggle grid/list/history.
- Рендерит form с server action `setCalendarView`.
- Принимает `lang`, `view`, `side`, `year`, `month1` и `countSlot` (ReactNode).
- Передаёт hidden `month`, hidden `side` как `calendarSideQueryValue(side)` и три submit button `name="view"` со значениями `grid`, `list`, `history`, поэтому переключение вида сохраняет текущую правую панель.
- `countSlot` — место для счётчика будущих релизов у кнопки «По датам»; страница передаёт туда стриминговый `CalendarUpcomingCount` в `Suspense`.
- Active/inactive styling через локальные class strings.

### `components/MonthNav.tsx`
Server components month navigation для grid calendar.
- `MonthSideNav` рендерит prev/next link через `shiftMonth(year, month1, -1|1)` и `buildQuery({ ...query, month, view: "grid" })`.
- `MonthTodayLink` показывает link на текущий UTC month, если current displayed month не today; иначе `null`.

### `components/CalendarGrid.tsx`
Server component month grid renderer.
- Превращает плоский `CalendarDay[]` в weeks rows по 7.
- Использует `computeCalendarColumnWeights`, `computeCalendarCellLayouts`, `computeCalendarRowWeights` из `lib/calendar-layout.ts` для вычисления column/row grid weights и layout counts.
- Рендерит CSS grid:
  - weekday header row;
  - week rows с `calendar-week-row-cards`/`calendar-week-row-empty`;
  - day cells с today ring и opacity для out-of-month days.
- Внутри day cell рендерит `visibleGames` как `GameCard` и hidden games через `<details class="calendar-day-hidden">` как compact cards.
- Props: `lang`, `grid`, `byDate`, `tz`, `monthLabel`, `weekdays`, `nav`; navigation labels передаются externally через `monthLabel`/nav nodes, `year`/`month1` компоненту не передаются.

### `components/ReleaseDateList.tsx`
Server component list renderer для combined month/year groups.
- Тип `ReleaseMonthGroup` содержит `key`, `label`, `dates`, optional `yearOnlyGames`.
- Если groups пустые, показывает localized empty box `calendar.empty`.
- Иначе рендерит section per group с `release-month-cards`.
- Внутри flattens `dates[].games` plus `yearOnlyGames` into row cards and renders `GameCard variant="row"`.

### `components/ScrollableReleaseList.tsx`
Client component wrapper for scrollable release list.
- Tracks whether scrollable content can still scroll down.
- Updates on scroll, ResizeObserver, MutationObserver and timeout retries `100`, `400`, `900` ms.
- Shows floating `release-scroll-indicator` down arrow only if there is hidden content below current scroll position.

### `components/TBDSection.tsx`
Server component for games without known release date/year.
- Empty state uses localized `calendar.tbd.empty`.
- `singleColumn = games.length <= 8`; calculates `rows = singleColumn ? games.length : Math.ceil(games.length / 2)` for the compact grid.
- Wraps content in `calendar-side-section` and `FitBlock`, using `compact-grid tbd-grid fit h-full` for side-panel fitted height.
- Renders compact `GameCard` variant with key `tbd-${g.appid}`.

### `components/EarlyAccessSection.tsx`
Shared section for owned Steam Early Access games in the calendar side panel.
- Accepts optional `loading`; while loading with no games yet, renders an empty busy shell instead of the empty-state message.
- Empty state (when not loading) uses localized `calendar.earlyAccess.empty`.
- Mirrors `TBDSection` layout: 2-column compact grid, `FitBlock`, `compact-grid tbd-grid fit h-full` and `GameCard variant="compact"`.
- Renders cards with key `early-access-${g.appid}`; games can appear progressively while `loading` remains true.
- Передаёт в карточки `onBlacklist` и `onSetReleaseDate`; блеклист убирает игру из списка и из счётчика вкладки, установка даты отправляет игру в календарь с пометкой «из раннего доступа».
- Счётчика «проверено / осталось» больше нет: GetItems проверяет всю библиотеку за секунды, и число не было информативным.

### `components/YearOnlySection.tsx`
Server component for selected-year known-year-only games in grid view.
- Empty if no games.
- Calculates `rows = Math.ceil(games.length / 5)` for 5-column compact grid.
- Sets inline CSS variable `--calendar-year-block-min` based on rows and card/title min heights.
- Wraps cards in `FitBlock` with `maxHeightVar="--compact-card-height"`.
- Renders compact `GameCard` variant inside `compact-grid year-grid fit capped`.

### `components/FitBlock.tsx`
Client component that dynamically measures/sets block height to fit viewport.
- Used by TBD and year-only sections.
- `resolveCssPx()` measures CSS variables like `--fit-bottom-offset` or `--compact-card-height` by creating a hidden probe element.
- Only active when `window.innerWidth >= 1024` and `rows > 0`.
- Re-measures on mount, timeout, `ResizeObserver` over body/html/main and window resize.
- If `maxHeightVar` is set, caps height to `maxHeight * rows` and iteratively adjusts up to 4 times based on element top position and viewport bottom offset.
- Renders `div data-fit-block="true"` with measured inline `height` when available.

### `components/ViewportMetrics.tsx`
Client component with no rendered output.
- Measures header height, footer height, main bottom padding and sets CSS variables on `document.documentElement`:
  - `--layout-header-height`
  - `--layout-footer-height`
  - `--main-bottom-padding`
  - `--fit-bottom-offset`
- Toggles class `calendar-fit-viewport` on `<html>` if DOM contains `.calendar-feed-with-tbd`.
- Re-measures on load timeouts, resize, body/main resize, body mutation.
- Needed for calendar "fit viewport" CSS layout.

### `components/GameCard.tsx`
Client component game card/modal renderer.
- Props для интерактивных сценариев: `onBlacklist` (красная кнопка «Блеклист» в модалке, используется в списке Early Access), `onSetReleaseDate` (карточка становится перетаскиваемой, в модалке появляется выбор даты), `removableFromCalendar` (карточка календаря с ручной датой).
- Перетаскивание: `dragStart` сбрасывает drop-маркер и кладёт в `dataTransfer` JSON `{ appid, name, headerImage, releaseDate }` под `DRAG_MIME`; `dragEnd` (через `setTimeout 0`) снимает дату через `DELETE /api/release-date`, только если перетаскивание не отменено, зона сброса не приняла карточку (`!consumeDropHandled`), карточка `removableFromCalendar` и `dateSource === "manual"`.
- Карточки с `removableFromCalendar` и `dateSource: "manual"` получают красную круглую кнопку «×» в правом нижнем углу (`calendar-card-remove`): на сенсорных экранах перетаскивания нет, кнопка дублирует удаление.
- Счётчик дней до выхода: prop `showReleaseCountdown` (включается только `ReleaseDateList` на странице календаря) добавляет в `row`-карточку строку «N дней до выхода» / «Релиз сегодня» между датой релиза и ценой; карточки месяца в `.release-month-cards` поэтому стали auto-height с min-height. `GameModal` для любой игры с будущей датой показывает янтарный бейдж обратного отсчёта (`releaseCountdownText` из `lib/release-countdown-core.ts`); «сегодня» берётся через `useSyncExternalStore`, чтобы SSR и клиент не расходились.
- Variants:
  - `grid`: default calendar cell card with media area, title, price, badges;
  - `row`: release list card with left header image and info block;
  - `compact`: compact TBD/year-only card.
- `PriceText` displays discounted original price, final price and discount percent, hides price for `library` source games.
- Badges:
  - `library` source shows library badge;
  - `wishlist` source shows wishlist badge;
- Clicking card opens local `GameModal` (portal в `document.body` делает `ModalOverlay`, а не `GameCard`), except when modifier key is used or `disableNestedModal` is true.
- `GameModal` shows appid, localized date, source/date source link, wishlist/library badges, type, free badge, price with region, full game link, genres, developer, publisher, playtime and Steam open link.
- Modal closes on Escape, backdrop click, close button, and restores body overflow while open.

## Lib modules

### `lib/account-stats-core.ts`
- Чистый расчёт статистики аккаунта без `server-only`.
- `computeAccountStats({ owned, items, blacklisted, manualDates })` возвращает `AccountStats`: всего объектов, игры/DLC/демо/программы/прочее по типу GetItems (`0` игра, `4` DLC, `12` демо и плейтесты, `6` программы), игры в раннем доступе, число с датой выхода, самая ранняя и поздняя дата, суммарные часы, игры с наигранным временем и без, блеклист, ручные даты, распределение по годам.
- Снятые с продажи объекты (`itemType` неизвестен) считаются играми.

### `lib/account-stats.ts`
- Серверная обёртка статистики: `getAccountStats(session)` использует общий `loadLibrary`, читает блеклист и ручные даты, кэширует результат на 30 минут по `steamId`, `apiKeyHash` и `storeCc`.

### `lib/aggregate-cache.ts`
- Кэш агрегированных upcoming-релизов для конкретного steamId, API-ключей и даты.
- Экспортирует `UPCOMING_CACHE_PREFIX = "upcoming:v8:"`, `UPCOMING_CACHE_TTL_MS = 300_000`, `UPCOMING_STALE_HARD_TTL_MS`, `upcomingCacheTtlMs()`, `shortHash()`, `upcomingStoreCcHash()`, `upcomingCacheKeyFromHashes()`, `upcomingCacheKey()`, `readUpcomingCache()`, `wrapUpcomingCacheEntry()`/`unwrapUpcomingCacheEntry()`, `loadUpcomingWithCache<T>()`.
- TTL переопределяется через `UPCOMING_CACHE_TTL_SECONDS` или `UPCOMING_CACHE_TTL_MS`; ключ зависит от normalized `storeCc` и может дедуплицировать параллельные загрузки через `pending`.

### `lib/auth-store.ts`
- Серверное SQLite-хранилище профилей, настроек пользователя, сессий и calendar feed токенов.
- Шифрует API-ключи и профильные данные через AES-256-GCM; ключ берётся из `DB_ENCRYPTION_KEY`, session secret или legacy файла.
- Сохраняет настройки `steam_api_key`, `store_cc`, `calendarView`, `ui_lang`, calendar feed tokens; инвалидирует кэши upcoming/owned/profile/wishlist при изменении настроек.

### `lib/cache-store.ts`
- SQLite KV-кэш `cache_entries` с JSON-значениями и TTL.
- Экспортирует `cacheGet<T>`, `cacheSet`, `cacheGetMany(keys)`, `cacheSetMany(entries)`, `deleteCacheByExactOrPrefix`, `listCacheEntriesByExactOrPrefix`.
- `cacheGetMany`/`cacheSetMany` — пакетные варианты: чтение идёт запросами по 400 ключей, запись одной транзакцией. Используются при массовой проверке библиотеки через GetItems.
- Периодически удаляет протухшие записи; повреждённый JSON удаляется; невалидный TTL или не-сериализуемое значение молча не записывается.

### `lib/cached-dedupe.ts`
- Общий паттерн «кэш + дедупликация параллельных factory-вызовов».
- Экспортирует типы `CacheGet`, `CacheSet`, `LoadWithCacheAndDedupeOptions<T>` и функцию `loadWithCacheAndDedupe<T>`.
- Чистый модуль без `server-only`; используется как контракт для `aggregate-cache.ts` и steam cache helpers.

### `lib/calendar.ts`
- Построение месячной сетки календаря и группировка игр по точным датам/годам.
- Экспортирует `CalendarDay`, `buildMonthGrid`, `buildByDateMap`, `buildDateGroups`, `buildByYearMap`, `buildYearGroups`, `buildCombinedReleaseGroups`, `todayISO`, `shiftMonth`.
- Вся логика в UTC; неделя начинается с понедельника; сетка дополнена соседними месяцами до полных недель.

### `lib/calendar-layout.ts`
- Вычисление весов колонок/строк и видимости карточек в сетке календаря.
- Экспортирует `GRID_DAY_VISIBLE_CAP = 4`, `GRID_WEEK_ROW_WEIGHT_CAP = 2`, `CalendarCellLayout`, `computeCalendarColumnWeights`, `computeCalendarCellLayouts`, `computeCalendarRowWeights`.
- Ожидает выравнивание grid по 7 ячеек; колонка получает вес по максимуму видимых карточек в столбце.

### `lib/calendar-feed-link.ts`
- Генерация ссылок для ICS-подписки и Google Calendar import.
- Экспортирует `calendarFeedPath(token)`, `calendarFeedUrl(origin, token)`, `googleCalendarImportUrl(feedUrl)`.
- Токен и feed URL кодируются через `encodeURIComponent`; вызывающий код должен передать корректный `origin` без завершающего `/`.

### `lib/debug.ts`
- Защищённое debug-логирование в stdout с маскировкой секретов.
- Экспортирует `sanitizeDebugText`, `sanitizeDebugError`, `logDebug`.
- Активен только при `APP_DEBUG`; маскирует query-параметры и поля с ключами `key`, `api_key`, `steam_api_key`, `rawg_api_key`, `session_password`, `db_encryption_key`, cookies, authorization и подобные секреты.

### `lib/dicts.ts`
- Статические ru/en словари переводов из JSON.
- Экспортирует `DICTS: Record<Lang, Record<string,string>>` и `DEFAULT_DICT`.
- `DEFAULT_DICT` указывает на английский словарь, поэтому отсутствующий ru-ключ даёт английский текст.

### `lib/display-mode.ts`
- Определение режима отображения календаря: `grid`, `list` или `history` (вкладка истории библиотеки).
- Определение выбранной правой aside-панели: `tbd` или `earlyAccess`.
- Экспортирует `CalendarView`, `CalendarSide`, `VIEW_COOKIE = "calendar_view"`, `parseView(raw)`, `parseCalendarSide(raw)`, `calendarSideQueryValue(side)`, `getCalendarView(steamId?)`.
- Приоритет view: cookie `calendar_view` → сохранённая настройка пользователя → fallback `grid`.
- `history` хранится так же, как остальные виды: в cookie и в `user_settings.calendar_view`; значение колонки расширено, ограничения CHECK в схеме нет.
- Side не хранится в cookie/user settings: `parseCalendarSide` читает query-параметр, принимает `tbd`, `early-access`, `earlyAccess`, `ea` и fallback `tbd`.
- `calendarSideQueryValue(side)` возвращает canonical URL value `tbd` или `early-access` для query, hidden form fields и side panel links.

### `lib/early-access-core.ts`
- Чистые константы, SQL и helpers без `server-only`.
- Экспортирует env helpers `earlyAccessStoreCc` (default `us`, env `EARLY_ACCESS_STORE_CC`) и `earlyAccessTimeoutMs` (default 15s, cap 60s, env `EARLY_ACCESS_TIMEOUT_MS`), кэш-префикс `EARLY_ACCESS_OWNED_CACHE_PREFIX = "earlyaccess:owned:details:v4:"` и negative TTL `EARLY_ACCESS_NEGATIVE_TTL_MS`.
- Типы: `EarlyAccessGame`, `EarlyAccessSessionResult`, `EarlyAccessBlacklistEntry`.
- `EarlyAccessGame` хранит минимум `appid`, `name`, `steamUrl`, `playtimeForever`, а также опциональные enriched-поля `headerImage`, `steamType`, `isFree`, `releaseDate`, `releaseYear` и `price`.
- `EarlyAccessSessionResult` содержит `games`, `indexedCount`, `checkedAt`, `partial`, `warnings` и `reason` (`signed_out`/`no_api_key`/`steam_api`/`in_progress`/`error`); поля прогресса проверки нет.
- Функции: `normalizeEarlyAccessGame`, `earlyAccessGameToUpcoming`, `applyEarlyAccessBlacklist`, `earlyAccessBlacklistDeleteManySql`.
- Здесь же объявлена таблица блеклиста (`early_access_blacklist`, PK `steam_id, appid`) с upsert/list/delete-one SQL.

### `lib/early-access.ts`
- Server-side слой сборки Early Access через Steam `GetItems` поверх owned Steam games.
- Экспортирует `EarlyAccessFetchOptions { refresh }`, `getEarlyAccessSessionSnapshot`, `getEarlyAccessSessionResult`.
- `buildEarlyAccessGetItemsResult` берёт owned games (`getOwnedGames`), проверяет их через `getEarlyAccessStatusBatch`, оставляет игры с подтверждённым `earlyAccess: true` и обогащает их через `applyGetItemsToGame`; при `steam_api`-ошибке owned games возвращает `reason: "steam_api"`.
- `startEarlyAccessSessionBuild` дедупирует фоновые сборки через `pendingSessionResults`, кэширует успех по session key на 10 минут, а при ошибке пишет negative-результат `reason: "error"` с warning `early_access_session_failed` на `EARLY_ACCESS_NEGATIVE_TTL_MS`.
- `getEarlyAccessSessionSnapshot` стартует фоновый build и сразу возвращает cached/`in_progress` snapshot; `getEarlyAccessSessionResult` ждёт финальный результат.
- Оба требуют signed-in session и Steam API key; иначе возвращают `signed_out`/`no_api_key`.
- Session result кэшируется по `earlyaccess:owned:details:v4:getitems2:<steamId>:<apiKeyHash>:<storeCc>` (сегмент `getitems2` исторически отделяет результат GetItems-пути); games сортируются по убыванию playtime, затем по имени.

### `lib/early-access-blacklist.ts`
- Персональный блеклист Early Access-игр в SQLite (`early_access_blacklist`, PK `steam_id, appid`, `ON DELETE CASCADE`).
- Экспортирует `listEarlyAccessBlacklist`, `loadEarlyAccessBlacklistSet`, `addEarlyAccessBlacklist`, `removeEarlyAccessBlacklist`.
- Массовая разблокировка удаляет пачками `DELETE ... WHERE appid IN (...)` (по 400) внутри `withTransaction` и возвращает число удалённых строк.
- Фильтрация списка не трогает кэш: `applyEarlyAccessBlacklist` применяется в API-ответе, поэтому разблокировка видна сразу.

### `lib/early-access-getitems-core.ts`
- Чистый слой Steam `IStoreBrowseService/GetItems` без `server-only`: построение запроса, разбор ответа, нарезка батчей.
- Экспортирует `STEAM_GET_ITEMS_URL`, `STEAM_GET_ITEMS_BATCH_MAX = 200`, `STEAM_GET_ITEMS_NOT_IN_STORE = 15`, `chunkAppids`, `buildGetItemsUrl`, `parseGetItemsEarlyAccess`, `applyGetItemsToGame`.
- Батч ограничен 200 appid: 500 Steam отвергает с `400`, а 250 семизначных appid уже упираются в длину URL (`414 URI Too Long`), потому что `input_json` передаётся в query string.
- `parseGetItemsEarlyAccess` отдаёт `earlyAccess`, `name`, `headerImage`, `itemType`, `releaseTs` (первый выход, включая старт раннего доступа) и `fullReleaseTs` (выход из раннего доступа).
- Снятые с продажи и скрытые в регионе игры приходят с `success: 15` и `appid: 0`; они считаются «проверенными, не Early Access», а appid восстанавливается по позиции в ответе.

### `lib/early-access-getitems.ts`
- Серверная загрузка статусов через GetItems: `getEarlyAccessStatusBatch(appids, storeCc)`.
- Кэш по appid: сутки для уверенного ответа, 10 минут для неизвестного (`earlyAccess: null`); чтение и запись пакетные (`cacheGetMany`/`cacheSetMany`).
- Бросает исключение только если не удалось получить ничего вообще — session build превращает это в negative-результат `reason: "error"`.

### `lib/i18n-core.ts`
- Doменно-независимая переводческая и форматтирующая логика ru/en.
- Экспортирует `DEFAULT_LANG = "ru"`, `LANG_COOKIE = "ui_lang"`, `tFor`, `monthName`, `weekdayNames`, `formatPlaytime`, `formatDate`, `formatDateWithYear`, `formatTemplate`, а также переэкспортирует `formatMoney`.
- Используется на сервере и в тестах; клиентский код должен брать этот core-слой, а не `i18n.ts`.

### `lib/i18n.ts`
- Серверная обёртка определения языка UI поверх `i18n-core.ts`.
- Переэкспортирует core-функции и добавляет `getLang(steamId?)`, `getT(steamId?)`.
- Приоритет языка: cookie `ui_lang` → сохранённые пользовательские предпочтения → `DEFAULT_LANG = "ru"`.

### `lib/ical.ts`
- Генерация RFC 5545 ICS-календаря для предстоящих релизов.
- Экспортирует только `buildIcsCalendar(games, generatedAt = new Date())`.
- Включает только игры с точной ISO-датой; события делаются на весь день через `DTSTART;VALUE=DATE`, строки ICS экранируются и фолдятся.
- В описании события указывает источник даты: Steam, Steam (year only), Manual (ручная дата из раннего доступа) или Unknown.
- Каждое событие содержит `VALARM` (`ACTION:DISPLAY`, `TRIGGER:PT10H`): уведомление в 10:00 дня выхода (10 часов после полуночного старта all-day события) для клиентов, которые читают VALARM — Apple Calendar, Thunderbird.
- Запомнить для UI (не реализовано): Google Calendar игнорирует VALARM в подписках по URL, обходные пути (Calendar API, email-приглашения, события-напоминания) не используются. Пользователю нужно отдать инструкцию: Google Calendar → список «Другие календари» → у календаря «Steam Calendar» нажать ⋮ → «Настройки» → раздел «Уведомления о мероприятиях» → «Добавить уведомление». Точное время 10:00 в Google не гарантируется: уведомления срабатывают по правилам самого календаря (all-day событие начинается в полночь).

### `lib/key-hash.ts`
- Короткие хэши для cache keys и логов.
- Экспортирует `shortHash(value?)`, `keyHash(key, cached?)`.
- `shortHash` дублируется в `aggregate-cache.ts`; `keyHash` позволяет повторно использовать уже посчитанный хэш.

### `lib/money.ts`
- Форматирование денег из целых центов: `formatMoney(totalCents, currency)`.
- Числа группируются пробелами по три разряда; перед знаком валюты всегда пробел: `38 900 ₸`, ноль — `0 ₸`; отрицательные — `-5 €`.
- Неизвестный код валюты → пробел + код (`1 299 XYZ`); без валюты (`null`/`undefined`) — голое число без знака.

### `lib/history-core.ts`
- Чистая логика вкладки History: `buildHistoryGames`, `summarizeHistoryYears`, `groupHistoryYearByMonth`, `matchesHistorySearch`, `isoDateFromUnix`.
- `buildHistoryGames` оставляет только тип `0` (игры), подставляет имя и картинку из GetItems, отдаёт `releaseDate` и `fullReleaseDate`. Остальные типы (DLC, демо, инструменты, мультиплеерные клиенты) отбрасываются; снятые с продажи проходят, если у них есть тип или дата.
- Год считается по первому выходу (включая старт раннего доступа), месяц — из `YYYY-MM-DD` в UTC.

### `lib/history.ts`
- Серверная сборка истории: `getHistory(session)` использует общий `loadLibrary`, результат кэшируется на 30 минут по `apiKeyHash` и `storeCc`.

### `lib/library.ts`
- Общий загрузчик библиотеки: `loadLibrary(session)` возвращает `{ owned, items, storeCc, apiKeyHash }`.
- Объединяет `getOwnedGames` (кэш 10 минут) и `getEarlyAccessStatusBatch` (кэш сутки); используется Early Access, историей и статистикой, чтобы не дублировать один и тот же цикл в трёх местах.

### `lib/manual-release-dates-core.ts`
- Чистый слой ручных дат релиза: SQL для таблицы `manual_release_dates`, тип `ManualReleaseDateEntry`, `isValidReleaseDate`, `manualEntryToUpcoming`, `mergeManualReleaseDates`, `realReleaseDateFor`.
- `mergeManualReleaseDates` накладывает ручную дату на собранный календарь: существующие игры получают дату и `dateSource: "manual"`, отсутствующие добавляются.
- `realReleaseDateFor` отдаёт настоящую дату релиза только когда игра уже вышла из раннего доступа (`earlyAccess === false`), беря `fullReleaseTs`, иначе `releaseTs`. Пока игра в раннем доступе, дата пользователя остаётся в силе. Reconciled-дата — календарный день PT (`STORE_UTC_ZONE`): канонический «день релиза» Steam; manual-записи намеренно пропускают `shiftReleaseDatesToLocal`, поэтому для релизов в окне 00:00–07:00 UTC у пользователей восточнее PT виден PT-день вместо локального (принятая конвенция, N-18).

### `lib/manual-release-dates.ts`
- Серверное хранилище ручных дат: `listManualReleaseDates`, `setManualReleaseDate`, `removeManualReleaseDate`, `reconcileManualReleaseDates`.
- `reconcileManualReleaseDates` перед сборкой календаря сверяет ручные даты со Steam и, если игра уже вышла, заменяет дату настоящей и сохраняет её в базу.

### `lib/manual-pins-core.ts`
- Чистый слой ручных пинов календаря: SQL для таблицы `manual_calendar_pins` (PK `steam_id, appid`, `ON DELETE CASCADE`), `parseManualPinInput`, `buildManualPinGame`, `mergeManualPins`, `manualPinEntryFromDetails`.
- `parseManualPinInput` принимает голый appid или ссылку `store.steampowered.com/app/<id>/...` (с query-параметрами), всё остальное отбраковывает.
- `buildManualPinGame` строит карточку `UpcomingGame` из appdetails (имя, обложка, дата с `demotePlaceholder`, цена, тип, fullgame); `sources: ["library"]` — как у ручных EA-записей, union `GameSource` не расширяется.
- `mergeManualPins` дописывает пины поверх собранного календаря: существующие appid пропускаются (версия пайплайна выигрывает), выпустившиеся и past-year отбрасываются; карточка живёт до ручного удаления пина.

### `lib/manual-pins.ts`
- Серверная часть ручных пинов: `listManualPins`, `listManualPinEntries`, `addManualPin`, `removeManualPin`, `mergeManualPinCards`.
- Детали appdetails кэшируются на 24 часа по ключу `manualPinDetails:v1:<steamId>:<appid>` (как `lib/manual-game-details.ts`); при добавлении кэш прогревается, при удалении сбрасывается.
- `mergeManualPinCards` вызывается последним шагом `collectCalendarFeed` (после `mergeManualReleaseDates`), вне SWR-кэша `upcoming:v8:`, поэтому добавление/удаление видно при следующей загрузке без инвалидации.
- `attachPinReleaseTimestamps` дописывает карточкам пинов точное время релиза через тот же GetItems early-access эндпоинт, что и пайплайн (`attachReleaseTimestamps` в `lib/upcoming.ts`): время подставляется только если Pacific-дата таймстампа совпадает с датой карточки; при отсутствии данных или сбое GetItems карточка остаётся без бейджа времени, сам пин мержится в любом случае.
- `addManualPin` валидирует ввод, existence, дату и то, что релиз ещё не прошёл; при успехе возвращает суммаризованную `entry` для UI.

### `lib/pagination.ts`
- Небольшая сборка query-строки из произвольных параметров.
- Экспортирует `buildQuery(params)`.
- Пропускает `undefined`, `null` и пустые строки; для массивов добавляет несколько значений одного ключа, для остальных перезаписывает значение.

### `lib/process-singleton.ts`
- Хранит разделяемое состояние процесса в `globalThis` под `Symbol.for("steam-calendar:<name>")`.
- Нужен потому, что Next.js включает один и тот же модуль `lib/*` в несколько серверных чанков (страница, route handlers, server actions). Обычные модульные `Map`/счётчики в этом случае дублируются, и дедупликация запросов, ограничитель и пул слотов перестают быть общими.
- Через него живут: in-flight дедупликация `upcoming`, `wishlist`, `steam`, `early-access`, состояния ограничителя Store, пул запросов деталей и очередь повторов.

### `lib/release-countdown-core.ts`
- Чистый подсчёт дней до релиза: `releaseCountdownDays`, `releaseCountdownText`, `localTodayISO`.
- `releaseCountdownText` возвращает `null` для прошедших и невалидных ISO-дат; для сегодняшней — ключ `calendar.releasesToday`; иначе подставляет `{days}`/`{unit}` в шаблон `calendar.daysUntilRelease` с русской плюрализацией (день/дня/дней) и английской (day/days).
- `localTodayISO` строит локальную (не UTC) дату `YYYY-MM-DD`; даты проверяются round-trip'ом через `Date.UTC`, чтобы `2026-13-01` не нормализовался в январь.

### `lib/release-dates.ts`
- Разбор и нормализация Steam-дат в ISO, плюс правила фильтрации прошедших релизов.
- Экспортирует `parseSteamDateInfo`, `parseSteamDateText`, `hasKnownSteamDate`, `applySteamDateInfo`, `applyKnownWishlistDate`, `applyKnownWishlistDatesAfterDetails`, `shouldRemoveKnownReleasedSteamGame`, `shouldRemovePastYearOnlySteamGame`, `shouldRemoveUnknownLibraryOnly`.
- Поддерживает ISO, `YYYY-MM`, год, текстовые англоязычные/русские даты и отсев несуществующих дат; плейсхолдер `YYYY-12-31` понижается до `steamYear`.

### `lib/requestOrigin.ts`
- Вычисление внешнего origin и флага `secure` для session cookie.
- Экспортирует `getExternalOriginFromHeaders(headers)`, `getExternalOrigin(req)`, `shouldUseSecureSessionCookie(headers)`.
- Приоритет: `AUTH_BASE_URL` → `x-forwarded-host`/`host` + `x-forwarded-proto` → URL из `NextRequest`.

### `lib/session.ts`
- Next.js-обёртка над сессиями Steam-пользователя.
- Основной путь — DB-токен в cookie `steam_calendar_session`; fallback — legacy `iron-session`.
- Cookie имеет `httpOnly`, `sameSite: lax`, `secure` из `requestOrigin.ts`, TTL сессий — 30 дней.

### `lib/sqlite.ts`
- Ленивое открытие SQLite через `node:sqlite`, инициализация схемы и кэш prepared statements.
- Экспортирует `getDb()`, `prepare(sql)`, `runStatement(sql, ...args)`, `getStatementRow<T>(sql, ...args)`, `withTransaction<T>(fn)`.
- `withTransaction` выполняет `BEGIN IMMEDIATE` → `fn(db)` → `COMMIT` с `ROLLBACK` при ошибке; используется для пакетных записей и массовых `DELETE ... IN (...)`.
- Соединение одно на процесс и синхронное (`node:sqlite`), поэтому вложенных транзакций и параллельных писателей нет — на этом держится безопасность `withTransaction`.
- Путь БД берётся из `DB_SQLITE_PATH` → `CACHE_SQLITE_PATH` → `data/steam-calendar.sqlite`; включаются WAL, `busy_timeout`, foreign keys.
- При открытии выполняет миграции: добавляет отсутствующую колонку `user_settings.store_cc`, снимает устаревшую колонку `experimental_early_access` и удаляет legacy-таблицы старого Early Access-сборщика (`early_access_appids`, `early_access_experimental_appids`, `early_access_catalog_state`, `early_access_negative_appids`).

### `lib/steam-core.ts`
- Чистые константы, TTL, ключи и парсеры Steam, переиспользуемые в тестах и без `server-only`.
- Экспортирует `APP_DETAILS_TRANSIENT_MISS`, `SteamProfile`, `SteamCacheableAppDetails`, `appDetailsCacheKey`, `ownedCacheKey`, `steamProfileCacheKey`, `parseSteamProfileHtml`, `normalizeSteamProfileAvatar`, `normalizeSteamProfileDisplayName`.
- Содержит env-настройки concurrency/min-interval/TTL; volatile-даты и transient misses укорачивают TTL.
- Здесь же константы ограничителя Steam Store: `STEAM_STORE_RATE_LIMIT_MAX_REQUESTS = 300`, `_WINDOW_MS = 5 мин`, `_MIN_INTERVAL_MS = 200`, `_COOLDOWN_MS = 5 мин`, `_MAX_WAIT_MS = 15000` и функции-геттеры с парсингом env.

### `lib/steam.ts`
- Серверный слой реальных запросов к Steam Web API и Store-страницам.
- Экспортирует `getPlayerSummaries`, `getSteamProfile`, `getOwnedGames`, `getAppDetails`, `extractSteamIdFromOpenId`.
- Использует `steam-core.ts`, SQLite cache и дедупликацию; `getAppDetails` имеет семафор, pacing и три состояния: данные, подтверждённый негатив, transient miss.
- `getAppDetails` запрашивает `filters=basic,genres,release_date,price_overview` и использует cache prefix `appdetails:v2:` для кэширования genre metadata.
- Запросы к `store.steampowered.com` проходят через `reserveSteamStoreRequest` (см. `lib/steam-rate-limit.ts`), ответы `403`/`429` регистрируются через `registerSteamStoreFailure` и ставят хост на паузу.
- Состояние пула запросов деталей (очереди слотов, счётчики, интервал) лежит в `processSingleton`, поэтому общее для всех серверных чанков Next.js.

### `lib/steam-rate-limit.ts`
- Ограничитель запросов к `store.steampowered.com` (каталог раннего доступа и `appdetails`), состояние в `processSingleton`.
- `reserveSteamStoreRequest(url, maxWaitMs?)` сразу резервирует конкретное время старта в очереди и ждёт его, поэтому параллельные вызовы не просыпаются вместе и не пересчитывают ожидание наперегонки. Окно — скользящее, есть минимальный интервал между запросами.
- Возвращает `{ allowed, waitedMs, blockedMs }`; отказ возможен, если ожидание превышает лимит или хост на паузе после `403`/`429`.
- `registerSteamStoreFailure(url, status, retryAfter)` ставит хост на паузу (`Retry-After` учитывается, но не превышает максимум кулдауна).
- `resetSteamStoreRateLimitState()` — для тестов.

### `lib/store-cc.ts`
- Нормализация регионального Steam store code.
- Экспортирует `normalizeSteamStoreCc(value?)`, `formatSteamStoreCc(value?)`, `steamStoreCurrencyCode(storeCc?)`.
- Принимаются только два буквы после trim/lowercase, например `"DE" -> "de"`; невалидные коды возвращают `undefined`.
- `steamStoreCurrencyCode` сопоставляет валюту только для поддерживаемых регионов настроек (`STORE_CC_REGION_OPTIONS`: us→USD, ua→UAH, ru→RUB, kz→KZT); любой другой регион → `undefined` (валюту не угадываем).

### `lib/types.ts`
- Общие доменные типы приложения.
- Экспортирует `Lang`, `GameSource`, `DateSource`, `SteamFullGameRef`, `SteamPriceOverview`, `UpcomingGame`, `SteamSession`, `IdentifiedSession`.
- Чистый файл без runtime-кода; `UpcomingGame` содержит `sources[]`, `releaseDate`, `dateSource`, цену и `priceCc`.
- `DateSource` включает `manual` — дату, заданную пользователем.
- Ручные записи календаря определяются по `dateSource: "manual"`: такие карточки можно снять с календаря кнопкой «×» или перетаскиванием вне сетки (`DELETE /api/release-date`).

### `lib/upcoming-candidates.ts`
- Чистый конвейер кандидатов upcoming: wishlist + owned games + wishlist memory + appdetails + filters.
- Экспортирует лимиты `MAX_DETAIL_CANDIDATES = 250`, функции `initializeCandidatesFromWishlist`, `addOwnedCandidates`, `addWishlistMemoryCandidates`, `selectDetailCandidates`, `applyAppDetails`, `applyReleaseFilters`, `buildUpcomingList`, `toUpcomingResult`.
- Wishlist-кандидаты доминируют по баллам; DLC/microtransaction и т.п. удаляются; library-only candidates с неизвестной датой удаляются.
- `addWishlistMemoryCandidates` внедряет appid из памяти вишлиста (исчезнувшие из вишлиста, но не попавшие в `GetOwnedGames` — купленные нерелизные DLC) как library-кандидатов со score `WISHLIST_MEMORY_BASE_SCORE = 9500` (ниже wishlist/recent owned 10000+, выше old unplayed 8000); существующие записи map приоритетнее.

### `lib/upcoming.ts`
- Server-side оркестратор агрегации wishlist + owned games + Steam appdetails в `UpcomingResult`.
- Экспортирует `UpcomingResult` и `collectUpcoming(session)`.
- Использует `aggregate-cache.ts`, `cache-store.ts`, `steam.ts`, `wishlist.ts`, `upcoming-candidates.ts`; transient warning TTL равен 30 секундам.
- Память вишлиста: при статусе вишлиста `complete`/`empty` снимок читается параллельно с fetch'ами, после owned-фазы мержится/прунится (`persistWishlistMemory`) и исчезнувшие appid вне текущего вишлиста и owned внедряются кандидатами (`addWishlistMemoryCandidates`) до `selectDetailCandidates`; private/unknown-статус не трогает снимок.

### `lib/wishlist-core.ts`
- Чистые парсеры Steam wishlist: JSON API, protobuf и SSR HTML-страницы.
- Экспортирует типы wishlist items, статусы `complete|empty|private|unknown`, парсеры `parseJsonWishlistResponse`, `parseWishlistPageResult`, `parseWishlistDate`, helpers финализации appids.
- Ручной protobuf-парсер varint; private-страница распознаётся по отсутствующему SSR или `count > 0` при пустом списке items.

### `lib/wishlist-cache-core.ts`
- Общие ключи, TTL и формат строки кэша вишлиста (SWR-конверт).
- Экспортирует `WISHLIST_SOFT_CACHE_TTL_MS = 30 * 60 * 1000` (срок «свежести» для UI), `WISHLIST_CACHE_TTL_MS = 24 * 60 * 60 * 1000` (срок жизни строки в SQLite), `WISHLIST_CACHE_PREFIX = "wishlist:v3:"`, `WISHLIST_CACHE_ENVELOPE_VERSION = 1`, `wrapWishlistCacheEntry`, `unwrapWishlistCacheEntry`, `wishlistStoreCcHash`, `wishlistCacheKey`.
- Кэш-ключ — `wishlist:v3:<steamId>`; при валидном `storeCc` добавляется региональный хэш-суффикс.
- Значение — конверт `{v, fetchedAt, softExpiresAt, value}`; `unwrapWishlistCacheEntry` помечает запись `fresh`/`stale` и возвращает `undefined` на legacy-строках старого формата (они доживают свой TTL и перезаписываются).

### `lib/wishlist.ts`
- Серверный слой получения Steam wishlist с HTTP-вызовами, кэшем и in-flight dedup.
- Экспортирует `fetchWishlist(steamId, storeCc?, options?)` и cache-only `readCachedWishlist(steamId, storeCc?)`.
- Сначала пробует JSON API, затем protobuf; при необходимости может читать HTML-страницу; кэшируются только уверенные результаты, `refresh: true` пропускает чтение кэша.
- `stale`-запись (past soft TTL) отдаётся как есть и запускает один дедуплицированный фоновый refresh (`refreshWishlistInBackground`), чтобы следующий рендер получил свежие цены без задержки.

### `lib/wishlist-memory-core.ts`
- Чистая логика «памяти вишлиста»: per-user снимок appid, которые ранее были в вишлисте. Нужен, потому что `GetOwnedGames` структурно не возвращает DLC, а купленный нерелизный DLC исчезает из вишлиста — единственный серверный способ оставить его в календаре.
- Экспортирует `WISHLIST_MEMORY_CACHE_PREFIX = "wishlistMemory:v1:"`, `WISHLIST_MEMORY_CACHE_TTL_MS` (365 дней, hard TTL строки кэша), `WISHLIST_MEMORY_RETENTION_DAYS = 90`, функции `wishlistMemoryCacheKey`, `buildWishlistMemorySnapshot` (возвращает объект снимка, не JSON-строку: сериализацией в БД занимается cache-store, предварительный `JSON.stringify` привёл бы к двойному кодированию), `parseWishlistMemorySnapshot`, `recordWishlistMemoryAppids` (merge-only, обновляет `seenAt`/`name`), `pruneWishlistMemorySnapshot` (удаляет owned и записи старше retention; записи текущего вишлиста хранит намеренно), `resolveWishlistMemoryCandidates` (исключает текущий вишлист, owned и устаревшие).
- Снимок: `{v: 1, updatedAt, items: [{appid, name?, seenAt}]}`; парсер отбрасывает повреждённые данные и чужие версии.

### `lib/wishlist-memory.ts`
- `server-only` обёртка памяти вишлиста поверх `cacheGet`/`cacheSet` (`cache-store.ts`).
- Экспортирует `readWishlistMemorySnapshot(steamId)` (undefined при отсутствии/повреждении, ошибки логируются и не ломают календарь) и `persistWishlistMemory(steamId, {current, wishlistItems, ownedAppids, nowMs})` (merge + prune + запись; пропуск записи, если ничего не изменилось).

### `lib/wishlist-total.ts`
- Доменные утилиты формирования карточных полей и расчёта суммы вишлиста.
- Экспортирует `computeWishlistPriceTotal`, `wishlistCandidatesFromCacheResult`, `wishlistItemEntriesFromCandidates`, `mergeWishlistCardFields`, `discountPercentOf`, `filterWishlistPriceCandidatesByCurrentWishlist`, `isWishlistBuyableCandidate`, `isWishlistCandidateUnreleased`/`wishlistCandidatesAllUnreleased`.
- Учитывает только `wishlist`-источники и не смешивает валюты; `library + wishlist` считается owned и исключается из итога (`isWishlistBuyableCandidate` — общий предикат для расчёта суммы и списка items).
- `computeWishlistPriceTotal` возвращает `undefined`, если ни у одного кандидата нет пригодной цены (нет `price_overview`/`currency` или цена из другого региона) — это «цен нет», а не «ноль».

### `lib/wishlist-total-cache.ts`
- Server-side сборщик итога вишлиста из aggregate-upcoming и wishlist-кэшей.
- Экспортирует `getWishlistTotalForSession(session, { refresh?, force?, tz? })`.
- Без steamId возвращает `ready:false, reason:"signed_out"`; при ошибке — `reason:"error"`.
- Owned-кэш перечитывается из Steam только при `force: true` (иначе — из кэша).
- Если сумма не посчитана: когда нечего покупать (пусто, всё выкуплено, либо при актуальных данных все buyable-кандидаты гарантированно не вышли — `coming_soon` у appdetails или единственная дата в будущем: `wishlistCandidatesAllUnreleased`) — честный `ready:true, totalCents:0`; иначе `no_prices` (данные уже актуальны: был refresh или свежий кэш) и `not_cached` (данные устарели/отсутствуют — клиентский polling продолжится).
- В zero-тотале проставляется валюта региона магазина (`steamStoreCurrencyCode`), поэтому хедер рисует «0 ₸» так же, как суммы с priced-играми; для неподдерживаемых регионов `currency: null` — голое число.

## Tests and helper test files

### `tests/server-only-stub.mjs`
- Заглушка модуля `server-only` для запуска Node-тестов вне Next.js.
- Содержит только `export default undefined;`.
- Нужна, чтобы `server-only` не падал при импорте серверных модулей в тестах.

### `tests/ts-extension-resolver.mjs`
- ESM resolve-hook для TypeScript-тестов.
- Подменяет `server-only` на локальную заглушку и добавляет расширения `.ts/.tsx/.mts/.js/.jsx/.mjs/.json` к относительным импортам без расширения.
- Используется в тестах и в CI-обходе проблемы с `server-only`.

### `tests/aggregate-cache.test.ts`
- Проверяет ключи aggregate-кэша и дедупликацию `loadUpcomingWithCache`.
- Проверяет формат `upcoming:v8:...` (ключи строятся через `upcomingCacheKey`), влияние Steam API keys, `storeCc`, month/view неизменность и `pending`.

### `tests/cache-dedupe.test.ts`
- Проверяет общий cache/dedupe паттерн и steam TTL/ключи.
- Проверяет конкурентный miss, негативный кэш, очистку `pending` при ошибке, `APP_DETAILS_TRANSIENT_MISS`, volatile/negative/stable TTL.

### `tests/early-access-getitems.test.ts`
- Проверяет чистый слой GetItems: нарезку батчей по 200 с дедупликацией и отбрасыванием невалидных appid, вид запроса (release/assets, country code), разбор `is_early_access`, картинок из `asset_url_format`, тип объекта и даты выхода.
- Отдельно проверяет, что снятые с продажи и скрытые в регионе объекты (`success: 15`, `appid: 0`) считаются «не Early Access» и восстанавливаются по позиции.

### `tests/cache-bulk.test.ts`
- Проверяет пакетные `cacheSetMany`/`cacheGetMany` на настоящей SQLite: круговой проход значений, отсутствие истёкших ключей.
- Проверяет, что генераторы массового `DELETE ... IN (...)` для блеклиста и ручных дат дают по одному `?` на appid.

### `tests/calendar.test.ts`
- Проверяет месячную сетку и группы релизов.
- Проверяет понедельник как начало недели, соседние месяцы в grid, exact date groups, year-only groups, `shiftMonth` через границы года.

### `tests/calendar-layout.test.ts`
- Проверяет layout календарной сетки.
- Проверяет веса колонок по максимуму карточек, ограничение видимых карточек, скрытые карточки, сжатие пустых строк и расширение строк с карточками.

### `tests/calendar-feed-link.test.ts`
- Проверяет генерацию `/calendar/ics?token=...`, абсолютного feed URL и Google Calendar import URL.
- Проверяет percent-encoding токена и feed URL.

### `tests/calendar-side-panel.test.ts`
- Проверяет, что `side` encoded в query, нормализуется через `parseCalendarSide`, canonical value возвращается через `calendarSideQueryValue` и сохраняется hidden input в `CalendarViewToggle`.
- Проверяет, что `app/calendar/page.tsx` читает `side`, passит его в `CalendarViewToggle` и `CalendarFeed`, и не использует `calendarSideQueryValue` напрямую в page.
- Проверяет, что `CalendarFeed` не ждёт Early Access и рендерит `CalendarSidePanel` только с `tbdGames`, а client panel грузит EA через `/api/early-access` snapshot/poll со spinner в tab count.
- Проверяет side panel markup: horizontal tabs через `<nav>`, month/view preservation в `hrefFor`, `aria-current` без `role="group"`, and rendering `EarlyAccessSection`/`TBDSection` по выбранному side.
- Проверяет, что `EarlyAccessSection` и `TBDSection` имеют одинаковый compact layout: `calendar-side-section`, `FitBlock`, `compact-grid tbd-grid fit h-full`, 2-column rows и `GameCard variant="compact"`.
- Проверяет globals CSS для горизонтальных tabs и fit-viewport aside rules: tabs flex `50%`, aside panel grid `auto minmax(0,1fr)`, side section and `[data-fit-block]` height `100%`.
- Проверяет наличие всех side panel/early access labels в ru/en dictionaries.

### `tests/early-access.test.ts`
- Проверяет pure core helpers Early Access: store cc normalization, bounded timeout env helpers, `normalizeEarlyAccessGame`, `earlyAccessGameToUpcoming` date-source mapping, owned cache prefix, blacklist SQL/helpers (`applyEarlyAccessBlacklist`, `earlyAccessBlacklistDeleteManySql`).

### `tests/google-calendar-desktop.test.ts`
- Проверяет, что `createCalendarFeedLink` не редиректит напрямую в Google Calendar import URL, а возвращает пользователя на локальный `/calendar?feed=created&openGoogle=1`.
- Проверяет локальную панель `/calendar` с `calendarBackPath`, `calendar.google.back`, `calendar.google.open` и `data-external="true"`.
- Проверяет, что layout монтирует `DesktopExternalLinks`, interceptor открывает только `a[data-external="true"]` через `window.__TAURI__.shell.open`, и Tauri capabilities включают `shell:default`.

### `tests/header-wishlist-total.test.ts`
- Проверяет, что `app/layout.tsx` передаёт полный `wishlistTotal` в `Header` без очистки `items`/`discounts`.
- Проверяет, что header counter может открыть wishlist modal из initial items.

### `tests/ical.test.ts`
- Проверяет генерацию ICS.
- В календарь попадают только игры с точной датой; year-only и бездатные исключаются; проверяется завершение файла `END:VCALENDAR\r\n`.

### `tests/i18n-money.test.ts`
- Проверяет форматирование денег без зависимости от ICU-локали рантайма.
- Проверяет ru/en порядок валютного кода, неразрывные пробелы, JPY без копеек и отсутствие валютного кода при `null/undefined`.

### `tests/perf-config.test.ts`
- Проверяет env overrides для aggregate TTL, Steam appdetails timeouts/concurrency/min-interval и wishlist page fallback.
- Проверяет дефолты, невалидные значения, верхние ограничения и восстановление `process.env`.

### `tests/release-dates.test.ts`
- Проверяет разбор Steam-дат и фильтры прошедших релизов.
- Проверяет точные текстовые даты, отсутствие выдумывания точной даты для года/месяца, понижение плейсхолдера `YYYY-12-31`, границу «сегодня включительно».

### `tests/settings-save-flow.test.ts`
- Проверяет независимые save/remove формы на `/settings`.
- Проверяет, что последовательные сохранения Steam/store не затирают друг друга.
- Проверяет регрессию: устаревшая experimental Early Access опция отсутствует в page/actions/i18n.

### `tests/sqlite-legacy-migration.test.ts`
- Засекает БД со схемой до рефакторинга (legacy-таблицы Early Access + колонка `experimental_early_access`) и проверяет, что открытие через `lib/sqlite.ts` сносит их, сохраняя `store_cc`, блеклист и ручные даты.

### `tests/theme-toggle.test.ts`
- Проверяет, что header использует один theme icon button с hidden input и submit handler.
- Проверяет radio theme options на `/settings` и наличие theme translation keys в ru/en dictionaries.

### `tests/steam-profile.test.ts`
- Проверяет парсинг og-метатегов Steam профиля и нормализацию имени/аватара.
- Проверяет доверенные https steamstatic-хосты, отклонение http/чужих доменов и срезание префиксов Steam Community/sign-in.

### `tests/upcoming-candidates.test.ts`
- Проверяет конвейер upcoming-кандидатов: wishlist, owned games, appdetails, filters.
- Проверяет DLC filters, recent owned scoring, `MAX_DETAIL_CANDIDATES`, regional `storeCc`, `priceCc` normalization и appdetails `null`.
- Проверяет внедрение памяти вишлиста: library-source, score 9500, приоритет существующих записей, выживание купленного нерелизного DLC через filters и его уход после релиза, удаление кандидата без подтверждённых appdetails-данных.

### `tests/wishlist-memory-core.test.ts`
- Проверяет чистое ядро памяти вишлиста: merge (`recordWishlistMemoryAppids`), исключение текущего вишлиста/owned/устаревших в `resolveWishlistMemoryCandidates`, prune купленных и устаревших, билд снимка (`buildWishlistMemorySnapshot` — объект + round-trip через parse), валидацию повреждённых снимков и полный цикл «DLC куплен → исчез из вишлиста → остаётся кандидатом».

### `tests/wishlist-memory-pipeline.test.ts`
- End-to-end проверка полного конвейера `collectUpcoming` на изолированном SQLite-кэше (`isolated-steam-cache.ts`) с мок-фетчем Steam.
- Сценарий 1: купленный нерелизный DLC (в вишлисте и `GetOwnedGames` отсутствует) доходит до финального календаря через память вишлиста — `sources: ["library"]`, `steamType: "dlc"`, дата и header из appdetails; обычный вишлист-кандидат не затронут; снимок памяти сохраняется.
- Сценарий 2: игра, просто удалённая из вишлиста (не купленная), не возвращается в календарь из памяти — DLC-only guard отбрасывает её.

### `tests/wishlist-cache.test.ts`
- Проверяет wishlist cache key и store cc hash.
- Проверяет игнорирование invalid/empty store cc, нормализацию `"DE"`/`" de "` и разные ключи для разных регионов.
- Проверяет SWR-конверт: префикс `wishlist:v3:`, soft 30 мин внутри hard 24 ч, stamps `fetchedAt`/`softExpiresAt`, состояние `fresh`/`stale` и отказ на legacy/битых строках.

### `tests/wishlist-finalize.test.ts`
- Проверяет финализацию wishlist из API items, HTML page items и appdetails.
- Проверяет, что API-список appid является источником истины, а данные страницы перекрывают детали при наличии.

### `tests/wishlist-parser.test.ts`
- Проверяет парсеры wishlist SSR/JSON/protobuf и дат.
- Проверяет private/empty страницы, protobuf varint, `encodeWishlistRequest`, строковые appid и `comingSoon` при нечёткой дате.

### `tests/wishlist-status.test.ts`
- Проверяет статусы и guard-причины вишлиста.
- Проверяет complete/empty/private/unknown, cacheable status, `wishlist_hidden`/`wishlist_failed` и поведение aggregate guard.

### `tests/wishlist-total.test.ts`
- Проверяет расчёт суммы и скидок вишлиста.
- Проверяет валютную изоляцию, owned exclusion, inference скидок, merge candidates и фильтрацию устаревших wishlist candidates.

### `tests/early-access.test.ts`
- Отдельно проверяет, что `realReleaseDateFor` отдаёт настоящую дату только после выхода из раннего доступа.

### `tests/wishlist-total-cache.test.ts`
- Интеграционный тест `getWishlistTotalForSession` с временным SQLite и mocked fetch.
- Проверяет refresh: устаревшая кэшированная wishlist-игра убирается, актуальная остаётся, итог формируется из appdetails.

### `tests/isolated-steam-cache.ts`
- Общий harness для поведенческих тестов кэша: временный `DB_SQLITE_PATH`, нулевые интервалы Store/appdetails, mocked `globalThis.fetch` с журналом вызовов.
- Даёт сидеры кэшей (`seedAggregate`, `seedWishlist`, `seedLegacyWishlistRow`), чтение строки-конверта (`readEnvelope`, `waitForFreshRow`) и подсчёт вызовов (`countCalls`).

### `tests/wishlist-total-no-prices.test.ts`
- Проверяет, что «цен нет» больше не отдаётся как готовый ноль: календарный агрегат без цен при `refresh:false` даёт `not_cached`, после refresh — терминальный `no_prices`.
- Проверяет, что свежая запись без цен не вызывает повторных запросов к Steam, stale-запись отдаёт свои цены и обновляется в фоне, а полностью выкупленный вишлист остаётся честным нулём.

### `tests/wishlist-cache-consumers.test.ts`
- Регрессии на всех потребителей кэша вишлиста после смены формата строки.
- Структурно: форму строки знает только `lib/wishlist.ts`, жёстко зашитых `wishlist:vN:` больше нет, инвалидация в `lib/steam.ts` и `lib/auth-store.ts` идёт через общий префикс.
- Поведенчески: `fetchWishlist` (fresh без запросов, legacy-строка как промах, stale + один фоновый refresh, dedup параллельных вызовов), `collectUpcoming` на кэшированной строке, `buildWishlistCounterStatus` по всем состояниям, `GET /api/wishlist-total` (холодный кэш → refresh, `no_prices` без повторного fetch).

## .tmp-validation

- Каталог `/workspace/ai_slop/.tmp-validation` содержит временные артефакты ручной/локальной проверки (Playwright, справочные материалы) и не является частью приложения.
- Его можно удалить целиком; приложение от него не зависит.
- Типы артефактов: HTML dumps календаря/настроек/home, текстовые headers, stdout/stderr логи, JSON ответы wishlist total, SQLite test DB/SHM/WAL файлы, Playwright smoke logs, временные инспекционные `.mjs`/`.ts` скрипты.
- Некоторые файлы имеют `.ts` расширения и формально могут попадать в TypeScript project include из-за `tsconfig.json` include patterns; они не должны рассматриваться как production source.
- Каталог не описан в main file inventory и используется как рабочий scratch space для отладки calendar, session, wishlist, Steam API и Playwright проверок.

## Google Calendar bridge

- `bridge/README.md` — описание моста: API, env-переменные, ручной деплой.
- `bridge/server.mjs` — точка входа: конфиг, store, ключи, rate limiters, graceful shutdown.
- `bridge/lib/config.mjs` — чтение env: `BRIDGE_HOST`, `BRIDGE_PORT` (3001), `BRIDGE_DB_PATH`, `BRIDGE_INGEST_KEYS`, `BRIDGE_VERSION`, `BRIDGE_FEED_TTL_DAYS` (60), `BRIDGE_MAX_INGEST_BYTES` (5 MB), rate limits.
- `bridge/lib/keys.mjs` — sha256-хэши ingest-ключей из env, constant-time сравнение.
- `bridge/lib/store.mjs` — SQLite (`node:sqlite`): таблица `feeds` (token_hash, ics, generated_at, last_fetched_at, last_google_fetched_at), миграция колонок получений для старых БД, TTL-purge, `markFeedFetched`/`markGoogleFeedFetched`/`getFeedStats`.
- `bridge/lib/validation.mjs` — проверка токена фида (base64url 16–128), валидность VCALENDAR, `generatedAt`.
- `bridge/lib/ratelimit.mjs` — скользящий limit per-IP с periodic sweep.
- `bridge/lib/handler.mjs` — маршруты: `GET /healthz`, `POST|DELETE /ingest` (Bearer), `GET /ingest/stats?token=` (Bearer; метки времени получений фида), `GET /f/<token>` (ETag/Last-Modified/no-cache/noindex, 304; фиксирует `last_fetched_at`, а для Google User-Agent — `last_google_fetched_at`); маскирование токенов в логах.
- `bridge/Dockerfile` — `node:24-alpine`, без build-шага, non-root, HEALTHCHECK через `/healthz`.
- `bridge/compose.yml` — сервис `bridge` + `caddy:2-alpine` в профиле `tls` (порты 80/443, volume `bridge_data`).
- `bridge/Caddyfile` — site-адрес из `BRIDGE_DOMAIN`, `reverse_proxy bridge:3001`, automatic HTTPS.
- `bridge/tests/*.test.mjs` — 40 тестов: keys, validation, store (включая миграцию колонок получений), handler (через реальный HTTP-сервер, включая `/ingest/stats` и User-Agent-детект Google). Запуск: `npm run test:bridge`.
- `lib/bridge-store.ts` — таблица `bridge_deployments`: шифрование ingest-ключа и SSH-ключа, `getBridgeStatus` без секретов, частичный update push-state, upsert сбрасывает `last_hash`/`last_push_at`/`last_error`, `listBridgeDeploymentSteamIds` для фоновых проходов.
- `lib/bridge-deploy.ts` — нормализация и валидация ввода домена/SSH/каталога/тега, шаблоны remote `compose.yml` (`image:` без переопределения `BRIDGE_VERSION`) и `Caddyfile`, TOFU host key, оркестрация `deployBridge` (detect compose → mkdir → write files → pull → up -d → health retries 15×5s) только из реестра GHCR (ошибка pull → код `pull`); `disconnectBridge` (`down --remove-orphans`); dependency injection (`connect`/`checkHealth`/`sleep`) для тестов; коды ошибок `invalid_*`, `connect`, `auth`, `host_key`, `compose_missing`, `remote`, `pull`, `up`, `health`.
- `lib/version-compare.ts` — `parseVersion`/`compareVersions`/`isVersionOlder`: semver-сравнение с prerelease и опциональным префиксом `v`; невалидные версии (`dev`, `latest`, пустая строка) → `undefined`/`false`, staleness-проверка пропускается.
- `lib/calendar-bridge.ts` — `pushCalendarSnapshot` (собирает игры через `loadCalendarFeedDataUncached(...)` вместе с ручными датами релиза, sha256 по `.ics`, пропуск при `unchanged`, POST `/ingest`, timeout 30s), `notifyBridgeRevocation` (DELETE `/ingest`, best-effort), `checkBridgeHealth` (GET `/healthz`, кэш 30s, возвращает `{ health, version }` — version из тела ответа для детекта устаревания) и `fetchBridgeFeedStats` (GET `/ingest/stats` под ingest-ключом, кэш 30s; `undefined` при недоступном/старом мосте → UI «неизвестно»).
- `lib/bridge-auto-sync.ts` — фоновой автосинк снимков на мост: `runBridgeAutoSyncPass` (перебирает все `bridge_deployments` через `listBridgeDeploymentSteamIds`, пушит `pushCalendarSnapshot` без force — дедуп по хешу ICS; события `auto-sync: ok` / `auto-sync: error: <detail>` пишутся только при фактическом пуше или ошибке, `unchanged`/`no_feed`/`not_configured` — молча; ошибка одного пользователя не прерывает проход; параллельные проходы пропускаются через `processSingleton`), `startBridgeAutoSync` (таймер из `instrumentation.ts`: первый проход через ~2 минуты после старта, далее по интервалу `BRIDGE_AUTO_SYNC_INTERVAL_HOURS`, дефолт 6ч, `0` — выключено, невалидные значения и значения >168ч — дефолт с warning; таймеры `unref`; возврат stop-хендла или `null` при выключенном/уже запущенном), `parseBridgeAutoSyncIntervalHours` (чистый парсинг env).
- `instrumentation.ts` — instrumentation Next.js: `register()` при `NEXT_RUNTIME === 'nodejs'` динамическим импортом стартует `startBridgeAutoSync` (fire-and-forget, не блокирует готовность сервера).
- `app/actions/bridge.ts` — server actions `deployBridgeAction`, `redeployBridgeAction`, `syncBridgeNowAction`, `disconnectBridgeAction`; редиректы `/calendar?bridge=<status>&month=&view=`.
- `app/actions/calendar-feed.ts` — после создания ссылки пушит снапшот в мост; при отзыве уведомляет мост.
- `components/BridgeDeployForm.tsx` — форма деплоя (домен, SSH-хост/порт/пользователь/приватный ключ, удалённая папка) внутри `<details>`.
- `components/CalendarSubscriptionMenu.tsx` — секция моста: статус, lastSync, «Синхронизация Google» (из `fetchBridgeFeedStats`), ошибки, кнопки sync/redeploy/disconnect в статус-поповере либо форма деплоя; flash-сообщения `calendar.bridge.flash.*`.
- `app/settings/page.tsx` — карточка `bridge-card`: статус моста, lastSync, последняя ошибка, ссылка на управление.
- `tests/bridge-deploy.test.ts` — нормализации, шаблоны (registry compose), оркестрация с fake SSH-сессией (registry-путь, ошибка pull, сбои up/mkdir), i18n parity bridge-ключей, UI source-asserts.
- `tests/version-compare.test.ts` — parseVersion/compareVersions/isVersionOlder.
- `tests/bridge-store.test.ts` — roundtrip шифрования, статус без секретов, частичные update push-state, сброс при redeploy, inert-пути без деплоя.
- `tests/bridge-auto-sync.test.ts` — парсинг `BRIDGE_AUTO_SYNC_INTERVAL_HOURS` (дефолт/0/фолбэки), inert-проход без деплоев, проход с fake-push (события только при push/error, throw не ломает проход), пропуск параллельного прохода, идемпотентность `startBridgeAutoSync` и stop-хендл.
- `scripts/release/version.mjs` — синхронизирует версию и в `bridge/package.json`.

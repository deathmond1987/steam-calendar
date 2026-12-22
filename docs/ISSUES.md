# Трекер проблем — ai_slop

Создан: 13.12.2026. База: свежий ре-ревью HEAD `dc5aa0b` (v1.2.13).
Каждая находка проверена вручную по коду (файл:line актуальны на момент создания).
Старый список проблем из предыдущей сессии оказался недостоверен — см. раздел «Отклонено при перепроверке».
Добавлено 14.12.2026: ре-ревью HEAD `2678170` (v1.2.14) — секция «Ревью 14.12.2026» в конце файла, находки N-01…N-24 (бекенд в приоритете).

## Порядок работы (обязателен для каждой проблемы, строго по шагам)

> Директива обновлена 14.12.2026; действует для всех новых задач, начиная с находок
> N-01…N-24 (секция «Ревью 14.12.2026»).

1. Беру следующую задачу со списка (⬜).
2. Описываю проблему на практике: конкретный пример проблемного поведения
   (сценарий: действие пользователя → состояние системы → неверный результат) со ссылками file:line.
3. Предлагаю варианты решения (предзаполнены в карточке проблемы).
4. Жду выбора варианта от пользователя — без выбора не чиню.
5. Чиню выбранный вариант.
6. Подтверждаю починку тестами: тест на патч + полный `npm run check`.
7. Коммичу.
8. Помечаю проблему в этом файле как done (✅).
9. перехожу к следующей задаче по списку.

## Замечание по тестам

Тесты репо: `node --test --experimental-strip-types tests/*.test.ts` — чистые TS-тесты
плюс source-string assertions (см. `tests/game-card-split.test.ts`). jsdom / рендеринг React
в тестовой инфраструктуре НЕТ. Для UI-проблем: либо вынести логику в чистую функцию
(предпочтительно), либо source-string assertion; DOM-тесты потребуют новой инфраструктуры (jsdom) —
решать отдельно.

## Легенда статусов

- ⬜ не начата
- 🔧 в работе
- ✅ исправлено (закоммичено)
- ❌ отклонено (не подтвердилась при проверке)

---

## HIGH

### H-01 ✅ — Дроп во время in-flight save удаляет manual-карточку

> Закрыто 13.12.2026, коммит `31ae1db`. Решение: B — `saving` убран из guard в `onDrop`
> (`if (!game) return;`), POST разрешён во время save; состояние `saving` — только для
> CSS-класса. Тест: `tests/drop-during-saving.test.ts` (красный до патча, зелёный после;
> полный `npm run check` exit 0).

- `components/DayDropZone.tsx:67-69` — `onDrop` выходит рано: `if (!game || saving) return;`
  ДО `markDropHandled(game.appid)` (строка 69). При этом `onDragOver` (строки 54-59)
  НЕ проверяет `saving` — ячейка подсвечивается и приглашает дроп.
- `components/GameCard.tsx:132-142` — `onDragEnd`: если `consumeDropHandled(appid)` false
  и `removesOnDragOut` и `game.dateSource === "manual"` → `void clearReleaseDate()`.

Сценарий: пользователь тащит manual-карточку Y на ячейку X; предыдущий дроп на X ещё
сохраняется (`saving === true`); ячейка подсвечивается, дроп «глотается» без регистрации;
по dragend срабатывает удаление → **карточка Y удалена с календаря вместо переноса**.
Молчаливая потеря данных, триггерится одним пользователем.

Тест: source-string assertion (порядок: `markDropHandled` до early-return по `saving`)
или extraction решения дропа в чистую функцию (`saving/game/dateSource` → действие).

Решения:
- A) Вызвать `markDropHandled(game.appid)` до early-return по `saving` (интент зарегистрирован,
  удаление на dragend не срабатывает; сам POST можно пропустить).
- B) Разрешить POST во время `saving` (убрать `saving` из guard; серверный upsert атомарен —
  `bridge`-style `INSERT ... ON CONFLICT`), плюс A.
- C) В `GameCard.onDragEnd` удалять только при явном «drag out of calendar» (см. M-01).

### H-02 ✅ — Ошибка SFTP-записи проглатывается: деплой «успешен» со старым ingest-ключом

> Закрыто 13.12.2026, коммит `6a21e47`. Решение: A — ветка `writeError` теперь делает
> `reject(writeError)` (chmod при ошибке убран); верхнеуровневый `catch` в `deployBridge`
> уже превращает throw в `{ ok:false, code:"remote", detail: sanitizeRemoteDetail(...) }` —
> отдельный код `"write"` не потребовался. Тест: `tests/bridge-deploy-write-error.test.ts`
> (source-assertion на ветку `writeError` + поведенческий тест: fake-сессия с падающим
> `writeFile` → деплой возвращает `ok:false, code:"remote"`; красный до патча, зелёный после;
> полный `npm run check` exit 0). Stream-per-`conn.sftp(...)` — отдельная заметка, не в scope.

- `lib/bridge-deploy.ts:303-317` — `writeFile`: при `writeError` выполняется `chmod`
  (файл может не существовать / быть недописан) и promise **резолвится** — ошибки нет.
- `lib/bridge-deploy.ts:448-454` — через этот `writeFile` пишутся `compose.yml` + `Caddyfile`;
  затем `pull`/`up -d`/health-check уже работающего контейнера (:456-482) и возврат
  `ok: true` со свежим `ingestKey` (:397).

Сценарий: на удалённом диске кончилось место / права → compose не обновился → старый
контейнер жив со СТАРЫМ ingest key → деплой рапортует успех, но каждый последующий
`pushCalendarSnapshot` (`lib/calendar-bridge.ts:161-180`) получает 401; фид мёртв,
UI говорит «задеплоено». Бонус: каждый `conn.sftp(...)` (:304) открывает новый stream,
который не закрывается до `conn.end()` (:493).

Тест: `createSsh2Session` не экспортируется, `BridgeDeployDeps.connect` инъекция (:363-370)
обходит её — pragmatically: source-string assertion в `tests/bridge-deploy.test.ts`
(файл уже делает source-checks) или export-for-test seam + стаб ssh2.

Решения:
- A) `writeFile` реджектит на `writeError`; `deployBridge` возвращает `ok:false, code:"write"`.
- B) Ретрай один раз, затем реджект.
- C) После записи делать read-back/stat-верификацию перед продолжением.

---

## MEDIUM

### M-01 ✅ — Отмена перетаскивания (Esc) удаляет manual-карточку

> Закрыто 13.12.2026, коммит `3192437`. Решение: D1 — в `components/drag-drop-state.ts`
> добавлены `markDragCancelled(appid)`/`consumeDragCancelled(appid)` (сброс в
> `resetDropHandled()`); `GameCard` получает `onDragCancel` → маркер, и `onDragEnd`
> перед удалением проверяет `consumeDragCancelled`. Esc — no-op; фича «вытащил за
> календарь — удалилось» для мыши сохранена. Тест: `tests/drag-cancel-clears.test.ts`
> (красный до патча, зелёный после; второй тест фиксирует отсутствие аффектов;
> полный `npm run check` exit 0). Варианты A/B/C из карточки не нужны — чинили баг, а не фичу.

- Тот же путь `components/GameCard.tsx:132-142`: при Esc посреди дрога drop не происходит,
  `markDropHandled` не вызывается, `consumeDropHandled` false → `clearReleaseDate()`
  для карточек `dateSource === "manual"`. Отменённый жест должен быть no-op.

Тест: DOM-поведение (drag events) требует jsdom; минимум — source-string assertion
или extraction логики «удалять ли на dragend» в чистую функцию.

Решения:
- A) Убрать удаление на dragend вовсе (удалять только явным действием: модалка/кнопка).
- B) Оставлять, но требовать подтверждение перед удалением.
- C) Удаление только при броске в выделенную «корзину»-зону.

### M-02 ❌ — ICS/bridge-фид группирует по неза-shift-анным датам, web-UI — по сдвинутым

> Отклонено 13.12.2026 после эмпирической проверки (одноразовый скрипт
> `node --experimental-strip-types` над `buildIcsCalendar` + `shiftReleaseDatesToLocal`
> для UTC+13; скрипт удалён). Все три тезиса карточки не подтвердились:
> 1. `shiftReleaseDatesToLocal` сдвигает только игры с числовым `releaseTs` — date-only
>    игры не шифтятся и в web (web-ячейка 2026-12-31 = ICS all-day DTSTART 20261231).
> 2. Сдвинутая игра (есть `releaseTs`) получает в ICS абсолютный `DTSTART` (timed),
>    который в TZ клиента отображается той же локальной датой, что и web-ячейка
>    (PT 31.12 17:00Z, UTC+13: web 2027-01-01; DTSTART 20261231T170000Z → у клиента
>    2027-01-01 06:00). Расхождения дат между поверхностями нет.
> 3. UID строится из сырой PT-даты (`group.iso`) и от TZ не зависит (UID идентичен при
>    tz-null и UTC+13) — тезис «при смене TZ меняются UID → дубли» ложен. Вариант A
>    карточки сделал бы UID TZ-зависимым и принёс бы ровно эти дубли.

- `components/CalendarFeed.tsx:81-82` — единственное место со сдвигом:
  `loadCalendarFeedData(session, tz)` затем `shiftReleaseDatesToLocal(result.games, tz)`.
- `app/calendar/ics/route.ts:58-59` и `lib/calendar-bridge.ts:145-146` —
  `loadCalendarFeedDataUncached(session, tz)` → сразу `buildIcsCalendar`, без сдвига.
- `lib/ical.ts:125` — группировка по сырому `releaseDate`; :162 — дата группы вшита в UID
  (`UID:steam-calendar-${appid}-${group.iso}@steamcalendar`).

Сценарий: date-only игра `2026-12-31` (PT-якорь) у пользователя UTC+13 в web-календаре
попадает на `2027-01-01`, а в подписанном ICS all-day событии остаётся `2026-12-31` —
одна игра в двух разных днях в зависимости от поверхности. При смене таймзоны меняется
UID → календарные клиенты могут дублировать события вместо обновления.

Тест: чистая функция — `buildIcsCalendar` с PT-anchored `releaseDate` vs
`shiftReleaseDatesToLocal`-копией; ассерт расхождения DTSTART/UID.

Решения:
- A) Применять `shiftReleaseDatesToLocal` и в ICS/bridge-фидах перед `buildIcsCalendar`.
- B) Убрать сдвиг из web-UI (везде PT-даты) — ломает текущий UX.
- C) Оставить и задокументировать (не recomended: рассинхрон для пользователя реален).

### M-03 ✅ — Open redirect через Referer в 4 route handlers

> Закрыто 13.12.2026, коммит `2b7f31d`. Решение: B — чистая функция
> `safeBackUrl(referer, expectedOrigin, excludePathname?)` вынесена в
> `lib/safe-back-url.ts`; theme-роут переведён на неё (поведение сохранено,
> `/theme` — exclusion). 4 auth-роута: валидный same-origin referer (path+search,
> hash срезан), ветка `/settings` навешивает бейдж `?saved=X`, fallback —
> `${getExternalOrigin(req)}/`. Три старых теста, пинившие уязвимый формат
> (литерал `/settings?saved=X`), обновлены на новый. Тест:
> `tests/auth-referer-origin.test.ts` (красный до патча, зелёный после:
> source-assertions по 4 роутам + side-effect + юнит-тесты чистой функции;
> полный `npm run check` — 428/428 + bridge 40/40, exit 0).

- `app/auth/lang/route.ts:30`, `app/auth/tz-offset/route.ts:30`,
  `app/auth/calendar-bg/route.ts:35`, `app/auth/calendar-card-scale/route.ts:30` —
  одинаковый код: `return NextResponse.redirect(referer);` без валидации origin.
  Ветки `/settings` редиректят на `${target.origin}/settings?...` также без проверки.
- Эталон безопасности в этом же репо: `app/theme/route.ts:19-33` (`safeBackUrl` —
  проверяет `target.origin !== expected.origin` → reject). `docs/CODE_OVERVIEW.md:369`
  документирует theme-route как «Redirects back to the referer origin **when safe**».

Сценарий: POST-форма на `/auth/lang` с подставным Referer → 303 на URL атакующего.
Браузер сам ставит Referer, поэтому прямая векторизация ограничена (нужен контроллируемый
авторендеринг формы), но код сам считает это небезопасным (см. theme-route).

Тест: `safeBackUrl`-подобная валидация — чистая функция (referer + origin), юнит-тестится;
либо source-string assertion на наличие origin-check в 4 роутах.

Решения:
- A) Продублировать `safeBackUrl`-проверку в 4 роутах.
- B) Вынести `safeBackUrl` в общий lib и использовать в theme + 4 роутах (рекомендуется).

### M-04 ✅ — Доверенный Host/X-Forwarded-Host формирует OAuth return_to и редиректы

- `lib/requestOrigin.ts:3-14` — если `AUTH_BASE_URL` не задан, origin берётся из
  `x-forwarded-host`/`host` заголовков без allowlist.
- Потребители: `app/auth/login/route.ts:8-9` (Steam `return_to`), `lib/auth.ts:8`
  (`returnTo = ${normalizedOrigin}/auth/callback`), редиректы в `app/auth/callback/route.ts`,
  `app/auth/logout/route.ts:10`, `app/theme/route.ts:45`.

Сценарий: при выставленном сервере (или прокси, пробрасывающем клиентский Host) запрос с
подставным Host → login-редирект уводит Steam `return_to` на host атакующего; callback/logout
редиректы оседают на чужом origin. Митигируется установкой `AUTH_BASE_URL`.

Тест: `getExternalOriginFromHeaders(headers)` — уже чистая функция от `Headers`;
тест с подставным `host` документирует поведение (до патча — дыра, после — reject/allowlist).

Решения:
- A) Требовать `AUTH_BASE_URL` в production (fail fast при старте).
- B) Allowlist origins через env.
- C) Задокументировать требование `AUTH_BASE_URL` для production-деплоя.

✅ Закрыто (коммит `ee1dfb5`, вариант A + доки по решению владельца):
- `lib/requestOrigin.ts` — в production без `AUTH_BASE_URL` `getExternalOriginFromHeaders`
  бросает ошибку вместо доверия `Host`/`X-Forwarded-Host` (fail fast; тянет за собой
  `getExternalOrigin` и `shouldUseSecureSessionCookie`). Dev-поведение и приоритет
  `AUTH_BASE_URL` не изменены. Tauri-сборка не затронута: sidecar всегда передаёт
  `AUTH_BASE_URL=http://127.0.0.1:{выбранный порт}` (`desktop/src-tauri/src/sidecar.rs:149`,
  порт плавающий — 3721+scan, но env вычисляется из фактического порта).
- `.env.example` — `AUTH_BASE_URL` помечен обязательным в production; зафиксировано,
  что это **внешний** origin (браузерный host/порт), а не внутренний порт контейнера (3000).
- `docker-compose.yml` — дефолт `AUTH_BASE_URL` выводится из host port:
  `${AUTH_BASE_URL:-http://localhost:${PORT:-5000}}` (проверено `docker compose config`:
  дефолт → 5000, `PORT=8080` → 8080); README (`AUTH_BASE_URL`, `PORT`) синхронизирован.
- Предупреждение о несовпадении портов в stdout контейнера (по решению владельца):
  `docker-compose.yml`/`scripts/docker-run.sh` передают опубликованный порт как
  `PUBLIC_PORT`; `docker/entrypoint.mjs` пишет WARNING в stdout, если у `AUTH_BASE_URL`
  задан явный порт ≠ `PUBLIC_PORT` (типичная причина логин-лупа). Без явного порта
  (reverse proxy, `https://domain`) — молчит, startup не блокирует.
- Тесты: `tests/request-origin-host.test.ts` (2/2: production-throw + side effect),
  `tests/docker-port-warning.test.ts` (3/3: поведенческий spawn entrypoint + source
  assertions на лаунчеры). Полный check: 433/433 + 40/40, exit 0.

### M-05 ✅ — Login CSRF: в Steam OpenID нет state/nonce

- `lib/auth.ts:9-16` — параметры login-запроса не содержат `state`/nonce.
- `app/auth/callback/route.ts:34-51,84-91` — верификация только подписью; при успехе
  сессия сохраняется безусловно (`saveSteamSession`).

Сценарий: атакующий начинает login от своего аккаунта (получает валидно подписанный
assertion на `return_to = <site>/auth/callback`), затем заманивает жертву по этому callback URL.
`check_authentication` проходит (подпись genuine), браузер жертвы получает сессию
аккаунта атакующего; всё, что жертва сохранит (API key, store region), ляжет на профиль
атакующего.

Тест: частично — `buildSteamOpenIdLoginUrl`/`collectSignedOpenIdParams` чистые и
assertable (наличие/отсутствие nonce); полный поведенческий тест — через мок `verifySteamOpenId`
(паттерн `tests/auth-flow.test.ts`).

Решения:
- A) Нонс в `return_to` (Steam подписывает return_to и эхоет его в assertion) + cookie;
  в callback сверить нонс из verified return_to с cookie. OpenID 2.0 не имеет встроенного
  `state`, поэтому нонс именно в return_to.
- B) Задокументировать риск как принятый.

✅ Закрыто (коммит `2ee0fb8`, вариант A):
- `lib/auth.ts` — `buildSteamOpenIdLoginUrl(origin, loginState)` (state-аргумент
  обязательный, fail-closed): `return_to=<origin>/auth/callback?state=<nonce>`;
  экспортированы `LOGIN_STATE_COOKIE = "steam_login_state"` и чистая
  `extractLoginState(returnTo)`.
- `app/auth/login/route.ts` — `randomBytes(16).hex` нонс, cookie HttpOnly/SameSite=Lax/
  maxAge 600s/Path=/, `secure` через `shouldUseSecureSessionCookie`.
- `app/auth/callback/route.ts` — после `verified.ok`: сверка нонса из verified
  `openid.return_to` с cookie; при отсутствии/расхождении → `/auth/error?reason=bad_state`
  (лог `auth.callback.bad_state`); при успехе cookie гасится (`cookies.delete`,
  одноразовость). Нонс покрыт подписью Steam (`return_to` входит в `openid.signed`) —
  подстановка/правка невозможны; replay чужого signed callback отбит (у жертвы нет
  нонса атакующего в cookie).
- `app/auth/error/page.tsx` + `i18n/{en,ru}.json` — лейбл `auth.reason.bad_state`.
- Тесты: `tests/login-csrf.test.ts` (5/5: nonce в return_to, `extractLoginState`,
  source-assertions login/callback, side-effect — return_to остаётся подписуемым);
  обновлён устаревший ассерт `tests/auth-flow.test.ts:106` (return_to теперь со state);
  `tests/auth-render.test.mjs` адаптирован под реальное поведение браузера:
  `captureLoginState` (реальный `/auth/login` → Set-Cookie + нонс из Location),
  `buildCallbackUrl` со state в return_to, cookie `steam_login_state` в обоих флоу,
  `waitForVerification` с state-версией return_to. Полный check: 438/438 + 40/40, exit 0.

### M-06 ✅ — /api/steam/webhook без аутентификации, задокументирован nullptr, вызывающих нет

- `app/api/steam/webhook/route.ts:71-125` — нет проверки сессии/секрета/rate limit
  (grep по `requireSteamSession|getSteamSession|token|secret|rateLimit` — пусто);
  поля тела уходят в upstream fan-out: до 100 appid на вызов (`MAX_APP_IDS = 100`, :16),
  caller-supplied `steamId` достигает `scheduleAppDetailsRetry` (`lib/steam.ts:527-535`).
- Документация: README упоминает webhook один раз (строка 446, только про `requestId`);
  в `docs/CODE_OVERVIEW.md` секции нет; вызывающих в `lib/`, `bridge/`, `components/` нет.

Сценарий: любой клиент в интернет repeated POST → сервер делает Steam API-вызовы от его
имени (quota exhaustion / DoS-амплификация), кэш-загрязнение под выбранным атакующим `storeCc`.

Тест: parse-хелперы (`parseAppIds`, `parseSteamId`) не экспортированы — extraction в lib
для юнит-теста; иначе source-string assertion («в роуте нет session/token check»).

Решения:
- A) Удалить endpoint (вызывающих в репо нет).
- B) Добавить shared-secret auth + задокументировать ожидаемого отправителя.
- C) Оставить, задокументировать + rate limit.

✅ Закрыто (коммит `9818018`, вариант A — удаление):
- Подтверждение дыры поведенческое: анонимный POST с валидным телом возвращал
  **200** и реально уходил в `getAppDetails` (тест удалён вместе с роутом).
- Верификация «не используется» по решению владельца: grep по всем исходникам
  (`app/`, `lib/`, `components/`, `bridge/`, `scripts/`, `desktop/` src, `proxy.ts`,
  `.github/`, docker/Caddyfile) — ноль потребителей; единственные совпадения —
  артефакты сборки (`desktop/src-tauri/target/`, `tsconfig.tsbuildinfo`) и старые
  логи `.tmp-validation/`. Bridge (удалённый комп) — stateless `.ics` relay: только
  приём `POST /ingest` от приложения и выдача `GET /f/<token>` для Google; исходящих
  вызовов в приложение не имеет вообще. Git-история: роут добавлен в catch-all
  коммите `c8bbfce`, отправитель/назначение не задокументированы.
- Удалён `app/api/steam/webhook/route.ts`; README-секция «Request ID» (документировала
  поведение удалённого endpoint) убрана. `lib/request-context.ts` оставлен: нужен
  `lib/debug.ts` (`getCurrentRequestId`), покрыт `tests/request-context.test.ts`,
  потребителей у `runWithRequestId` больше нет (dormant, не dead code).
- `tests/steam-webhook-auth.test.ts` переписан в regression-guard: роут не должен
  вернуться без аутентификации (assert отсутствия файла). Полный check: 439/439 +
  40/40, exit 0.

### M-07 ✅ — Тема «system» не реагирует на смену темы ОС при открытой странице

- `app/layout.tsx:17` — `themeScript` одноразовый: читает cookie, вешает классы один раз;
  единственный `matchMedia` в приложении — внутри этого скрипта (grep подтверждает).
- `app/globals.css:3` — dark класс-базисный: `@custom-variant dark (&:where(.dark, .dark *));`
  — все `dark:`-утилиты Tailwind зависят от `.dark`.
- `app/globals.css:94` — `@media (prefers-color-scheme: dark)` для `html:not(.light)`
  обновляет CSS-переменные Лайв.

Сценарий: пользователь на «system» переключает ОС в dark → CSS-переменные переворачиваются,
но `dark:`-классы не обновляются → смешанная/нечитаемая UI до ручного reload.

Тест: DOM-only (нужен jsdom/браузер) или extraction логики listener в subscribable-модуль.

Решения:
- A) Небольшой client-компонент/расширение скрипта: `matchMedia`-listener, переключающий
  `.dark` при `theme-system` (рекомендуется, минимально).
- B) Убрать опцию «system» (только light/dark).
- C) Перевести всё на CSS-переменные без `dark:`-классов (большой рефакторинг).

✅ Закрыто (коммит `0b7db46`, вариант A):
- Новый чистый модуль `lib/system-theme.ts`: `applySystemThemeClasses(target, preference,
  prefersDark)` — no-op для явных тем (dark/light/lightExperimental), для system
  гарантирует `.theme-system` и переключает `.dark` по prefersDark; `watchSystemTheme(query, onChange)`
  — подписка на matchMedia change с fallback на legacy `addListener`/`removeListener` и
  возвращаемым unsubscribe.
- Новый клиентский компонент `components/SystemThemeSync.tsx` (рендерит null): при
  `theme === "system"` монтирует listener и синхронизирует `.dark` на `document.documentElement`
  живьём; initial-состояние тоже прогоняется через `applySystemThemeClasses` (страховка от
  гонки cookie/рендер). Подключён в `app/layout.tsx` рядом с `TimezoneSync`.
- Тест `tests/system-theme.test.ts` (6/6): fake-element classList + fake matchMedia
  (modern/legacy API), no-op для явных тем, source-assert что layout рендерит SystemThemeSync.
  DOM не нужен — логика вынесена в subscribable-модуль (второй вариант из «Тест:» карточки).
- Полный check: 445/445 + 40/40, exit 0. Ручной сценарий: открыть страницу на «system»,
  сменить тему ОС → `.dark` переключается без reload, CSS-переменные и `dark:`-утилиты
  согласованы.

### M-08 ❌ — Очистка bridge-деплой-черновика недостижима после успешного деплоя

> Отклонено 13.12.2026 решением владельца (wont-fix). Баг реален и подтверждён
> поведенчески-статически (cleanup — ребёнок триггера, children рендерятся только при
> `open`; на пути `bridgeNoticesInPopover=true` после `?bridge=deployed` не монтируется),
> но владелец счёл impact достаточно низким (устаревшая предзаполненная форма деплоя,
> лечится ручной очисткой полей) и решать не будет. Подтверждающий тест
> `tests/bridge-deploy-cleanup.test.ts` удалён, чтобы не красить suite.

- `components/CalendarSubscriptionMenu.tsx:215` — `<BridgeDeployDraftCleanup />` рендерится
  как ребёнок `CalendarSubscriptionModalTrigger`.
- `components/CalendarSubscriptionModalTrigger.tsx:35` — `useState(initialOpen)`;
  :85-89 — children рендерятся только внутри `{open ? <CalendarSubscriptionPopover>{children}…`.
- `components/BridgeDeployDraftCleanup.tsx:8-16` — при маунте читает `?bridge=<status>`,
  при success-статусе вызывает `clearBridgeDeployDraft()`.

Сценарий: успешный деплой → возврат с `?bridge=deployed`, но если `bridgeNoticesInPopover`
истина (или пользователь не открывает поповер) → `initialOpen === false` → cleanup не
монтируется → черновик не очищен; при следующем открытии формы деплой предзаполнен
устаревшими domain/host/user/port.

Тест: чистая часть (решения жизненного цикла черновика) извлекаема и тестирована repo-style;
mount-conditional rendering требует DOM.

Решения:
- A) Поднять `<BridgeDeployDraftCleanup />` Above поповера (рендерить безусловно) — тривиально.
- B) Выполнять очистку эффектом в самом `CalendarSubscriptionMenu`.

---

## LOW

### L-01 ✅ — DELETE /api/release-date рапортит неудачу через HTTP 200

- `app/api/release-date/route.ts:45-51` — `return NextResponse.json({ ok });` без маппинга
  статуса; `removeManualReleaseDate` возвращает `false` для невалидного appid
  (`lib/manual-release-dates.ts:96`). POST в этом же файле делает правильно (:42 —
  `status: ok ? 200 : 400`).
- Сценарий: клиент шлёт DELETE с отсутствующим/битым appid (→ NaN), получает 200 и
  «shows deleted», хотя ничего не удалено.
- Тест: source-string assertion или extraction маппинга статуса.
- Решения: A) Как POST: `status: ok ? 200 : 400`. (Явно, вариантов мало.)

✅ Закрыто (коммит `5205e25`, вариант A):
- Патч: `return NextResponse.json({ ok }, { status: ok ? 200 : 400 });` — контракт
  согласован с POST того же роута (:42).
- Тест поведенческий (не source-assertion): `tests/release-date-delete-status.test.ts`
  импортирует сам роут и зовёт `DELETE(new Request(...))` — missing appid и
  appid="not-a-number" → ожидался 400, был 200 (красный до патча). Инфраструктура:
  в `tests/ts-extension-resolver.mjs` вернулся `@/`-маппинг + stub `@/lib/session`
  (`tests/session-stub.mjs`, signed-in steamId); реальный `next/server` через
  существующий маппинг; `DB_SQLITE_PATH` в temp-каталог (hermeticity; invalid-appid
  путь БД не трогает).
- Побочный эффект патча для UI: `GameCard.tsx:94` (`if (response.ok) router.refresh()`)
  теперь при неудалении НЕ делает бессмысленный refresh — кнопка остаётся, ложного
  «успеха» нет.
- Полный check: 447/447 + 40/40, exit 0.

### L-02 ✅ — /api/wishlist-total возвращает 200 для signed-out, соседние эндпоинты — 401

- `app/api/wishlist-total/route.ts:14-21` — возвращает результат без маппинга статуса;
  для no-session это `{ ready: false, reason: "signed_out" }` (`lib/wishlist-total-cache.ts:157-159`)
  с HTTP 200. Контраст: `app/api/history/route.ts:11` — `status: reason === "signed_out" ? 401 : 200`;
  `app/api/account-stats/route.ts:11` — `status: stats.ready ? 200 : 401`.
- Сценарий: dashboard-клиент трактует 401 как «сессия истекла», но для той же истёкшей
  сессии от `/api/wishlist-total` тихо рендерит пустой wishlist.
- Тест: source-string assertion или extraction маппинга.
- Решения: A) Маппить signed_out → 401 как у соседей. B) Оставить 200, задокументировать контракт.

✅ Закрыто (коммит `7beb0a6`, вариант A):
- Патч: helper `statusForWishlistBody(body)` (`reason === "signed_out" ? 401 : 200`,
  образец `history/route.ts:11`) применён ко всем трём return-веткам GET
  (refresh=1 / cached / refreshed). Тело ответа не изменено — состояние по-прежнему
  в `body.reason`.
- Тест поведенческий: `tests/wishlist-total-signed-out.test.ts` — зовёт сам роут с
  signed-out stub-сессией, ожидал 401, был 200 (красный до патча). Инфраструктура:
  `tests/session-stub.mjs` → `tests/session-stub.ts` (типизирован, добавлен
  `__setSession`), resolver маппит `@/lib/session` на него; signed-in default
  сохранён (L-01 тест не задет).
- Анализ влияния на UI (единственный fetcher — `WishlistPriceCounter.tsx:62`):
  при `!signedIn` компонент не грузит и не рендерится (:49, :138) — 401 достижим
  только в edge-кейсе «сессия протухла при открытой странице». Там: ready-тотал
  сохраняется как и раньше (merge не вызывается, `setPending(false)` в else-ветке :77);
  никогда не готовый тотал теперь даёт честный «unavailable» (isTerminalFailure по
  `!total && !pending && !refreshing`) вместо вечного «…» (placeholder). Регрессии нет.
- Полный check: 448/448 + 40/40, exit 0.

### L-03 ✅ — Forced refresh стирает кэш wishlist до refetch; при ошибке не остаётся ничего

- `app/api/wishlist-total/route.ts:16-20` — при `refresh=1` вызывает
  `getWishlistTotalForSession(session, { refresh: true, force: true })`.
- `lib/wishlist-total-cache.ts:162-164` — `force` сначала вызывает `clearWishlistTotalCaches(steamId)`;
  если затем `collectUpcoming` бросает — возвращается `{ ready: false, reason: "not_cached" }`
  (:194-205), старый кэш уже удалён.
- Сценарий: пользователь жмёт «refresh total» во время сбоя у Steam → кэш стёрт, UI показывает
  «not cached» до следующего успешного rebuild.
- Тест: моки `collectUpcoming`/cache-store; паттерн temp-dir + env из `tests/auth-flow.test.ts`.
- Решения: A) Стирать кэш только после успешного fetch (или rebuild-then-swap).

✅ Закрыто (коммит `51215c6`, вариант A — rebuild-then-swap):
- Патч: пре-клир `clearWishlistTotalCaches` удалён вместе с функцией и мёртвыми
  хелперами (`addCachedAppid`/`addUpcomingAppids`/`addWishlistAppids`) и ставшими
  неиспользуемыми импортами префиксов. Force-ветка в `getWishlistTotalForSession`:
  `collectUpcoming(session, { force: true })`; при ошибке — остаются старые кэши
  (aggregate/wishlist читаются до rebuild), `not_cached` только если нечего сохранить.
- `shouldRefreshCaches` теперь `refresh && !wishlistCheckedForRefresh && (!wishlist || force)`:
  force всегда ретраит `fetchWishlist({ refresh: true })` (семантика swap: запись только
  при успехе); при ошибке ретрая держит старый wishlist, `wishlist_failed` — только если
  кэша нет вообще.
- Проброс force: `collectUpcoming(session, { force? })` (`lib/upcoming.ts`) →
  `loadUpcomingWithCache` (`lib/aggregate-cache.ts`): `force` пропускает fresh
  early-return и ждёт rebuild (успех → `cacheSet` перетирает; отказ → reject, кэш не
  тронут) вместо фонового refresh со сдачей stale.
- Тесты: `tests/wishlist-force-refresh.test.ts` (красный до патча: упавший force стирал
  кэши и отдавал `not_cached`; теперь — обе записи живы, ответ `ready: true` со старыми
  тоталами, реfetch реально предпринят) и `tests/aggregate-cache-force.test.ts` (юнит:
  force обходит fresh и перетирает значение; упавший force не трогает кэш).
- Инфраструктура: `tests/upcoming-stub.ts`, `tests/wishlist-stub.ts`,
  `tests/stubbed-steam-resolver.mjs` — стабы подключаются только тем тестом, который
  явно зарегистрировал этот резолвер (общий `ts-extension-resolver.mjs` не тронут:
  иначе стабы протекали бы в `wishlist-total-cache.test.ts`, где нужны реальные
  модули + мок `fetch`). Грабли: env-переменная не видна loader-thread резолвера —
  поэтому отдельный файл резолвера, а не флаг.
- Существующий тест `tests/wishlist-total-cache.test.ts:144` обновлён: Side-эффект
  пре-клира (удаление app-details-кэшей удалённых из wishlist игр) по варианту A
  снят осознанно — инвертирована ассерция на «запись живёт до TTL»; основная
  семантика теста (удаление stale-кандидатов из результата) не изменена и зелёная.
- Полный check: 451/451 + 40/40, exit 0.

### L-04 ✅ — reconcile перезаписывает manual-дату UTC-днём и стирает releaseTime

- `lib/manual-release-dates-core.ts:61-64` — `realReleaseDateFor`:
  `date.toISOString().slice(0, 10)` — UTC-день, тогда как система якорит даты на Pacific
  (`lib/release-time-core.ts:15 STORE_UTC_ZONE = "America/Los_Angeles"`), а ячейки юзера — локальные.
- `lib/manual-release-dates.ts:130-141` — reconcile вызывает `setManualReleaseDate` с
  `releaseDate: real`, `releaseTime: null` (стирание времени — осознанное, см. комментарий;
  баг именно в UTC-дне).
- Сценарий: игра с релизом `2026-06-30 20:00 PT` (= `2027-07-01 03:00 UTC`) получает
  manual-запись, перезаписанную на `2027-07-01` — на день позже и PT-даты релиза, и
  post-shift web-отображения.
- Тест: чистая функция — `realReleaseDateFor` с фиксированным `nowTs`.
- Решения: A) Считать день реального релиза в tz релиза/пользователя (PT-якорь), не UTC.

✅ Закрыто (коммит `801b741`, вариант A):
- Патч: `realReleaseDateFor` (`lib/manual-release-dates-core.ts:63-64`) — вместо
  `date.toISOString().slice(0, 10)` (UTC-день) теперь
  `localDateFromTs(ts, { kind: "iana", zone: STORE_UTC_ZONE })`: день считается в
  Pacific (America/Los_Angeles), тот же якорь, что у всего приложения. Стирание
  `releaseTime` в reconcile (`lib/manual-release-dates.ts:138`) не тронуто — оно
  осознанное («the real release owns the date now»).
- Красный тест: `tests/manual-release-date-reconcile.test.ts` —
  `fullReleaseTs = 1782874800` (2026-06-30 20:00 PDT = 2026-07-01T03:00Z): было
  `'2026-07-01'` (UTC-день, на день вперёд), стал `'2026-06-30'`. Второй кейс
  (утренний релиз 09:00 PT, UTC/PT-дни совпадают) — защита от перекоррекции,
  зелёный и до патча.
- Проверка соседей: ts-ы в `tests/early-access.test.ts:149-165` (1788937200 =
  07:00 UTC = 00:00 PDT; 1600353507 = 15:58 UTC = 08:58 PDT) дают совпадающие
  UTC/PT дни — патч не ломает; прогон подтвердил.
- Полный check: 453/453 + 40/40, exit 0.

### L-05 ✅ — Инвалидация EA-кэша — постоянный no-op

- `lib/auth-store.ts:460` — `deleteCacheByExactOrPrefix(`${EARLY_ACCESS_OWNED_CACHE_PREFIX}${steamId}`)`.
- Реальный ключ (`lib/early-access.ts:28-29`):
  `${EARLY_ACCESS_OWNED_CACHE_PREFIX}getitems2:${steamId}:${keyHash(apiKey)}:${storeCc}`.
- Семантика удаления (`lib/cache-store.ts:80-90`): `key = prefix` OR `key LIKE prefix:%`.
  `earlyaccess:owned:details:v4:<steamId>[:%]` никогда не матчится на `…v4:getitems2:<steamId>:…`
  (между префиксом и steamId стоит `getitems2:`).
- Влияние сейчас сдержано: реальный ключ встраивает `keyHash(apiKey)`/`storeCc`, поэтому
  записи под старыми настройками недостижимы после смены настроек — просто висят до TTL.
  Интент тихо сломан; соседние инвалидации (`auth-store.ts:456-459`) матчатся корректно.
- Тест: засеевать кэш-строку реальным форматом ключа, прогнать паттерн инвалидации,
  ассертить количество удалений.
- Решения: A) Починить префикс под реальный формат ключа (удалять по
  `${PREFIX}getitems2:${steamId}`). B) Удалить вызов (записи и так истекают по TTL) —
  но интент инвалидации теряется.

✅ Закрыто (коммит `17fd602`, вариант A):
- Патч: в `lib/early-access-core.ts` добавлен экспортируемый
  `earlyAccessOwnedCachePrefix(steamId)` = `${PREFIX}getitems2:${steamId}` — литерал
  `getitems2:` теперь в одном месте; `lib/early-access.ts:28` (построение ключа) и
  `lib/auth-store.ts:460` (инвалидация) используют его → LIKE
  `…v4:getitems2:<steamId>:%` матчит реальные ключи всех настроек пользователя.
  Риск «воскресновения» при возврате к старому apiKey/региону устранён.
- Красный тест: `tests/ea-cache-invalidation.test.ts` — сеет ключ реального формата
  через `cacheSet`, зовёт `saveUserSettings(steamId, { storeCc: "DE" })` (триггер
  `invalidateUserSteamCaches`), ожидал удаление — запись выжила (до патча), теперь
  удалена. Инфраструктура: temp sqlite + `DB_ENCRYPTION_KEY`; `ensureUserSettingsRow`
  сам апсертит user, FK не мешает.
- Полный check: 454/454 + 40/40, exit 0.

### L-06 ✅ — Неограниченные module-level Map; ключ dispatcherCache содержит учётки прокси

- `lib/calendar-bridge.ts:24` — `healthCache` (ключ — сырой `bridgeUrl`);
  :62 — `feedStatsCache` (ключ `${bridgeUrl}|${feedToken}`) — записи переживают
  ротацию/ревокацию токена вечно, TTL только при чтении (:32, :72).
- `lib/proxy.ts:32` — `dispatcherCache`; ключ = `${proxySettingsToUrl(settings)}|${settings.scheme}`
  (:101-103), а `proxySettingsToUrl` (:67-73) встраивает `username:password@` →
  в ключе процесса живут учётки прокси, записи не Evict-ятся и не закрываются.
- Влияние: ограничено числом юзеров, но долгоживущий процесс накапливает мёртвые записи
  и credential-bearing строки.
- Тест: чистые unit-тесты на eviction-политику после extraction (LRU/cap).
- Решения: A) Cap/LRU для всех трёх Map + хэшировать ключ dispatcherCache (без plaintext credentials).

✅ Закрыто (коммит `f24a3f2`, вариант A):
- Патч: новый `lib/lru-map.ts` — `LruMap<K,V>` с cap (clamp ≥1), LRU-порядок
  (get/set refresh recency), `onEvict`-колбэк; применён ко всем трём кэшам:
  `dispatcherCache` (cap 64, при evict — graceful `dispatcher.close()`),
  `healthCache` и `feedStatsCache` (cap 256, TTL-при-чтении сохранён).
  Ключ `dispatcherCacheKey` теперь `sha256(proxySettingsToUrl(settings))` (экспортирован)
  — plaintext-учётки прокси больше не попадают в ключи процесса.
- Тесты: `tests/lru-map.test.ts` — 6 чистых unit-тестов eviction-политики
  (вытеснение LRU, onEvict ровно один раз, refresh recency, delete/clear без onEvict,
  clamp cap). `tests/proxy-dispatcher-key.test.ts` — ключ не содержит логин/пароль/hostname,
  стабилен, разделяет разные учётки/хосты/схемы.
- Полный check: 463/463 + 40/40, exit 0.

### L-07 ✅ — Правки manual-даты не инвалидируют кэш; reconcile может отставать до 24 ч

- `app/api/release-date/route.ts` POST/DELETE → `setManualReleaseDate`/`removeManualReleaseDate`
  (`lib/manual-release-dates.ts:50,95`) трогают только БД. Для отображения безопасно
  (merge post-cache), но `reconcileManualReleaseDates` зависит от `getEarlyAccessStatusBatch`,
  записи которого кэшируются 24 ч (`lib/early-access-getitems.ts:14 GET_ITEMS_TTL_MS`,
  unknown-state 10 мин :15).
- Сценарий: после выхода игры из Early Access manual-дата может прожить после реального
  релиза до 24 ч, пока reconcile не заметит.
- Тест: fake clock + cached status.
- Решения: A) Инвалидировать EA-status кэш при правке manual-даты. B) Принять TTL-задержку
  и задокументировать (дизайн-inherent).

✅ Закрыто (коммит `c77eca1`, вариант A):
- Патч: в `lib/early-access-getitems.ts` экспортирован
  `invalidateEarlyAccessStatusCache(storeCc, appid)` (точечный `deleteCacheByExactOrPrefix`
  ключа `earlyaccess:getitems:v3:<cc>:<appid>`); POST и DELETE `/api/release-date`
  вызывают его после успешной записи, cc резолвится `earlyAccessStoreCc(session.storeCc)`.
  Инвалидация сознательно на уровне route, а не внутри `setManualReleaseDate`:
  reconcile сам вызывает `setManualReleaseDate` при подмене даты (manual-release-dates.ts:127)
  и гнал бы кэш после каждой подмены → лишний трафик к Steam.
- Остаточный (inherent) лаг: сценарий «никто не редактировал, игра вышла из EA, кэш stale»
  по-прежнему лагает до 24 ч TTL — это цена рейт-лимита Steam-запросов; лаг временный
  и self-healing (кэш истекает → reconcile подменяет manual-дату фактической).
- Тест: `tests/release-date-ea-invalidation.test.ts` — сеит ключ реального формата через
  `cacheSet`, зовёт POST/DELETE route (session-stub расширен опциональным `storeCc`),
  ассертит удаление записи; юзер сидируется `saveUserSettings` (FK на users).
  Красный подтверждён через stash патча: 2/2 fail без него, 2/2 pass с ним.
- Полный check: 465/465 + 40/40, exit 0.

### L-08 ✅ — Trailing slash не срезается в URL ingest/revocation (латентно)

- Срезается: `lib/calendar-bridge.ts:37` (`bridgeUrl.replace(/\/+$/, "")` для `/healthz`), :79.
- НЕ срезается: :161 и :208 — `` `${deployment.bridgeUrl}/ingest` ``.
- Bridge матчит пути точно (`bridge/lib/handler.mjs:228-236`: `pathname === "/ingest"`);
  `//ingest` → 404, тогда как `/healthz` (со срезанием) успешен → UI показывает «online»,
  а pushes вечно падают.
- Сейчас недостижимо: `bridgeUrl` пишется только из `deployBridge` как
  `https://${normalizeBridgeDomain(...)}` (`bridge-deploy.ts:398`; writers: `app/actions/bridge.ts:126,228`),
  без trailing slash. Robustness/consistency.
- Тест: сохранить URL с trailing slash, ассертить цель push.
- Решения: A) Нормализовать `bridgeUrl` при записи + defensive-срезание в :161/:208.

✅ Закрыто (коммит `96bb314`, вариант A):
- Патч: новый `lib/bridge-url.ts` — `normalizeBridgeUrl` (трим trailing slash) и
  `bridgeEndpointUrl(bridgeUrl, path)`. `saveBridgeDeployment` (bridge-store.ts,
  единственный choke point записи) нормализует URL при записи; все четыре места
  конструирования в `lib/calendar-bridge.ts` (/healthz, /ingest/stats, push :167,
  revocation :214) используют `bridgeEndpointUrl` — defensive-срезание на чтении
  прикрывает уже грязные строки в БД.
- Тест: `tests/bridge-url-normalization.test.ts` — unit на хелпер; запись с trailing
  slash → `getBridgeDeployment` чистый (юзер сидируется `createDbSession`, FK);
  грязная строка через прямой SQL UPDATE + fetch-стаб → `notifyBridgeRevocation`
  шлёт ровно `https://bridge2.example.test/ingest` (без `//`); source-ассерт: сырых
  шаблонов `` `${deployment.bridgeUrl}/ingest` ``/`bridgeUrl.replace` не осталось,
  ≥4 вызовов `bridgeEndpointUrl`. Красный подтверждён stash'ом обвязки: 3/4 fail.
- Полный check: 469/469 + 40/40, exit 0.

### L-09 ✅ — Тихий отказ POST при дропе

- `components/DayDropZone.tsx:73-83` — обработка ответа только `if (response.ok) router.refresh();`;
  нет `catch`, нет error state. При 401/network failure ничего не происходит, юзер без
  фидбека (и затем может сработать delete-путь H-01/M-01).
- Тест: DOM-only (jsdom) или extraction + source assertion.
- Решения: A) Показывать ошибку (toast/error state) и не триггерить удаление.

✅ Закрыто (коммит `90d7b9b`, вариант A, extraction + source assertion — jsdom в
зависимостях нет):
- Патч: новый `components/day-drop-save.ts` — `DragGamePayload` +
  `postDroppedReleaseDate(game, iso): Promise<boolean>` (внутренний try/catch,
  сетевой throw → false, без unhandled rejection). `DayDropZone` использует хелпер:
  `dropError` state + inline-баннер `role="alert"` (красный, absolute bottom ячейки —
  `.calendar-day-cell` уже `position: relative`), автоскрытие 4с, сброс на новый дроп,
  cleanup таймера на unmount; `router.refresh()` только при `ok`. `lang` прокинут из
  `CalendarGrid`; ключ `calendar.dropFailed` добавлен в оба словаря. Семантика
  `markDropHandled` не тронута — failed-дроп не триггерит delete-путь H-01/M-01.
- Тест: `tests/day-drop-save.test.ts` — fetch-стаб: ok→true (+URL/method/body),
  401→false, throw→false; source-ассерты DayDropZone (хелпер, role="alert", ключ
  словаря, refresh только в `if (ok)`), CalendarGrid передаёт lang; ключ в обоих JSON.
  Красный до обвязки: 3/5 pass (helper), 2 fail (wiring/dicts). Попутно обновлены
  source-ассерты `drop-during-saving.test.ts` и `drag-drop-self-cell.test.ts` под
  перенос fetch в хелпер (интент сохранён: POST по-прежнему происходит, guard-порядок
  markDropHandled → self-cell → save не изменился).
- Полный check: 474/474 + 40/40, exit 0.

### L-10 ✅ — ModalOverlay: disabled-контролы в focus trap; Escape во время IME-композиции

- `components/ModalOverlay.tsx:6` — `FOCUSABLE_SELECTOR = 'a[href], button, [tabindex]:not([tabindex="-1"])'`
  — включает disabled-кнопки (нет `:not([disabled])`) → Tab может попасть на disabled
  контрол / выйти из диалога, пока blacklist/save disabled.
- :38 — Escape закрывает модалку без проверки `isComposing` (IME).
- aria-modal="true" присутствует (:80) — старый пункт «нет aria-modal» отклонён.
- Тест: DOM-only; selector-часть — source-string assertion.
- Решения: A) Добавить `:not([disabled])` в selector + пропускать Escape при `e.isComposing`.

✅ Закрыто (коммит `2ede5c8`, вариант A):
- Патч: `FOCUSABLE_SELECTOR` → `button:not([disabled])` (trap больше не считает
  disabled-кнопку first/last: Tab с последнего *реально* фокусируемого элемента
  больше не уходит из диалога, а `last.focus()` не becomes no-op'ом); в `onKeyDown`
  первым делом `if (e.isComposing) return;` — Escape/Tab во время IME-композиции
  принадлежат IME (Escape отменяет композицию, а не закрывает модалку и не съедает
  введённое).
- Тест: `tests/modal-overlay-a11y.test.ts` — source-assertions (jsdom нет, .tsx с JSX
  strip-types не импортируется): selector содержит `button:not([disabled])`;
  `if (e.isComposing) return;` стоит до ветки Escape. Красный до патча: 0/2.
- Полный check: 476/476 + 40/40, exit 0.

### L-11 ✅ — Неверный i18n-ключ при неудаче сохранения даты

- `components/GameModal.tsx:209` — `{dateState === "failed" ? t("modal.blacklistFailed") : t("modal.saveReleaseDate")}`.
  Строки generic («Failed»/«Не удалось»), влияние косметическое, но ключ чужой — сломается,
  когда любое из сообщений специализируют.
- Тест: i18n-скан (все `t("modal.*")` в компонентах существуют и семантически свои) —
  расширить `tests/i18n-parity.test.ts`.
- Решения: A) Добавить отдельный ключ `modal.dateSaveFailed` в en/ru.

✅ Закрыто (коммит `824009b`, вариант A):
- Патч: новый ключ `modal.dateSaveFailed` («Date not saved»/«Дата не сохранена» —
  конкретика вместо generic «Failed», заодно UX-улучшение); `GameModal.tsx:209`
  переключён на него; легитимное использование `modal.blacklistFailed` (:245/:248,
  title/текст blacklist-кнопки) не тронуто.
- Тест: `tests/i18n-parity.test.ts` расширен двумя тестами: (1) скан всех
  `t("modal.*")` во всех `.tsx` компонентов — каждый ключ существует в обоих
  словарях (страж от будущих опечаток/удалений); (2) семантическая — кнопка сохранения
  даты обязана использовать `modal.dateSaveFailed` и не обязана заимствовать
  `modal.blacklistFailed`. Красный до патча: 1/4 fail (семантический), скан-страж
  зелёный (текущие ключи валидны).
- Полный check: 478/478 + 40/40, exit 0.

### L-12 ✅ — Мёртвые i18n-ключи

- Ноль ссылок вне `i18n/` (проверено `rg --fixed-strings`): `calendar.prev`, `calendar.next`,
  `calendar.bridge.status.title`, `calendar.bridge.status.error`.
- ВАЖНО: `calendar.daysUntilRelease` / `calendar.releasesToday` — ЖИВЫЕ
  (используются в `lib/release-countdown-core.ts` ← `lib/home-stats.ts`). Не удалять.
  Динамические семейства `calendar.bridge.flash.*` (19 ключей) и `error.*` (4) — тоже живы.
- Тест: расширить `tests/i18n-parity.test.ts` сканом unused-ключей.
- Решения: A) Удалить 4 мёртвых ключа из en/ru (parity-тест应保持 зелёным).

✅ Закрыто (коммит `29483ea`, вариант A + согласованное расширение объёма):
- Патч: удалено **5** мёртвых ключей из en/ru — 4 из карточки
  (`calendar.prev`, `calendar.next`, `calendar.bridge.status.title`,
  `calendar.bridge.status.error`) + `onboarding.steamAccount`, найденный сканом
  (нуль ссылок вне i18n/; пользователь подтвердил удаление всех 5). Живые динамические
  семейства не тронуты: `calendar.bridge.flash.*` (CalendarSubscriptionMenu.tsx:102),
  `error.*` (CalendarFeed.tsx:154), `calendar.daysUntilRelease`/`releasesToday`
  (release-countdown-core.ts), `settings.language.*`, `theme.*`, `openid.*`.
- Тест: `tests/i18n-parity.test.ts` расширен сканом «no dictionary key is dead»:
  рекурсивный сбор всех .ts/.tsx из components/+app/+lib, литеральный поиск
  `"${key}"` + whitelist динамических префиксов из template-literals
  `` `prefix.${...}` `` (regex по исходникам). Красный до удаления: 4/5 pass,
  scan-тест падает со списком 5 ключей.
- Полный check: 479/479 + 40/40, exit 0.

### L-13 ✅ — Production-dead экспорты (ссылаются только тесты)

- `lib/calendar.ts:160` — `parseISO` (ссылки: `tests/calendar.test.ts` + определение).
- `lib/aggregate-cache.ts:116` — `upcomingCacheKeyFromContext` (tests + определение).
- `lib/steam-rate-limit.ts:66` — `resetSteamStoreRateLimitState` (tests + определение).
- `lib/app-details-retry.ts:178` — `resetAppDetailsRetry` (tests + определение).
- НЕ мёртвые (проверено, старый пункт отклонён): `releaseCountdownText`/`localTodayISO`
  (`lib/release-countdown-core.ts`) — используются в `lib/home-stats.ts`.
- Тест: grep-ассерт в CI-стиле репо (опционально).
- Решения: A) Удалить экспорты (и подправить тесты, покрывавшие их напрямую, если
  поведение покрыто иначе). B) Оставить как test-only seam, пометить комментарием.

✅ Закрыто (коммит `4eba095`, вариант C — гибрид, подтверждён пользователем):
- Патч: удалены `parseISO` (lib/calendar.ts — функция была мертва полностью, не
  использовалась даже внутри модуля) и `upcomingCacheKeyFromContext`
  (lib/aggregate-cache.ts — избыточная обёртка; продакшн строит ключ через
  `upcomingCacheKey`). `resetSteamStoreRateLimitState` и `resetAppDetailsRetry`
  оставлены как test-only seams (чистят модульное состояние между тестами — удаление
  сломало бы изоляцию) и помечены комментариями `// test-only seam`.
- Тесты (по требованию пользователя: до/после + валидность + «другие части не
  затронуты»): новый `tests/production-dead-exports.test.ts` — 4 теста: два guard'а
  на удаление (source), guard на сохранение+маркировку seams, runtime-валидность
  (namespace-импорты: удалённые символы отсутствуют, живые — функции). Красный до
  патча: 0/4. Миграции: `tests/aggregate-cache.test.ts` — 20 вызовов переведены на
  `upcomingCacheKey` через хелперы `keyFor`/`keyFromContext` (байт-в-байт та же
  формула ключа: `shortHash(null|undefined) === "none"`); `tests/calendar.test.ts` —
  убраны 3 ассерта мёртвого `parseISO` (живые `startOfMonthUTC`/`shiftMonth`
  сохранены); **`tests/auth-render.test.mjs`** — найден падением полного check
  (scan по `*.ts` его пропустил!): импорт+вызов переведены на `upcomingCacheKey`.
- Полный check: 483/483 + 40/40, exit 0 (включая test:auth:render — «другие части не
  затронуты» подтверждено).
- Заметка для L-14: `docs/CODE_OVERVIEW.md:638` всё ещё перечисляет `parseISO` в
  экспортах lib/calendar.ts — править в карточке L-14.

### L-14 ✅ — docs/CODE_OVERVIEW.md устарел (проверенные утверждения)

Верифицированный список расхождений с HEAD `dc5aa0b`:

| Doc line | Устаревшее утверждение | Реальность |
|---|---|---|
| 217-218 | GET/POST release-date без `releaseTime` | Роут принимает `releaseTime` (`app/api/release-date/route.ts:28,35-38`) |
| 308 | dark mode через `prefers-color-scheme` | Прежде всего класс-базисный (`app/globals.css:3`), media query — fallback (:94) |
| 338, 431 | Subscription открывает общий `ModalShell` | `CalendarSubscriptionPopover` (`CalendarSubscriptionModalTrigger.tsx:87-91`) |
| 343 | `CalendarExportButton` всегда на `/calendar` | Только внутри `SubscriptionLinks.tsx:53,88` |
| 416 | `ModalShell` используется subscription-модалкой | Используется WishlistDiscountsModal/AccountStatsButton/EarlyAccessBlacklistButton |
| 475-476 | CalendarFeed вызывает collectUpcoming + reconcile/merge напрямую | Вызывает `loadCalendarFeedData` (`CalendarFeed.tsx:81`); props `bgExperimental`/`tz` не документированы |
| 528 | CalendarGrid принимает `year`/`month1` | Props: `lang/grid/byDate/tz/monthLabel/weekdays/nav` (`CalendarGrid.tsx:25-33`) |
| 590 | drag payload `{appid, name, headerImage}` | Также `releaseDate` (`GameCard.tsx:129`); dragend-delete без упоминания guards |
| 601 | «createPortal in GameCard» | Портал в `ModalOverlay.tsx`; `tests/game-card-split.test.ts:31` ассертит его отсутствие в GameCard |
| 617 / 875 | `upcoming:v5:` / `upcoming:v6:` | Фактически `upcoming:v8:` (`lib/aggregate-cache.ts:6`) |
| layout (317-319) | Layout рендерит Header + wishlistTotal + footer | `TimezoneSync` (:43) + `AppHeader` (:46); footer нет; wishlistTotal во `AppHeader.tsx:26-30`; `AppHeader`/`TimezoneSync`/`HeaderSkeleton` в доке отсутствуют |
| 357 | theme radios: light/dark/system | 4 опции, incl. `lightExperimental` (`app/settings/page.tsx:103-106`) |
| 379 | В Header есть language switcher | Переехал на settings (`app/settings/page.tsx:71`) |
| 546 | TBDSection rows | `singleColumn ? games.length : Math.ceil(games.length / 2)` (`TBDSection.tsx:16`) |
| 562 | YearOnlySection rows /4 | `/ 5` (`YearOnlySection.tsx:18`) |
| 1006 | «40 bridge tests» | 42 `it(` (перепроверить точный счёт перед правкой) |

- Тест: можно зафиксировать test-ассертами на актуальные prop-имена/кэш-префиксы.
- Решения: A) Обновить документ по таблице. B) Обновить + добавить тест-фиксаторы ключевых фактов.

✅ Закрыто (коммит `7efaf6f`, вариант B):
- Патч: `docs/CODE_OVERVIEW.md` (tracked) обновлён по таблице — 15 строк; строка 1006
  «40 bridge tests» ПРОВЕРЕНА КАК КОРРЕКТНАЯ (runner `npm run test:bridge` = 40/40,
  не менял). Плюс 3 доп. устаревших места после L-01…L-13: `parseISO` в экспортах
  lib/calendar.ts (:638), отсутствовавший `upcomingCacheKeyFromHashes` (:617), секция
  DayDropZone (старое описание прямого POST; теперь `day-drop-save.ts` + error banner +
  refresh только при успехе). Новые секции: `AppHeader`, `HeaderSkeleton`,
  `TimezoneSync`, `SystemThemeSync`, `CalendarSubscriptionPopover`, `day-drop-save`.
  Также: тёмная тема классовая + `themeScript` (media query — fallback), layout =
  Suspense(HeaderSkeleton)→AppHeader без footer, release-date route: `releaseTime` в
  GET/POST + инвалидация EA-кэша, language switcher переехал в settings (добавлен
  bullet), 4 theme radios incl. `lightExperimental`, CalendarFeed props
  `bgExperimental`/`tz` + `loadCalendarFeedData` + `shiftReleaseDatesToLocal`,
  CalendarGrid props без `year`/`month1`, drag payload + `releaseDate` и guards
  (cancel/drop-handled/removable/manual), portal в `ModalOverlay` (не GameCard),
  `upcoming:v8:` (2 места), TBD `singleColumn <=8` / YearOnly `/5`, ModalShell
  consumers без subscription.
- Тест (до/после + валидность): новый `tests/docs-sync.test.ts` — 2 теста: guard
  «док не упоминает удалённые символы» (`parseISO`, `upcomingCacheKeyFromContext`,
  `upcoming:v5:`/`v6:`) + positive fix («док содержит `upcoming:v8:` и
  `day-drop-save`»). Красный до патча: 0/2; зелёный после: 2/2. Все факты таблицы
  перепроверены по коду до правки (HEAD drifted от `dc5aa0b` — строка 1006 и есть
  пример расхождения карты с реальностью).
- Полный check: 485/485 + 40/40, exit 0 — «другие части не затронуты» подтверждено.

---

## Отклонено при перепроверке (старые «находки», не подтвердились)

1. «DayDropZone вызывает `setGameReleaseDate` и теряет дату» — символа `setGameReleaseDate`
   в репо НЕТ (grep пуст). Реальная проблема дропа — H-01/M-01, другой механизм.
2. «release-date: all — 10 релизов, а не 3» — такой логики в роуте нет.
3. «Enter в GameModal триггерит Remove from calendar» — `<form>` нет, все кнопки `type="button"`.
4. «ModalOverlay без aria-modal» — `aria-modal="true"` присутствует (`ModalOverlay.tsx:80`).
5. «i18n ключи `calendar.daysUntilRelease`/`releasesToday` мертвы» — живы через
   `lib/release-countdown-core.ts` ← `lib/home-stats.ts`.
6. «`releaseCountdownText`/`localTodayISO` — мёртвый код» — модуль используется в `lib/home-stats.ts`.
7. «`lib/bridge-deploy-draft.ts`» — файла не существует; реальный компонент —
   `components/BridgeDeployDraftCleanup.tsx` (проблема M-08).
8. Дроп стирает сохранённый `releaseTime` — опровергнуто: роут не передаёт releaseTime,
   `lib/manual-release-dates.ts:63-72` читает и сохраняетstored-значение; `header_image`
   через `COALESCE` (`manual-release-dates-core.ts:33`).

Прочее: `docs/FRONTEND_REVIEW.md` сам устарел (цитирует `app/actions/onboarding.ts:234-244`,
хотя файл — 189 строк) — как источник ревью недостоверен.

## Проверено и признано корректным (не проблемы)

- `/api/proxy-image`: сессия обязательна, `isAllowedImageUrl` пинит `https://*.steamstatic.com`
  (`lib/image-url.ts:10-12`), редиректы ре-валидируются, есть size/type/timeout caps.
- CSRF на POST-формах: сессионная cookie `sameSite: "lax"` (`lib/session.ts:117`).
- `/api/home` bearer: токены хранятся/ищутся хэшированными (`lib/auth-store.ts:648-651`).
- `/calendar/ics`: feed token или сессия (:39-51), `x-robots-tag: noindex`.
- Revocation ordering (`app/actions/calendar-feed.ts:52-55`): read → revoke in DB →
  best-effort notify; задокументированный best-effort, приемлемо.
- Bridge store atomicity (`bridge/lib/store.mjs:26-31,50-52`): единственный
  `INSERT ... ON CONFLICT DO UPDATE` под WAL — partial-state окна нет.
- Rate limits: `bridge/lib/ratelimit.mjs` — ровно `maxRequests` на окно, off-by-one нет;
  `lib/steam-rate-limit.ts:52-57,93-107` — строгая FIFO-резервация, гонки нет.
- `bridge/lib/handler.mjs readBody`: content-length pre-check + cumulative cap корректны.
- i18n parity: 244/244 ключа, наборы identical (подтверждено `tests/i18n-parity.test.ts`).
- Порядок пайплайна release-date (collect → reconcile → merge → enrich) верифицирован
  корректным (`lib/calendar-feed-data.ts:12-24`); сама проблема M-02 — в сдвиге для ICS, не в порядке.

---

## Ревью 14.12.2026 (HEAD `2678170`, v1.2.14) — новые находки

Четыре параллельных прохода (данные/кэши; auth/API/actions; календарь/bridge/SQLite;
фронтенд) + ручная верификация ключевых находок по коду. Дедуп против секций H/M/L выше,
«Отклонено при перепроверке» и «Проверено и признано корректным» сделан. Находка агента
про `BridgeDeployDraftCleanup` не монтируется после успешного деплоя — это M-08
(wont-fix владельцем), не дублируется. Статусы: все карточки проверены вручную по коду,
кроме N-16 (агентный репорт, line-рефы консистентны, глубоко не прогонялся).
Порядок: бекенд (логика) → фронтенд. HIGH не найдено.

### N-01 ✅ — [MEDIUM] Bridge-purge удаляет фиды, которые активно читаются Google

> Закрыто 14.12.2026, коммит `b11e3f1`. Решение: A — purge по
> `COALESCE(last_fetched_at, last_google_fetched_at, updated_at)` (`bridge/lib/store.mjs:37`);
> пуши остаются только по действиям пользователя, частота их не менялась.
> Тест: `bridge/tests/store.test.mjs` — «keeps feeds fetched recently even when the last
> ingest is older than the ttl» (красный до патча: purge сносил 3 фида вместо 1; зелёный после;
> полный `npm run check` exit 0: 485/485 TS + 41/41 bridge).

**Пример на практике:** 1 января пользователь подключил Google Calendar к bridge-фиду
`/f/<token>`. Google ходит в фид почасово — `last_fetched_at` свежий, но `updated_at`
пишется ТОЛЬКО при ingest-пуше с веб-стороны, а пуши бывают лишь по действию пользователя
(деплой/регенерация фида), cron нет. 2 марта purge (`DELETE FROM feeds WHERE updated_at <
now − 60d`; TTL по умолчанию 60 дней) удаляет строку: Google получает 404 и после серии
ошибок обычно отключает подписку. Календарь пользователя тихо перестаёт обновляться.

- Код: `bridge/lib/store.mjs:37` (purge по `updated_at`), `:26-31` (`updated_at` — только upsertFeed),
  `:40-43` (markFeedFetched/markGoogleFeedFetched — отдельные колонки), `bridge/server.mjs:21-30`
  (purge на старте + каждые 6 ч), `bridge/lib/config.mjs:17` (`feedTtlMs`, default 60 дней),
  `bridge/lib/handler.mjs` (`handleFeed`: только markFeedFetched).

Решения:
- A) Purge по последней активности: `WHERE COALESCE(last_fetched_at, last_google_fetched_at, updated_at) < ?`.
- B) Бампить `updated_at` в markFeedFetched — ломает семантику `last-modified`/ETag (не рекомендов.).
- C) Оставить `updated_at`, но удалить purge и чистить только по `/ingest/stats`-активности.

Рекомендация: A.

### N-02 ✅ — [MEDIUM] Кэш `history:v1` без steamId — межкаacc-утечка истории

> Закрыто 14.12.2026, коммит `348f6c1`. Решение: A — ключ
> `history:v2:${steamId}:${apiKeyHash}:${storeCc}` (`lib/history.ts:10-12`, конвенция как у
> `accountstats:v1`); префикс поднят v1→v2 по конвенции смены формата ключа (как `upcoming:v8`,
> `earlyaccess:getitems:v3`), старые записи не читаются и протухают по TTL 30 мин.
> Тест: `tests/history-cache-key.test.ts` (красный до патча: аккаунт B получал игры аккаунта A
> при общем API-ключе; зелёный после; полный `npm run check` exit 0: 486/486 TS + 41/41 bridge).

**Пример на практике:** два пользователя одного деплоя используют один и тот же Steam API
ключ (ключ скопировали/разделяют). Пользователь A открывает History — история строится и
клацается в `history:v1:<keyHash>:<storeCc>`. Пользователь B (другой steamId, тот же ключ и
storeCc) открывает History — cacheGet попадает в тот же ключ → B видит СПИСОК ИГР И PLAYTIME
пользователя A. Все прочие per-user кэши включают steamId (`accountstats:v1:<steamId>:…`,
`ownedCacheKey(steamId,…)`, `manualDetails:v1:<steamId>:…`) — history исключение.

- Код: `lib/history.ts:10-11` (cacheKey), `:22`;对比 `lib/account-stats.ts:36`, `lib/steam.ts:281`.

Решения:
- A) Включить steamId в ключ: `history:v1:${steamId}:${apiKeyHash}:${storeCc}`.
- B) Убрать кэш истории совсем (пересчёт из library-кэшей дешёв) — проще, но дороже по CPU.

Рекомендация: A.

### N-03 ❌ — [MEDIUM] Pending-onboarding cookie мержится в ЧУЖОЙ аккаунт и не чистится logout'ом

> Отклонено 14.12.2026 решением владельца (wont-fix, вариант C). Баг реален и подтверждён
> по коду (pending-cookie TTL 15 мин мержится в user_settings нового аккаунта при логине
> в том же браузере), но владелец счёл сценарий нетипичным: продукт — личный календарь,
> общий браузер для него не характерен. Решать не будет; зафиксировано здесь как
> принятое решение.

**Пример на практике:** общий браузер. Пользователь A (не залогинен) заполнил в onboarding
Steam API ключ + proxy URL и нажал «Sign in» → pending-cookie (TTL 15 мин) сохранена, редирект
на `/auth/login`, но Steam-логин НЕ завершён (закрыл вкладку / `bad_state` / `bad_mode`).
В течение 15 минут B логинится под своим аккаунтом: в callback `known = sameUser ? current :
undefined` → `undefined`, поэтому `steamApiKey/storeCc/proxyUrl` берутся из pending'а (ЗНАЧЕНИЯ A)
и `saveSteamSession` персистит их в user_settings строку B. Трафик B теперь идёт через proxy A
(A может перехватывать), B-запросы расходуют ключ A. Logout (`destroySteamSession`) чистит
только session-cookie — pending переживает. Нонс из M-05 не помогает: pending-cookie
привязана к браузеру, а не к инициатору логина.

- Код: `app/actions/onboarding.ts:121-128` (запись pending для signed-out),
  `app/auth/callback/route.ts:44,63-68,94-102` (мерж pending в новую сессию),
  `lib/session.ts:168-177` (logout), `lib/onboarding.ts` (TTL 15 мин).

Решения:
- A) Не мержить автоматически: если при логине есть pending — после callback показать
  подтверждение («найдены настройки, введённые до логина — применить?»), применять только по яв action.
- B) Сократить TTL pending до ~2 мин и чистить его при любом завершённом логине (частично снижает окно).
- C) Wont-fix + документ (личный календарь; общий браузер — нетипичный сценарий).

Рекомендация: A.

### N-04 ✅ — [MEDIUM] `activeDeploys` и proxy-ALS не обёрнуты в `processSingleton`

> Закрыто 14.12.2026, коммит `76b9630`. Решение: A — `proxyContext` →
> `processSingleton("proxy.context", …)`, `dispatcherCache` → `processSingleton("proxy.dispatchers", …)`
> (`lib/proxy.ts:34-42`), `activeDeploys` → `processSingleton("bridge.activeDeploys", …)`
> (`app/actions/bridge.ts:61`). Эмпирическая проверка (часть B): `lib/proxy.ts` дублирован
> в 4 чанках сборки (якорь `socks5h`), `activeDeploys` — пока в 1, но конвенция закрывает
> и этот риск. Остальной plain-state проверен: константы (`MONTH_BY_PREFIX`,
> `ONBOARDING_TARGET_SET`) и TTL-кэши UI (`calendar-bridge.ts:27,67` — дубляж = лишний fetch,
> некорректности нет) — не тронуты.
> Тест: `tests/module-state-singleton.test.ts` (красный до патча, зелёный после;
> полный `npm run check` exit 0: 488/488 TS + 41/41 bridge).

**Пример на практике:** `activeDeploys` — plain module-level `Set` (данные «кто сейчас деплоится»).
`lib/process-singleton.ts:1-6` прямо документирует опасность: Next бандлит модуль в несколько
серверных чанков → state дублируется → in-flight dedupe молча ломается. Если это случится:
два параллельных деплоя на один хост/remoteDir проходят各自的 guard → конкурентные SSH-записи
гонятся (`deploy_in_progress`-редирект не срабатывает). Аналогично `lib/proxy.ts:33-40`:
ALS `proxyContext` + `dispatcherCache` plain — при дубляже чанков `runWithProxyContext` в одном
чанке и `proxiedFetch` в другом видят разные store'ы → proxy молча НЕ применяется (запросы
уходят напрямую; связано с N-10). Весь остальной in-flight state репо singleton-из
(`steam.ts:95,98-99,168`, `upcoming.ts:41`, `wishlist.ts:238`, `early-access.ts:21`,
`app-details-retry.ts:65`, `steam-rate-limit.ts:24`).

- Код: `app/actions/bridge.ts:60,69-77,166-174`; `lib/proxy.ts:33-40`; `lib/process-singleton.ts:1-6`.

Решения:
- A) Обернуть в processSingleton по конвенции: `processSingleton("bridge.activeDeploys", () => new Set<string>())`,
  то же для proxyContext/dispatcherCache (проверить и остальные plain-state).
- B) Сначала проверить фактически: `next build` + подсчёт вхождений `activeDeploys`/`new AsyncLocalStorage`
  по `.next/server/chunks/*`; дубляжа нет — wont-fix.

Рекомендация: A (однострочники, конвенция уже есть; проверку из B можно сделать Alongside).

### N-05 ✅ — [MEDIUM-LOW] Force-refresh wishlist total не перезагружает owned-игры

> Закрыто 14.12.2026, коммит `c60a45c`. Решение: B (выбор владельца, не рекомендованная A) —
> в refresh-ветке `ownedAppIdsForSession` перед `getOwnedGames` удаляется owned-ключ
> (`deleteCacheByExactOrPrefix(ownedCacheKey(steamId, apiKey))`, `lib/wishlist-total-cache.ts:56-59`):
> cache miss → свежая загрузка с Steam → cacheSet; dedupe (`pendingOwned`) сохранён, экспортировать
> ничего не пришлось.
> Тест: `tests/wishlist-total-owned-refresh.test.ts` (красный до патча: после force-refresh count=1 —
> купленная игра остаётся в сумме, owned-кэш не тронут; зелёный после: count=0 и owned-кэш
> перезалит со Steam; полный `npm run check` exit 0: 489/489 TS + 41/41 bridge).

**Пример на практике:** пользователь купил игру из вишлиста и нажал «Refresh» у счётчика.
Force-путь перезагружает aggregate и wishlist, но owned-множество идёт через
`getOwnedGames(steamId, apiKey)` → `loadWithCacheAndDedupe` с fresh-кэшем 10 мин → owned НЕ
обновляется. Купленная игра всё ещё считается не-owned и остаётся в сумме — счётчик показывает
старую цифру, пользователь думает, что refresh сломан. До 10 минут.

- Код: `lib/wishlist-total-cache.ts:48-66` (ownedAppIdsForSession), `:213`;
  `lib/steam.ts:275-288` (getOwnedGames → loadWithCacheAndDedupe, refresh-параметра нет);
  `lib/cached-dedupe.ts:26` (cache hit первым).

Решения:
- A) В ownedAppIdsForSession при refresh=true: прямой fetchOwnedGames + cacheSet (bypass чтения кэша).
- B) Перед force-обновлением удалять owned cache key (`deleteCacheByExactOrPrefix`).
- C) Принять устаревание до 10 мин (задокументировать).

Рекомендация: A.

### N-06 ✅ — [MEDIUM-LOW] Transient-провал appdetails пиннится как `null` на 24 ч для manual-игр

> Закрыто 14.12.2026, коммит `226294d`. Решение: A + C (по рекомендации, выбор владельца).
> A: `enrichManualOnlyGames` кэширует в `manualDetails:v1:` только confirmed-null — для каждого
> null-appid проверяется appdetails-кэш (`cacheGetMany(appDetailsCacheKey(...))`: транзиентный
> miss там не хранится, TTL 0, а confirmed-негатив лежит 5 мин), транзиентный провал не пиннится
> и карточка долечивается на следующем рендере (`lib/manual-game-details.ts:56-73`).
> C: `onAppDetailsRetrySucceeded` инвалидирует ещё и `manualDetails:v1:<steamId>`
> (`lib/steam.ts:500-504`); префикс вынесен в `MANUAL_DETAILS_CACHE_PREFIX` (`lib/steam-core.ts:16`).
> Тест: `tests/manual-details-transient.test.ts` (оба красные до патча: null пиннился, после
> успешного retry запись выживала; зелёные после; полный `npm run check` exit 0: 491/491 TS + 41/41 bridge).

**Пример на практике:** manual EA-карточка без collected-противовеса; appdetails для её appid
транзиентно падает (429/5xx) → `fetched.get(appid) ?? null` → `null` клацается в
`manualDetails:v1:<steamId>:<appid>` на 24 ч. Retry-queue позже успешно добирает appdetails и
инвалидирует `upcoming:`/`wishlist:` (onAppDetailsRetrySucceeded) — но НЕ `manualDetails:v1:`,
поэтому карточка остаётся пустой до 24 ч даже после успешного ретрая.

- Код: `lib/manual-game-details.ts:49-71` (`?? null`, TTL `MANUAL_DETAILS_TTL_MS = 24ч`, `:9`);
  `lib/steam.ts` (onAppDetailsRetrySucceeded — инвалидирует только UPCOMING/WISHLIST-префиксы).

Решения:
- A) Не кэшировать transient-провалы (кэшировать только confirmed null); transient → пропуск, дождаться retry queue.
- B) Кэшировать transient-null с коротким TTL (~60 с).
- C) Добавить `manualDetails:v1:<steamId>:` в список инвалидации onAppDetailsRetrySucceeded.

Рекомендация: A + C.

### N-07 ✅ — [MEDIUM-LOW] Reconcile протекает устаревшим `releaseTime` в текущий рендер и ICS

> Закрыто 14.12.2026, коммит `ad81bf3`. Решение: A (выбор владельца, по рекомендации).
> Возврат — `{ ...entry, releaseDate: real, releaseTime: undefined }` (старое время больше не
> протекает в `epochFromWallClock` этого прохода рендера и первого ICS-фида); при `ok === false`
> пушится исходный entry, так что UI и DB остаются согласованы при сбое записи
> (`lib/manual-release-dates.ts:140-146`).
> Тест: `tests/manual-release-reconcile.test.ts` (оба красные до патча: возврат с `releaseTime:
> "20:00"`; при упавшей записи в DB (BEFORE UPDATE trigger с RAISE(ABORT)) UI получал новую дату;
> зелёные после; полный `npm run check` exit 0: 493/493 TS + 41/41 bridge).

**Пример на практике:** manual-дата 2026-06-01 с временем 20:00 (EA-игра). Steam сообщает
реальный релиз 2026-06-03 10:00 PT (earlyAccess=false, ts в прошлом). reconcile персистит
`releaseDate=2026-06-03, releaseTime=NULL` — но возвращает `{ ...entry, releaseDate: real }`
СО СТАРЫМ `releaseTime: "20:00"`. Этот проход рендера и первый ICS-фид после reconcile
считают `epochFromWallClock("2026-06-03", "20:00", tz)`: карточка и событие в Google показывают
20:00 вместо реальных 10:00 PT. Следующая загрузка страницы (из DB) — уже правильно, т.е.
ошибка живёт ровно один проход. Дополнительно: при `ok === false` (DB-запись упала) entry всё
равно пушится в результат — UI показывает новую дату, DB хранит старую, при перезагрузке дата
«откатывается».

- Код: `lib/manual-release-dates.ts:131-142` (`:138` персистит null; `:140-141` return spread
  со старым releaseTime + push даже при `!ok`).

Решения:
- A) Возвращать `{ ...entry, releaseDate: real, releaseTime: undefined }`; пушить entry только при `ok`,
  иначе — исходный entry.
- B) Минимально: только `releaseTime: undefined` в возврате.

Рекомендация: A.

### N-08 ✅ — [MEDIUM-LOW] `shiftedReleaseTs` — сдвиг на целые сутки ломает wall-clock через DST

> Закрыто 14.12.2026, коммит `5972d65`. Решение: A (выбор владельца, по рекомендации).
> `shiftedReleaseTs` теперь берёт wall-clock время исходного `releaseTs` в том же tz
> (`localTimeFromTs(ts, tz)`) и пересчитывает его через
> `epochFromWallClock(manualDate, wallTime, tz)` на новую ячейку (`lib/manual-release-dates-core.ts:144-145`,
> вызов с `tz` на `:169`) — 08:00 остаётся 08:00 через границу DST; старый арифметический
> сдвиг `ts + shift * 86_400` остался только как фолбэк при неудачном пересчёте.
> Тесты: `tests/ics-manual-release-dates.test.ts` (+2 DST-кейса: spring forward 08:00 PST→PDT,
> fall back 08:00 PDT→PST; существующий ассерт, хардкодивший сырую арифметику через DST, обновлён
> на wall-clock-сохранение), `tests/manual-release-shift.test.ts` (3 ассерта обновлены — фикстура
> пересекала границу DST 14.03.2027); полный `npm run check` exit 0: 495/495 TS + 41/41 bridge.

**Пример на практике:** реальный релиз 2026-03-07 08:00 America/Los_Angeles (PST = 16:00Z).
Пользователь тащит карточку в ячейку 2026-03-09 (DST в США начался 8 марта).
`shiftedReleaseTs`: `ts + 2 * 86_400` = 2026-03-09T16:00Z — это 09:00 PDT, а не обещанные
08:00 (комментарий `manual-release-dates-core.ts:129-131`: «08:00 stays 08:00»). Обратное
направление (осень→зима): 2026-10-31 08:00 PDT (15:00Z) + 2 дня = 2026-11-02T15:00Z = 07:00 PST.
Drift уходит в timed DTSTART (ICS → Google), ReleaseCountdown и отображение.

- Код: `lib/manual-release-dates-core.ts:129-142` (комментарий + `ts + shift * 86_400`), применение `:165`.

Решения:
- A) Сдвигать wall-clock дату+время и ре-резолвить через `epochFromWallClock(newDate, timeHHMM, tz)`
  (функция уже есть в `lib/release-time-core.ts`).
- B) Принять ±1ч drift дважды в год, поправить комментарий (документировать).

Рекомендация: A.

### N-09 ✅ — [MEDIUM-LOW] «Today» считается в UTC, а карточки расставлены в таймзоне пользователя

> Закрыто 14.12.2026, коммит `84f8408`. Решение: A — полная локализация (выбор владельца;
> рекомендация карточки была B). `todayISO(tz?)` (`lib/calendar.ts`) берёт локальную дату
> через `localDateFromTs(Date.now()/1000, tz)`, без tz — как раньше UTC; `parseMonth(raw, tz?)`
> + `defaultMonth` (`lib/display-mode-core.ts`) — дефолтный месяц и верхняя граница окна по
> локальному «сегодня»; `MonthTodayLink` получил prop `tz` (`components/MonthNav.tsx`);
> `CalendarFeed` передаёт tz в ring и в ссылку; `app/calendar/page.tsx` резолвит tz до
> `parseMonth(sp.month, tz)`; `collectUpcoming` — `options.tz` (`lib/upcoming.ts`),
> `collectCalendarFeed` прокидывает tz; `getHomeStats(session, tz?)` + `app/api/home/route.ts`
> резолвит tz; `getWishlistTotalForSession` — `options.tz` (ключ агрегат-канша совпадает с
> `collectUpcoming`), tz прокидывают `AppHeader` и `app/api/wishlist-total/route.ts`.
> Тест: `tests/today-localized.test.ts` (todayISO: UTC без tz / Auckland offset+IANA —
> 2026-05-31T13:00Z → «2026-06-01», симметрия LA; parseMonth: локальный дефолт + окно;
> сквозная передача tz), `tests/next-headers-stub.mjs` + resolver для route-тестов,
> ассерт `calendar-side-panel` обновлён; полный `npm run check` exit 0: 498/498 TS + 41/41 bridge.

**Пример на практике:** пользователь Auckland (UTC+12/13). Момент 2026-05-31T13:00Z =
2026-06-01 01:00 local. `todayISO()` = «2026-05-31» (UTC): today-ring подсвечивает 31 мая,
дефолтный месяц в `parseMonth` — май, «Today»-ссылка MonthNav — май. Но карточка игры,
выходящей в этот момент, размещается через `shiftReleaseDatesToLocal` в ячейку 1 ИЮНЯ.
Реальный «сегодня» пользователя (1 июня) не помечено и может быть даже не видимым месяцем.
Симметрично для UTC−X вечером. У границы месяца расхождение на целые сутки.

- Код: `lib/calendar.ts:156-158` (`todayISO`); `lib/display-mode-core.ts:37-40` (`getUTCFullYear/getUTCMonth`);
  потребители: `components/CalendarFeed.tsx:95`, `components/MonthNav.tsx:72-76`, `lib/upcoming.ts:60`,
  `lib/home-stats.ts:20`, `lib/wishlist-total-cache.ts:113`; размещение — `lib/release-time-core.ts` (shiftReleaseDatesToLocal).

Решения:
- A) Локализовать today/дефолтный месяц по tz пользователя (cookie `ui_tz` / saved offset) во всех перечисленных потребителях.
- B) Частично: только today-ring + MonthNav «Today» (визуально заметная часть).
- C) Принять UTC-«сегодня» как системное константу, задокументировать.

Рекомендация: B (A — инвазивный рефактор нескольких call sites).

### N-10 ✅ — [MEDIUM-LOW] `proxiedFetch` fail-open: прокси-настройка есть, запросы уходят напрямую

> Закрыто 14.12.2026, коммит `83adb08`. Решение: A (fail-closed, выбор владельца; рекомендация
> карточки тоже была A). `getProxyDispatcher` (`lib/proxy.ts`) при сбое построения теперь бросает
> `proxy_dispatcher_unavailable` (с `cause`) вместо возврата undefined; fallthrough в `proxiedFetch`
> (`if (!dispatcher) return fetch(input, init)`) удалён. Билдер вынесен в `buildProxyDispatcher` +
> test-seam `setProxyDispatcherBuilderForTests` (помечен по конвенции репозитория). Поведение:
> прокси настроен и диспетчер не построен → запрос видимo падает (500/ошибка экшена/лог бриджа),
> Steam-запросы не уходят с реальным IP; без прокси — прямой fetch как раньше.
> Тест: `tests/proxy.test.ts` — 2 теста N-10 (fail-closed: билдер бросает → rejects, мок-fetch не
> вызван; guard без прокси: прямой fetch), красный подтверждён до фикса; полный `npm run check`
> exit 0: 500/500 TS + 41/41 bridge.

**Пример на практике:** пользователь настроил proxy специально, чтобы скрыть IP/регион от Steam.
`new ProxyAgent(...)`/`Socks5ProxyAgent(...)` бросает исключение (edge-case URI, исчерпание
ресурсов) → `getProxyDispatcher` ловит, пишет только logDebug (выключен без APP_DEBUG) и
возвращает undefined → `proxiedFetch` делает fallthrough в обычный `fetch(input, init)`:
ВСЕ Steam-запросы сессии уходят с реальным IP пользователя, без единого сигнала. Провал не
кэшируется → rebuild на каждый запрос.

- Код: `lib/proxy.ts:113-136` (build + catch), `:139-149` (`:146-147`: `if (!dispatcher) return fetch(input, init)`).

Решения:
- A) Fail-closed: proxy настроен, dispatcher не построен → throw (запрос видимo падает, IP не течёт).
- B) Оставить fail-open, но сигнализировать пользователю (баннер/flash «Proxy недоступен — запросы идут напрямую»).
- C) Fail-open + кэшировать провал на короткий TTL + warn-лог.

Рекомендация: A (proxy настраивают именно ради приватности).

### N-11 ✅ — [MEDIUM-LOW] `shouldUseSecureSessionCookie` верит `x-forwarded-proto` раньше fail-closed проверки AUTH_BASE_URL

> Закрыто 14.12.2026, коммит `d371196`. Решение: A (выбор владельца; рекомендация карточки тоже
> была A). В `shouldUseSecureSessionCookie` (`lib/requestOrigin.ts`) ветка `x-forwarded-proto`
> исполняется только при `NODE_ENV !== "production"`: в production флаг Secure определяется лишь
> `COOKIE_SECURE`/`AUTH_BASE_URL`, а при их отсутствии срабатывает fail-closed throw
> `getExternalOriginFromHeaders` — вместо возврата false от атакующего `x-forwarded-proto: http`
> (proxy re-set'ил session-cookie без Secure на каждом запросе) и вместо 500 без заголовка.
> Тест: `tests/request-origin-host.test.ts` — 3 теста N-11 (prod fail-closed при наличии
> `x-forwarded-proto: http`; `COOKIE_SECURE`/`AUTH_BASE_URL` решают в prod; вне prod заголовок
> остаётся доверенным), красный подтверждён до фикса; полный `npm run check` exit 0:
> 503/503 TS + 41/41 bridge.

**Пример на практике:** prod-деплой без `AUTH_BASE_URL`, напрямую доступный (ровно тот случай,
который ограждает throw в `getExternalOriginFromHeaders`). Запрос с заголовком
`x-forwarded-proto: http` (при прямом экспозиции его ставит сам атакующий): функция возвращает
`false` до того, как дойдёт до throw → proxy ре-сетит session-cookie на КАЖДОМ запросе без
флага `Secure` → cookie едет по plain HTTP. Без заголовка — throw внутри proxy → 500 на всех
запросах с session-cookie (app-wide crash вместо per-route деградации). Требует мисконфигурации,
но порядок явно неверный.

- Код: `lib/requestOrigin.ts:47-61` (порядок: COOKIE_SECURE → AUTH_BASE_URL → x-forwarded-proto `:55-56` → throw `:58`); потребитель `lib/proxy.ts:20`.

Решения:
- A) Поменять порядок: в production решать только по AUTH_BASE_URL/COOKIE_SECURE; x-forwarded-proto — лишь вне production.
- B) Оставить + задокументировать сценарий мисконфигурации.

Рекомендация: A.

### N-12 ✅ — [LOW] Регенерация feed/homepage токенов неатомарна (DELETE+INSERT без транзакции)

> Закрыто 14.12.2026, коммит `a00e884`. Решение: A (выбор владельца; рекомендация карточки тоже
> была A). `createCalendarFeedToken` / `createHomepageApiToken` (`lib/auth-store.ts`): delete+insert
> завёрнуты в одну `withTransaction` (токен/шифротекст считаются до транзакции, внутри —
> `db.prepare(...).run` по образцу `removeEarlyAccessBlacklist`); при сбое insert — ROLLBACK, старый
> токен остаётся живым (ICS URL не отзывается навсегда, bridge-деплой не теряет snapshot молча).
> Тест: `tests/feed-token-atomic.test.ts` — 2 теста (BEFORE INSERT trigger с RAISE(ABORT) на
> `calendar_feeds` / `homepage_api_tokens`: create возвращает undefined, старый токен читается
> геттером), красный подтверждён до фикса; полный `npm run check` exit 0: 505/505 TS + 41/41 bridge.

**Пример на практике:** пользователь жмёт «Create feed token», когда запись в DB временно
недоступна (disk full, SQLITE_BUSY сверх ретраев): `DELETE_FEED_SQL` проходит (старый токен
стёрт), `INSERT_FEED_SQL` падает → функция возвращает undefined. Раньше работавший ICS URL
пользователя отозван НАВСЕГДА, экшен рапортит общую неудачу; bridge-деплой теряет initial
snapshot push без ошибки. Тот же паттерн у homepage-токена.

- Код: `lib/auth-store.ts:585-604` (createCalendarFeedToken), `:620-640` (createHomepageApiToken);
  `withTransaction` уже есть в `lib/sqlite.ts`.

Решения:
- A) Обернуть delete+insert в `withTransaction`.
- B) Сначала insert нового, потом delete старого — возможен только если схема не запрещает две строки
  (уникальность steam_id); проверить схему.

Рекомендация: A.

### N-13 ✅ — [LOW] Settings-POST роуты: 500 на не-форме и ложный «saved» при отвергнутом значении

> Закрыто 14.12.2026, коммит `a00ec1f`. Решение: A (выбор владельца; рекомендация карточки тоже
> была A). Все пять Settings-POST роутов (`/auth/tz-offset`, `/auth/lang`, `/auth/calendar-bg`,
> `/auth/calendar-card-scale`, `/theme`) оборачивают `req.formData()` в try/catch → `400
> invalid_form` (по образцу proxy-image) вместо необработанного TypeError/500. У tz-offset и
> calendar-card-scale `?saved=` ставится только при успешной записи: `?saved=<target>` либо
> `?saved=<target>-failed` (по образцу FAILED_SETTINGS_TARGETS из settings-экшенов); на /settings
> добавлены красные flash-блоки `tz-offset-failed` / `card-scale-failed`.
> Тест: `tests/settings-post-routes.test.ts` — 4 теста (все пять роутов отвечают 400 на не-форму;
> отвергнутое значение tzOffset/scale → -failed-таргет; flash-блоки на странице), красный
> подтверждён до фикса; обновлены якорные ассерта (`action-failure-targets` — счётчик failed
> 7→9; `calendar-card-scale` — ternary); тест-инфра: resolver получил JSON load-hook и bare
> `@/`-кандидаты, `session-stub` — экспорт `requireSteamSession`. Полный `npm run check` exit 0:
> 509/509 TS + 41/41 bridge.

**Пример на практике:** (a) POST с не-форм content-type (бот/криволиент) на `/auth/tz-offset` →
`await req.formData()` бросает необработанный TypeError → 500 + stack в логах вместо 400.
(b) POST с `tzOffset=abc` и referer `/settings` → normalize вернул undefined, ничего не
сохранено, но редирект на `?saved=tz-offset` → на /settings зелёный flash «Applied» — ложный
успех. Тот же паттерн в lang / calendar-bg / calendar-card-scale / theme. Из UI недостижимо
(fixed `<select>`), поэтому LOW; в `app/actions/settings.ts` уже есть паттерн `-failed`-таргетов.

- Код: `app/auth/tz-offset/route.ts:11` (formData), `:18-26` (безусловный saved-редирект);
  `app/auth/lang/route.ts:12`; `app/auth/calendar-bg/route.ts:11`;
  `app/auth/calendar-card-scale/route.ts:11,18-26`; `app/theme/route.ts:21`;
  контраст: `app/actions/settings.ts:10-17,95-98` (FAILED_SETTINGS_TARGETS).

Решения:
- A) try/catch formData → 400; `?saved=` только при успешном сохранении, иначе `?saved=<target>-failed` (по образцу settings-экшенов).
- B) Минимально: 400 на ошибке formData, редиректы не трогать.

Рекомендация: A.

### N-14 ✅ — [LOW] `/api/debug/download-params` без аутентификации при `APP_DEBUG=1` (в т.ч. в prod)

> Закрыто 14.12.2026, коммит `3550e98`. Решение: вариант A — `requireSteamSession()` даже когда debug включён: без сессии 401 `{ok:false, reason:"unauthorized"}`; порядок проверок сохранён (debug off → 404 `debug_disabled` первым, чтобы не раскрывать существование роута). Выбор владельца: A (карточка рекомендовала C — NODE_ENV-gate не добавлен по явному решению). Тест: `tests/debug-params-auth.test.ts` (3 теста: 401 без сессии при включённом debug, 200+downloadParams с сессией, 404 при выключенном debug). Полный `npm run check` exit 0: 512/512 TS + 41/41 bridge.

**Пример на практике:** оператор ставит `APP_DEBUG=1` в prod для отладки логов (APP_DEBUG
питает logDebug везде) → эндпоинт становится публично доступным без сессии/bearer: отдаёт
внутренние tuning-параметры (concurrency, timeouts, retry caps) и живую статистику retry-queue —
единственный `/api/*` роут без аутентификации. GET имеет side effect: `configureSteamAppDetailsRetry()`.

- Код: `app/api/debug/download-params/route.ts:8-19`; `lib/steam-core.ts:166-168`
  (`DOWNLOAD_PARAMS_DEBUG` → fallback `APP_DEBUG`).

Решения:
- A) Требовать сессию (`requireSteamSession`) даже когда debug включён.
- B)额外 gate: вне production только (NODE_ENV check поверх env).
- C) И A, и B.

Рекомендация: C.

### N-15 ✅ — [LOW] `accountstats:v1` никогда не инвалидируется — счётчики устаревают до 30 мин

> Закрыто 14.12.2026, коммит `4bfe589`. Решение: вариант A — общий хелпер `accountStatsCachePrefix(steamId)` (`lib/account-stats-core.ts`; конвенция: префикс без завершающего двоеточия — `deleteCacheByExactOrPrefix` сам добавляет `:%`) и инвалидация на всех четырёх путях редактирования: `addEarlyAccessBlacklist`/`removeEarlyAccessBlacklist` и `setManualReleaseDate`/`removeManualReleaseDate` (при успешной записи); `reconcileManualReleaseDates` покрыт через `setManualReleaseDate`. Конструкция ключа в `lib/account-stats.ts` использует тот же хелпер — без расхождения строк. Тест: `tests/accountstats-invalidation.test.ts` (4 теста: инвалидация на каждом пути + ключи соседнего steamId не затронуты). Полный `npm run check` exit 0: 516/516 TS + 41/41 bridge.

**Пример на практике:** пользователь добавил игру в EA-blacklist (или поменял manual-дату) →
счётчики AccountStatsButton (blacklisted/manualDates) остаются старыми до 30 минут:
`accountstats:v1:<steamId>:…` не инвалидируется ни на одном пути редактирования (в отличие от
`upcoming:`/`wishlist:`, которым инвалидацию добавили в L-07).

- Код: `lib/account-stats.ts:10` (STATS_TTL_MS = 30 мин), `:36-53` (cache без инвалидации;
  grep `deleteCache.*accountstats` — пусто); инвалидация есть только в onAppDetailsRetrySucceeded.

Решения:
- A) `deleteCacheByExactOrPrefix("accountstats:v1:<steamId>:")` на add/remove blacklist и add/remove manual date.
- B) Сократить TTL до ~5 мин.
- C) Принять (косметические счётчики).

Рекомендация: A.

### N-16 ✅ — [LOW] EA-session: возвращённый `steam_api`-результат кэшируется на полный OWNED_TTL вместо negative TTL (агентный репорт)

> Закрыто 14.12.2026, коммит `1fb243f`. Решение: вариант A — поведение сначала подтверждено тестом (красный: `steam_api`-результат кэшировался на 600000ms вместо ~60s): `startEarlyAccessSessionBuild` теперь кэширует с `result.ready ? EARLY_ACCESS_OWNED_TTL_MS : EARLY_ACCESS_NEGATIVE_TTL_MS` — все `ready:false` результаты (включая возвращённый билдером `steam_api`, `lib/early-access.ts:124-137`) получают 60-секундный negative TTL вместо 10 минут. Тест: `tests/ea-session-ttl.test.ts` (2 теста: steam_api → negative TTL; ready:true → полный owned TTL как гард от перекоррекции). Полный `npm run check` exit 0: 518/518 TS + 41/41 bridge.

**Пример на практике:** билд EA-сессии возвращает результат `ready:false` c reason
`steam_api`/partial (не throw) → он кэшируется на полный `EARLY_ACCESS_OWNED_TTL_MS` (~10 мин),
тогда как thrown error кэшируется на ~60-секундный `EARLY_ACCESS_NEGATIVE_TTL_MS`.
Транзиентный сбой Steam → EA-панель пустая/устаревшая на 10 мин вместо 1.
ВНИМАНИЕ: находка агентная, line-рефы при беглом просмотре консистентны, глубоко не прогонялась —
при взятии в работу сначала подтвердить поведение тестом.

- Код: `lib/early-access.ts:193-215` (`:196` cacheSet(result, OWNED_TTL) — включая non-ready;
  `:208` cacheSet(failed, NEGATIVE_TTL)), `:230-244` (snapshot отдаёт cached non-ready).

Решения:
- A) Унифицировать: все `ready:false` результаты кэшировать с NEGATIVE_TTL.
- B) Оставить как есть (после подтверждения, что так задумано).

Рекомендация: A (после подтверждения).

### N-17 ✅ — [LOW] Русское «мая» (и «мае») не парсится — день теряется, игра деградирует в year-only

> Закрыто 14.12.2026, коммит `d40afcc`. Решение: вариант A — в `MONTH_BY_PREFIX` добавлены «мая» → 5 и «мае» → 5 (сразу после «май»); `monthNumber` срезает 3 символа, обе формы матчатся точно. Май — единственный сбой среди genitive/prepositional (января→янв, июня→июн, сентября→сен… проходят). Тест: блок N-17 в `tests/release-dates.test.ts` («5 мая 2026» → 2026-05-05 [до фикса: null — день терялся], гарды «5 июня 2026» и month-year-формы «мае 2026»/«в мае 2026» остаются year-only как раньше). Полный `npm run check` exit 0: 519/519 TS + 41/41 bridge.

**Пример на практике:** русская витрина Steam: wishlist `custom_release_date_message` =
«5 мая 2026». `DAY_MONTH_YEAR_RE` матчится (кириллица в диапазоне), но
`monthNumber("мая")` → `slice(0,3)` = «мая» ≠ «май» (ключ map) → undefined; `MONTH_YEAR_RE`
не матчится (начинается с цифры) → fallbackYear → `{ date: null, year: 2026 }`: игра уходит из
ячейки календаря в year-only/TBD, конкретный день потерян. Предложный падеж «мае» («в мае 2026»)
— аналогично. Все остальные месяцы genitive проходят (января→янв, июня→июн, сентября→сен,
декабря→дек…) — проверено node-арифметикой: май — единственный сбой.

- Код: `lib/release-dates.ts:30-56` (MONTH_BY_PREFIX — только именительный «май»), `:57-58`
  (monthNumber slice(0,3)); цепочка fallback'ов в `parseSteamDateInfo`.

Решения:
- A) Добавить в map «мая»/«мае» → 5 (при желании — все genitive/prepositional варианты для полноты).
- B) Матчить по первым 2 символам («ма» уникально для мая) — короче, но хруплее.

Рекомендация: A.

### N-18 ✅ — [LOW] Reconciled manual-дата = календарный день PT и пропускает локальный сдвиг

> Закрыто 14.12.2026, коммит `812ef39`. Решение: вариант A — PT-день принят как канонический «день релиза» (конвенция Steam), изменения поведения нет. Задокументировано: doc-комментарий `realReleaseDateFor` (`lib/manual-release-dates-core.ts`) + пункт в `docs/CODE_OVERVIEW.md`. Поведение уже закреплено тестами: PT-день — `tests/manual-release-date-reconcile.test.ts:12` (L-04 «takes the day in the store zone, not UTC»); пропуск manual в `shiftReleaseDatesToLocal` — `tests/release-time-core.test.ts:147` (manual-игры сохраняют дату). Полный `npm run check` exit 0: 519/519 TS + 41/41 bridge.

**Пример на практике:** реальный релиз 2026-06-01 01:00 UTC = 2026-05-31 18:00 PT. reconcile
сохраняет 2026-05-31 (PT-день через `realReleaseDateFor`, `STORE_UTC_ZONE =
America/Los_Angeles`). Пользователь UTC+3 видит карточку 31 мая, хотя для него момент релиза —
1 июня 04:00; не-manual игра с тем же ts была бы сдвинута `shiftReleaseDatesToLocal` на 1 июня
(manual-записи с `dateSource:"manual"` пропускются). Пограничная inconsистентность для релизов
в окне 00:00–07:00 UTC у восточных пользователей.

- Код: `lib/manual-release-dates-core.ts:61-69` (realReleaseDateFor), `:164` (dateSource manual);
  `lib/release-time-core.ts:15` (STORE_UTC_ZONE), `:143` (пропуск manual в сдвиге).

Решения:
- A) Принять: PT-день — канонический «день релиза» (конвенция Steam); задокументировать в CODE_OVERVIEW/комментарии.
- B) Реconcile в tz пользователя — серверный reconcile без пользовательского контекста; потребует per-user-кэша, сложно.

Рекомендация: A.

### N-19 ✅ — [LOW, латентно] Dedupe bridge-пуша мёртв: DTSTAMP меняется на каждом билде

> Закрыто 14.12.2026, коммит `b347579`. Решение: вариант A — dedupe починен: новый экспортируемый `icsContentHash` (`lib/ical.ts`) хэширует ICS после фильтрации строк `DTSTAMP:`, мост (`lib/calendar-bridge.ts:162`) считает хэш через него; ветка `unchanged` теперь достижима при идентичном содержимом. Тест: `tests/ics-content-hash.test.ts` (3 теста: стабильный хэш при разных `generatedAt`, разные игры → разные хэши, мост использует helper). Полный `npm run check` exit 0: 522/522 TS + 41/41 bridge.

**Пример на практике:** каждый `buildIcsCalendar` вставляет `DTSTAMP` с точностью до секунды
от `new Date()` → SHA-256 всего ICS отличается всегда →短路 `if (!force && deployment.lastHash ===
hash) return "unchanged"` недостижим (кроме совпадения в пределах секунды). Сейчас все 4 вызова
и так передают `force: true` — ветка мёртвая. Латентный баг: если кто-то уберёт force, dedupe
не будет работать, и Google будет re-download'ить полный ICS после каждого пуша.

- Код: `lib/ical.ts:45,124,163` (icsStamp/DTSTAMP); `lib/calendar-bridge.ts:152` (`new Date()`),
  `:162-167` (hash + unchanged-ветка); вызовы: `app/actions/bridge.ts:148,245,266`, `app/actions/calendar-feed.ts:40`.

Решения:
- A) Хэшировать ICS без строки DTSTAMP (исключить её при хэшировании) — dedupe заработает.
- B) Удалить мёртвую ветку + комментарий (упрощение).
- C) Оставить как есть.

Рекомендация: A (если dedupe нужен) или B (если нет).

### N-20 ✅ — [LOW-MEDIUM] GameCard: × и drag-out глотают провал DELETE без фидбека

> Закрыто 14.12.2026, коммит `fb9e863`. Решение: вариант A — по образцу L-09: DELETE-поток вынесен в хук `components/use-remove-release-date.ts` (состояния `removing`/`removeFailed`, сброс ошибки на ретраи, `router.refresh()` только на success); карточка рендерит inline-баннер `role="alert"` с ключом `calendar.removeFailed` (en+ru). Заодно убран неиспользуемый параметр `event?` у `clearReleaseDate` (ни один вызов его не передавал; кнопка и drag-out делают preventDefault/stopPropagation сами). `tests/game-card-split.test.ts` переведён на проверку хука (прецедент L-09: raw-fetch живёт в хелпере), GameCard 277 < 300 строк. Тест: `tests/gamecard-remove-failed.test.ts` (3 теста). Полный `npm run check` exit 0: 525/525 TS + 41/41 bridge.

**Пример на практике:** пользователь жмёт × на manual-карточке (или тащит её из календаря):
`DELETE /api/release-date` возвращает 400 (store-ошибка — роут намеренно 400-ит, коммит `5205e25`)
или 401 → `if (response.ok) router.refresh()` не срабатывает, catch игнорирует → карточка
остаётся как была, без ошибки и Refresh: неотличимо от «в процессе»/«игнорируется». Путь дропа
получил inline-ошибку в L-09 — пути ×/drag-out не покрыты.

- Код: `components/GameCard.tsx:82-98` (clearReleaseDate), `:108-112` (× кнопка), `:141-145` (drag-out).

Решения:
- A) По образцу дропа: состояние `removeFailed` + inline-ошибка на карточке (состояние `removing` уже есть).
- B) Глобальный flash/toast.
- C) Всегда делать router.refresh() (юзер увидит, что карта не исчезла — слабый фидбек).

Рекомендация: A.

### N-21 ✅ — [LOW] Escape игнорирует IME-композицию вне ModalOverlay (use-dismiss + HistoryView)

> Закрыто 14.12.2026, коммит `95e8024`. Решение: вариант A — guard `isComposing` перед Escape-веткой в двух местах по образцу L-10: `components/use-dismiss.ts:10` (`if (event.isComposing) return;` — нативное событие) и `components/HistoryView.tsx:185` (`if (e.nativeEvent.isComposing) return;` — у синтетического `React.KeyboardEvent` в @types/react 19.3.3 нет `isComposing`, берём из nativeEvent). Тест: `tests/escape-ime-composing.test.ts` (2 теста: guard существует и стоит до ветки Escape в обоих файлах). Полный `npm run check` exit 0: 527/527 TS + 41/41 bridge.

**Пример на практике:** (a) пользователь вводит SSH host в deploy-форме внутри popover
подписки через IME и жмёт Escape отменить композицию → handler `use-dismiss`
(`if (event.key === "Escape") onClose()`) закрывает ВЕСЬ popover — interaction уничтожен
(черновик жив в sessionStorage, но контекст потерян). (b) В поиске HistoryView Escape во время
IME-композиции → `setQuery(""); setSearchOpen(false)` — введённый запрос стирается. Тот же класс,
что починенный L-10, но `isComposing`-проверка есть только в `ModalOverlay.tsx:38`.

- Код: `components/use-dismiss.ts:9-11`; `components/HistoryView.tsx:184-190`; контраст `components/ModalOverlay.tsx:38`.

Решения:
- A) Добавить `if (event.isComposing) return;` в оба места (однострочники, по образцу L-10).
- B) Оставить как есть.

Рекомендация: A.

### N-22 ✅ — [LOW] Focus trap ModalOverlay течёт на Shift+Tab, когда фокус на самом dialog-контейнере

> Закрыто 14.12.2026, коммит `cccf46f`. Решение: вариант A — в Tab-handler `components/ModalOverlay.tsx:55-59` добавлена ветка `active === dialog` → `preventDefault` + `(e.shiftKey ? last : first).focus()`: Tab/Shift+Tab с самого контейнера заворачивают в first/last вместо браузерного nav из portal-узла за оверлей. Ветки outside/first↔last не тронуты. Тест: дописан в `tests/modal-overlay-a11y.test.ts` (source-скан по образцу L-10). Полный `npm run check` exit 0: 528/528 TS + 41/41 bridge.

**Пример на практике:** пользователь открывает GameModal — фокус ставится на dialog-контейнер
(`dialogRef`, `tabIndex=-1`). Сразу жмёт Shift+Tab: в handler `active === dialog` →
`dialog.contains(active)` true (contains включает себя) → «outside»-ветка пропускается; active
не равен first/last → preventDefault не вызывается → браузерный backward-nav от portal-узла (в
конце `<body>`) уводит фокус на контент ЗА оверлеем. Клавиатурный юзер вне trap'а, пока не нажмёт
Tab (следующий press возвращает фокус). Recoverable, но течь реальна.

- Код: `components/ModalOverlay.tsx:34` (dialog.focus()), `:44-66` (Tab handler), `:58-62` (contains-ветка).

Решения:
- A) Intercept-ить Shift+Tab при `active === dialog` → `last.focus()` (и Tab при active===dialog → `first.focus()`).
- B) Оставить (самолечится следующим нажатием; a11y-минор).

Рекомендация: A.

### N-23 ✅ — [LOW] Clear-href флэша теряет параметр `side` — сайд-панель отскакивает на TBD

> Закрыто 14.12.2026, коммит `f2733ec`. Решение: вариант A — `side` протащен через обе половины. Клиент: `CalendarSubscriptionMenu` принимает `side: CalendarSide`, `calendarBackPath` получает `&side=` (`:82`), prop прокинут в 4 формы (`SubscriptionLinks` ×2, `FeedCreateActions`, `BridgeDeployForm`, `BridgeActionsForms` ×3 — hidden-инпут `side`). Сервер: новый `sideFromFormData` (`lib/display-mode-core.ts`, нормализует через `parseCalendarSide`+`calendarSideQueryValue`, без значения → `undefined` → параметр не ставится = текущее поведение), `redirectFeedLink` (`app/actions/calendar-feed.ts`) и `redirectBridge` (`app/actions/bridge.ts`) ставят `side` в params; страница шлёт `side={side}` в меню. Тест: `tests/calendar-side-params.test.ts` (5 тестов); pin импорта в `tests/shared-ui-primitives.test.ts` ослаблен до regex (список импортов расширился). Полный `npm run check` exit 0: 533/533 TS + 41/41 bridge.

**Пример на практике:** пользователь на вкладке Early Access (`/calendar?month=…&view=…&side=early-access`).
Появился bridge/feed-флэш (деплой, создание токена). Закрытие popover'а (X / клик вне) →
`closeSubscription`/`closeStatus` делают `router.replace(calendarBackPath)`, а он собран как
`/calendar?month=…&view=…` БЕЗ `side` → панель прыгает на дефолтную вкладку TBD, EA-список
remeuntится и re-fetch'ится. `side` — URL-only state (дефолт «tbd», cookie нет, в отличие от `view`).
Серверные редиректы экшенов тоже теряют `side` (вкладка теряется ещё на шаг раньше) — подтверждена
клиентская половина.

- Код: `components/CalendarSubscriptionMenu.tsx:78` (calendarBackPath), `:207` (clearHref);
  `components/CalendarSubscriptionModalTrigger.tsx:37-47` (replace); `lib/display-mode-core.ts:12-16`;
  серверная половина: `app/actions/calendar-feed.ts:19-26`, `app/actions/bridge.ts:29-36`.

Решения:
- A) Протащить `side` в clearHref и в редиректы экшенов (читать из текущих searchParams).
- B) Хранить `side` в cookie (как `view`) — устойчиво к любым редиректам.
- C) Оставить как есть.

Рекомендация: A (или B, если нужна устойчивость ко всем редиректам).

### N-24 ✅ — [LOW] Кнопка Refresh wishlist — silent no-op, пока идёт фоновый polling

> Закрыто 14.12.2026, коммит `6b7901b`. Решение: вариант A — очередь force: `pendingForceRef` в `components/WishlistPriceCounter.tsx`. Guard `:50-57` при in-flight force-вызове больше не глотает: ставит `pendingForceRef=true` и сразу `setRefreshing(true)` (спиннер + disabled кнопки = немедленный фидбек); finally завершившегося запроса `:94-97` дренирует очередь через `loadTotalRef.current?.({ force: true })` (всегда свежий замыкание с актуальным requestKey); cleanup эффекта `:123` сбрасывает очередь. Пока очередь не дренирована, polling-эффект стоит на guard'е `refreshing` — конфликтов нет. Тест: дописан в `tests/header-wishlist-total.test.ts` (source-скан: guard-очередь, дренаж, сброс в cleanup). Полный `npm run check` exit 0: 534/534 TS + 41/41 bridge.

**Пример на практике:** total ещё считается: фоновый polling каждые 2.5 с
(`inFlightRef=true`), кнопка активна (disabled только по `refreshing`). Пользователь жмёт
«Refresh» → `loadTotal({force:true})` мгновенно выходит на guard
`if (!signedIn || inFlightRef.current) return;` → `refreshing` не ставится, спиннера нет, ошибки
нет — кнопка выглядит сломанной/игнорирующей. Повторные клики без эффекта, пока фоновый polling
не завершится.

- Код: `components/WishlistPriceCounter.tsx:47-56` (guard), `:143-155` (кнопка), polling-effect.

Решения:
- A) Очередь force: `pendingForceRef` — после завершения текущего запроса автоматически выполнить force-refresh.
- B) Disable кнопки на время inFlightRef (визуальный фидбек вместо тихого игнора).
- C) Оставить как есть.

Рекомендация: A.

### N-25 ✅ — [MEDIUM-LOW] Счётчик денег на вишлисте деградирует в голое «0» и теряет кликабельность

> Находка из пользовательского репорта (не из ревью 14.12.2026).
> Закрыто 15.12.2026, коммит `e80156c`. Решение: вариант A+B+C — (1) SWR-кэш вишлиста:
> `lib/wishlist-cache-core.ts:5-8` (`WISHLIST_SOFT_CACHE_TTL_MS = 30 мин` freshness для UI,
> `WISHLIST_CACHE_TTL_MS = 24 ч` жизни строки, префикс `wishlist:v3:`) и конверт
> `{v, fetchedAt, softExpiresAt, value}` (`:24-56`); stale-строка (past soft TTL) отдаётся UI как есть
> и запускает один дедуплицированный фоновой refresh (`lib/wishlist.ts:265-300`, cache-only чтение
> `readCachedWishlist` — `:302`); legacy-строки формата v2 конверт не получают → считаются промахом,
> доживают свой 10-минутный TTL и перезаписываются. (2) «цен нет» ≠ «ноль»: `emptyTotal` теперь только
> когда нечего покупать (`lib/wishlist-total-cache.ts:234`), иначе `no_prices` при актуальных данных
> (был refresh или свежий кэш) и `not_cached` при устаревших/отсутствующих (`:236-250`);
> `no_prices` добавлен в терминальные статусы (`components/wishlist-counter-status.ts:49`) — polling
> останавливается вместо бесконечных refetch. (3) owned-кэш перечитывается из Steam только при
> `force: true` (`:218`). Тесты: новые `tests/wishlist-total-no-prices.test.ts` (6) и
> `tests/wishlist-cache-consumers.test.ts` (12) на общем harness `tests/isolated-steam-cache.ts`
> (структурные guard'ы: форму строки знает только `lib/wishlist.ts`, инвалидация в `lib/steam.ts` и
> `lib/auth-store.ts` через общий префикс; `fetchWishlist` fresh/legacy/stale/dedup; `collectUpcoming`
> на кэше; `buildWishlistCounterStatus` по всем состояниям; `GET /api/wishlist-total`), расширен
> `tests/wishlist-cache.test.ts`, `tests/docs-sync.test.ts` пинит `wishlist:v3:`/soft-TTL.
> Полный `npm run check` exit 0: 557/557 TS + 41/41 smoke.

**Пример на практике:** пользователь несколько дней не заходил; вишлист содержит уже вышедшие игры.
SSR-хэдер (`components/AppHeader.tsx`, `refresh: false`) читает только кэши: строка вишлиста
(`wishlist:v2:`, TTL 10 мин) мертва, а календарный агрегат `upcoming:v8:<steamId>:<key>:<day>:<cc>`
ключуется по дню и отфильтрован `applyReleaseFilters` — вышедших игр в нём нет, значит цен на
wishlist-кандидатов нет вовсе. `computeWishlistPriceTotal` → `undefined` → раньше отдавался
`emptyTotal()` = `{ready:true, totalCents:0, currency:null, items:[]}` → в хэдере голое «0» без
валюты, не кнопка (кликабельность по `items.length > 0`, `components/WishlistPriceCounter.tsx:182`),
`totalReady` гасит polling каждые 2.5 с → состояние не самолечится и выглядит как «вишлист пуст/всё
купили», хотя деньги не посчитаны.

- Код: `lib/wishlist-total-cache.ts:229-250` (three-way return), `:218` (owned force-only);
  `lib/wishlist.ts:244-320` (чтение/запись кэша, фон); `lib/wishlist-cache-core.ts:5-56`;
  `components/wishlist-counter-status.ts:40-60`; `components/WishlistPriceCounter.tsx:127-149` (polling),
  `:182` (кнопка); `app/api/wishlist-total/route.ts:33-40` (auto-refresh по `not_cached`).

Решения:
- A) SWR-кэш вишлиста (soft 30 мин / hard 24 ч) + явный `no_prices` вместо «0» + owned только по force.
- B) Просто удлинить TTL кэша вишлиста (цена всё ещё может отсутствовать → тот же «0»).
- C) Отдавать `ready:true, totalCents:0` всегда (маскирует отсутствие цен).

Рекомендация: A (реализовано).

### N-26 ✅ — [LOW] «Все игры вишлиста ещё не вышли» деградирует в «Wishlist total unavailable» / «Refresh failed»

> Находка из пользовательского репорта (прод, 22.12.2026): 40 игр в вишлисте, ни одна не куплена и ни
> одна не вышла (у всех appdetails `coming_soon: true`, цены нет). Force-refresh работал идеально
> (логи: `wishlist.total items:40 status:complete`, `steam.getAppDetails.done missing:0`), но
> заканчивался `wishlistTotal.no_prices {buyable:40, pricesCurrent:true}` → терминальный `no_prices`:
> кнопка «unavailable», попап «Refresh failed». N-25 ввёл `no_prices` как защиту от голого «0» при
> потере цен, но не различал «цены пропали из-за сбоя» и «цен нет, потому что покупать ещё нечего».
>
> - Код: `lib/wishlist-total-cache.ts` (ветка `no_prices`), `lib/wishlist-total.ts`
>   (`isWishlistBuyableCandidate` не смотрит на цену/дату), `components/wishlist-counter-status.ts`
>   (терминальный статус), `components/WishlistPriceCounter.tsx` (клик всегда открывал попап).
>
> Решение (вариант A из обсуждения + «кнопка остаётся интерактивной»):
> 1. Сервер: новый хелпер `wishlistCandidatesAllUnreleased`/`isWishlistCandidateUnreleased`
>    (`lib/wishlist-total.ts`): кандидат гарантированно не вышел, если Steam пометил его
>    `coming_soon: true` (set строится из `wishlist.details` в `lib/wishlist-total-cache.ts`),
>    либо единственное доказательство даты — в будущем (точная дата ≥ сегодня, либо year-only
>    `steamYear` больше текущего года). Неизвестная/прошлая дата = «вышел» → `no_prices` сохраняется
>    как сигнал о проблемах с ценами (защита N-25 и существующие тесты не задеты). Если при
>    актуальных данных (`pricesCurrent`) все buyable-кандидаты невыпущенные — честный
>    `ready:true, totalCents:0` (`emptyTotal`) + лог `wishlistTotal.unreleased_only`.
> 2. Клиент: инлайн-спиннер рядом со счётчиком показывается только когда нечего покупать
>    (`(pending || refreshing) && items.length === 0`; `status.isWorking` не годится — у готового
>    нуля `ready:true` и `isWorking=false`, спиннер при force-refresh никогда бы не появился);
>    при наличии priced-игр индикация refresh живёт только в попапе (`WishlistDiscountsModal` уже
>    рисует спиннер по `refreshing`).
> 3. Кнопка в состоянии «нечего покупать» остаётся интерактивной: клик = только force-refresh
>    (`loadTotal({force:true})`), без открытия попапа и без `aria-haspopup="dialog"`.
>
> Тесты: `tests/wishlist-total-no-prices.test.ts` (+2: «невыпущенные игры → честный 0»,
> «смесь невыпущенных и бездатных → всё ещё `no_prices`»), обновлён source-скан
> `tests/header-wishlist-total.test.ts` (один dialog-триггер, спиннер только при пустых items).

### N-27 ✅ — [LOW] Честный «0» показывался без валюты, хотя суммы с prices — со знаком валюты

> Находка из пользовательского репорта (прод, 22.12.2026, после N-26): когда нечего покупать
> (все игры не вышли / всё выкуплено / пусто), `emptyTotal` отдавал `currency: null`, и
> `formatMoney(0, null)` рисовал голое «0»; при наличии priced-игр тот же формат включал бы
> знак валюты из `price_overview` Steam («0 ₸», «1 234 ₸») — несогласованно.
>
> - Код: `lib/wishlist-total-cache.ts` (`emptyTotal`), `lib/money.ts` (`formatMoney`),
>   `lib/store-cc.ts`.
>
> Решение: `lib/store-cc.ts` получает `steamStoreCurrencyCode(storeCc?)` — карта валют ровно
> для четырёх поддерживаемых регионов настроек (`STORE_CC_REGION_OPTIONS`): us→USD, ua→UAH,
> ru→RUB, kz→KZT; любой другой код → `undefined` (валюту не угадываем). `emptyTotal(items,
> currency?)` проставляет эту валюту в обеих ветках честного нуля (всё выкуплено / все не
> вышли), поэтому хедер показывает «0 ₸» (или «0 $»/«0 ₽»/«0 грн») — тот же формат, что и у
> сумм с ценами. Неподдерживаемый/пустой регион по-прежнему даёт голое «0».
>
> Тесты: `tests/store-cc.test.ts` (новый: маппинг 4 регионов + unknown→`undefined`),
> `tests/i18n-money.test.ts` (+ «0» с символом валюты),
> `tests/wishlist-total-no-prices.test.ts` (+ KZ→KZT; DE-кейсы фиксируют `currency: null`).

### N-28 ✅ — [LOW] Инлайн-спиннер нуля стоял справа от подписи вместо левой

> Уточнение из пользовательского репорта (прод, 22.12.2026, вдогонку к N-26/N-27):
> инлайн-спиннер «нечего покупать» рендерился между подписью `{labels.label}:`
> («Until pure happiness:») и значением — т.е. справа от подписи; пользователь
> ожидает его слева от подписи, чтобы пара «подпись: значение» не дёргалась.
>
> - Код: `components/WishlistPriceCounter.tsx` (`statusContent`).

Решение: `{statusSpinner}` перенесён перед span подписи — порядок
`спиннер → «Until pure happiness:» → «0 ₸»`. Условие показа не изменилось
(`(pending || refreshing) && items.length === 0`); в состоянии с priced-items
спиннер по-прежнему всегда `null` (индикация живёт в модалке), поэтому перенос
на него не влияет.

Тесты: source-скан `tests/header-wishlist-total.test.ts` (+ ассерт порядка
`{statusSpinner}` перед `{labels.label}`).

### N-29 ✅ — [LOW] Знак валюты прилипал к числу без пробела

> Уточнение из пользовательского репорта (прод, 22.12.2026, вдогонку к N-27):
> `formatMoney` склеивал число и знак валюты без пробела («38 900₸», «0₸»),
> тогда как пользователь ожидает и видел в строках Steam («999 ₽») формат
> «цена пробел знак».
>
> - Код: `lib/money.ts` (`formatMoney`).

Решение: перед знаком валюты всегда пробел — `${body} ${symbol}`: «38 900 ₸»,
ноль — «0 ₸», отрицательные — «-5 €». Формат единый для всего, где вызывается
`formatMoney`: счётчик в хэдере (в т.ч. zero-тотал), `GamePriceText` на
карточках, fallback-цены в `WishlistDiscountsModal`. Неизвестный код валюты и
отсутствие валюты не изменились («1 299 XYZ», голое «0»).

Тесты: `tests/i18n-money.test.ts` — все ожидания обновлены под пробел
(включая «0 ₸»/«0 $»).

### N-30 ✅ — [MEDIUM] Hover-карточка счётчика: картинка меньше в 1.5 раза и время выхода рядом с датой

> Запрос пользователя (22.12.2026): при наведении на счётчик обратного отсчёта
> в шапке показывается картинка игры — её нужно УМЕНЬШИТЬ в 1.5 раза (первоначальная
> формулировка «в полтора» была понята как увеличение; пользователь уточнил:
> «уменьшить, уменьшить в полтора раза надо было»), а справа внизу, на уровне
> даты выхода, показать время, в которое игра выходит; если точного времени
> нет (ручные даты — игры раннего доступа, кому проставили дату), перед
> временем писать знак `~`.
>
> - Код: `components/NextReleaseCountdown.tsx`, `app/globals.css`.

Решение:
- `.release-countdown-popover-media`: `18.75rem × 8.75rem` → `12.5rem × 5.833rem`
  (ровно ÷1.5), `sizes` у `next/image` → `200px`; `max-width` поповера
  возвращается/остаётся `21rem` (картинка стала меньше, расширять не нужно).
- Новая нижняя строка `.release-countdown-popover-footer` (`flex`,
  `justify-content: space-between`): дата выхода слева, справа на её уровне —
  время выхода в таймзоне пользователя. Оформление — как в календаре: тот же
  `formatReleaseTimeAt` («at HH:MM» / «в HHч MMм») и тот же жёлтый
  `text-yellow-500 dark:text-yellow-400`, что у `ReleaseTimeBadge` в
  `GameCard` (у `.release-countdown-popover-time` убрана opacity-0.7, чтобы
  цвет совпадал точно). При `approximate` (нет точного момента — цель 18:00
  локально; ручные/ранние даты попадают сюда, т.к. у них нет `releaseTs`)
  перед временем стоит `~` — тот же сигнал, что уже префиксует текст счётчика.

Тесты: `tests/header-release-countdown.test.ts` (+ тест футера: классы,
`formatReleaseTimeAt(candidate.targetTs, tz ?? null, lang)`, жёлтые классы,
`~`-префикс, размеры CSS ÷1.5, `sizes="200px"`).

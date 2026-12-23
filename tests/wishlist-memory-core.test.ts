import test from "node:test";
import assert from "node:assert/strict";
import {
  WISHLIST_MEMORY_RETENTION_DAYS,
  type WishlistMemorySnapshot,
  buildWishlistMemorySnapshot,
  parseWishlistMemorySnapshot,
  pruneWishlistMemorySnapshot,
  recordWishlistMemoryAppids,
  resolveWishlistMemoryCandidates,
} from "../lib/wishlist-memory-core.ts";

function snapshotValue(nowMs: number): WishlistMemorySnapshot {
  return {
    v: 1,
    updatedAt: nowMs,
    items: [],
  };
}

test("recordWishlistMemoryAppids добавляет новые appid и обновляет время sighting", () => {
  const nowMs = Date.parse("2026-03-08T00:00:00.000Z");
  const base = {
    v: 1 as const,
    updatedAt: nowMs - 1000,
    items: [
      { appid: 1, name: "Old", seenAt: nowMs - 5000 },
    ],
  };

  const result = recordWishlistMemoryAppids(
    base,
    [
      { appid: 2, title: "New DLC" },
      { appid: 1, title: "Old refreshed" },
    ],
    nowMs
  );

  assert.equal(result.items.length, 2);
  const item1 = result.items.find((i) => i.appid === 1);
  const item2 = result.items.find((i) => i.appid === 2);
  assert.ok(item1);
  assert.ok(item2);
  // Существующая запись обновляет имя и время sighting.
  assert.equal(item1.seenAt, nowMs);
  assert.equal(item1.name, "Old refreshed");
  assert.equal(item2.seenAt, nowMs);
  assert.equal(item2.name, "New DLC");
});

test("recordWishlistMemoryAppids пропускает невалидные appid и игнорирует пустой вход", () => {
  const nowMs = Date.parse("2026-03-08T00:00:00.000Z");
  const base = {
    v: 1 as const,
    updatedAt: nowMs,
    items: [{ appid: 1, name: "A", seenAt: nowMs }],
  };

  const result = recordWishlistMemoryAppids(base, [], nowMs);
  assert.equal(result, base);

  const withInvalid = recordWishlistMemoryAppids(base, [
    { appid: 0, title: "zero" },
    { appid: -5, title: "neg" },
    { appid: 1.5, title: "float" },
    { appid: 2, title: "B" },
  ], nowMs);
  assert.equal(withInvalid.items.length, 2);
  assert.equal(withInvalid.items.some((i) => i.appid === 2), true);
});

test("resolveWishlistMemoryCandidates исключает appid из текущего вишлиста", () => {
  const nowMs = Date.parse("2026-03-08T00:00:00.000Z");
  const memory: WishlistMemorySnapshot = {
    v: 1,
    updatedAt: nowMs,
    items: [
      { appid: 1, name: "In wishlist", seenAt: nowMs },
      { appid: 2, name: "DLC bought", seenAt: nowMs - 1000 },
    ],
  };

  const result = resolveWishlistMemoryCandidates(memory, new Set([1]), undefined, nowMs);
  assert.deepEqual(
    result.map((c) => c.appid),
    [2]
  );
  assert.equal(result[0].name, "DLC bought");
});

test("resolveWishlistMemoryCandidates исключает купленные библиотекой appid", () => {
  const nowMs = Date.parse("2026-03-08T00:00:00.000Z");
  const memory: WishlistMemorySnapshot = {
    v: 1,
    updatedAt: nowMs,
    items: [
      { appid: 1, name: "Released game", seenAt: nowMs },
      { appid: 2, name: "DLC bought", seenAt: nowMs },
    ],
  };

  const result = resolveWishlistMemoryCandidates(memory, new Set([99]), new Set([1]), nowMs);
  assert.deepEqual(
    result.map((c) => c.appid),
    [2]
  );
});

test("resolveWishlistMemoryCandidates отсеивает устаревшие записи", () => {
  const nowMs = Date.parse("2026-03-08T00:00:00.000Z");
  const memory: WishlistMemorySnapshot = {
    v: 1,
    updatedAt: nowMs,
    items: [
      { appid: 1, name: "Fresh", seenAt: nowMs - 1000 },
      {
        appid: 2,
        name: "Stale",
        seenAt: nowMs - (WISHLIST_MEMORY_RETENTION_DAYS + 1) * 24 * 60 * 60 * 1000,
      },
      {
        appid: 3,
        name: "Boundary",
        seenAt: nowMs - WISHLIST_MEMORY_RETENTION_DAYS * 24 * 60 * 60 * 1000,
      },
    ],
  };

  const result = resolveWishlistMemoryCandidates(memory, new Set(), undefined, nowMs);
  assert.deepEqual(result.map((c) => c.appid).sort(), [1, 3]);
});

test("parseWishlistMemorySnapshot отклоняет повреждённые данные", () => {
  const nowMs = Date.parse("2026-03-08T00:00:00.000Z");

  assert.equal(parseWishlistMemorySnapshot(undefined), undefined);
  assert.equal(parseWishlistMemorySnapshot(null), undefined);
  assert.equal(parseWishlistMemorySnapshot(42), undefined);
  assert.equal(parseWishlistMemorySnapshot("x"), undefined);
  assert.equal(parseWishlistMemorySnapshot({ v: 2 }), undefined);
  assert.equal(parseWishlistMemorySnapshot({ v: 1 }), undefined);
  assert.equal(parseWishlistMemorySnapshot({ v: 1, updatedAt: nowMs, items: "x" }), undefined);

  const valid = parseWishlistMemorySnapshot({
    v: 1,
    updatedAt: nowMs,
    items: [
      { appid: 1, name: "A", seenAt: nowMs },
      { appid: 2, name: "B", seenAt: nowMs },
    ],
  });
  assert.ok(valid);
  assert.equal(valid.items.length, 2);

  // Невалидные элементы внутри items молча отбрасываются.
  const partial = parseWishlistMemorySnapshot({
    v: 1,
    updatedAt: nowMs,
    items: [
      { appid: 1, name: "A", seenAt: nowMs },
      { appid: 0, name: "bad", seenAt: nowMs },
      { appid: "3", name: "C", seenAt: nowMs },
    ],
  });
  assert.ok(partial);
  assert.equal(partial.items.length, 1);
  assert.equal(partial.items[0].appid, 1);
});

test("parseWishlistMemorySnapshot принимает старые снимки, устаревание фильтрует resolve", () => {
  const nowMs = Date.parse("2026-03-08T00:00:00.000Z");
  const old = parseWishlistMemorySnapshot({
    v: 1,
    updatedAt: nowMs - (WISHLIST_MEMORY_RETENTION_DAYS + 1) * 24 * 60 * 60 * 1000,
    items: [{ appid: 1, name: "A", seenAt: nowMs - (WISHLIST_MEMORY_RETENTION_DAYS + 1) * 24 * 60 * 60 * 1000 }],
  });
  assert.ok(old);
  // Сам снимок читается, но resolve не выдаёт устаревшие кандидаты.
  assert.deepEqual(resolveWishlistMemoryCandidates(old, new Set(), undefined, nowMs), []);
});

test("pruneWishlistMemorySnapshot удаляет купленные и устаревшие записи, хранит актуальные", () => {
  const nowMs = Date.parse("2026-03-08T00:00:00.000Z");
  const base = {
    v: 1 as const,
    updatedAt: nowMs,
    items: [
      { appid: 1, name: "In wishlist", seenAt: nowMs },
      { appid: 2, name: "Bought game", seenAt: nowMs },
      {
        appid: 3,
        name: "Stale",
        seenAt: nowMs - (WISHLIST_MEMORY_RETENTION_DAYS + 1) * 24 * 60 * 60 * 1000,
      },
    ],
  };

  // Купленная игра (appid 2) удаляется, устаревшая (3) удаляется,
  // актуальная из вишлиста (1) остаётся — память нужна, чтобы заметить её исчезновение.
  const result = pruneWishlistMemorySnapshot(base, new Set([2]), nowMs);
  assert.deepEqual(result.items.map((i) => i.appid), [1]);

  // Без изменений — возвращает исходный объект.
  const stable = {
    v: 1 as const,
    updatedAt: nowMs,
    items: [{ appid: 1, name: "In wishlist", seenAt: nowMs }],
  };
  assert.equal(pruneWishlistMemorySnapshot(stable, new Set(), nowMs), stable);
});

test("buildWishlistMemorySnapshot создаёт объект снимка из элементов вишлиста", () => {
  const nowMs = Date.parse("2026-03-08T00:00:00.000Z");
  const snapshot = buildWishlistMemorySnapshot(
    [
      { appid: 1, title: "A" },
      { appid: 2, title: "B" },
    ],
    nowMs
  );
  // Контракт: объект, а не строка — cacheSet сериализует сам (иначе двойное
  // кодирование и parseWishlistMemorySnapshot вернёт undefined).
  assert.equal(typeof snapshot, "object");
  assert.equal(snapshot.v, 1);
  assert.equal(snapshot.updatedAt, nowMs);
  assert.equal(snapshot.items.length, 2);
  assert.equal(snapshot.items[0].seenAt, nowMs);
  assert.equal(snapshot.items[0].name, "A");
});

test("buildWishlistMemorySnapshot отбрасывает невалидные appid и проходит round-trip через parse", () => {
  const nowMs = Date.parse("2026-03-08T00:00:00.000Z");
  const snapshot = buildWishlistMemorySnapshot(
    [
      { appid: 1, title: "A" },
      { appid: 0 },
      { appid: 1.5 },
      { appid: Number.MAX_SAFE_INTEGER + 1 },
    ],
    nowMs
  );
  assert.deepEqual(snapshot.items.map((item) => item.appid), [1]);

  // Round-trip: build → JSON (как делает cache-store) → parse.
  const parsed = parseWishlistMemorySnapshot(JSON.parse(JSON.stringify(snapshot)));
  assert.ok(parsed);
  assert.deepEqual(parsed.items, [{ appid: 1, name: "A", seenAt: nowMs }]);
});

test("полный цикл: DLC исчез из вишлиста после покупки и остаётся в памяти", () => {
  const nowMs = Date.parse("2026-03-08T00:00:00.000Z");
  // До покупки DLC в вишлисте:
  let memory = snapshotValue(nowMs - 60_000);
  memory = recordWishlistMemoryAppids(
    memory,
    [
      { appid: 100, title: "Base game" },
      { appid: 200, title: "DLC" },
    ],
    nowMs - 60_000
  );

  // После покупки DLC исчез из вишлиста (GetOwnedGames DLC не возвращает):
  memory = recordWishlistMemoryAppids(memory, [{ appid: 100, title: "Base game" }], nowMs);

  // Base game — в вишлисте, DLC — нет. Кандидат для памяти должен быть только DLC.
  const candidates = resolveWishlistMemoryCandidates(memory, new Set([100]), undefined, nowMs);
  assert.deepEqual(
    candidates.map((c) => c.appid),
    [200]
  );
  assert.equal(candidates[0].name, "DLC");
});

test("полный цикл: купленная игра удаляется из памяти через owned-список", () => {
  const nowMs = Date.parse("2026-03-08T00:00:00.000Z");
  let memory = snapshotValue(nowMs - 60_000);
  memory = recordWishlistMemoryAppids(
    memory,
    [
      { appid: 100, title: "Game A" },
      { appid: 200, title: "DLC" },
    ],
    nowMs - 60_000
  );

  // Игра A куплена: исчезла из вишлиста, но появилась в GetOwnedGames.
  // DLC (200) всё ещё в вишлисте.
  memory = recordWishlistMemoryAppids(memory, [{ appid: 200, title: "DLC" }], nowMs);
  // prune удаляет купленную игру из памяти; DLC остаётся (он в вишлисте).
  memory = pruneWishlistMemorySnapshot(memory, new Set([100]), nowMs);
  assert.deepEqual(memory.items.map((i) => i.appid), [200]);

  // DLC пока в вишлисте — его обслуживает вишлист-путь, память не дублирует.
  const candidates = resolveWishlistMemoryCandidates(memory, new Set([200]), new Set([100]), nowMs);
  assert.deepEqual(candidates, []);
});
import test from "node:test";
import assert from "node:assert/strict";
import { loadPinnedIds, savePinnedIds, sortWithPinned, togglePinnedId } from "../src/app/lib/pinnedRequests.ts";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear() { map.clear(); },
    key(index: number) { return [...map.keys()][index] ?? null; },
    getItem(key: string) { return map.get(key) ?? null; },
    setItem(key: string, value: string) { map.set(key, value); },
    removeItem(key: string) { map.delete(key); },
  } satisfies Storage;
}

test("togglePinnedId puts newly pinned requests at the top and unpins cleanly", () => {
  let pins = togglePinnedId([], 10);
  pins = togglePinnedId(pins, 25);
  assert.deepEqual(pins, [25, 10]);

  pins = togglePinnedId(pins, 10);
  assert.deepEqual(pins, [25]);
});

test("sortWithPinned puts pinned items first in pin order while preserving unpinned order", () => {
  const items = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }];
  const sorted = sortWithPinned(items, [3, 1]);
  assert.deepEqual(sorted.map((x) => x.id), [3, 1, 2, 4]);
});

test("savePinnedIds and loadPinnedIds isolate pinned lists per agency", () => {
  const store = memoryStorage();
  savePinnedIds("agency-a", [12, 5], store);
  savePinnedIds("agency-b", [99], store);

  assert.deepEqual(loadPinnedIds("agency-a", store), [12, 5]);
  assert.deepEqual(loadPinnedIds("agency-b", store), [99]);

  savePinnedIds("agency-a", [], store);
  assert.deepEqual(loadPinnedIds("agency-a", store), []);
  assert.deepEqual(loadPinnedIds("agency-b", store), [99]);
});

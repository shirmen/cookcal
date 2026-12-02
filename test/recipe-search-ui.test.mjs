import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = await readFile(new URL("../app.js", import.meta.url), "utf8");
const start = source.indexOf("async function findRecipeByName(");
const end = source.indexOf("async function applyCandidate(", start);
assert.ok(start >= 0 && end > start);

function createSearch(fetch, searchRecipeByName) {
  const context = vm.createContext({
    CFG: { projectId: "test-project" },
    validateQueryInput: ({ query }) => query.trim(),
    searchRecipeByName,
    fetch,
    AbortController,
    setTimeout,
    clearTimeout,
    console: { warn() {} },
  });
  vm.runInContext(source.slice(start, end), context);
  return context.findRecipeByName;
}

test("uses the API result when it is available", async () => {
  const search = createSearch(
    async (url, options) => {
      assert.match(url, /\/recipeApi\/api\/search$/);
      assert.equal(JSON.parse(options.body).query, "soup");
      return { ok: true, json: async () => ({ recipe: {
        name: "Soup", image: "", ingredients: ["Carrot"], instructions: ["Cook"],
      } }) };
    },
    () => assert.fail("Should not use direct fallback"),
  );
  assert.equal((await search(" soup ")).name, "Soup");
});

test("uses TheMealDB directly when the API is unreachable or absent", async () => {
  for (const fetch of [
    async () => { throw new TypeError("Failed to fetch"); },
    async () => ({ ok: false, status: 404, json: async () => { throw new SyntaxError(); } }),
  ]) {
    const search = createSearch(fetch, async (query) => ({ name: query }));
    assert.equal((await search("soup")).name, "soup");
  }
});

test("reports a genuine no-match response without falling back", async () => {
  const search = createSearch(
    async () => ({ ok: false, status: 404, json: async () => ({
      error: { code: "RECIPE_NOT_FOUND", message: "No recipe found." },
    }) }),
    () => assert.fail("Should not use direct fallback"),
  );
  await assert.rejects(search("missing"), /No recipe found/);
});

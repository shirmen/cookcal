import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = await readFile(new URL("../app.js", import.meta.url), "utf8");
const start = source.indexOf("async function findRecipeByName(");
const end = source.indexOf("async function applyCandidate(", start);
assert.ok(start >= 0 && end > start);

function createSearch(fetch, searchRecipeByName, findWebRecipeByName = () => assert.fail("Unexpected web search")) {
  const context = vm.createContext({
    CFG: { projectId: "test-project" },
    validateQueryInput: ({ query }) => query.trim(),
    searchRecipeByName,
    findWebRecipeByName,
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

test("searches the web when the API reports no match", async () => {
  const search = createSearch(
    async () => ({ ok: false, status: 404, json: async () => ({
      error: { code: "RECIPE_NOT_FOUND", message: "No recipe found." },
    }) }),
    () => assert.fail("Should not use direct fallback"),
    async (query) => ({ name: query, source: "example.com" }),
  );
  assert.equal((await search("salmon steak")).name, "salmon steak");
});

test("searches the web when direct TheMealDB search has no match", async () => {
  const search = createSearch(
    async () => { throw new TypeError("API unavailable"); },
    async () => { throw Object.assign(new Error("No recipe found"), { code: "RECIPE_NOT_FOUND" }); },
    async (query) => ({ name: query, source: "example.com" }),
  );
  assert.equal((await search("salmon steak")).name, "salmon steak");
});

test("preserves other API errors without web search", async () => {
  const search = createSearch(
    async () => ({ ok: false, status: 400, json: async () => ({
      error: { code: "INVALID_QUERY", message: "Invalid query." },
    }) }),
    () => assert.fail("Should not use direct fallback"),
  );
  await assert.rejects(search("bad"), /Invalid query/);
});

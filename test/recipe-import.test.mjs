import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = await readFile(new URL("../app.js", import.meta.url), "utf8");
const start = source.indexOf("async function fetchRecipeFromReader(");
const end = source.indexOf('$("importBtn").onclick', start);
assert.ok(start >= 0 && end > start, "Recipe import functions must exist");
const importFunctions = source.slice(start, end);

function createImporter(fetch, recipeFromHtml = () => ({
  title: "Test recipe",
  ing: ["1 egg"],
  steps: ["Cook the egg."],
})) {
  const context = vm.createContext({
    CFG: { projectId: "test-project" },
    fetch,
    recipeFromHtml,
    AbortController,
    setTimeout,
    clearTimeout,
    console: { warn() {}, error() {} },
  });
  vm.runInContext(importFunctions, context);
  return context.fetchRecipe;
}

test("uses the page reader when the recipe API cannot be reached", async () => {
  const requests = [];
  const fetchRecipe = createImporter(async (url, options) => {
    requests.push({ url, options });
    if (requests.length === 1) throw new TypeError("Failed to fetch");
    return { ok: true, text: async () => "<html>recipe</html>" };
  });
  const result = await fetchRecipe("https://example.com/recipe");
  assert.equal(result.title, "Test recipe");
  assert.equal(result.fromReader, true);
  assert.equal(requests[1].url, "https://r.jina.ai/https://example.com/recipe");
  assert.equal(requests[1].options.headers["X-Return-Format"], "html");
});

test("preserves API errors without sending the URL to the page reader", async () => {
  let requests = 0;
  const fetchRecipe = createImporter(async () => {
    requests++;
    return {
      ok: false,
      status: 422,
      json: async () => ({ error: { message: "No recipe found." } }),
    };
  });
  await assert.rejects(fetchRecipe("https://example.com/recipe"), /No recipe found/);
  assert.equal(requests, 1);
});

test("reports failure when both the API and page reader are unavailable", async () => {
  const fetchRecipe = createImporter(async () => {
    throw new TypeError("Failed to fetch");
  });
  await assert.rejects(
    fetchRecipe("https://example.com/recipe"),
    /Recipe import is unavailable right now.*create the recipe manually/,
  );
});

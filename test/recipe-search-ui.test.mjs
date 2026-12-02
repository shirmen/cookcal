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

test("hides the search overlay before the recipe image finishes loading", async () => {
  const elements = {
    searchBtn: {},
    q: { value: "ramen" },
  };
  let busyMessage;
  let finishImage;
  let startImage;
  const imagePending = new Promise((resolve) => { finishImage = resolve; });
  const imageStarted = new Promise((resolve) => { startImage = resolve; });
  const context = vm.createContext({
    $: (id) => elements[id],
    showRecipeError() {},
    busy: (message) => { busyMessage = message; },
    findRecipeByName: async () => ({ name: "Ramen" }),
    applyCandidate: () => {
      startImage();
      return imagePending;
    },
  });
  const handlerStart = source.indexOf('$("searchBtn").onclick =');
  const handlerEnd = source.indexOf('$("q").onkeydown', handlerStart);
  assert.ok(handlerStart >= 0 && handlerEnd > handlerStart);
  vm.runInContext(source.slice(handlerStart, handlerEnd), context);

  const search = elements.searchBtn.onclick();
  assert.match(busyMessage, /Searching/);
  await imageStarted;
  assert.equal(busyMessage, "");
  assert.equal(elements.searchBtn.disabled, true);
  busyMessage = "Importing recipe…";
  finishImage();
  await search;
  assert.equal(elements.searchBtn.disabled, false);
  assert.equal(busyMessage, "Importing recipe…");
});

test("recipe results replace old form fields while partial OCR preserves them", () => {
  const elements = {
    title: { value: "Old title" },
    ing: { value: "Old ingredient" },
    steps: { value: "Old step" },
  };
  const context = vm.createContext({ $: (id) => elements[id] });
  const fillStart = source.indexOf("// Drops");
  const fillEnd = source.indexOf("// Headings", fillStart);
  assert.ok(fillStart >= 0 && fillEnd > fillStart);
  vm.runInContext(source.slice(fillStart, fillEnd), context);
  context.fillForm({ title: "New title", ing: [], steps: ["New step"] }, true);
  assert.equal(elements.title.value, "New title");
  assert.equal(elements.ing.value, "");
  assert.equal(elements.steps.value, "New step");
  context.fillForm({ title: "", ing: ["OCR ingredient"], steps: [] });
  assert.equal(elements.title.value, "New title");
  assert.equal(elements.ing.value, "OCR ingredient");
  assert.equal(elements.steps.value, "New step");
});

test("step labels are removed from filled steps", () => {
  const elements = { title: {}, ing: {}, steps: {} };
  const context = vm.createContext({ $: (id) => elements[id] });
  const fillStart = source.indexOf("// Drops");
  const fillEnd = source.indexOf("// Headings", fillStart);
  vm.runInContext(source.slice(fillStart, fillEnd), context);
  context.fillForm({ steps: ["STEP 1", "Chop", "Step 2: Fry", "Stepping stone"] }, true);
  assert.equal(elements.steps.value, "Chop\nFry\nStepping stone");
});

test("recipe errors are shown and can be cleared", () => {
  const error = {};
  const context = vm.createContext({ $: () => error });
  const start = source.indexOf("const showRecipeError =");
  const end = source.indexOf("// Full-screen", start);
  assert.ok(start >= 0 && end > start);
  vm.runInContext(source.slice(start, end), context);
  vm.runInContext('showRecipeError("Search failed")', context);
  assert.equal(error.textContent, "Search failed");
  assert.equal(error.hidden, false);
  vm.runInContext('showRecipeError("")', context);
  assert.equal(error.textContent, "");
  assert.equal(error.hidden, true);
});

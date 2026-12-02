import assert from "node:assert/strict";
import test from "node:test";
import { createApp } from "../app.js";
import { RecipeSearchError, searchRecipeByName, validateQueryInput } from "../recipe-search.js";

test("validates and normalizes recipe names", () => {
  assert.equal(validateQueryInput({ name: "  Chicken   Soup " }), "Chicken Soup");
  assert.throws(() => validateQueryInput({ query: "" }), { code: "INVALID_QUERY" });
  assert.throws(() => validateQueryInput({ query: "x".repeat(151) }), { code: "QUERY_TOO_LONG" });
});

test("chooses an exact match and formats ingredients and instructions", async () => {
  const fetchImpl = async (url) => {
    assert.match(url, /search\.php\?s=chicken%20soup$/);
    return {
      ok: true,
      json: async () => ({
        meals: [
          { strMeal: "Chicken soup with rice" },
          {
            strMeal: "Chicken Soup",
            strMealThumb: "https://example.com/image.jpg",
            strIngredient1: "Carrot",
            strMeasure1: "2",
            strIngredient2: "Salt",
            strMeasure2: "",
            strInstructions: "Chop.\r\n\r\nCook.",
          },
        ],
      }),
    };
  };
  assert.deepEqual(await searchRecipeByName("chicken soup", { fetchImpl }), {
    name: "Chicken Soup",
    image: "https://example.com/image.jpg",
    ingredients: ["2 Carrot", "Salt"],
    instructions: ["Chop.", "Cook."],
  });
});

test("returns the top match when there is no exact match", async () => {
  const fetchImpl = async () => ({
    ok: true,
    json: async () => ({ meals: [{ strMeal: "Chicken soup with rice" }, { strMeal: "Other" }] }),
  });
  assert.equal((await searchRecipeByName("chicken", { fetchImpl })).name, "Chicken soup with rice");
});

test("reports no matches and upstream errors", async () => {
  await assert.rejects(
    searchRecipeByName("missing", { fetchImpl: async () => ({ ok: true, json: async () => ({ meals: null }) }) }),
    { code: "RECIPE_NOT_FOUND", statusCode: 404 },
  );
  await assert.rejects(
    searchRecipeByName("soup", { fetchImpl: async () => ({ ok: false, status: 503 }) }),
    { code: "UPSTREAM_HTTP_ERROR", statusCode: 502 },
  );
});

test("search endpoint returns recipe and validates requests", async (t) => {
  const app = createApp({
    search: async (query) => {
      if (query === "missing") throw new RecipeSearchError("No matching recipe.");
      return { name: query, image: "", ingredients: ["Salt"], instructions: ["Mix"] };
    },
  });
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const endpoint = `http://127.0.0.1:${server.address().port}/api/search`;
  const request = (body) => fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  const success = await request(JSON.stringify({ query: "  Chicken  Soup " }));
  assert.equal(success.status, 200);
  assert.equal((await success.json()).recipe.name, "Chicken Soup");
  const invalid = await request(JSON.stringify({}));
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error.code, "INVALID_QUERY");
  const missing = await request(JSON.stringify({ name: "missing" }));
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error.code, "RECIPE_NOT_FOUND");
  const malformed = await request("{");
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).error.code, "INVALID_JSON");
});

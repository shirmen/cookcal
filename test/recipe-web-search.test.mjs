import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = await readFile(new URL("../app.js", import.meta.url), "utf8");
const start = source.indexOf("function recipeNameMatches(");
const end = source.indexOf("async function findRecipeByName(", start);
assert.ok(start >= 0 && end > start);

function createWebSearch({ links, readRecipe, fetchImpl } = {}) {
  const context = vm.createContext({
    DOMParser: class {
      parseFromString() {
        return { querySelectorAll: () => links || [] };
      }
    },
    fetch: fetchImpl || (async () => ({ ok: true, text: async () => "<html></html>" })),
    fetchRecipeFromReader: readRecipe,
    AbortController,
    URL,
    setTimeout,
    clearTimeout,
    console: { warn() {} },
  });
  vm.runInContext(source.slice(start, end), context);
  return context.findWebRecipeByName;
}

function link(title, target) {
  return {
    textContent: title,
    getAttribute: () => `https://duckduckgo.com/l/?uddg=${encodeURIComponent(target)}`,
  };
}

test("finds a matching web recipe without substituting a beef steak", async () => {
  const requested = [];
  const search = createWebSearch({
    links: [
      link("Best Beef Steak", "https://example.com/beef"),
      link("Salmon Steaks Recipe", "https://example.com/salmon"),
    ],
    readRecipe: async (url) => {
      requested.push(url);
      return { title: "Salmon Steak", image: "/photo.jpg", ing: ["Salmon"], steps: ["Cook"] };
    },
  });
  const result = await search("Salmon steak");
  assert.equal(result.name, "Salmon Steak");
  assert.equal(result.source, "example.com");
  assert.equal(result.base, "https://example.com/salmon");
  assert.deepEqual(requested, ["https://example.com/salmon"]);
});

test("rejects a matching search title if the recipe itself is unrelated", async () => {
  const search = createWebSearch({
    links: [link("Salmon steak", "https://example.com/wrong")],
    readRecipe: async () => ({ title: "Beef Steak", ing: ["Beef"], steps: ["Cook"] }),
  });
  await assert.rejects(search("salmon steak"), /could not read them/i);
});

test("reports an unavailable web search instead of claiming no recipe exists", async () => {
  const search = createWebSearch({
    fetchImpl: async () => { throw new TypeError("Failed to fetch"); },
  });
  await assert.rejects(search("salmon steak"), /web search is unavailable/i);
});

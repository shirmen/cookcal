import assert from "node:assert/strict";
import test from "node:test";
import {
  extractJsonLdRecipes,
  formatRecipe,
  resolvePublicUrl,
} from "../recipe-extractor.js";

test("extracts a recipe nested in a JSON-LD graph", () => {
  const html = `<script type="application/ld+json">${JSON.stringify({
    "@graph": [
      { "@type": "WebPage", name: "A recipe page" },
      {
        "@type": "Recipe",
        name: "Pasta &amp; herbs",
        image: [{ url: "https://example.com/pasta.jpg" }],
        recipeIngredient: ["200g pasta", "Salt &amp; pepper"],
        recipeInstructions: [
          { "@type": "HowToStep", text: "Boil the pasta." },
          {
            "@type": "HowToSection",
            itemListElement: [{ "@type": "HowToStep", text: "Add the herbs." }],
          },
        ],
      },
    ],
  })}</script>`;

  const [raw] = extractJsonLdRecipes(html);
  assert.deepEqual(formatRecipe(raw), {
    name: "Pasta & herbs",
    image: "https://example.com/pasta.jpg",
    ingredients: ["200g pasta", "Salt & pepper"],
    instructions: ["Boil the pasta.", "Add the herbs."],
  });
});

test("rejects malformed, unsupported, and local URLs before fetching", async () => {
  for (const [url, code] of [
    ["", "INVALID_URL"],
    ["not a url", "INVALID_URL"],
    ["file:///etc/passwd", "UNSUPPORTED_PROTOCOL"],
    ["http://127.0.0.1/recipe", "BLOCKED_HOST"],
    ["http://[::1]/recipe", "BLOCKED_HOST"],
    ["http://user:pass@example.com/recipe", "BLOCKED_HOST"],
  ]) {
    await assert.rejects(resolvePublicUrl(url), (error) => error.code === code);
  }
});

test("ignores malformed JSON-LD blocks and continues to valid recipes", () => {
  const html = `
    <script type="application/ld+json">{bad json}</script>
    <script type="application/ld+json">{"@type":"Recipe","name":"Soup"}</script>`;
  assert.equal(extractJsonLdRecipes(html)[0].name, "Soup");
});

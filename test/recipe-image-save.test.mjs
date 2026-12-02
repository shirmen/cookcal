import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = await readFile(new URL("../app.js", import.meta.url), "utf8");
const imageStart = source.indexOf("async function setImage(");
const imageEnd = source.indexOf("async function findRecipeByName(", imageStart);
const saveStart = source.indexOf('$("form").onsubmit =');
const saveEnd = source.indexOf('$("cancelEdit").onclick', saveStart);
assert.ok(imageStart >= 0 && imageEnd > imageStart && saveStart >= 0 && saveEnd > saveStart);

function createHarness(fetchVia) {
  const elements = {
    form: {},
    title: { value: "Soup" },
    ing: { value: "Carrot" },
    steps: { value: "Cook" },
  };
  const drop = {
    style: {},
    classList: { add() {} },
    querySelector() {
      return {};
    },
  };
  const context = vm.createContext({
    $: (id) => elements[id],
    drop,
    fetchVia,
    shrink: async () => "data:image/jpeg;base64,copied",
    updateRecipePreview() {},
    URL,
    Date,
    console: { warn() {} },
  });
  vm.runInContext(
    `let photo = null, recipePreviewUrl = "https://example.com/image.jpg",
       photoGeneration = 0, recipes = [], editing = null, saved;
     const lines = (text) => text.split("\\n");
     function save() { saved = recipes.map((recipe) => ({...recipe})); return true; }
     function resetForm() { photoGeneration++; photo = null; recipePreviewUrl = null; }
     function render() {}
     ${source.slice(imageStart, imageEnd)}
     ${source.slice(saveStart, saveEnd)}`,
    context,
  );
  return {
    context,
    submit: () => elements.form.onsubmit({ preventDefault() {} }),
    saved: () => vm.runInContext("saved", context),
    currentPhoto: () => vm.runInContext("photo", context),
  };
}

test("saves the image URL when copying the image fails", async () => {
  const app = createHarness(async () => {
    throw new Error("Image blocked");
  });
  await app.context.setImage("https://example.com/image.jpg", "https://example.com/");
  app.submit();
  assert.equal(app.saved()[0].photo, "https://example.com/image.jpg");
});

test("saving while image copy is pending keeps the URL and discards the late result", async () => {
  let resolveFetch;
  const app = createHarness(() => new Promise((resolve) => (resolveFetch = resolve)));
  const pending = app.context.setImage("https://example.com/image.jpg", "https://example.com/");
  app.submit();
  resolveFetch({});
  await pending;
  assert.equal(app.saved()[0].photo, "https://example.com/image.jpg");
  assert.equal(app.currentPhoto(), null);
});

test("saves the copied image when it is available", async () => {
  const app = createHarness(async () => ({}));
  await app.context.setImage("https://example.com/image.jpg", "https://example.com/");
  app.submit();
  assert.equal(app.saved()[0].photo, "data:image/jpeg;base64,copied");
});

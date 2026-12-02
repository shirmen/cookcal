import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = await readFile(new URL("../app.js", import.meta.url), "utf8");
const start = source.indexOf("// Custom meals hold");
const end = source.indexOf("function openMealPicker(", start);
assert.ok(start >= 0 && end > start);

function createPlanner(plan, saved = true) {
  const context = vm.createContext({ initialPlan: structuredClone(plan), saved });
  vm.runInContext(`
    const SLOTS = [["breakfast", "Breakfast"], ["dinner", "Dinner"]];
    let plan = initialPlan, saves = 0;
    const byId = (id) => [{ id: "1" }, { id: "2" }].find((r) => r.id == id);
    function savePlan() { saves++; return saved; }
    ${source.slice(start, end)}
  `, context);
  return {
    add: context.addMealToPlan,
    change: context.changeMealInPlan,
    plan: () => JSON.parse(JSON.stringify(vm.runInContext("plan", context))),
    saves: () => vm.runInContext("saves", context),
  };
}

test("adds the saved recipe to the selected date and slot", () => {
  const planner = createPlanner({ "2026-12-02": [{ id: "1", slot: "dinner" }] });
  assert.equal(planner.add("2026-12-02", "breakfast", "2"), true);
  assert.deepEqual(planner.plan(), {
    "2026-12-02": [{ id: "1", slot: "dinner" }, { id: "2", slot: "breakfast" }],
  });
  assert.equal(planner.saves(), 1);
});

  test("changes only the originally selected recipe and rolls back on save failure", () => {
    const original = {
      "2026-12-02": [{ id: 1, slot: "dinner" }, { id: "2", slot: "breakfast" }],
    };
    const planner = createPlanner(original);
    assert.equal(planner.change("2026-12-02", "dinner", "1", "2"), true);
    assert.deepEqual(planner.plan(), {
      "2026-12-02": [{ id: "2", slot: "dinner" }, { id: "2", slot: "breakfast" }],
    });
    assert.equal(planner.change("2026-12-02", "dinner", "1", "1"), false);
    assert.equal(planner.change("2026-12-02", "breakfast", "2", "missing"), false);
    assert.equal(planner.saves(), 1);

    const failing = createPlanner(original, false);
    assert.equal(failing.change("2026-12-02", "dinner", "1", "2"), false);
    assert.deepEqual(failing.plan(), original);
  });

  test("occupied cells open the change picker and empty cells still open the add picker", () => {
    const handlers = {};
    const elements = {};
    for (const id of [
      "week", "mealPicker", "mealPickerRecipe", "mealPickerContext", "mealPickerTitle",
      "mealPickerAdd", "mealPickerNewTitle", "mealPickerStatus", "mealPickerCancel", "mealPickerForm",
    ]) {
      elements[id] = {
        dataset: {},
        addEventListener: (event, handler) => { handlers[`${id}:${event}`] = handler; },
        focus() {},
      };
    }
    elements.week.querySelectorAll = () => [];
    elements.mealPicker.showModal = () => { elements.mealPicker.open = true; };
    elements.mealPicker.close = () => { elements.mealPicker.open = false; };
    elements.mealPickerRecipe.replaceChildren = () => { elements.mealPickerRecipe.value = ""; };
    elements.mealPickerRecipe.appendChild = () => {};
    const context = vm.createContext({
      $: (id) => elements[id],
      document: { createElement: () => ({}) },
      Date,
    });
    const pickerEnd = source.indexOf('$("prev").onclick', end);
    assert.ok(pickerEnd > end);
    vm.runInContext(`
      const SLOTS = [["breakfast", "Breakfast"], ["dinner", "Dinner"]];
      const recipes = [{ id: "1", title: "First" }, { id: "2", title: "Second" }];
      let plan = { "2026-12-02": [{ id: "1", slot: "dinner" }] }, sel;
      const byId = (id) => recipes.find((r) => r.id == id);
      const fromYmd = (date) => new Date(date + "T12:00:00");
      function savePlan() { return true; }
      function renderCal() {}
      ${source.slice(start, pickerEnd)}
    `, context);

    const clickCell = (slot, empty) => handlers["week:click"]({
      target: { closest: () => ({
        dataset: { date: "2026-12-02", slot },
        classList: { contains: (name) => name === "week-cell" || (empty && name === "week-empty") },
      }) },
    });
    clickCell("dinner", false);
    assert.equal(elements.mealPicker.open, true);
    assert.equal(elements.mealPickerTitle.textContent, "Change recipe");
    assert.equal(elements.mealPickerAdd.textContent, "Change");
    assert.equal(elements.mealPickerRecipe.value, "1");
    elements.mealPickerRecipe.value = "2";
    handlers["mealPickerForm:submit"]({ preventDefault() {} });
    assert.equal(vm.runInContext('plan["2026-12-02"][0].id', context), "2");
    assert.equal(elements.mealPicker.open, false);

    clickCell("breakfast", true);
    assert.equal(elements.mealPickerTitle.textContent, "Add a recipe");
    assert.equal(elements.mealPickerAdd.textContent, "Add");
    assert.equal(elements.mealPickerRecipe.value, "");
    elements.mealPickerRecipe.value = "1";
    handlers["mealPickerForm:submit"]({ preventDefault() {} });
    assert.equal(vm.runInContext('plan["2026-12-02"][1].id', context), "1");

    clickCell("breakfast", false);
    elements.mealPickerNewTitle.value = " Toast ";
    handlers["mealPickerForm:submit"]({ preventDefault() {} });
    assert.deepEqual(
      JSON.parse(vm.runInContext('JSON.stringify([recipes.length, plan["2026-12-02"][1]])', context)),
      [2, { title: "Toast", slot: "breakfast" }],
    );

    clickCell("breakfast", false);
    assert.equal(elements.mealPickerNewTitle.value, "Toast");
    elements.mealPickerNewTitle.value = "";
    elements.mealPickerRecipe.value = "2";
    handlers["mealPickerForm:submit"]({ preventDefault() {} });
    assert.equal(vm.runInContext('plan["2026-12-02"][1].id', context), "2");
  });
test("does not overwrite a filled slot or add an invalid recipe", () => {
  const planner = createPlanner({ "2026-12-02": [{ id: "1", slot: "dinner" }] });
  assert.equal(planner.add("2026-12-02", "dinner", "2"), false);
  assert.equal(planner.add("2026-12-02", "breakfast", "missing"), false);
  assert.equal(planner.saves(), 0);
});

test("replaces a deleted recipe's stale slot and rolls back if saving fails", () => {
  const original = { "2026-12-02": [{ id: "deleted", slot: "breakfast" }] };
  const planner = createPlanner(original);
  assert.equal(planner.add("2026-12-02", "breakfast", "2"), true);
  assert.deepEqual(planner.plan(), { "2026-12-02": [{ id: "2", slot: "breakfast" }] });

  const failing = createPlanner({ "2026-12-03": [{ id: "1", slot: "dinner" }] }, false);
  assert.equal(failing.add("2026-12-03", "breakfast", "2"), false);
  assert.deepEqual(failing.plan(), { "2026-12-03": [{ id: "1", slot: "dinner" }] });
});

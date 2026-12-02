import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const source = await readFile(new URL("../app.js", import.meta.url), "utf8");
const start = source.indexOf("function addMealToPlan(");
const end = source.indexOf("function openMealPicker(", start);
assert.ok(start >= 0 && end > start);

function createPlanner(plan, saved = true) {
  const context = vm.createContext({ initialPlan: plan, saved });
  vm.runInContext(`
    const SLOTS = [["breakfast", "Breakfast"], ["dinner", "Dinner"]];
    let plan = initialPlan, saves = 0;
    const byId = (id) => [{ id: "1" }, { id: "2" }].find((r) => r.id == id);
    function savePlan() { saves++; return saved; }
    ${source.slice(start, end)}
  `, context);
  return {
    add: context.addMealToPlan,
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

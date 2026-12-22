import assert from "node:assert/strict";
import test from "node:test";
import { examTimeFieldError } from "./examPlanningUi.ts";

test("a block time needs a value on the field's grid and not before its earliest time", () => {
  assert.equal(examTimeFieldError("08:15", 15), null);
  assert.equal(examTimeFieldError("08:15:00", 15), null);
  assert.equal(examTimeFieldError("", 15), "Bitte gib eine Uhrzeit ein.");
  assert.equal(examTimeFieldError("08:10", 15), "Bitte wähle eine Uhrzeit im 15-Minuten-Takt.");
  assert.equal(examTimeFieldError("08:15", 30), "Bitte wähle eine Uhrzeit im 30-Minuten-Takt.");
  assert.equal(examTimeFieldError("06:30", 30, "07:00"), "Bitte wähle eine Uhrzeit ab 07:00 Uhr.");
  assert.equal(examTimeFieldError("07:00", 30, "07:00"), null);
});

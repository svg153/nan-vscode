import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyValidationError,
  type ValidationErrorPredicates,
  VALIDATION_PROGRESS_TITLE,
} from "../src/keyValidation";

class ConsentDenied extends Error {}
class Aborted extends Error {}

const predicates: ValidationErrorPredicates = {
  isConsentDenied: (error) => error instanceof ConsentDenied,
  isCancelled: (error) => error instanceof Aborted,
  message: (error) => (error instanceof Error ? error.message : String(error)),
};

test("a cancelled validation stays silent (#596)", () => {
  // Cancelling the progress notification says nothing about the key, so it
  // must not produce an error toast.
  assert.deepEqual(classifyValidationError(new Aborted("aborted"), predicates), { status: "cancelled" });
});

test("a consent denial is not reported as an invalid key (#596)", () => {
  assert.deepEqual(classifyValidationError(new ConsentDenied(), predicates), { status: "consent-denied" });
});

test("any other failure surfaces its sanitized message (#596)", () => {
  assert.deepEqual(classifyValidationError(new Error("Connection refused"), predicates), {
    status: "failed",
    message: "Connection refused",
  });
  assert.deepEqual(classifyValidationError("not an error", predicates), {
    status: "failed",
    message: "not an error",
  });
});

test("consent denial wins over cancellation when both match (#596)", () => {
  const both: ValidationErrorPredicates = { ...predicates, isCancelled: () => true, isConsentDenied: () => true };
  assert.deepEqual(classifyValidationError(new Error("x"), both), { status: "consent-denied" });
});

test("the progress title names the extension and the action (#596)", () => {
  assert.match(VALIDATION_PROGRESS_TITLE, /^NaN Builders: /);
  assert.match(VALIDATION_PROGRESS_TITLE, /validating/);
});

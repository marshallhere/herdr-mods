import assert from "node:assert/strict";
import { test } from "node:test";
import { parseStatus } from "./git.js";

test("Git status signs and counts include each changed path once", () => {
  const { branch, marks, counts } = parseStatus([
    "# branch.oid 1234567890abcdef",
    "# branch.head (detached)",
    "1 MM N... 100644 100644 100644 abc def src/nested/two words",
    "1 A. N... 000000 100644 100644 abc def src/added",
    "1 .D N... 100644 100644 000000 abc def src/deleted",
    "u AA N... 000000 100644 100644 100644 abc def ghi src/conflict",
    "? src/nested/new\nfile",
    "",
  ].join("\0"));
  assert.equal(branch, "1234567");
  assert.deepEqual([...marks], [
    ["src/nested/two words", "M"], ["src/added", "A"], ["src/deleted", "D"],
    ["src/conflict", "U"], ["src/nested/new\nfile", "?"],
  ]);
  assert.deepEqual(counts, new Map([["src/nested", 2], ["src", 5]]));
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as Y from "yjs";
import { TEXT_KEY } from "../shared/ydoc.ts";
import { applyEdits, plainText } from "../src/edits.ts";

function docWith(build: (text: Y.Text) => void): Y.Doc {
  const doc = new Y.Doc();
  build(doc.getText(TEXT_KEY));
  return doc;
}

describe("text edits", () => {
  it("replaces and deletes, keeping formatting elsewhere", () => {
    const doc = docWith((t) => {
      t.insert(0, "Title\n", { header: 1 });
      t.insert(6, "first item\nsecond item\n");
    });
    const result = applyEdits(doc, [{ find: "first item\n", replace: "" }, { find: "second", replace: "2nd" }]);
    assert.deepEqual(result, { ok: true });
    assert.equal(plainText(doc.getText(TEXT_KEY)), "Title\n2nd item\n");
    assert.deepEqual((doc.getText(TEXT_KEY).toDelta() as { attributes?: unknown }[])[0]?.attributes, { header: 1 });
  });

  it("counts an image as one position", () => {
    const doc = docWith((t) => {
      t.insert(0, "a");
      t.insertEmbed(1, { image: "/x.png" });
      t.insert(2, "b\n");
    });
    assert.deepEqual(applyEdits(doc, [{ find: "b", replace: "c" }]), { ok: true });
    assert.equal(doc.getText(TEXT_KEY).toDelta().length, 3);
    assert.equal(plainText(doc.getText(TEXT_KEY)), "a￼c\n");
  });

  it("changes nothing when any edit misses or is ambiguous", () => {
    const doc = docWith((t) => t.insert(0, "x y x\n"));
    assert.deepEqual(applyEdits(doc, [{ find: "y", replace: "" }, { find: "x", replace: "" }]), { ok: false, index: 1, reason: "ambiguous" });
    assert.deepEqual(applyEdits(doc, [{ find: "zzz", replace: "" }]), { ok: false, index: 0, reason: "not-found" });
    assert.equal(plainText(doc.getText(TEXT_KEY)), "x y x\n");
  });
});

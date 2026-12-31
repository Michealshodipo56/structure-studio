import test from "node:test";
import assert from "node:assert/strict";
import {previewFailureKind} from "../components/PreviewRecovery";
test("classifies stale lazy assets separately from graphics context losses",()=>{
 assert.equal(previewFailureKind(new Error("Loading chunk 194 failed.")),"chunk");
 assert.equal(previewFailureKind(new TypeError("Failed to fetch dynamically imported module")),"chunk");
 assert.equal(previewFailureKind(new Error("WebGL context lost")),"graphics");
 assert.equal(previewFailureKind(new Error("Error creating WebGL context")),"graphics");
 assert.equal(previewFailureKind(new Error("Other issue")),"other");
});

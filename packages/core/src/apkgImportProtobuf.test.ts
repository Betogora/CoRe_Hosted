import assert from "node:assert/strict";
import test from "node:test";
import { BinaryWriter, WireType } from "@bufbuild/protobuf/wire";
import {
  decodeAnkiFieldTag,
  decodeAnkiNotetypeConfig,
  decodeAnkiTemplateConfig,
} from "./apkgImportProtobuf.ts";

function bytesBase64(bytes: Uint8Array) {
  return Buffer.from(bytes).toString("base64");
}

test("decodes all known Anki V18 notetype config fields and preserves raw bytes", () => {
  const packedFieldOrdinals = new BinaryWriter().uint32(0).uint32(2).finish();
  const requirement = new BinaryWriter()
    .tag(1, WireType.Varint).uint32(1)
    .tag(2, WireType.Varint).uint32(2)
    .tag(3, WireType.LengthDelimited).bytes(packedFieldOrdinals)
    .tag(50, WireType.Varint).uint32(99)
    .finish();
  const bytes = new BinaryWriter()
    .tag(1, WireType.Varint).uint32(1)
    .tag(2, WireType.Varint).uint32(3)
    .tag(3, WireType.LengthDelimited).string(".card { color: rebeccapurple; }")
    .tag(4, WireType.Varint).int64(42n)
    .tag(5, WireType.LengthDelimited).string("\\documentclass{article}")
    .tag(6, WireType.LengthDelimited).string("\\end{document}")
    .tag(7, WireType.Varint).bool(true)
    .tag(8, WireType.LengthDelimited).bytes(requirement)
    .tag(9, WireType.Varint).uint32(5)
    .tag(10, WireType.Varint).int64(9_007_199_254_740_993n)
    .tag(99, WireType.LengthDelimited).string("future-field")
    .tag(255, WireType.LengthDelimited).bytes(Uint8Array.of(1, 2, 3))
    .finish();

  const decoded = decodeAnkiNotetypeConfig(bytes);

  assert.equal(decoded.rawBase64, bytesBase64(bytes));
  assert.equal(decoded.kind, 1);
  assert.equal(decoded.sortFieldIndex, 3);
  assert.equal(decoded.css, ".card { color: rebeccapurple; }");
  assert.equal(decoded.targetDeckIdUnused, "42");
  assert.equal(decoded.latexPre, "\\documentclass{article}");
  assert.equal(decoded.latexPost, "\\end{document}");
  assert.equal(decoded.latexSvg, true);
  assert.deepEqual(decoded.requirements, [{ cardOrdinal: 1, kind: 2, fieldOrdinals: [0, 2] }]);
  assert.equal(decoded.originalStockKind, 5);
  assert.equal(decoded.originalId, "9007199254740993");
  assert.equal(decoded.otherBase64, "AQID");
});

test("reads the field tag of an Anki V18 field config and skips every other field", () => {
  const withoutTag = new BinaryWriter()
    .tag(1, WireType.Varint).bool(true)
    .tag(3, WireType.LengthDelimited).string("Noto Sans")
    .tag(9, WireType.Varint).int64(123n)
    .tag(80, WireType.Bit32).fixed32(12)
    .finish();
  const tag = new BinaryWriter().tag(10, WireType.Varint).uint32(7).finish();

  assert.equal(decodeAnkiFieldTag(Uint8Array.of(...withoutTag, ...tag, ...withoutTag)), 7);
  assert.equal(decodeAnkiFieldTag(withoutTag), null);
});

test("decodes the formats and target deck of an Anki V18 template config and rejects truncation", () => {
  const bytes = new BinaryWriter()
    .tag(1, WireType.LengthDelimited).string("{{Front}}")
    .tag(2, WireType.LengthDelimited).string("{{FrontSide}}<hr>{{Back}}")
    .tag(3, WireType.LengthDelimited).string("{{BrowserFront}}")
    .tag(4, WireType.LengthDelimited).string("{{BrowserBack}}")
    .tag(5, WireType.Varint).int64(456n)
    .tag(6, WireType.LengthDelimited).string("Arial")
    .tag(7, WireType.Varint).uint32(20)
    .tag(8, WireType.Varint).int64(789n)
    .tag(255, WireType.LengthDelimited).bytes(Uint8Array.of(6))
    .finish();

  assert.deepEqual(decodeAnkiTemplateConfig(bytes), { questionFormat: "{{Front}}", answerFormat: "{{FrontSide}}<hr>{{Back}}", targetDeckId: "456" });
  assert.throws(() => decodeAnkiTemplateConfig(Uint8Array.of(0x0a, 0x80)), /EOF|varint/i);
});

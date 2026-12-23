import { test } from "node:test";
import assert from "node:assert/strict";
import { generateTangents } from "../dist/render/gl.js";

test("generates normalized tangent frames for a UV mapped plane", () => {
  const data = {
    positions: new Float32Array([-1,0,-1, 1,0,-1, 1,0,1, -1,0,1]),
    normals: new Float32Array([0,1,0, 0,1,0, 0,1,0, 0,1,0]),
    uvs: new Float32Array([0,0, 1,0, 1,1, 0,1]),
    indices: new Uint16Array([0,2,1, 0,3,2]),
  };
  const t = generateTangents(data);
  assert.equal(t.length, 16);
  for (let i=0;i<4;i++) {
    const x=t[i*4], y=t[i*4+1], z=t[i*4+2];
    assert.ok(Math.abs(Math.hypot(x,y,z)-1)<1e-5);
    assert.ok(Math.abs(y)<1e-5, "tangent must be perpendicular to the plane normal");
    assert.ok(Math.abs(Math.abs(t[i*4+3])-1)<1e-5);
  }
});

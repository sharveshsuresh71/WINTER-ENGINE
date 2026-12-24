// KHR_draco_mesh_compression decoding for the glTF loader.
// The decoder is Google's Draco (Apache-2.0), shipped as a prebuilt WebAssembly module in
// vendor/draco. Instantiation is async, so callers create the decoder once and pass the
// synchronous decode function into parseGltf. Embind objects are typed loosely (`any`) at this
// boundary, and the public types below are strict.

export interface DracoMeshData {
  count: number;                 // vertex count after decode
  positions: Float32Array;       // 3 floats per vertex
  normals?: Float32Array;        // 3 floats per vertex
  uvs?: Float32Array;            // 2 floats per vertex (TEXCOORD_0)
  indices: Uint32Array;          // 3 indices per triangle
}

/** Decodes one Draco buffer. `attributes` maps glTF semantics to Draco unique attribute ids. */
export type DracoDecodeFn = (bytes: Uint8Array, attributes: Record<string, number>) => DracoMeshData;

/** Factory signature of Google's Draco decoder module (browser or Node build). */
export type DracoModuleFactory = (options?: Record<string, unknown>) => Promise<any>;

const SEMANTIC_TYPE: Record<string, string> = { POSITION: "POSITION", NORMAL: "NORMAL", TEXCOORD_0: "TEX_COORD" };

export async function createDracoDecoder(factory: DracoModuleFactory, options: Record<string, unknown> = {}): Promise<DracoDecodeFn> {
  const m: any = await factory(options);
  for (const key of ["Decoder", "DecoderBuffer", "Mesh", "DracoFloat32Array", "DracoInt32Array", "POSITION", "TRIANGULAR_MESH"]) {
    if (m[key] === undefined) throw new Error(`Draco module is missing "${key}"; check the decoder build`);
  }

  return function decodeDraco(bytes, attributes) {
    const buffer = new m.DecoderBuffer();
    const decoder = new m.Decoder();
    const mesh = new m.Mesh();
    try {
      buffer.Init(new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), bytes.byteLength);
      const geometryType = decoder.GetEncodedGeometryType(buffer);
      if (geometryType !== m.TRIANGULAR_MESH) {
        throw new Error(`Draco geometry type ${geometryType} is not a triangle mesh`);
      }
      const status = decoder.DecodeBufferToMesh(buffer, mesh);
      if (!status.ok()) throw new Error(`Draco decode failed: ${status.error_msg()}`);

      const count = mesh.num_points();
      const out: Partial<DracoMeshData> = {};
      for (const [semantic, uniqueId] of Object.entries(attributes)) {
        const type = SEMANTIC_TYPE[semantic];
        if (!type) continue; // other semantics are not used by the static loader yet
        const attr = decoder.GetAttributeByUniqueId(mesh, uniqueId);
        const components = attr.num_components();
        const array = new m.DracoFloat32Array();
        try {
          decoder.GetAttributeFloatForAllPoints(mesh, attr, array);
          const data = new Float32Array(count * components);
          for (let i = 0; i < data.length; i++) data[i] = array.GetValue(i);
          if (semantic === "POSITION") out.positions = data;
          else if (semantic === "NORMAL") out.normals = data;
          else out.uvs = data;
        } finally {
          array.delete?.();
          attr.delete?.();
        }
      }
      if (!out.positions) throw new Error("Draco mesh has no POSITION attribute");

      const faceCount = mesh.num_faces();
      const indices = new Uint32Array(faceCount * 3);
      const face = new m.DracoInt32Array();
      try {
        for (let f = 0; f < faceCount; f++) {
          decoder.GetFaceFromMesh(mesh, f, face);
          indices[f * 3] = face.GetValue(0);
          indices[f * 3 + 1] = face.GetValue(1);
          indices[f * 3 + 2] = face.GetValue(2);
        }
      } finally {
        face.delete?.();
      }
      return { count, positions: out.positions, normals: out.normals, uvs: out.uvs, indices };
    } finally {
      mesh.delete?.();
      decoder.delete?.();
      buffer.delete?.();
    }
  };
}

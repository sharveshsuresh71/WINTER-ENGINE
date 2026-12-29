import { createMesh, loadTexture } from "./gl.js";
export async function uploadModel(gl, model, textureCache = new Map()) {
    const warnings = [], primitives = [], meshes = [], ownedTextures = new Set();
    let textureSerial = 0;
    const upload = async (p, kind, image, srgb = false) => {
        if (!image)
            return null;
        const url = URL.createObjectURL(new Blob([image.bytes], { type: image.mimeType }));
        const key = `winter:${kind}:${textureSerial++}:${image.bytes.byteLength}`;
        try {
            const tex = await loadTexture(gl, url, textureCache, srgb);
            textureCache.delete(url);
            textureCache.set(key, tex);
            ownedTextures.add(tex);
            return tex;
        }
        catch (e) {
            warnings.push(`primitive "${p.name}": ${kind} texture failed (${e.message})`);
            return null;
        }
        finally {
            URL.revokeObjectURL(url);
        }
    };
    for (const p of model.primitives) {
        const mesh = createMesh(gl, p.mesh);
        meshes.push(mesh);
        const [texture, normalTexture, metallicRoughnessTexture, emissiveTexture] = await Promise.all([
            upload(p, "base-color", p.textureImage, true), upload(p, "normal", p.normalTextureImage),
            upload(p, "metallic-roughness", p.metallicRoughnessTextureImage), upload(p, "emissive", p.emissiveTextureImage, true),
        ]);
        primitives.push({ name: p.name, mesh, skin: p.skin, color: [p.baseColor[0], p.baseColor[1], p.baseColor[2]], texture, normalTexture,
            metallicRoughnessTexture, emissiveTexture, metallic: p.metallicFactor, roughness: p.roughnessFactor, emissive: p.emissiveFactor });
    }
    let disposed = false;
    return { primitives, min: model.min, max: model.max, warnings, dispose() {
            if (disposed)
                return;
            disposed = true;
            for (const m of meshes) {
                gl.deleteVertexArray(m.vao);
                for (const b of m.buffers)
                    gl.deleteBuffer(b);
            }
            for (const t of ownedTextures)
                gl.deleteTexture(t);
            for (const [key, value] of textureCache)
                if (ownedTextures.has(value))
                    textureCache.delete(key);
        } };
}

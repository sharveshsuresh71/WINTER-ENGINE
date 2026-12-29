export function compileShader(gl, type, source) {
    const shader = gl.createShader(type);
    if (!shader)
        throw new Error("gl.createShader failed");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(shader) ?? "(no log)";
        gl.deleteShader(shader);
        throw new Error(`Shader compile failed:\n${log}`);
    }
    return shader;
}
export function createProgram(gl, vsSource, fsSource) {
    const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
    const program = gl.createProgram();
    if (!program)
        throw new Error("gl.createProgram failed");
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        const log = gl.getProgramInfoLog(program) ?? "(no log)";
        gl.deleteProgram(program);
        throw new Error(`Program link failed:\n${log}`);
    }
    return program;
}
const disposedMeshes = new WeakSet();
/** Frees a mesh's vertex array and buffers. Idempotent: a second call does nothing. */
export function disposeMesh(gl, mesh) {
    if (disposedMeshes.has(mesh))
        return;
    disposedMeshes.add(mesh);
    gl.deleteVertexArray(mesh.vao);
    for (const b of mesh.buffers)
        gl.deleteBuffer(b);
}
export function createMesh(gl, data) {
    const vao = gl.createVertexArray();
    if (!vao)
        throw new Error("gl.createVertexArray failed");
    gl.bindVertexArray(vao);
    const buffers = [];
    const attrib = (loc, values, size) => {
        const buf = gl.createBuffer();
        if (!buf)
            throw new Error("gl.createBuffer failed");
        buffers.push(buf);
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, values, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    };
    attrib(0, data.positions, 3);
    attrib(1, data.normals, 3);
    attrib(2, data.uvs, 2);
    // Tangents are generated when an importer/procedural mesh does not supply them.
    attrib(3, data.tangents ?? generateTangents(data), 4);
    if (data.joints || data.weights) {
        if (!data.joints || !data.weights || data.joints.length !== data.positions.length / 3 * 4 || data.weights.length !== data.joints.length)
            throw new RangeError("Skinned meshes need four joint indices and weights per vertex");
        const jointBuffer = gl.createBuffer();
        if (!jointBuffer)
            throw new Error("gl.createBuffer failed");
        buffers.push(jointBuffer);
        gl.bindBuffer(gl.ARRAY_BUFFER, jointBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, data.joints, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(4);
        gl.vertexAttribIPointer(4, 4, gl.UNSIGNED_SHORT, 0, 0);
        attrib(5, data.weights, 4);
    }
    else {
        // The shader declares aJoints as an integer uvec4. Without an enabled array the
        // default is a float vec4, which fails at draw time (GL_INVALID_OPERATION).
        // Give unskinned meshes an integer constant (all joints 0) and weight 1.
        gl.disableVertexAttribArray(4);
        gl.vertexAttribI4ui(4, 0, 0, 0, 0);
        gl.disableVertexAttribArray(5);
        gl.vertexAttrib4f(5, 1, 0, 0, 0);
    }
    const ib = gl.createBuffer();
    if (!ib)
        throw new Error("gl.createBuffer failed");
    buffers.push(ib);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < data.positions.length; i += 3) {
        for (let k = 0; k < 3; k++) {
            const v = data.positions[i + k];
            if (v < min[k])
                min[k] = v;
            if (v > max[k])
                max[k] = v;
        }
    }
    const indexType = data.indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
    return { vao, indexCount: data.indices.length, indexType, min, max, buffers };
}
/**
 * A mesh that can be drawn many times in one call (grass, props, debris). `capacity` is the most
 * instances the buffer holds; set the live count with setInstances.
 */
export function createInstancedMesh(gl, data, capacity) {
    if (!(capacity >= 1))
        throw new RangeError("instanced mesh capacity must be at least 1");
    const mesh = createMesh(gl, data);
    gl.bindVertexArray(mesh.vao);
    const buf = gl.createBuffer();
    if (!buf)
        throw new Error("gl.createBuffer failed");
    mesh.buffers.push(buf);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, capacity * 64, gl.DYNAMIC_DRAW);
    for (let k = 0; k < 4; k++) {
        gl.enableVertexAttribArray(6 + k);
        gl.vertexAttribPointer(6 + k, 4, gl.FLOAT, false, 64, k * 16);
        gl.vertexAttribDivisor(6 + k, 1);
    }
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    return { ...mesh, instanceBuffer: buf, capacity, instanceCount: 0 };
}
/** Uploads `count` model matrices (16 floats each) into an instanced mesh. */
export function setInstances(gl, mesh, matrices, count) {
    if (!Number.isInteger(count) || count < 0)
        throw new RangeError("instance count must be a non-negative integer");
    if (count > mesh.capacity)
        throw new RangeError(`instance count ${count} exceeds capacity ${mesh.capacity}`);
    if (matrices.length < count * 16)
        throw new RangeError("matrices must hold 16 floats per instance");
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.instanceBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, matrices, 0, count * 16);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    mesh.instanceCount = count;
}
// Loads an image URL into a texture. Results are cached by URL in `cache`.
export async function loadTexture(gl, url, cache, srgb = false) {
    const hit = cache.get(url);
    if (hit)
        return hit;
    const img = new Image();
    img.src = url;
    await img.decode();
    const tex = gl.createTexture();
    if (!tex)
        throw new Error("gl.createTexture failed");
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, srgb ? gl.SRGB8_ALPHA8 : gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    cache.set(url, tex);
    return tex;
}
// 1x1 solid colour texture (useful as a default).
export function solidTexture(gl, rgba) {
    const tex = gl.createTexture();
    if (!tex)
        throw new Error("gl.createTexture failed");
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(rgba.map(v => v * 255)));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    return tex;
}
/** MikkTSpace-style accumulated tangent approximation for triangle meshes. */
export function generateTangents(data) {
    const count = data.positions.length / 3;
    const tan = new Float32Array(count * 3);
    const bitan = new Float32Array(count * 3);
    const p = data.positions, uv = data.uvs, idx = data.indices;
    for (let t = 0; t + 2 < idx.length; t += 3) {
        const i0 = idx[t], i1 = idx[t + 1], i2 = idx[t + 2];
        const x1 = p[i1 * 3] - p[i0 * 3], x2 = p[i2 * 3] - p[i0 * 3];
        const y1 = p[i1 * 3 + 1] - p[i0 * 3 + 1], y2 = p[i2 * 3 + 1] - p[i0 * 3 + 1];
        const z1 = p[i1 * 3 + 2] - p[i0 * 3 + 2], z2 = p[i2 * 3 + 2] - p[i0 * 3 + 2];
        const s1 = uv[i1 * 2] - uv[i0 * 2], s2 = uv[i2 * 2] - uv[i0 * 2];
        const q1 = uv[i1 * 2 + 1] - uv[i0 * 2 + 1], q2 = uv[i2 * 2 + 1] - uv[i0 * 2 + 1];
        const det = s1 * q2 - s2 * q1;
        if (Math.abs(det) < 1e-10)
            continue;
        const r = 1 / det;
        const tx = (q2 * x1 - q1 * x2) * r, ty = (q2 * y1 - q1 * y2) * r, tz = (q2 * z1 - q1 * z2) * r;
        const bx = (s1 * x2 - s2 * x1) * r, by = (s1 * y2 - s2 * y1) * r, bz = (s1 * z2 - s2 * z1) * r;
        for (const i of [i0, i1, i2]) {
            tan[i * 3] += tx;
            tan[i * 3 + 1] += ty;
            tan[i * 3 + 2] += tz;
            bitan[i * 3] += bx;
            bitan[i * 3 + 1] += by;
            bitan[i * 3 + 2] += bz;
        }
    }
    const out = new Float32Array(count * 4), n = data.normals;
    for (let i = 0; i < count; i++) {
        const nx = n[i * 3], ny = n[i * 3 + 1], nz = n[i * 3 + 2];
        let tx = tan[i * 3], ty = tan[i * 3 + 1], tz = tan[i * 3 + 2];
        const dot = nx * tx + ny * ty + nz * tz;
        tx -= nx * dot;
        ty -= ny * dot;
        tz -= nz * dot;
        let len = Math.hypot(tx, ty, tz);
        if (len < 1e-8) {
            const ax = Math.abs(ny) < 0.99 ? 0 : 1, ay = Math.abs(ny) < 0.99 ? 1 : 0;
            tx = ay * nz;
            ty = -ax * nz;
            tz = ax * ny - ay * nx;
            len = Math.hypot(tx, ty, tz) || 1;
        }
        tx /= len;
        ty /= len;
        tz /= len;
        const cx = ny * tz - nz * ty, cy = nz * tx - nx * tz, cz = nx * ty - ny * tx;
        const hand = (cx * bitan[i * 3] + cy * bitan[i * 3 + 1] + cz * bitan[i * 3 + 2]) < 0 ? -1 : 1;
        out.set([tx, ty, tz, hand], i * 4);
    }
    return out;
}

function validate(m) { if (m.positions.length % 3)
    throw new Error('positions length must be divisible by 3'); if (m.indices.length % 3)
    throw new Error('indices length must be divisible by 3'); for (const i of m.indices)
    if (!Number.isInteger(i) || i < 0 || i >= m.positions.length / 3)
        throw new RangeError(`index ${i} is outside vertex array`); if (m.normals && m.normals.length !== m.positions.length)
    throw new Error('normals must match positions length'); if (m.uvs && m.uvs.length / 2 !== m.positions.length / 3)
    throw new Error('uvs must contain two values per vertex'); }
export function generateVertexRemap(m, epsilon = 0) { validate(m); if (epsilon < 0)
    throw new RangeError('epsilon must be >= 0'); const map = new Map(), oldToNew = new Uint32Array(m.positions.length / 3), pos = [], norm = [], uv = []; for (let i = 0; i < oldToNew.length; i++) {
    const key = [m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2], ...(m.normals ? [m.normals[i * 3], m.normals[i * 3 + 1], m.normals[i * 3 + 2]] : []), ...(m.uvs ? [m.uvs[i * 2], m.uvs[i * 2 + 1]] : [])].map(v => { const n = v ?? 0; return epsilon ? Math.round(n / epsilon) : n; }).join(',');
    let id = map.get(key);
    if (id === undefined) {
        id = map.size;
        map.set(key, id);
        pos.push(m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]);
        if (m.normals)
            norm.push(m.normals[i * 3], m.normals[i * 3 + 1], m.normals[i * 3 + 2]);
        if (m.uvs)
            uv.push(m.uvs[i * 2], m.uvs[i * 2 + 1]);
    }
    oldToNew[i] = id;
} return { mesh: { positions: new Float32Array(pos), indices: Uint32Array.from(m.indices, v => oldToNew[v]), ...(m.normals ? { normals: new Float32Array(norm) } : {}), ...(m.uvs ? { uvs: new Float32Array(uv) } : {}) }, oldToNew }; }
export function optimizeVertexCache(indices, vertexCount, cacheSize = 16) { if (indices.length % 3)
    throw new Error('triangle index count must be divisible by 3'); if (!Number.isInteger(vertexCount) || vertexCount < 0 || cacheSize < 3)
    throw new RangeError('invalid vertexCount/cacheSize'); const tris = Array.from({ length: indices.length / 3 }, (_, t) => [indices[t * 3], indices[t * 3 + 1], indices[t * 3 + 2]]); const used = new Uint8Array(tris.length), cache = [], out = []; for (let n = 0; n < tris.length; n++) {
    let best = -1, bestScore = -1;
    for (let t = 0; t < tris.length; t++) {
        if (used[t])
            continue;
        let score = 0;
        for (const v of tris[t]) {
            if (v < 0 || v >= vertexCount)
                throw new RangeError(`invalid vertex index ${v}`);
            const at = cache.indexOf(v);
            if (at >= 0)
                score += cacheSize - at;
        }
        if (score > bestScore) {
            bestScore = score;
            best = t;
        }
    }
    if (best < 0)
        break;
    used[best] = 1;
    for (const v of tris[best]) {
        out.push(v);
        const at = cache.indexOf(v);
        if (at >= 0)
            cache.splice(at, 1);
        cache.unshift(v);
    }
    cache.length = Math.min(cache.length, cacheSize);
} return Uint32Array.from(out); }
export function optimizeOverdrawOrder(indices, positions) { if (positions.length % 3 || indices.length % 3)
    throw new Error('invalid mesh arrays'); const tris = Array.from({ length: indices.length / 3 }, (_, t) => ({ i: t, c: (positions[indices[t * 3] * 3 + 2] + positions[indices[t * 3 + 1] * 3 + 2] + positions[indices[t * 3 + 2] * 3 + 2]) / 3 })); tris.sort((a, b) => a.c - b.c); const out = []; for (const t of tris)
    out.push(indices[t.i * 3], indices[t.i * 3 + 1], indices[t.i * 3 + 2]); return Uint32Array.from(out); }
export function quantizePositions(positions, bits = 16) { if (positions.length % 3 || bits < 1 || bits > 16)
    throw new RangeError('positions must be xyz triples and bits in [1,16]'); const max = (1 << bits) - 1, out = new Uint16Array(positions.length); for (let axis = 0; axis < 3; axis++) {
    let lo = Infinity, hi = -Infinity;
    for (let i = axis; i < positions.length; i += 3) {
        lo = Math.min(lo, positions[i]);
        hi = Math.max(hi, positions[i]);
    }
    for (let i = axis; i < positions.length; i += 3)
        out[i] = hi === lo ? 0 : Math.round((positions[i] - lo) / (hi - lo) * max);
} return out; }

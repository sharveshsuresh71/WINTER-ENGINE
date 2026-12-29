export function skinPositions(attributes, palette) { const count = attributes.positions.length / 3; if (attributes.joints.length !== count * 4 || attributes.weights.length !== count * 4)
    throw new RangeError('Skin joints and weights must contain four values per vertex'); const out = new Float32Array(attributes.positions.length); for (let i = 0; i < count; i++) {
    const x = attributes.positions[i * 3], y = attributes.positions[i * 3 + 1], z = attributes.positions[i * 3 + 2];
    let ox = 0, oy = 0, oz = 0, total = 0;
    for (let k = 0; k < 4; k++) {
        const w = attributes.weights[i * 4 + k], joint = attributes.joints[i * 4 + k];
        if (w <= 0)
            continue;
        const m = palette[joint];
        if (!m)
            throw new RangeError(`Skin references missing joint ${joint}`);
        ox += (m[0] * x + m[4] * y + m[8] * z + m[12]) * w;
        oy += (m[1] * x + m[5] * y + m[9] * z + m[13]) * w;
        oz += (m[2] * x + m[6] * y + m[10] * z + m[14]) * w;
        total += w;
    }
    if (total <= 1e-8) {
        out.set([x, y, z], i * 3);
    }
    else
        out.set([ox / total, oy / total, oz / total], i * 3);
} return out; }

const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const mul = (a, s) => ({ x: a.x * s, y: a.y * s, z: a.z * s });
function random(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
export function generateTree(o = {}) { const rand = random(o.seed ?? 42), height = o.height ?? 8, radius = o.trunkRadius ?? .35, levels = o.levels ?? 4, per = o.branchesPerLevel ?? 5, length = o.branchLength ?? 2, vertices = [], indices = [], foliage = []; const sides = 8; for (let ring = 0; ring < 2; ring++)
    for (let i = 0; i < sides; i++) {
        const a = i / sides * Math.PI * 2, r = radius * (1 - ring * .85);
        vertices.push({ x: Math.cos(a) * r, y: height * ring, z: Math.sin(a) * r });
    } for (let i = 0; i < sides; i++) {
    const n = (i + 1) % sides;
    indices.push(i, n, sides + n, i, sides + n, sides + i);
} for (let level = 0; level < levels; level++) {
    const y = height * (.25 + .7 * (level / Math.max(1, levels - 1)));
    for (let b = 0; b < per; b++) {
        const a = (b / per) * Math.PI * 2 + (rand() - .5) * .25, dir = { x: Math.cos(a), y: .45 + rand() * .45, z: Math.sin(a) }, start = { x: 0, y, z: 0 }, end = add(start, mul(dir, length * (1 - level / levels) * (.75 + rand() * .5)));
        const base = vertices.length;
        vertices.push(start, end, { x: end.x * .92, y: end.y - .18, z: end.z * .92 });
        indices.push(base, base + 1, base + 2);
        for (let f = 0; f < (o.foliagePerBranch ?? 4); f++)
            foliage.push(add(end, { x: (rand() - .5) * .8, y: (rand() - .5) * .7, z: (rand() - .5) * .8 }));
    }
} return { vertices, indices, foliage }; }

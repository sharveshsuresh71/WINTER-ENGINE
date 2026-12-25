// Bundles src/babylon/bridge.ts and the Babylon core and glTF loader sources into one browser file.
//
// Self-contained on purpose: it does not need @dev/build-tools. The shader modules that build-tools
// would normally generate are produced here from the .fx sources, and every shader include is
// registered up front. Output: dist/babylon-bridge.js
import { build } from "esbuild";
import { existsSync, readFileSync, readdirSync, mkdirSync } from "node:fs";
import { dirname, join, resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const devRoot = join(root, "packages/dev");
const bridgeEntry = join(root, "src/babylon/bridge.ts");
const shaderStore = join(devRoot, "core/src/Engines/shaderStore.ts");
const outFile = join(root, "dist/babylon-bridge.js");

const pkgVersion = JSON.parse(readFileSync(join(root, "node_modules/babylonjs-gltf2interface/package.json"), "utf8")).version;

// Workspace packages are referenced by bare name ("core/...", "loaders/...") inside Babylon's sources.
const workspaceDirs = { core: join(devRoot, "core/src"), loaders: join(devRoot, "loaders/src"), materials: join(devRoot, "materials/src") };

const shaderDirs = [
  { dir: join(devRoot, "core/src/Shaders"), lang: "GLSL" },
  { dir: join(devRoot, "core/src/ShadersWGSL"), lang: "WGSL" },
];

const stripBom = s => s.replace(/^\uFEFF/, "");

function includeRegistration() {
  const lines = [`import { ShaderStore } from ${JSON.stringify(shaderStore)};`];
  for (const { dir, lang } of shaderDirs) {
    const inc = join(dir, "ShadersInclude");
    if (!existsSync(inc)) continue;
    const store = lang === "GLSL" ? "IncludesShadersStore" : "IncludesShadersStoreWGSL";
    for (const f of readdirSync(inc).filter(f => f.endsWith(".fx"))) {
      const key = basename(f, ".fx");
      lines.push(`ShaderStore.${store}[${JSON.stringify(key)}] = ${JSON.stringify(stripBom(readFileSync(join(inc, f), "utf8")))};`);
    }
  }
  return lines.join("\n");
}

// babylonjs-gltf2interface ships only a .d.ts, and its enums are `const enum`s, which esbuild cannot
// inline. This plugin turns each const enum into a runtime object with the same member values, so
// the loader's `MaterialAlphaMode.OPAQUE` and similar references resolve at run time.
const gltfInterfaceEnums = {
  name: "gltf2interface-enums",
  setup(b) {
    const dts = join(root, "node_modules/babylonjs-gltf2interface/babylon.glTF2Interface.d.ts");
    b.onResolve({ filter: /^babylonjs-gltf2interface$/ }, () => ({ path: "babylonjs-gltf2interface", namespace: "gltf2-enums" }));
    b.onLoad({ filter: /.*/, namespace: "gltf2-enums" }, () => {
      const src = readFileSync(dts, "utf8");
      const out = [];
      for (const block of src.matchAll(/const enum (\w+) \{([\s\S]*?)\n {4}\}/g)) {
        const members = [...block[2].matchAll(/^ {8}(\w+)\s*=\s*(.+?),?\s*$/gm)].map(m => `${JSON.stringify(m[1])}: ${m[2]}`);
        out.push(`export const ${block[1]} = Object.freeze({ ${members.join(", ")} });`);
      }
      return { contents: out.join("\n") + "\n", loader: "js" };
    });
  },
};

const winterEntry = {
  name: "winter-entry",
  setup(b) {
    b.onResolve({ filter: /^winter-entry$/ }, () => ({ path: "winter-entry", namespace: "winter-entry" }));
    b.onLoad({ filter: /.*/, namespace: "winter-entry" }, () => ({
      contents: `export * from ${JSON.stringify(bridgeEntry)};\n${includeRegistration()}\n`,
      resolveDir: root,
      loader: "js",
    }));
  },
};

const workspaceAlias = {
  name: "workspace-alias",
  setup(b) {
    b.onResolve({ filter: /^(core|loaders|materials)\// }, async args => {
      const [pkg, ...rest] = args.path.split("/");
      const target = join(workspaceDirs[pkg], rest.join("/"));
      const r = await b.resolve(target, { kind: args.kind, resolveDir: root });
      return r.errors.length ? { errors: r.errors } : r;
    });
  },
};

// Generates the shader modules build-tools would produce: each .fx becomes a module that registers
// its source under the name Effect looks up (<base>VertexShader / <base>PixelShader).
const shaderModules = {
  name: "shader-modules",
  setup(b) {
    b.onResolve({ filter: /\/(Shaders|ShadersWGSL)\/[^/]+\.(vertex|fragment)$/ }, args => {
      const abs = resolve(args.resolveDir, args.path);
      if (existsSync(abs + ".ts") || !existsSync(abs + ".fx")) return undefined;
      return { path: abs, namespace: "shader-fx" };
    });
    b.onLoad({ filter: /.*/, namespace: "shader-fx" }, args => {
      const isWGSL = args.path.includes(`${"/"}ShadersWGSL${"/"}`);
      const isVertex = args.path.endsWith(".vertex");
      const base = basename(args.path).replace(/\.(vertex|fragment)$/, "");
      const key = base + (isVertex ? "VertexShader" : "PixelShader");
      const source = stripBom(readFileSync(args.path + ".fx", "utf8"));
      const store = isWGSL ? "ShadersStoreWGSL" : "ShadersStore";
      return {
        contents: `import { ShaderStore } from ${JSON.stringify(shaderStore)};\nShaderStore.${store}[${JSON.stringify(key)}] = ${JSON.stringify(source)};\n`,
        resolveDir: dirname(args.path),
        loader: "js",
      };
    });
  },
};

// The Node-only Draco package. The bridge never uses Draco, so an empty stub is enough.
const dracoStub = {
  name: "draco-stub",
  setup(b) {
    b.onResolve({ filter: /^draco3dgltf$/ }, () => ({ path: "draco3dgltf", namespace: "draco-stub" }));
    b.onLoad({ filter: /.*/, namespace: "draco-stub" }, () => ({
      contents: "export default {};\n",
      loader: "js",
    }));
  },
};

mkdirSync(dirname(outFile), { recursive: true });
const result = await build({
  entryPoints: ["winter-entry"],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
  splitting: false,
  outfile: outFile,
  nodePaths: [join(root, "node_modules")],
  define: {
    __BABYLON_VERSION__: JSON.stringify(pkgVersion),
    "process.env.NODE_ENV": '"production"',
  },
  plugins: [winterEntry, workspaceAlias, shaderModules, dracoStub, gltfInterfaceEnums],
  metafile: true,
  logLevel: "warning",
});

const bytes = readFileSync(outFile).byteLength;
console.log(`babylon-bridge: ${(bytes / 1e6).toFixed(2)} MB minified, Babylon ${pkgVersion}`);
console.log(`inputs: ${Object.keys(result.metafile.inputs).length}`);

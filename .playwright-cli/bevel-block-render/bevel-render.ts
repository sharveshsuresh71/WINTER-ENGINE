
import { Engine } from "/@fs/C:/Users/sweth/Downloads/GAME ENGINE/WINTER-ENGINE/packages/dev/core/src/Engines/engine.ts";
import { Scene } from "/@fs/C:/Users/sweth/Downloads/GAME ENGINE/WINTER-ENGINE/packages/dev/core/src/scene.ts";
import { ArcRotateCamera } from "/@fs/C:/Users/sweth/Downloads/GAME ENGINE/WINTER-ENGINE/packages/dev/core/src/Cameras/arcRotateCamera.ts";
import { HemisphericLight } from "/@fs/C:/Users/sweth/Downloads/GAME ENGINE/WINTER-ENGINE/packages/dev/core/src/Lights/hemisphericLight.ts";
import { DirectionalLight } from "/@fs/C:/Users/sweth/Downloads/GAME ENGINE/WINTER-ENGINE/packages/dev/core/src/Lights/directionalLight.ts";
import { Color3, Color4 } from "/@fs/C:/Users/sweth/Downloads/GAME ENGINE/WINTER-ENGINE/packages/dev/core/src/Maths/math.color.ts";
import { Vector3 } from "/@fs/C:/Users/sweth/Downloads/GAME ENGINE/WINTER-ENGINE/packages/dev/core/src/Maths/math.vector.ts";
import { Mesh } from "/@fs/C:/Users/sweth/Downloads/GAME ENGINE/WINTER-ENGINE/packages/dev/core/src/Meshes/mesh.ts";
import { StandardMaterial } from "/@fs/C:/Users/sweth/Downloads/GAME ENGINE/WINTER-ENGINE/packages/dev/core/src/Materials/standardMaterial.ts";
import { Texture } from "/@fs/C:/Users/sweth/Downloads/GAME ENGINE/WINTER-ENGINE/packages/dev/core/src/Materials/Textures/texture.ts";
import { NormalMaterial } from "/@fs/C:/Users/sweth/Downloads/GAME ENGINE/WINTER-ENGINE/packages/dev/materials/src/normal/normalMaterial.ts";
import { NodeGeometry } from "/@fs/C:/Users/sweth/Downloads/GAME ENGINE/WINTER-ENGINE/packages/dev/core/src/Meshes/Node/nodeGeometry.ts";
import { BoxBlock } from "/@fs/C:/Users/sweth/Downloads/GAME ENGINE/WINTER-ENGINE/packages/dev/core/src/Meshes/Node/Blocks/Sources/boxBlock.ts";
import { CylinderBlock } from "/@fs/C:/Users/sweth/Downloads/GAME ENGINE/WINTER-ENGINE/packages/dev/core/src/Meshes/Node/Blocks/Sources/cylinderBlock.ts";
import { SphereBlock } from "/@fs/C:/Users/sweth/Downloads/GAME ENGINE/WINTER-ENGINE/packages/dev/core/src/Meshes/Node/Blocks/Sources/sphereBlock.ts";
import { BevelBlock } from "/@fs/C:/Users/sweth/Downloads/GAME ENGINE/WINTER-ENGINE/packages/dev/core/src/Meshes/Node/Blocks/bevelBlock.ts";
import { GeometryOutputBlock } from "/@fs/C:/Users/sweth/Downloads/GAME ENGINE/WINTER-ENGINE/packages/dev/core/src/Meshes/Node/Blocks/geometryOutputBlock.ts";

const canvas = document.getElementById("renderCanvas");
const engine = new Engine(canvas, true, {
    antialias: true,
    preserveDrawingBuffer: true,
    stencil: true,
});
const scene = new Scene(engine);
scene.clearColor = new Color4(0.08, 0.09, 0.11, 1);
scene.ambientColor = Color3.Black();

const camera = new ArcRotateCamera("camera", -Math.PI / 4, Math.PI / 3.2, 3.1, Vector3.Zero(), scene);
camera.fov = 0.58;

const hemi = new HemisphericLight("hemi", new Vector3(0, 1, 0), scene);
hemi.intensity = 0.65;
const key = new DirectionalLight("key", new Vector3(-0.45, -0.7, -0.55), scene);
key.intensity = 1.35;

const nodeGeometry = new NodeGeometry("Beveled cube visual check");
const sourceKind = "box";
const source = sourceKind === "cylinder" ? new CylinderBlock("Cylinder") : sourceKind === "sphere" ? new SphereBlock("Sphere") : new BoxBlock("Box");
const bevel = new BevelBlock("Bevel");
const output = new GeometryOutputBlock("Output");

if (source instanceof CylinderBlock) {
    source.height.value = 1;
    source.diameter.value = 1;
    source.diameterTop.value = -1;
    source.diameterBottom.value = -1;
    source.subdivisions.value = 1;
    source.tessellation.value = 24;
    source.arc.value = 1;
} else if (source instanceof SphereBlock) {
    source.segments.value = 64;
}

bevel.amount.value = 0.1;
bevel.segments.value = 8;
bevel.angle.value = 30;

if (source instanceof SphereBlock) {
    source.geometry.connectTo(output.geometry);
} else {
    source.geometry.connectTo(bevel.geometry);
    bevel.output.connectTo(output.geometry);
}
nodeGeometry.outputBlock = output;
nodeGeometry.build();

const mesh = new Mesh("beveled cube", scene);
nodeGeometry.vertexData.applyToMesh(mesh);
mesh.useVertexColors = false;

if ("standard" === "matcap") {
    const material = new StandardMaterial("matcap", scene);
    material.disableLighting = true;
    material.backFaceCulling = false;
    const matCapTexture = new Texture("https://assets.babylonjs.com/skyboxes/matcap.jpg", scene);
    matCapTexture.coordinatesMode = Texture.SPHERICAL_MODE;
    material.reflectionTexture = matCapTexture;
    mesh.material = material;
} else if ("standard" === "normals") {
    const material = new NormalMaterial("normalMaterial", scene);
    material.disableLighting = true;
    material.backFaceCulling = false;
    mesh.material = material;
} else {
    const material = new StandardMaterial("material", scene);
    material.diffuseColor = new Color3(0.72, 0.74, 0.72);
    material.emissiveColor = new Color3(0.08, 0.08, 0.08);
    material.specularColor = new Color3(0.18, 0.18, 0.18);
    material.backFaceCulling = true;
    mesh.material = material;
}

window.__bevelRenderInfo = {
    vertices: nodeGeometry.vertexData.positions.length / 3,
    indices: nodeGeometry.vertexData.indices.length,
};

scene.executeWhenReady(() => {
    engine.resize();
    let frame = 0;
    const render = () => {
        scene.render();
        frame++;
        if (frame < 8) {
            requestAnimationFrame(render);
            return;
        }
        window.__bevelRenderReady = true;
    };
    requestAnimationFrame(render);
});

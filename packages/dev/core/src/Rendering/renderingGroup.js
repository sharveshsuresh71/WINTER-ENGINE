import { SmartArray, SmartArrayNoDuplicate } from "../Misc/smartArray";
import { Vector3 } from "../Maths/math.vector.pure";
import { Constants } from "../Engines/constants";
/**
 * This represents the object necessary to create a rendering group.
 * This is exclusively used and created by the rendering manager.
 * To modify the behavior, you use the available helpers in your scene or meshes.
 * @internal
 */
export class RenderingGroup {
    /**
     * Set the opaque sort comparison function.
     * If null the sub meshes will be render in the order they were created
     */
    set opaqueSortCompareFn(value) {
        if (value) {
            this._opaqueSortCompareFn = value;
        }
        else {
            this._opaqueSortCompareFn = RenderingGroup.PainterSortCompare;
        }
        this._renderOpaque = this._renderOpaqueSorted;
    }
    /**
     * Set the alpha test sort comparison function.
     * If null the sub meshes will be render in the order they were created
     */
    set alphaTestSortCompareFn(value) {
        if (value) {
            this._alphaTestSortCompareFn = value;
        }
        else {
            this._alphaTestSortCompareFn = RenderingGroup.PainterSortCompare;
        }
        this._renderAlphaTest = this._renderAlphaTestSorted;
    }
    /**
     * Set the transparent sort comparison function.
     * If null the sub meshes will be render in the order they were created
     */
    set transparentSortCompareFn(value) {
        if (value) {
            this._transparentSortCompareFn = value;
        }
        else {
            this._transparentSortCompareFn = RenderingGroup.defaultTransparentSortCompare;
        }
        this._renderTransparent = this._renderTransparentSorted;
    }
    /**
     * Creates a new rendering group.
     * @param index The rendering group index
     * @param scene
     * @param opaqueSortCompareFn The opaque sort comparison function. If null no order is applied
     * @param alphaTestSortCompareFn The alpha test sort comparison function. If null no order is applied
     * @param transparentSortCompareFn The transparent sort comparison function. If null back to front + alpha index sort is applied
     */
    constructor(index, scene, opaqueSortCompareFn = null, alphaTestSortCompareFn = null, transparentSortCompareFn = null) {
        this.index = index;
        this._opaqueSubMeshes = new SmartArray(256);
        /** @internal */
        this._transparentSubMeshes = new SmartArray(256);
        this._alphaTestSubMeshes = new SmartArray(256);
        this._depthOnlySubMeshes = new SmartArray(256);
        this._particleSystems = new SmartArray(256);
        this._spriteManagers = new SmartArray(256);
        this._releaseBit = 0;
        /** @internal */
        this._manager = null;
        /** @internal */
        this._empty = true;
        /** @internal */
        this._edgesRenderers = new SmartArrayNoDuplicate(16);
        this.disableDepthPrePass = false;
        this._scene = scene;
        const released = scene._releasedSubMeshCounts[0];
        this._releasedSubMeshCounts = [released, released, released, released, released];
        this._queues = [this._opaqueSubMeshes, this._alphaTestSubMeshes, this._transparentSubMeshes, this._depthOnlySubMeshes];
        this.opaqueSortCompareFn = opaqueSortCompareFn;
        this.alphaTestSortCompareFn = alphaTestSortCompareFn;
        this.transparentSortCompareFn = transparentSortCompareFn;
    }
    /**
     * Render all the sub meshes contained in the group.
     * @param customRenderFunction Used to override the default render behaviour of the group.
     * @param renderSprites
     * @param renderParticles
     * @param activeMeshes
     * @param renderDepthOnlyMeshes
     * @param renderOpaqueMeshes
     * @param renderAlphaTestMeshes
     * @param renderTransparentMeshes
     * @param customRenderTransparentSubMeshes
     */
    render(customRenderFunction, renderSprites, renderParticles, activeMeshes, renderDepthOnlyMeshes = true, renderOpaqueMeshes = true, renderAlphaTestMeshes = true, renderTransparentMeshes = true, customRenderTransparentSubMeshes) {
        if (customRenderFunction) {
            // The function reads the queues itself: the entries released by their mesh since the queues were last checked leave them first.
            // Nothing is read from a queue unless a dispatched submesh of the scene was released since.
            const released = this._scene._releasedSubMeshCounts[this._releaseBit];
            const counts = this._releasedSubMeshCounts;
            if (counts[4] !== released) {
                counts[0] = counts[1] = counts[2] = counts[3] = counts[4] = released;
                RenderingGroup._RemoveRetired(this._opaqueSubMeshes, this);
                RenderingGroup._RemoveRetired(this._alphaTestSubMeshes, this);
                RenderingGroup._RemoveRetired(this._transparentSubMeshes, this);
                RenderingGroup._RemoveRetired(this._depthOnlySubMeshes, this);
            }
            customRenderFunction(this._opaqueSubMeshes, this._alphaTestSubMeshes, this._transparentSubMeshes, this._depthOnlySubMeshes);
            return;
        }
        const engine = this._scene.getEngine();
        // Depth only
        if (renderDepthOnlyMeshes && this._depthOnlySubMeshes.length !== 0) {
            engine.setColorWrite(false);
            this._renderAlphaTest(this._depthOnlySubMeshes);
            engine.setColorWrite(true);
        }
        // Opaque
        if (renderOpaqueMeshes && this._opaqueSubMeshes.length !== 0) {
            this._renderOpaque(this._opaqueSubMeshes);
        }
        // Alpha test
        if (renderAlphaTestMeshes && this._alphaTestSubMeshes.length !== 0) {
            this._renderAlphaTest(this._alphaTestSubMeshes);
        }
        const stencilState = engine.getStencilBuffer();
        engine.setStencilBuffer(false);
        // Sprites
        if (renderSprites) {
            this._renderSprites();
        }
        // Particles
        if (renderParticles) {
            this._renderParticles(activeMeshes);
        }
        if (this.onBeforeTransparentRendering) {
            this.onBeforeTransparentRendering();
            // code of the user, as the observers of the sprites and the particles (see _notifySceneObservers)
            engine._recordedDrawReferencesEpoch++;
        }
        // Transparent
        if (renderTransparentMeshes && (customRenderTransparentSubMeshes || this._transparentSubMeshes.length !== 0 || this._scene.useOrderIndependentTransparency)) {
            engine.setStencilBuffer(stencilState);
            if (customRenderTransparentSubMeshes) {
                // as before a comparer of the application: the function is given live submeshes only
                this._removeReleased(this._transparentSubMeshes);
                customRenderTransparentSubMeshes(this._transparentSubMeshes, this);
            }
            else {
                if (this._scene.useOrderIndependentTransparency) {
                    // as before a function of the application, which depth peeling is: see _removeReleased
                    this._removeReleased(this._transparentSubMeshes);
                    const excludedMeshes = this._scene.depthPeelingRenderer.render(this._transparentSubMeshes);
                    if (excludedMeshes.length) {
                        // Render leftover meshes that could not be processed by depth peeling
                        this._renderTransparent(excludedMeshes);
                    }
                }
                else {
                    this._renderTransparent(this._transparentSubMeshes);
                }
            }
            engine.setAlphaMode(Constants.ALPHA_DISABLE);
        }
        // Set back stencil to false in case it changes before the edge renderer.
        engine.setStencilBuffer(false);
        // Edges
        if (renderOpaqueMeshes && this._edgesRenderers.length) {
            for (let edgesRendererIndex = 0; edgesRendererIndex < this._edgesRenderers.length; edgesRendererIndex++) {
                this._edgesRenderers.data[edgesRendererIndex].render();
            }
            engine.setAlphaMode(Constants.ALPHA_DISABLE);
        }
        // Restore Stencil state.
        engine.setStencilBuffer(stencilState);
    }
    /**
     * Renders the opaque submeshes in the order from the opaqueSortCompareFn.
     * @param subMeshes The submeshes to render
     */
    _renderOpaqueSorted(subMeshes) {
        RenderingGroup._RenderSorted(subMeshes, this._opaqueSortCompareFn, this._scene.activeCamera, false, this.disableDepthPrePass, this);
    }
    /**
     * Renders the opaque submeshes in the order from the alphatestSortCompareFn.
     * @param subMeshes The submeshes to render
     */
    _renderAlphaTestSorted(subMeshes) {
        RenderingGroup._RenderSorted(subMeshes, this._alphaTestSortCompareFn, this._scene.activeCamera, false, this.disableDepthPrePass, this);
    }
    /**
     * Renders the opaque submeshes in the order from the transparentSortCompareFn.
     * @param subMeshes The submeshes to render
     */
    _renderTransparentSorted(subMeshes) {
        RenderingGroup._RenderSorted(subMeshes, this._transparentSortCompareFn, this._scene.activeCamera, true, this.disableDepthPrePass, this);
    }
    /**
     * Renders the submeshes in a specified order.
     * @param subMeshes The submeshes to sort before render
     * @param sortCompareFn The comparison function use to sort
     * @param camera The camera position use to preprocess the submeshes to help sorting
     * @param transparent Specifies to activate blending if true
     * @param disableDepthPrePass Specifies to disable depth pre-pass if true (default: false)
     * @param group The rendering group of the queue
     */
    static _RenderSorted(subMeshes, sortCompareFn, camera, transparent, disableDepthPrePass, group) {
        let subIndex = 0;
        let subMesh;
        const useAlphaIndex = transparent || sortCompareFn === RenderingGroup.defaultTransparentSortCompare;
        if (useAlphaIndex || sortCompareFn === RenderingGroup.frontToBackSortCompare || sortCompareFn === RenderingGroup.backToFrontSortCompare) {
            const cameraPosition = camera ? camera.globalPosition : RenderingGroup._ZeroVector;
            for (; subIndex < subMeshes.length; subIndex++) {
                subMesh = subMeshes.data[subIndex];
                if (useAlphaIndex) {
                    subMesh._alphaIndex = subMesh.getMesh().alphaIndex;
                }
                // Known limit: the center is the one of the last synchronization of the bounds, which is lazy (a read of the bounding info of
                // the mesh, as frustum culling does). The partial submeshes of a mesh nothing reads it from (alwaysSelectAsActiveMesh,
                // doNotSyncBoundingInfo) keep the key of the place where they were last synchronized.
                const boundingInfo = subMesh.getBoundingInfo();
                if (boundingInfo) {
                    subMesh._distanceToCamera = Vector3.Distance(boundingInfo.boundingSphere.centerWorld, cameraPosition);
                }
                else if (!subMesh._isDisposed || !subMesh._isRetired()) {
                    // A partial submesh created with createBoundingBox set to false has no bounds until its mesh synchronizes them.
                    // Its key is the world position of its mesh, from the getter the draw uses: the cached matrix is the one of the
                    // previous frame when a render target renders before the scene evaluates its active meshes.
                    // The getter can run world matrix observers. Whatever they do to the entries of this queue or of another one
                    // (new indices, a dispose) is seen where each entry is drawn: see the loop below.
                    const world = subMesh.getMesh().getWorldMatrix().m;
                    const x = world[12] - cameraPosition.x;
                    const y = world[13] - cameraPosition.y;
                    const z = world[14] - cameraPosition.z;
                    subMesh._distanceToCamera = Math.sqrt(x * x + y * y + z * z);
                }
            }
            if (subMeshes.length === 0) {
                // an observer disposed a mesh, which frees the rendering groups
                return;
            }
        }
        if (sortCompareFn !== RenderingGroup.PainterSortCompare &&
            sortCompareFn !== RenderingGroup.defaultTransparentSortCompare &&
            sortCompareFn !== RenderingGroup.frontToBackSortCompare &&
            sortCompareFn !== RenderingGroup.backToFrontSortCompare &&
            sortCompareFn &&
            group) {
            // A comparer of the application reads the entries before the loop below checks them: see _removeReleased.
            group._removeReleased(subMeshes);
            if (subMeshes.length === 0) {
                return;
            }
        }
        const sortedArray = subMeshes.length === subMeshes.data.length ? subMeshes.data : subMeshes.data.slice(0, subMeshes.length);
        if (sortCompareFn) {
            sortedArray.sort(sortCompareFn);
        }
        const scene = sortedArray[0].getMesh().getScene();
        let hasRetired = false;
        for (subIndex = 0; subIndex < sortedArray.length; subIndex++) {
            subMesh = sortedArray[subIndex];
            // An entry is checked where it is drawn, whatever retired it and whenever (an observer of a sort key or of an earlier draw,
            // code run between two frames of a queue kept across frames): the only state is the flag of the entry itself, read once here.
            // A retired entry was released by its mesh after it was queued: its range may no longer fit the geometry, it is not drawn.
            if (subMesh._isDisposed && subMesh._isRetired()) {
                hasRetired = true;
                continue;
            }
            if (scene._activeMeshesFrozenButKeepClipping && !subMesh.isInFrustum(scene._frustumPlanes)) {
                continue;
            }
            if (transparent) {
                const material = subMesh.getMaterial();
                if (material && material.needDepthPrePass && !disableDepthPrePass) {
                    const engine = material.getScene().getEngine();
                    engine.setColorWrite(false);
                    engine.setAlphaMode(Constants.ALPHA_DISABLE);
                    subMesh.render(false);
                    engine.setColorWrite(true);
                }
            }
            subMesh.render(transparent);
        }
        if (hasRetired) {
            // Only on a render that met one: a queue kept across frames (maintainStateBetweenFrames, frozen active meshes) does not meet it again.
            RenderingGroup._RemoveRetired(subMeshes, group);
        }
    }
    // Before a comparer of the application sorts a queue: the entries released by their mesh since the queue was last checked leave it, so
    // the comparer is given live submeshes only. Each queue of the group has its own count and is read at its own turn, and only if a
    // dispatched submesh of the scene was released since. A list that is not a queue of the group (the one depth peeling excludes, built
    // again for each render) has no count: it is read each time.
    _removeReleased(subMeshes) {
        const queue = subMeshes === this._opaqueSubMeshes
            ? 0
            : subMeshes === this._alphaTestSubMeshes
                ? 1
                : subMeshes === this._transparentSubMeshes
                    ? 2
                    : subMeshes === this._depthOnlySubMeshes
                        ? 3
                        : -1;
        const released = this._scene._releasedSubMeshCounts[this._releaseBit];
        if (queue === -1) {
            RenderingGroup._RemoveRetired(subMeshes);
        }
        else if (this._releasedSubMeshCounts[queue] !== released) {
            this._releasedSubMeshCounts[queue] = released;
            RenderingGroup._RemoveRetired(subMeshes, this);
        }
    }
    /**
     * @internal
     * Sets the rendering manager of the group, and its bit (RenderingManager._releaseBit)
     * @param manager the manager
     */
    _setManager(manager) {
        this._manager = manager;
        this._releaseBit = manager._releaseBit;
        this._releasedEntriesRemoved();
    }
    /**
     * @internal
     * The queues hold no released entry now (see RenderingManager._endReplacement and _claimQueues)
     */
    _releasedEntriesRemoved() {
        const counts = this._releasedSubMeshCounts;
        counts[0] = counts[1] = counts[2] = counts[3] = counts[4] = this._scene._releasedSubMeshCounts[this._releaseBit];
    }
    /**
     * @internal
     * Retired entries leave the queue in one stable pass. The manager of a group whose queues are refreshed after releases (frozen) is told
     * of each one (see RenderingManager._recordReleased).
     * @param subMeshes the queue
     * @param group the group of the queue
     */
    static _RemoveRetired(subMeshes, group) {
        const data = subMeshes.data;
        const length = subMeshes.length;
        const manager = group?._manager?._refreshesReleases ? group._manager : null;
        let write = 0;
        for (let read = 0; read < length; read++) {
            const subMesh = data[read];
            if (subMesh._isDisposed && subMesh._isRetired()) {
                manager?._recordReleased(subMesh);
            }
            else {
                data[write++] = subMesh;
            }
        }
        subMeshes.length = write;
    }
    /**
     * Build in function which can be applied to ensure meshes of a special queue (opaque, alpha test, transparent)
     * are rendered back to front if in the same alpha index.
     *
     * @param a The first submesh
     * @param b The second submesh
     * @returns The result of the comparison
     */
    // eslint-disable-next-line @typescript-eslint/naming-convention
    static defaultTransparentSortCompare(a, b) {
        // Alpha index first
        if (a._alphaIndex > b._alphaIndex) {
            return 1;
        }
        if (a._alphaIndex < b._alphaIndex) {
            return -1;
        }
        // Then distance to camera
        return RenderingGroup.backToFrontSortCompare(a, b);
    }
    /**
     * Build in function which can be applied to ensure meshes of a special queue (opaque, alpha test, transparent)
     * are rendered back to front.
     *
     * @param a The first submesh
     * @param b The second submesh
     * @returns The result of the comparison
     */
    // eslint-disable-next-line @typescript-eslint/naming-convention
    static backToFrontSortCompare(a, b) {
        // Then distance to camera
        if (a._distanceToCamera < b._distanceToCamera) {
            return 1;
        }
        if (a._distanceToCamera > b._distanceToCamera) {
            return -1;
        }
        return 0;
    }
    /**
     * Build in function which can be applied to ensure meshes of a special queue (opaque, alpha test, transparent)
     * are rendered front to back (prevent overdraw).
     *
     * @param a The first submesh
     * @param b The second submesh
     * @returns The result of the comparison
     */
    // eslint-disable-next-line @typescript-eslint/naming-convention
    static frontToBackSortCompare(a, b) {
        // Then distance to camera
        if (a._distanceToCamera < b._distanceToCamera) {
            return -1;
        }
        if (a._distanceToCamera > b._distanceToCamera) {
            return 1;
        }
        return 0;
    }
    /**
     * Build in function which can be applied to ensure meshes of a special queue (opaque, alpha test, transparent)
     * are grouped by material then geometry.
     *
     * @param a The first submesh
     * @param b The second submesh
     * @returns The result of the comparison
     */
    static PainterSortCompare(a, b) {
        const meshA = a.getMesh();
        const meshB = b.getMesh();
        if (meshA.material && meshB.material) {
            return meshA.material.uniqueId - meshB.material.uniqueId;
        }
        return meshA.uniqueId - meshB.uniqueId;
    }
    /**
     * @internal
     * Clears _wasDispatched on particle systems and sprite managers currently held by this group (scoped pass rebuild).
     */
    _clearDispatchedParticleAndSpriteFlags() {
        for (let i = 0; i < this._particleSystems.length; i++) {
            this._particleSystems.data[i]._wasDispatched = false;
        }
        for (let i = 0; i < this._spriteManagers.length; i++) {
            this._spriteManagers.data[i]._wasDispatched = false;
        }
    }
    /**
     * @internal
     * Collects particle systems and sprite managers currently held by this group into manager-local membership sets.
     * @param particles target set for currently queued particle systems
     * @param sprites target set for currently queued sprite managers
     */
    _collectDispatchedParticlesAndSprites(particles, sprites) {
        const particleData = this._particleSystems.data;
        for (let i = 0; i < this._particleSystems.length; i++) {
            particles.add(particleData[i]);
        }
        const spriteData = this._spriteManagers.data;
        for (let i = 0; i < this._spriteManagers.length; i++) {
            sprites.add(spriteData[i]);
        }
    }
    /**
     * Resets the different lists of submeshes to prepare a new frame.
     */
    prepare() {
        this._opaqueSubMeshes.reset();
        this._transparentSubMeshes.reset();
        this._alphaTestSubMeshes.reset();
        this._depthOnlySubMeshes.reset();
        this._particleSystems.reset();
        this.prepareSprites();
        this._edgesRenderers.reset();
        this._empty = true;
        // the queues are empty: only a submesh released from now on can be a retired entry of them
        const counts = this._releasedSubMeshCounts;
        counts[0] = counts[1] = counts[2] = counts[3] = counts[4] = this._scene._releasedSubMeshCounts[this._releaseBit];
    }
    /**
     * @internal
     * After a refresh of frozen queues: a group is empty, as after an evaluation, when it has nothing to draw (it does not clear then). Its
     * sprites count: with maintainStateBetweenFrames, they stay dispatched and are not dispatched again.
     */
    _updateEmpty() {
        this._empty =
            this._opaqueSubMeshes.length === 0 &&
                this._alphaTestSubMeshes.length === 0 &&
                this._transparentSubMeshes.length === 0 &&
                this._depthOnlySubMeshes.length === 0 &&
                this._particleSystems.length === 0 &&
                this._spriteManagers.length === 0;
    }
    /**
     * Resets the different lists of sprites to prepare a new frame.
     */
    prepareSprites() {
        this._spriteManagers.reset();
        this._updateEmpty();
    }
    dispose() {
        this._opaqueSubMeshes.dispose();
        this._transparentSubMeshes.dispose();
        this._alphaTestSubMeshes.dispose();
        this._depthOnlySubMeshes.dispose();
        this._particleSystems.dispose();
        this._spriteManagers.dispose();
        this._edgesRenderers.dispose();
    }
    /**
     * Inserts the submesh in its correct queue depending on its material.
     * @param subMesh The submesh to dispatch
     * @param [mesh] Optional reference to the submeshes's mesh. Provide if you have an exiting reference to improve performance.
     * @param [material] Optional reference to the submeshes's material. Provide if you have an exiting reference to improve performance.
     */
    dispatch(subMesh, mesh, material) {
        // Get mesh and materials if not provided
        if (mesh === undefined) {
            mesh = subMesh.getMesh();
        }
        if (material === undefined) {
            material = subMesh.getMaterial();
        }
        if (material === null || material === undefined) {
            return;
        }
        if (material.needAlphaBlendingForMesh(mesh)) {
            // Transparent
            this._transparentSubMeshes.push(subMesh);
        }
        else if (material.needAlphaTestingForMesh(mesh)) {
            // Alpha test
            if (material.needDepthPrePass && !this.disableDepthPrePass) {
                this._depthOnlySubMeshes.push(subMesh);
            }
            this._alphaTestSubMeshes.push(subMesh);
        }
        else {
            if (material.needDepthPrePass && !this.disableDepthPrePass) {
                this._depthOnlySubMeshes.push(subMesh);
            }
            this._opaqueSubMeshes.push(subMesh); // Opaque
        }
        mesh._renderingGroup = this;
        if (mesh._edgesRenderer && mesh.isEnabled() && mesh.isVisible && mesh._edgesRenderer.isEnabled) {
            this._edgesRenderers.pushNoDuplicate(mesh._edgesRenderer);
        }
        this._empty = false;
    }
    dispatchSprites(spriteManager) {
        this._spriteManagers.push(spriteManager);
        this._empty = false;
    }
    dispatchParticles(particleSystem) {
        this._particleSystems.push(particleSystem);
        this._empty = false;
    }
    /** @internal */
    _hasDispatchedParticles() {
        return this._particleSystems.length > 0;
    }
    /** @internal */
    _hasDispatchedSprites() {
        return this._spriteManagers.length > 0;
    }
    _renderParticles(activeMeshes) {
        if (this._particleSystems.length === 0) {
            return;
        }
        // Particles
        const activeCamera = this._scene.activeCamera;
        this._notifySceneObservers(this._scene.onBeforeParticlesRenderingObservable);
        let rendered = false;
        for (let particleIndex = 0; particleIndex < this._particleSystems.length; particleIndex++) {
            const particleSystem = this._particleSystems.data[particleIndex];
            if ((activeCamera && activeCamera.layerMask & particleSystem.layerMask) === 0) {
                continue;
            }
            const emitter = particleSystem.emitter;
            if (!emitter.position || !activeMeshes || activeMeshes.indexOf(emitter) !== -1) {
                this._scene._activeParticles.addCount(particleSystem.render(), false);
                rendered = true;
            }
        }
        // a system that renders runs code of the user the group does not see (its observers before and after drawing its particles,
        // as the observers of the scene around them): it can change any material in place, so no reference kept before it stands for
        // the draws after it
        if (rendered) {
            this._scene.getEngine()._recordedDrawReferencesEpoch++;
        }
        this._notifySceneObservers(this._scene.onAfterParticlesRenderingObservable);
    }
    _renderSprites() {
        if (!this._scene.spritesEnabled || this._spriteManagers.length === 0) {
            return;
        }
        // Sprites
        const activeCamera = this._scene.activeCamera;
        this._notifySceneObservers(this._scene.onBeforeSpritesRenderingObservable);
        let rendered = false;
        for (let id = 0; id < this._spriteManagers.length; id++) {
            const spriteManager = this._spriteManagers.data[id];
            if ((activeCamera && activeCamera.layerMask & spriteManager.layerMask) !== 0) {
                spriteManager.render();
                rendered = true;
            }
        }
        // a manager that renders runs code of the user the group does not see (a sprite's animation-end callback, as the observers of
        // the scene around them): it can change any material in place, so no reference kept before it stands for the draws after it
        if (rendered) {
            this._scene.getEngine()._recordedDrawReferencesEpoch++;
        }
        this._notifySceneObservers(this._scene.onAfterSpritesRenderingObservable);
    }
    // the observers of the scene around the sprites and the particles of a group are code of the user between the draws of the frame:
    // they can change any material in place, so no reference kept before them stands for the draws after them (see
    // Material._getRecordedDrawReference)
    _notifySceneObservers(observable) {
        if (observable.hasObservers()) {
            observable.notifyObservers(this._scene);
            this._scene.getEngine()._recordedDrawReferencesEpoch++;
        }
    }
}
RenderingGroup._ZeroVector = Vector3.Zero();

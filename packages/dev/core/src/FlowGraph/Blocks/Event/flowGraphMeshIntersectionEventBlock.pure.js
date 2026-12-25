/** This file must only contain pure code and pure imports */
import { FlowGraphEventBlock } from "../../flowGraphEventBlock";
import { RichTypeAny, RichTypeBoolean } from "../../flowGraphRichTypes.pure";
import { RegisterClass } from "../../../Misc/typeStore";
/** Event source key used to build this block's event reference. */
const EventKey = "meshIntersection";
function IsCheckableMesh(value) {
    return !!value && typeof value.intersectsMesh === "function" && !value.isDisposed() && value.isEnabled();
}
/**
 * @experimental
 * An event block that fires when a source mesh starts or stops intersecting one of a list of target meshes.
 * The intersection is checked before each frame using the meshes' bounding volumes, so no physics engine is required.
 * The `onEnter` signal fires when a target starts intersecting the source and `onExit` fires when it stops.
 * The `out` and `done` signals fire on both transitions; use `isIntersecting` to tell them apart.
 * Disabled or disposed meshes are treated as not intersecting.
 */
export class FlowGraphMeshIntersectionEventBlock extends FlowGraphEventBlock {
    /** @returns the mesh intersection event key */
    get eventKey() {
        return EventKey;
    }
    /**
     * Constructs a new FlowGraphMeshIntersectionEventBlock.
     * @param config - optional configuration for the block
     */
    constructor(config) {
        super(config);
        this.type = "SceneBeforeRender" /* FlowGraphEventType.SceneBeforeRender */;
        this.sourceMesh = this.registerDataInput("sourceMesh", RichTypeAny);
        this.targetMeshes = this.registerDataInput("targetMeshes", RichTypeAny);
        this.usePreciseIntersection = this.registerDataInput("usePreciseIntersection", RichTypeBoolean, false);
        this.otherMesh = this.registerDataOutput("otherMesh", RichTypeAny);
        this.isIntersecting = this.registerDataOutput("isIntersecting", RichTypeBoolean, false);
        this.onEnter = this._registerSignalOutput("onEnter");
        this.onExit = this._registerSignalOutput("onExit");
    }
    /**
     * @internal
     */
    _preparePendingTasks(_context) {
        // The intersection state is created lazily on the first check.
    }
    /**
     * @internal
     */
    _executeEvent(context, _payload) {
        let state = context._getExecutionVariable(this, "_intersectionState", null);
        if (!state) {
            state = { intersecting: [], intersectingSet: new Set(), scratch: [], scratchSet: new Set(), visited: new Set() };
            context._setExecutionVariable(this, "_intersectionState", state);
        }
        const previous = state.intersecting;
        const previousSet = state.intersectingSet;
        const current = state.scratch;
        const currentSet = state.scratchSet;
        current.length = 0;
        currentSet.clear();
        state.visited.clear();
        // The check is not triggered by a signal, so start a new execution frame to refresh cached data blocks feeding the inputs.
        context._increaseExecutionId();
        const source = this.sourceMesh.getValue(context);
        if (IsCheckableMesh(source)) {
            const targets = this.targetMeshes.getValue(context);
            const precise = !!this.usePreciseIntersection.getValue(context);
            // Before-render runs before the frame's render id advances, so a cached world matrix can miss in-place transform changes.
            source.computeWorldMatrix(true);
            if (Array.isArray(targets)) {
                for (let i = 0; i < targets.length; i++) {
                    this._checkTarget(source, targets[i], precise, state);
                }
            }
            else {
                this._checkTarget(source, targets, precise, state);
            }
        }
        // Swap the lists before firing signals so re-entrant checks see a consistent state.
        state.intersecting = current;
        state.intersectingSet = currentSet;
        state.scratch = previous;
        state.scratchSet = previousSet;
        for (let i = 0; i < previous.length; i++) {
            if (!currentSet.has(previous[i])) {
                this._fireTransition(context, previous[i], false);
            }
        }
        for (let i = 0; i < current.length; i++) {
            if (!previousSet.has(current[i])) {
                this._fireTransition(context, current[i], true);
            }
        }
        return true;
    }
    _checkTarget(source, target, precise, state) {
        if (target === source || state.visited.has(target)) {
            return;
        }
        state.visited.add(target);
        if (!IsCheckableMesh(target)) {
            return;
        }
        target.computeWorldMatrix(true);
        if (source.intersectsMesh(target, precise)) {
            state.scratch.push(target);
            state.scratchSet.add(target);
        }
    }
    _fireTransition(context, other, entered) {
        this.otherMesh.setValue(other, context);
        this.isIntersecting.setValue(entered, context);
        context._notifyExecuteNode(this);
        (entered ? this.onEnter : this.onExit)._activateSignal(context);
        this.done._activateSignal(context);
        this.out._activateSignal(context);
    }
    /**
     * @internal
     */
    _cancelPendingTasks(context) {
        context._setExecutionVariable(this, "_intersectionState", null);
    }
    /**
     * @returns class name of the block.
     */
    getClassName() {
        return "FlowGraphMeshIntersectionEventBlock" /* FlowGraphBlockNames.MeshIntersectionEvent */;
    }
}
let _Registered = false;
/**
 * Register side effects for flowGraphMeshIntersectionEventBlock.
 * Safe to call multiple times; only the first call has an effect.
 */
export function RegisterFlowGraphMeshIntersectionEventBlock() {
    if (_Registered) {
        return;
    }
    _Registered = true;
    RegisterClass("FlowGraphMeshIntersectionEventBlock" /* FlowGraphBlockNames.MeshIntersectionEvent */, FlowGraphMeshIntersectionEventBlock);
}

import { __esDecorate, __runInitializers } from "tslib";
import { NodeRenderGraphBlock } from "../../nodeRenderGraphBlock";
import { NodeRenderGraphBlockConnectionPointTypes } from "../../Types/nodeRenderGraphTypes";
import { editableInPropertyPage } from "../../../../Decorators/nodeDecorator";
import { Constants } from "core/Engines/constants";
/**
 * Base class for post process like blocks.
 */
let NodeRenderGraphBasePostProcessBlock = (() => {
    var _a;
    let _classSuper = NodeRenderGraphBlock;
    let _instanceExtraInitializers = [];
    let _get_sourceSamplingMode_decorators;
    let _get_alphaMode_decorators;
    return _a = class NodeRenderGraphBasePostProcessBlock extends _classSuper {
            /**
             * Create a new NodeRenderGraphBasePostProcessBlock
             * @param name defines the block name
             * @param frameGraph defines the hosting frame graph
             * @param scene defines the hosting scene
             */
            constructor(name, frameGraph, scene) {
                super(name, frameGraph, scene);
                this._frameGraphTask = __runInitializers(this, _instanceExtraInitializers);
                this.registerInput("source", NodeRenderGraphBlockConnectionPointTypes.AutoDetect);
                this.registerInput("target", NodeRenderGraphBlockConnectionPointTypes.AutoDetect, true);
                this.source.addExcludedConnectionPointFromAllowedTypes(NodeRenderGraphBlockConnectionPointTypes.TextureAllButBackBuffer);
                this.target.addExcludedConnectionPointFromAllowedTypes(NodeRenderGraphBlockConnectionPointTypes.TextureAll);
            }
            _finalizeInputOutputRegistering() {
                this._addDependenciesInput();
                this.registerOutput("output", NodeRenderGraphBlockConnectionPointTypes.BasedOnInput);
                this.output._typeConnectionSource = () => {
                    return this.target.isConnected ? this.target : this.source;
                };
            }
            /** Sampling mode used to sample from the source texture */
            get sourceSamplingMode() {
                return this._frameGraphTask.sourceSamplingMode;
            }
            set sourceSamplingMode(value) {
                this._frameGraphTask.sourceSamplingMode = value;
            }
            /** The alpha mode to use when applying the post process. */
            get alphaMode() {
                return this._frameGraphTask.alphaMode;
            }
            set alphaMode(value) {
                this._frameGraphTask.alphaMode = value;
            }
            /**
             * Gets the current class name
             * @returns the class name
             */
            getClassName() {
                return "NodeRenderGraphBasePostProcessBlock";
            }
            /**
             * Gets the source input component
             */
            get source() {
                return this._inputs[0];
            }
            /**
             * Gets the target input component
             */
            get target() {
                return this._inputs[1];
            }
            /**
             * Gets the output component
             */
            get output() {
                return this._outputs[0];
            }
            _buildBlock(state) {
                super._buildBlock(state);
                this.output.value = this._frameGraphTask.outputTexture;
                this._frameGraphTask.sourceTexture = this.source.connectedPoint?.value;
                this._frameGraphTask.targetTexture = this.target.connectedPoint?.value;
            }
            _dumpPropertiesCode() {
                const codes = [];
                codes.push(`${this._codeVariableName}.sourceSamplingMode = ${this.sourceSamplingMode};`);
                codes.push(`${this._codeVariableName}.alphaMode = ${this.alphaMode};`);
                return super._dumpPropertiesCode() + codes.join("\n");
            }
            serialize() {
                const serializationObject = super.serialize();
                serializationObject.sourceSamplingMode = this.sourceSamplingMode;
                serializationObject.alphaMode = this.alphaMode;
                return serializationObject;
            }
            _deserialize(serializationObject) {
                super._deserialize(serializationObject);
                this.sourceSamplingMode = serializationObject.sourceSamplingMode;
                this.alphaMode = serializationObject.alphaMode ?? Constants.ALPHA_DISABLE;
            }
        },
        (() => {
            const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
            _get_sourceSamplingMode_decorators = [editableInPropertyPage("Source sampling mode", 8 /* PropertyTypeForEdition.SamplingMode */, "BASE PROPERTIES")];
            _get_alphaMode_decorators = [editableInPropertyPage("Alpha Mode", 5 /* PropertyTypeForEdition.List */, "BASE PROPERTIES", {
                    options: [
                        { label: "Disabled", value: Constants.ALPHA_DISABLE },
                        { label: "Combine", value: Constants.ALPHA_COMBINE },
                        { label: "One One", value: Constants.ALPHA_ONEONE },
                        { label: "Add", value: Constants.ALPHA_ADD },
                        { label: "Subtract", value: Constants.ALPHA_SUBTRACT },
                        { label: "Multiply", value: Constants.ALPHA_MULTIPLY },
                        { label: "Maximized", value: Constants.ALPHA_MAXIMIZED },
                        { label: "Pre-multiplied", value: Constants.ALPHA_PREMULTIPLIED },
                        { label: "Pre-multiplied Porter Duff", value: Constants.ALPHA_PREMULTIPLIED_PORTERDUFF },
                        { label: "Screen Mode", value: Constants.ALPHA_SCREENMODE },
                        { label: "OneOne OneOne", value: Constants.ALPHA_ONEONE_ONEONE },
                        { label: "Alpha to Color", value: Constants.ALPHA_ALPHATOCOLOR },
                        { label: "Reverse One Minus", value: Constants.ALPHA_REVERSEONEMINUS },
                        { label: "Source+Dest * (1 - SourceAlpha)", value: Constants.ALPHA_SRC_DSTONEMINUSSRCALPHA },
                        { label: "OneOne OneZero", value: Constants.ALPHA_ONEONE_ONEZERO },
                        { label: "Exclusion", value: Constants.ALPHA_EXCLUSION },
                        { label: "Layer Accumulate", value: Constants.ALPHA_LAYER_ACCUMULATE },
                    ],
                })];
            __esDecorate(_a, null, _get_sourceSamplingMode_decorators, { kind: "getter", name: "sourceSamplingMode", static: false, private: false, access: { has: obj => "sourceSamplingMode" in obj, get: obj => obj.sourceSamplingMode }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(_a, null, _get_alphaMode_decorators, { kind: "getter", name: "alphaMode", static: false, private: false, access: { has: obj => "alphaMode" in obj, get: obj => obj.alphaMode }, metadata: _metadata }, null, _instanceExtraInitializers);
            if (_metadata) Object.defineProperty(_a, Symbol.metadata, { enumerable: true, configurable: true, writable: true, value: _metadata });
        })(),
        _a;
})();
export { NodeRenderGraphBasePostProcessBlock };

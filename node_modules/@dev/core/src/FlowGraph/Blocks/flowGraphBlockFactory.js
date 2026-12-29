import { FlowGraphBlock } from "../flowGraphBlock";
/**
 * Any external module that wishes to add a new block to the flow graph can add to this object using the helper function.
 */
const CustomBlocks = {};
/**
 * Reverse lookup: short block name → full "module/blockName" key, for O(1) fallback.
 */
const ShortNameToFullKey = {};
/**
 * If you want to add a new block to the block factory, you should use this function.
 * Please be sure to choose a unique name and define the responsible module.
 * @param module the name of the module that is responsible for the block
 * @param blockName the name of the block. This should be unique.
 * @param factory an async factory function to generate the block
 */
// eslint-disable-next-line @typescript-eslint/naming-convention
export function addToBlockFactory(module, blockName, factory) {
    const fullKey = `${module}/${blockName}`;
    CustomBlocks[fullKey] = factory;
    ShortNameToFullKey[blockName] = fullKey;
}
function _IsFlowGraphBlockConstructor(value) {
    return typeof value === "function" && value.prototype instanceof FlowGraphBlock;
}
async function _LoadBlock(modulePromise, blockName) {
    const module = await modulePromise;
    let block;
    let register;
    for (const [exportName, value] of Object.entries(module)) {
        if (exportName === blockName && _IsFlowGraphBlockConstructor(value)) {
            block = value;
        }
        else if (exportName.startsWith("RegisterFlowGraph") && typeof value === "function") {
            register = value;
        }
    }
    if (!block || !register) {
        throw new Error(`Invalid FlowGraph block module for ${blockName}`);
    }
    register();
    if (blockName === "FlowGraphPlayAnimationBlock") {
        const { RegisterAnimationGroup } = await import("../../Animations/animationGroup.pure");
        RegisterAnimationGroup();
    }
    return block;
}
/**
 * a function to get a factory function for a block.
 * @param blockName the block name to initialize. If the block comes from an external module, the name should be in the format "module/blockName"
 * @returns an async factory function that will return the block class when called.
 */
// eslint-disable-next-line @typescript-eslint/naming-convention
export function blockFactory(blockName) {
    switch (blockName) {
        case "FlowGraphPlayAnimationBlock" /* FlowGraphBlockNames.PlayAnimation */:
            return async () => await _LoadBlock(import("./Execution/Animation/flowGraphPlayAnimationBlock.pure"), "FlowGraphPlayAnimationBlock");
        case "FlowGraphStopAnimationBlock" /* FlowGraphBlockNames.StopAnimation */:
            return async () => await _LoadBlock(import("./Execution/Animation/flowGraphStopAnimationBlock.pure"), "FlowGraphStopAnimationBlock");
        case "FlowGraphPauseAnimationBlock" /* FlowGraphBlockNames.PauseAnimation */:
            return async () => await _LoadBlock(import("./Execution/Animation/flowGraphPauseAnimationBlock.pure"), "FlowGraphPauseAnimationBlock");
        case "FlowGraphInterpolationBlock" /* FlowGraphBlockNames.ValueInterpolation */:
            return async () => await _LoadBlock(import("./Execution/Animation/flowGraphInterpolationBlock.pure"), "FlowGraphInterpolationBlock");
        case "FlowGraphSceneReadyEventBlock" /* FlowGraphBlockNames.SceneReadyEvent */:
            return async () => await _LoadBlock(import("./Event/flowGraphSceneReadyEventBlock.pure"), "FlowGraphSceneReadyEventBlock");
        case "FlowGraphSceneTickEventBlock" /* FlowGraphBlockNames.SceneTickEvent */:
            return async () => await _LoadBlock(import("./Event/flowGraphSceneTickEventBlock.pure"), "FlowGraphSceneTickEventBlock");
        case "FlowGraphSendCustomEventBlock" /* FlowGraphBlockNames.SendCustomEvent */:
            return async () => await _LoadBlock(import("./Event/flowGraphSendCustomEventBlock.pure"), "FlowGraphSendCustomEventBlock");
        case "FlowGraphReceiveCustomEventBlock" /* FlowGraphBlockNames.ReceiveCustomEvent */:
            return async () => await _LoadBlock(import("./Event/flowGraphReceiveCustomEventBlock.pure"), "FlowGraphReceiveCustomEventBlock");
        case "FlowGraphStopEventPropagationBlock" /* FlowGraphBlockNames.StopEventPropagation */:
            return async () => await _LoadBlock(import("./Event/flowGraphStopEventPropagationBlock.pure"), "FlowGraphStopEventPropagationBlock");
        case "FlowGraphMeshPickEventBlock" /* FlowGraphBlockNames.MeshPickEvent */:
            return async () => await _LoadBlock(import("./Event/flowGraphMeshPickEventBlock.pure"), "FlowGraphMeshPickEventBlock");
        case "FlowGraphMeshIntersectionEventBlock" /* FlowGraphBlockNames.MeshIntersectionEvent */:
            return async () => await _LoadBlock(import("./Event/flowGraphMeshIntersectionEventBlock.pure"), "FlowGraphMeshIntersectionEventBlock");
        case "FlowGraphEBlock" /* FlowGraphBlockNames.E */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphEBlock");
        case "FlowGraphPIBlock" /* FlowGraphBlockNames.PI */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphPiBlock");
        case "FlowGraphTauBlock" /* FlowGraphBlockNames.Tau */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphTauBlock");
        case "FlowGraphInfBlock" /* FlowGraphBlockNames.Inf */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphInfBlock");
        case "FlowGraphNaNBlock" /* FlowGraphBlockNames.NaN */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphNaNBlock");
        case "FlowGraphRandomBlock" /* FlowGraphBlockNames.Random */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphRandomBlock");
        case "FlowGraphAddBlock" /* FlowGraphBlockNames.Add */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphAddBlock");
        case "FlowGraphSubtractBlock" /* FlowGraphBlockNames.Subtract */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphSubtractBlock");
        case "FlowGraphMultiplyBlock" /* FlowGraphBlockNames.Multiply */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphMultiplyBlock");
        case "FlowGraphDivideBlock" /* FlowGraphBlockNames.Divide */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphDivideBlock");
        case "FlowGraphAbsBlock" /* FlowGraphBlockNames.Abs */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphAbsBlock");
        case "FlowGraphSignBlock" /* FlowGraphBlockNames.Sign */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphSignBlock");
        case "FlowGraphTruncBlock" /* FlowGraphBlockNames.Trunc */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphTruncBlock");
        case "FlowGraphFloorBlock" /* FlowGraphBlockNames.Floor */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphFloorBlock");
        case "FlowGraphCeilBlock" /* FlowGraphBlockNames.Ceil */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphCeilBlock");
        case "FlowGraphRoundBlock" /* FlowGraphBlockNames.Round */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphRoundBlock");
        case "FlowGraphFractBlock" /* FlowGraphBlockNames.Fraction */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphFractionBlock");
        case "FlowGraphNegationBlock" /* FlowGraphBlockNames.Negation */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphNegationBlock");
        case "FlowGraphModuloBlock" /* FlowGraphBlockNames.Modulo */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphModuloBlock");
        case "FlowGraphMinBlock" /* FlowGraphBlockNames.Min */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphMinBlock");
        case "FlowGraphMaxBlock" /* FlowGraphBlockNames.Max */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphMaxBlock");
        case "FlowGraphClampBlock" /* FlowGraphBlockNames.Clamp */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphClampBlock");
        case "FlowGraphSaturateBlock" /* FlowGraphBlockNames.Saturate */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphSaturateBlock");
        case "FlowGraphMathInterpolationBlock" /* FlowGraphBlockNames.MathInterpolation */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphMathInterpolationBlock");
        case "FlowGraphMathSlerpBlock" /* FlowGraphBlockNames.MathSlerp */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphMathSlerpBlock");
        case "FlowGraphSmoothStepBlock" /* FlowGraphBlockNames.SmoothStep */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphMathSmoothStepBlock");
        case "FlowGraphRGBToOkLChBlock" /* FlowGraphBlockNames.RGBToOkLCh */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphRGBToOkLChBlock");
        case "FlowGraphRGBFromOkLChBlock" /* FlowGraphBlockNames.RGBFromOkLCh */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphRGBFromOkLChBlock");
        case "FlowGraphEqualityBlock" /* FlowGraphBlockNames.Equality */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphEqualityBlock");
        case "FlowGraphLessThanBlock" /* FlowGraphBlockNames.LessThan */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphLessThanBlock");
        case "FlowGraphLessThanOrEqualBlock" /* FlowGraphBlockNames.LessThanOrEqual */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphLessThanOrEqualBlock");
        case "FlowGraphGreaterThanBlock" /* FlowGraphBlockNames.GreaterThan */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphGreaterThanBlock");
        case "FlowGraphGreaterThanOrEqualBlock" /* FlowGraphBlockNames.GreaterThanOrEqual */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphGreaterThanOrEqualBlock");
        case "FlowGraphIsNaNBlock" /* FlowGraphBlockNames.IsNaN */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphIsNanBlock");
        case "FlowGraphIsInfBlock" /* FlowGraphBlockNames.IsInfinity */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphIsInfinityBlock");
        case "FlowGraphDegToRadBlock" /* FlowGraphBlockNames.DegToRad */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphDegToRadBlock");
        case "FlowGraphRadToDegBlock" /* FlowGraphBlockNames.RadToDeg */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphRadToDegBlock");
        case "FlowGraphSinBlock" /* FlowGraphBlockNames.Sin */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphSinBlock");
        case "FlowGraphCosBlock" /* FlowGraphBlockNames.Cos */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphCosBlock");
        case "FlowGraphTanBlock" /* FlowGraphBlockNames.Tan */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphTanBlock");
        case "FlowGraphASinBlock" /* FlowGraphBlockNames.Asin */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphAsinBlock");
        case "FlowGraphACosBlock" /* FlowGraphBlockNames.Acos */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphAcosBlock");
        case "FlowGraphATanBlock" /* FlowGraphBlockNames.Atan */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphAtanBlock");
        case "FlowGraphATan2Block" /* FlowGraphBlockNames.Atan2 */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphAtan2Block");
        case "FlowGraphSinhBlock" /* FlowGraphBlockNames.Sinh */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphSinhBlock");
        case "FlowGraphCoshBlock" /* FlowGraphBlockNames.Cosh */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphCoshBlock");
        case "FlowGraphTanhBlock" /* FlowGraphBlockNames.Tanh */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphTanhBlock");
        case "FlowGraphASinhBlock" /* FlowGraphBlockNames.Asinh */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphAsinhBlock");
        case "FlowGraphACoshBlock" /* FlowGraphBlockNames.Acosh */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphAcoshBlock");
        case "FlowGraphATanhBlock" /* FlowGraphBlockNames.Atanh */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphAtanhBlock");
        case "FlowGraphExponentialBlock" /* FlowGraphBlockNames.Exponential */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphExpBlock");
        case "FlowGraphLogBlock" /* FlowGraphBlockNames.Log */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphLogBlock");
        case "FlowGraphLog2Block" /* FlowGraphBlockNames.Log2 */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphLog2Block");
        case "FlowGraphLog10Block" /* FlowGraphBlockNames.Log10 */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphLog10Block");
        case "FlowGraphSquareRootBlock" /* FlowGraphBlockNames.SquareRoot */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphSquareRootBlock");
        case "FlowGraphPowerBlock" /* FlowGraphBlockNames.Power */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphPowerBlock");
        case "FlowGraphCubeRootBlock" /* FlowGraphBlockNames.CubeRoot */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphCubeRootBlock");
        case "FlowGraphBitwiseAndBlock" /* FlowGraphBlockNames.BitwiseAnd */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphBitwiseAndBlock");
        case "FlowGraphBitwiseOrBlock" /* FlowGraphBlockNames.BitwiseOr */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphBitwiseOrBlock");
        case "FlowGraphBitwiseNotBlock" /* FlowGraphBlockNames.BitwiseNot */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphBitwiseNotBlock");
        case "FlowGraphBitwiseXorBlock" /* FlowGraphBlockNames.BitwiseXor */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphBitwiseXorBlock");
        case "FlowGraphBitwiseLeftShiftBlock" /* FlowGraphBlockNames.BitwiseLeftShift */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphBitwiseLeftShiftBlock");
        case "FlowGraphBitwiseRightShiftBlock" /* FlowGraphBlockNames.BitwiseRightShift */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphBitwiseRightShiftBlock");
        case "FlowGraphLengthBlock" /* FlowGraphBlockNames.Length */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphVectorMathBlocks.pure"), "FlowGraphLengthBlock");
        case "FlowGraphNormalizeBlock" /* FlowGraphBlockNames.Normalize */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphVectorMathBlocks.pure"), "FlowGraphNormalizeBlock");
        case "FlowGraphDotBlock" /* FlowGraphBlockNames.Dot */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphVectorMathBlocks.pure"), "FlowGraphDotBlock");
        case "FlowGraphCrossBlock" /* FlowGraphBlockNames.Cross */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphVectorMathBlocks.pure"), "FlowGraphCrossBlock");
        case "FlowGraphRotate2DBlock" /* FlowGraphBlockNames.Rotate2D */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphVectorMathBlocks.pure"), "FlowGraphRotate2DBlock");
        case "FlowGraphRotate3DBlock" /* FlowGraphBlockNames.Rotate3D */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphVectorMathBlocks.pure"), "FlowGraphRotate3DBlock");
        case "FlowGraphTransposeBlock" /* FlowGraphBlockNames.Transpose */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMatrixMathBlocks.pure"), "FlowGraphTransposeBlock");
        case "FlowGraphDeterminantBlock" /* FlowGraphBlockNames.Determinant */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMatrixMathBlocks.pure"), "FlowGraphDeterminantBlock");
        case "FlowGraphInvertMatrixBlock" /* FlowGraphBlockNames.InvertMatrix */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMatrixMathBlocks.pure"), "FlowGraphInvertMatrixBlock");
        case "FlowGraphMatrixMultiplicationBlock" /* FlowGraphBlockNames.MatrixMultiplication */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMatrixMathBlocks.pure"), "FlowGraphMatrixMultiplicationBlock");
        case "FlowGraphBranchBlock" /* FlowGraphBlockNames.Branch */:
            return async () => await _LoadBlock(import("./Execution/ControlFlow/flowGraphBranchBlock.pure"), "FlowGraphBranchBlock");
        case "FlowGraphSetDelayBlock" /* FlowGraphBlockNames.SetDelay */:
            return async () => await _LoadBlock(import("./Execution/ControlFlow/flowGraphSetDelayBlock.pure"), "FlowGraphSetDelayBlock");
        case "FlowGraphCancelDelayBlock" /* FlowGraphBlockNames.CancelDelay */:
            return async () => await _LoadBlock(import("./Execution/ControlFlow/flowGraphCancelDelayBlock.pure"), "FlowGraphCancelDelayBlock");
        case "FlowGraphCallCounterBlock" /* FlowGraphBlockNames.CallCounter */:
            return async () => await _LoadBlock(import("./Execution/ControlFlow/flowGraphCounterBlock.pure"), "FlowGraphCallCounterBlock");
        case "FlowGraphDebounceBlock" /* FlowGraphBlockNames.Debounce */:
            return async () => await _LoadBlock(import("./Execution/ControlFlow/flowGraphDebounceBlock.pure"), "FlowGraphDebounceBlock");
        case "FlowGraphThrottleBlock" /* FlowGraphBlockNames.Throttle */:
            return async () => await _LoadBlock(import("./Execution/ControlFlow/flowGraphThrottleBlock.pure"), "FlowGraphThrottleBlock");
        case "FlowGraphDoNBlock" /* FlowGraphBlockNames.DoN */:
            return async () => await _LoadBlock(import("./Execution/ControlFlow/flowGraphDoNBlock.pure"), "FlowGraphDoNBlock");
        case "FlowGraphFlipFlopBlock" /* FlowGraphBlockNames.FlipFlop */:
            return async () => await _LoadBlock(import("./Execution/ControlFlow/flowGraphFlipFlopBlock.pure"), "FlowGraphFlipFlopBlock");
        case "FlowGraphForLoopBlock" /* FlowGraphBlockNames.ForLoop */:
            return async () => await _LoadBlock(import("./Execution/ControlFlow/flowGraphForLoopBlock.pure"), "FlowGraphForLoopBlock");
        case "FlowGraphMultiGateBlock" /* FlowGraphBlockNames.MultiGate */:
            return async () => await _LoadBlock(import("./Execution/ControlFlow/flowGraphMultiGateBlock.pure"), "FlowGraphMultiGateBlock");
        case "FlowGraphSequenceBlock" /* FlowGraphBlockNames.Sequence */:
            return async () => await _LoadBlock(import("./Execution/ControlFlow/flowGraphSequenceBlock.pure"), "FlowGraphSequenceBlock");
        case "FlowGraphSwitchBlock" /* FlowGraphBlockNames.Switch */:
            return async () => await _LoadBlock(import("./Execution/ControlFlow/flowGraphSwitchBlock.pure"), "FlowGraphSwitchBlock");
        case "FlowGraphWaitAllBlock" /* FlowGraphBlockNames.WaitAll */:
            return async () => await _LoadBlock(import("./Execution/ControlFlow/flowGraphWaitAllBlock.pure"), "FlowGraphWaitAllBlock");
        case "FlowGraphWhileLoopBlock" /* FlowGraphBlockNames.WhileLoop */:
            return async () => await _LoadBlock(import("./Execution/ControlFlow/flowGraphWhileLoopBlock.pure"), "FlowGraphWhileLoopBlock");
        case "FlowGraphConsoleLogBlock" /* FlowGraphBlockNames.ConsoleLog */:
            return async () => await _LoadBlock(import("./Execution/flowGraphConsoleLogBlock.pure"), "FlowGraphConsoleLogBlock");
        case "FlowGraphConditionalBlock" /* FlowGraphBlockNames.Conditional */:
            return async () => await _LoadBlock(import("./Data/flowGraphConditionalDataBlock.pure"), "FlowGraphConditionalDataBlock");
        case "FlowGraphConstantBlock" /* FlowGraphBlockNames.Constant */:
            return async () => await _LoadBlock(import("./Data/flowGraphConstantBlock.pure"), "FlowGraphConstantBlock");
        case "FlowGraphTransformCoordinatesSystemBlock" /* FlowGraphBlockNames.TransformCoordinatesSystem */:
            return async () => await _LoadBlock(import("./Data/flowGraphTransformCoordinatesSystemBlock.pure"), "FlowGraphTransformCoordinatesSystemBlock");
        case "FlowGraphGetAssetBlock" /* FlowGraphBlockNames.GetAsset */:
            return async () => await _LoadBlock(import("./Data/flowGraphGetAssetBlock.pure"), "FlowGraphGetAssetBlock");
        case "FlowGraphGetPropertyBlock" /* FlowGraphBlockNames.GetProperty */:
            return async () => await _LoadBlock(import("./Data/flowGraphGetPropertyBlock.pure"), "FlowGraphGetPropertyBlock");
        case "FlowGraphSetPropertyBlock" /* FlowGraphBlockNames.SetProperty */:
            return async () => await _LoadBlock(import("./Execution/flowGraphSetPropertyBlock.pure"), "FlowGraphSetPropertyBlock");
        case "FlowGraphGetVariableBlock" /* FlowGraphBlockNames.GetVariable */:
            return async () => await _LoadBlock(import("./Data/flowGraphGetVariableBlock.pure"), "FlowGraphGetVariableBlock");
        case "FlowGraphSetVariableBlock" /* FlowGraphBlockNames.SetVariable */:
            return async () => await _LoadBlock(import("./Execution/flowGraphSetVariableBlock.pure"), "FlowGraphSetVariableBlock");
        case "FlowGraphJsonPointerParserBlock" /* FlowGraphBlockNames.JsonPointerParser */:
            return async () => await _LoadBlock(import("./Data/Transformers/flowGraphJsonPointerParserBlock.pure"), "FlowGraphJsonPointerParserBlock");
        case "FlowGraphLeadingZerosBlock" /* FlowGraphBlockNames.LeadingZeros */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphLeadingZerosBlock");
        case "FlowGraphTrailingZerosBlock" /* FlowGraphBlockNames.TrailingZeros */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphTrailingZerosBlock");
        case "FlowGraphOneBitsCounterBlock" /* FlowGraphBlockNames.OneBitsCounter */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathBlocks.pure"), "FlowGraphOneBitsCounterBlock");
        case "FlowGraphCombineVector2Block" /* FlowGraphBlockNames.CombineVector2 */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathCombineExtractBlocks.pure"), "FlowGraphCombineVector2Block");
        case "FlowGraphCombineVector3Block" /* FlowGraphBlockNames.CombineVector3 */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathCombineExtractBlocks.pure"), "FlowGraphCombineVector3Block");
        case "FlowGraphCombineVector4Block" /* FlowGraphBlockNames.CombineVector4 */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathCombineExtractBlocks.pure"), "FlowGraphCombineVector4Block");
        case "FlowGraphCombineMatrixBlock" /* FlowGraphBlockNames.CombineMatrix */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathCombineExtractBlocks.pure"), "FlowGraphCombineMatrixBlock");
        case "FlowGraphCombineMatrix2DBlock" /* FlowGraphBlockNames.CombineMatrix2D */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathCombineExtractBlocks.pure"), "FlowGraphCombineMatrix2DBlock");
        case "FlowGraphCombineMatrix3DBlock" /* FlowGraphBlockNames.CombineMatrix3D */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathCombineExtractBlocks.pure"), "FlowGraphCombineMatrix3DBlock");
        case "FlowGraphExtractVector2Block" /* FlowGraphBlockNames.ExtractVector2 */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathCombineExtractBlocks.pure"), "FlowGraphExtractVector2Block");
        case "FlowGraphExtractVector3Block" /* FlowGraphBlockNames.ExtractVector3 */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathCombineExtractBlocks.pure"), "FlowGraphExtractVector3Block");
        case "FlowGraphExtractVector4Block" /* FlowGraphBlockNames.ExtractVector4 */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathCombineExtractBlocks.pure"), "FlowGraphExtractVector4Block");
        case "FlowGraphExtractMatrixBlock" /* FlowGraphBlockNames.ExtractMatrix */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathCombineExtractBlocks.pure"), "FlowGraphExtractMatrixBlock");
        case "FlowGraphExtractMatrix2DBlock" /* FlowGraphBlockNames.ExtractMatrix2D */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathCombineExtractBlocks.pure"), "FlowGraphExtractMatrix2DBlock");
        case "FlowGraphExtractMatrix3DBlock" /* FlowGraphBlockNames.ExtractMatrix3D */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMathCombineExtractBlocks.pure"), "FlowGraphExtractMatrix3DBlock");
        case "FlowGraphTransformVectorBlock" /* FlowGraphBlockNames.TransformVector */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphVectorMathBlocks.pure"), "FlowGraphTransformBlock");
        case "FlowGraphTransformCoordinatesBlock" /* FlowGraphBlockNames.TransformCoordinates */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphVectorMathBlocks.pure"), "FlowGraphTransformCoordinatesBlock");
        case "FlowGraphConjugateBlock" /* FlowGraphBlockNames.Conjugate */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphVectorMathBlocks.pure"), "FlowGraphConjugateBlock");
        case "FlowGraphAngleBetweenBlock" /* FlowGraphBlockNames.AngleBetween */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphVectorMathBlocks.pure"), "FlowGraphAngleBetweenBlock");
        case "FlowGraphQuaternionFromAxisAngleBlock" /* FlowGraphBlockNames.QuaternionFromAxisAngle */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphVectorMathBlocks.pure"), "FlowGraphQuaternionFromAxisAngleBlock");
        case "FlowGraphAxisAngleFromQuaternionBlock" /* FlowGraphBlockNames.AxisAngleFromQuaternion */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphVectorMathBlocks.pure"), "FlowGraphAxisAngleFromQuaternionBlock");
        case "FlowGraphQuaternionFromDirectionsBlock" /* FlowGraphBlockNames.QuaternionFromDirections */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphVectorMathBlocks.pure"), "FlowGraphQuaternionFromDirectionsBlock");
        case "FlowGraphQuaternionFromUpForwardBlock" /* FlowGraphBlockNames.QuaternionFromUpForward */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphVectorMathBlocks.pure"), "FlowGraphQuaternionFromUpForwardBlock");
        case "FlowGraphQuaternionFromAnglesBlock" /* FlowGraphBlockNames.QuaternionFromAngles */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphVectorMathBlocks.pure"), "FlowGraphQuaternionFromAnglesBlock");
        case "FlowGraphVectorSlerpBlock" /* FlowGraphBlockNames.VectorSlerp */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphVectorMathBlocks.pure"), "FlowGraphVectorSlerpBlock");
        case "FlowGraphMatrixDecompose" /* FlowGraphBlockNames.MatrixDecompose */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMatrixMathBlocks.pure"), "FlowGraphMatrixDecomposeBlock");
        case "FlowGraphMatrixCompose" /* FlowGraphBlockNames.MatrixCompose */:
            return async () => await _LoadBlock(import("./Data/Math/flowGraphMatrixMathBlocks.pure"), "FlowGraphMatrixComposeBlock");
        case "FlowGraphBooleanToFloat" /* FlowGraphBlockNames.BooleanToFloat */:
            return async () => await _LoadBlock(import("./Data/Transformers/flowGraphTypeToTypeBlocks.pure"), "FlowGraphBooleanToFloat");
        case "FlowGraphBooleanToInt" /* FlowGraphBlockNames.BooleanToInt */:
            return async () => await _LoadBlock(import("./Data/Transformers/flowGraphTypeToTypeBlocks.pure"), "FlowGraphBooleanToInt");
        case "FlowGraphFloatToBoolean" /* FlowGraphBlockNames.FloatToBoolean */:
            return async () => await _LoadBlock(import("./Data/Transformers/flowGraphTypeToTypeBlocks.pure"), "FlowGraphFloatToBoolean");
        case "FlowGraphIntToBoolean" /* FlowGraphBlockNames.IntToBoolean */:
            return async () => await _LoadBlock(import("./Data/Transformers/flowGraphTypeToTypeBlocks.pure"), "FlowGraphIntToBoolean");
        case "FlowGraphIntToFloat" /* FlowGraphBlockNames.IntToFloat */:
            return async () => await _LoadBlock(import("./Data/Transformers/flowGraphTypeToTypeBlocks.pure"), "FlowGraphIntToFloat");
        case "FlowGraphFloatToInt" /* FlowGraphBlockNames.FloatToInt */:
            return async () => await _LoadBlock(import("./Data/Transformers/flowGraphTypeToTypeBlocks.pure"), "FlowGraphFloatToInt");
        case "FlowGraphEasingBlock" /* FlowGraphBlockNames.Easing */:
            return async () => await _LoadBlock(import("./Execution/Animation/flowGraphEasingBlock.pure"), "FlowGraphEasingBlock");
        case "FlowGraphBezierCurveEasing" /* FlowGraphBlockNames.BezierCurveEasing */:
            return async () => await _LoadBlock(import("./Execution/Animation/flowGraphBezierCurveEasingBlock.pure"), "FlowGraphBezierCurveEasingBlock");
        case "FlowGraphPointerOverEventBlock" /* FlowGraphBlockNames.PointerOverEvent */:
            return async () => await _LoadBlock(import("./Event/flowGraphPointerOverEventBlock.pure"), "FlowGraphPointerOverEventBlock");
        case "FlowGraphPointerOutEventBlock" /* FlowGraphBlockNames.PointerOutEvent */:
            return async () => await _LoadBlock(import("./Event/flowGraphPointerOutEventBlock.pure"), "FlowGraphPointerOutEventBlock");
        case "FlowGraphPointerDownEventBlock" /* FlowGraphBlockNames.PointerDownEvent */:
            return async () => await _LoadBlock(import("./Event/flowGraphPointerDownEventBlock.pure"), "FlowGraphPointerDownEventBlock");
        case "FlowGraphPointerUpEventBlock" /* FlowGraphBlockNames.PointerUpEvent */:
            return async () => await _LoadBlock(import("./Event/flowGraphPointerUpEventBlock.pure"), "FlowGraphPointerUpEventBlock");
        case "FlowGraphPointerMoveEventBlock" /* FlowGraphBlockNames.PointerMoveEvent */:
            return async () => await _LoadBlock(import("./Event/flowGraphPointerMoveEventBlock.pure"), "FlowGraphPointerMoveEventBlock");
        // Keyboard
        case "FlowGraphKeyDownEventBlock" /* FlowGraphBlockNames.KeyDownEvent */:
            return async () => await _LoadBlock(import("./Event/flowGraphKeyDownEventBlock.pure"), "FlowGraphKeyDownEventBlock");
        case "FlowGraphKeyUpEventBlock" /* FlowGraphBlockNames.KeyUpEvent */:
            return async () => await _LoadBlock(import("./Event/flowGraphKeyUpEventBlock.pure"), "FlowGraphKeyUpEventBlock");
        case "FlowGraphIsKeyPressedBlock" /* FlowGraphBlockNames.IsKeyPressed */:
            return async () => await _LoadBlock(import("./Data/flowGraphIsKeyPressedBlock.pure"), "FlowGraphIsKeyPressedBlock");
        case "FlowGraphContextBlock" /* FlowGraphBlockNames.Context */:
            return async () => await _LoadBlock(import("./Data/Utils/flowGraphContextBlock.pure"), "FlowGraphContextBlock");
        case "FlowGraphArrayIndexBlock" /* FlowGraphBlockNames.ArrayIndex */:
            return async () => await _LoadBlock(import("./Data/Utils/flowGraphArrayIndexBlock.pure"), "FlowGraphArrayIndexBlock");
        case "FlowGraphCodeExecutionBlock" /* FlowGraphBlockNames.CodeExecution */:
            return async () => (await import("./Data/Utils/flowGraphCodeExecutionBlock")).FlowGraphCodeExecutionBlock;
        case "FlowGraphIndexOfBlock" /* FlowGraphBlockNames.IndexOf */:
            return async () => await _LoadBlock(import("./Data/Utils/flowGraphIndexOfBlock.pure"), "FlowGraphIndexOfBlock");
        case "FlowGraphFunctionReference" /* FlowGraphBlockNames.FunctionReference */:
            return async () => await _LoadBlock(import("./Data/Utils/flowGraphFunctionReferenceBlock.pure"), "FlowGraphFunctionReferenceBlock");
        case "FlowGraphDataSwitchBlock" /* FlowGraphBlockNames.DataSwitch */:
            return async () => await _LoadBlock(import("./Data/flowGraphDataSwitchBlock.pure"), "FlowGraphDataSwitchBlock");
        case "FlowGraphDebugBlock" /* FlowGraphBlockNames.DebugBlock */:
            return async () => await _LoadBlock(import("./Data/flowGraphDebugBlock.pure"), "FlowGraphDebugBlock");
        // Physics
        case "FlowGraphPhysicsCollisionEventBlock" /* FlowGraphBlockNames.PhysicsCollisionEvent */:
            return async () => await _LoadBlock(import("./Event/flowGraphPhysicsCollisionEventBlock.pure"), "FlowGraphPhysicsCollisionEventBlock");
        case "FlowGraphApplyForceBlock" /* FlowGraphBlockNames.PhysicsApplyForce */:
            return async () => await _LoadBlock(import("./Execution/Physics/flowGraphApplyForceBlock.pure"), "FlowGraphApplyForceBlock");
        case "FlowGraphApplyImpulseBlock" /* FlowGraphBlockNames.PhysicsApplyImpulse */:
            return async () => await _LoadBlock(import("./Execution/Physics/flowGraphApplyImpulseBlock.pure"), "FlowGraphApplyImpulseBlock");
        case "FlowGraphSetLinearVelocityBlock" /* FlowGraphBlockNames.PhysicsSetLinearVelocity */:
            return async () => await _LoadBlock(import("./Execution/Physics/flowGraphSetLinearVelocityBlock.pure"), "FlowGraphSetLinearVelocityBlock");
        case "FlowGraphSetAngularVelocityBlock" /* FlowGraphBlockNames.PhysicsSetAngularVelocity */:
            return async () => await _LoadBlock(import("./Execution/Physics/flowGraphSetAngularVelocityBlock.pure"), "FlowGraphSetAngularVelocityBlock");
        case "FlowGraphSetPhysicsMotionTypeBlock" /* FlowGraphBlockNames.PhysicsSetMotionType */:
            return async () => await _LoadBlock(import("./Execution/Physics/flowGraphSetPhysicsMotionTypeBlock.pure"), "FlowGraphSetPhysicsMotionTypeBlock");
        case "FlowGraphGetLinearVelocityBlock" /* FlowGraphBlockNames.PhysicsGetLinearVelocity */:
            return async () => await _LoadBlock(import("./Data/Physics/flowGraphGetLinearVelocityBlock.pure"), "FlowGraphGetLinearVelocityBlock");
        case "FlowGraphGetAngularVelocityBlock" /* FlowGraphBlockNames.PhysicsGetAngularVelocity */:
            return async () => await _LoadBlock(import("./Data/Physics/flowGraphGetAngularVelocityBlock.pure"), "FlowGraphGetAngularVelocityBlock");
        case "FlowGraphGetPhysicsMassPropertiesBlock" /* FlowGraphBlockNames.PhysicsGetMassProperties */:
            return async () => await _LoadBlock(import("./Data/Physics/flowGraphGetPhysicsMassPropertiesBlock.pure"), "FlowGraphGetPhysicsMassPropertiesBlock");
        // Audio
        case "FlowGraphPlaySoundBlock" /* FlowGraphBlockNames.AudioPlaySound */:
            return async () => await _LoadBlock(import("./Execution/Audio/flowGraphPlaySoundBlock.pure"), "FlowGraphPlaySoundBlock");
        case "FlowGraphStopSoundBlock" /* FlowGraphBlockNames.AudioStopSound */:
            return async () => await _LoadBlock(import("./Execution/Audio/flowGraphStopSoundBlock.pure"), "FlowGraphStopSoundBlock");
        case "FlowGraphPauseSoundBlock" /* FlowGraphBlockNames.AudioPauseSound */:
            return async () => await _LoadBlock(import("./Execution/Audio/flowGraphPauseSoundBlock.pure"), "FlowGraphPauseSoundBlock");
        case "FlowGraphSetSoundVolumeBlock" /* FlowGraphBlockNames.AudioSetVolume */:
            return async () => await _LoadBlock(import("./Execution/Audio/flowGraphSetSoundVolumeBlock.pure"), "FlowGraphSetSoundVolumeBlock");
        case "FlowGraphSoundEndedEventBlock" /* FlowGraphBlockNames.AudioSoundEndedEvent */:
            return async () => await _LoadBlock(import("./Event/flowGraphSoundEndedEventBlock.pure"), "FlowGraphSoundEndedEventBlock");
        case "FlowGraphGetSoundVolumeBlock" /* FlowGraphBlockNames.AudioGetVolume */:
            return async () => await _LoadBlock(import("./Data/Audio/flowGraphGetSoundVolumeBlock.pure"), "FlowGraphGetSoundVolumeBlock");
        case "FlowGraphIsSoundPlayingBlock" /* FlowGraphBlockNames.AudioIsSoundPlaying */:
            return async () => await _LoadBlock(import("./Data/Audio/flowGraphIsSoundPlayingBlock.pure"), "FlowGraphIsSoundPlayingBlock");
        default:
            // check if the block is a custom block
            if (CustomBlocks[blockName]) {
                return CustomBlocks[blockName];
            }
            // Fallback: O(1) reverse lookup by short name (e.g. "FlowGraphGLTFDataProvider" → "KHR_interactivity/FlowGraphGLTFDataProvider")
            if (!blockName.includes("/")) {
                const fullKey = ShortNameToFullKey[blockName];
                if (fullKey && CustomBlocks[fullKey]) {
                    return CustomBlocks[fullKey];
                }
            }
            throw new Error(`Unknown block name ${blockName}`);
    }
}

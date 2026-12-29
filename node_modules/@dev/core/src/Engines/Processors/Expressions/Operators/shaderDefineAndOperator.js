import { ShaderDefineExpression } from "../shaderDefineExpression";
/** @internal */
export class ShaderDefineAndOperator extends ShaderDefineExpression {
    isTrue(preprocessors) {
        return this.leftOperand.isTrue(preprocessors) && this.rightOperand.isTrue(preprocessors);
    }
    evaluate(preprocessors) {
        // the left side can settle it, and then the right one is not read
        const left = this.leftOperand.evaluate(preprocessors);
        if (left === false) {
            return false;
        }
        const right = this.rightOperand.evaluate(preprocessors);
        return right === false ? false : left && right;
    }
}

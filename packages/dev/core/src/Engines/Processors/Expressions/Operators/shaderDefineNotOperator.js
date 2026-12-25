import { ShaderDefineExpression } from "../shaderDefineExpression";
/** @internal */
export class ShaderDefineNotOperator extends ShaderDefineExpression {
    constructor() {
        super(...arguments);
        /** A literal alone in the group: as the whole condition it keeps its old reading, #if !(1) as #if 1 */
        this.literalAlone = false;
        /** An even count of "!" before the group, as in !!(...): the group read by its value, not negated */
        this.double = false;
    }
    isTrue(preprocessors) {
        return this.literalAlone ? this.operand.isTrue(preprocessors) : this.operand.evaluate(preprocessors) === this.double;
    }
    evaluate(preprocessors) {
        const value = this.operand.evaluate(preprocessors);
        return value === undefined ? undefined : value === this.double;
    }
}

import { ShaderDefineExpression } from "../shaderDefineExpression";
/** @internal */
export class ShaderDefineIsDefinedOperator extends ShaderDefineExpression {
    constructor(define, not = false) {
        super();
        this.define = define;
        this.not = not;
        const literal = /^\s*(!?)\s*(0[xX][0-9a-fA-F]+|\d+)\s*$/.exec(define);
        this._literal = literal ? (Number(literal[2]) !== 0) !== (literal[1] === "!") : undefined;
    }
    isTrue(preprocessors) {
        let condition = preprocessors[this.define] !== undefined;
        if (this.not) {
            condition = !condition;
        }
        return condition;
    }
    evaluate(preprocessors) {
        // outside a negation a literal keeps its old reading, a define that is not defined (isTrue)
        return this._literal === undefined ? this.isTrue(preprocessors) : this._literal !== this.not;
    }
}

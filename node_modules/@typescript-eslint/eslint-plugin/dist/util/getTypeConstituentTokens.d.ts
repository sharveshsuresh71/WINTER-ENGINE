import type { TSESLint, TSESTree } from '@typescript-eslint/utils';
/**
 * Finds the tokens to remove along with a union or intersection constituent:
 * the `|` or `&` operator next to it, and any parentheses around it.
 */
export declare function getTypeConstituentTokens(sourceCode: Readonly<TSESLint.SourceCode>, constituentNode: TSESTree.TypeNode): {
    bracketAfterTokens: TSESTree.Token[];
    bracketBeforeTokens: TSESTree.Token[];
    operatorAfterToken: TSESTree.Token | undefined;
    operatorBeforeToken: TSESTree.Token | undefined;
};

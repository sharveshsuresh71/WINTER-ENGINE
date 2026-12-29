import type { TSESTree } from '@typescript-eslint/types';
import type * as ts from 'typescript';
/**
 * Describes specific types or values declared in local files.
 * See [TypeOrValueSpecifier > FileSpecifier](/packages/type-utils/type-or-value-specifier#filespecifier).
 */
export interface FileSpecifier {
    from: 'file';
    /**
     * Type or value name(s) to match on, as exact strings or regex literal strings such as `"/^Foo/u"`.
     */
    name: string | string[];
    /**
     * A specific file the types or values must be declared in.
     */
    path?: string;
}
/**
 * Describes specific types or values declared in TypeScript's built-in lib definitions.
 * See [TypeOrValueSpecifier > LibSpecifier](/packages/type-utils/type-or-value-specifier#libspecifier).
 */
export interface LibSpecifier {
    from: 'lib';
    /**
     * Type or value name(s) to match on, as exact strings or regex literal strings such as `"/^Foo/u"`.
     */
    name: string | string[];
}
/**
 * Describes specific types or values imported from packages.
 * See [TypeOrValueSpecifier > PackageSpecifier](/packages/type-utils/type-or-value-specifier#packagespecifier).
 */
export interface PackageSpecifier {
    from: 'package';
    /**
     * Type or value name(s) to match on, as exact strings or regex literal strings such as `"/^Foo/u"`.
     */
    name: string | string[];
    /**
     * Package name the type or value must be declared in, or a regex literal string tested against package names.
     */
    package: string;
}
/**
 * A centralized format for rule options to describe specific _types_ and/or _values_.
 * See [TypeOrValueSpecifier](/packages/type-utils/type-or-value-specifier).
 */
export type TypeOrValueSpecifier = string | FileSpecifier | LibSpecifier | PackageSpecifier;
declare const schema: {
    readonly items: {
        readonly oneOf: readonly [{
            readonly type: 'string';
        }, {
            readonly additionalProperties: false;
            readonly properties: {
                readonly from: {
                    readonly enum: readonly ['file'];
                    readonly type: 'string';
                };
                readonly name: {
                    readonly oneOf: readonly [{
                        readonly type: 'string';
                    }, {
                        readonly items: {
                            readonly type: 'string';
                        };
                        readonly minItems: 1;
                        readonly type: 'array';
                        readonly uniqueItems: true;
                    }];
                };
                readonly path: {
                    readonly type: 'string';
                };
            };
            readonly required: readonly ['from', 'name'];
            readonly type: 'object';
        }, {
            readonly additionalProperties: false;
            readonly properties: {
                readonly from: {
                    readonly enum: readonly ['lib'];
                    readonly type: 'string';
                };
                readonly name: {
                    readonly oneOf: readonly [{
                        readonly type: 'string';
                    }, {
                        readonly items: {
                            readonly type: 'string';
                        };
                        readonly minItems: 1;
                        readonly type: 'array';
                        readonly uniqueItems: true;
                    }];
                };
            };
            readonly required: readonly ['from', 'name'];
            readonly type: 'object';
        }, {
            readonly additionalProperties: false;
            readonly properties: {
                readonly from: {
                    readonly enum: readonly ['package'];
                    readonly type: 'string';
                };
                readonly name: {
                    readonly oneOf: readonly [{
                        readonly type: 'string';
                    }, {
                        readonly items: {
                            readonly type: 'string';
                        };
                        readonly minItems: 1;
                        readonly type: 'array';
                        readonly uniqueItems: true;
                    }];
                };
                readonly package: {
                    readonly type: 'string';
                };
            };
            readonly required: readonly ['from', 'name', 'package'];
            readonly type: 'object';
        }];
    };
    readonly type: 'array';
};
type MutableArraysRecursive<T> = T extends readonly unknown[] ? {
    -readonly [Key in keyof T]: MutableArraysRecursive<T[Key]>;
} : {
    [Key in keyof T]: MutableArraysRecursive<T[Key]>;
};
export declare const typeOrValueSpecifiersSchema: MutableArraysRecursive<typeof schema>;
export declare function typeMatchesSpecifier(type: ts.Type, specifier: TypeOrValueSpecifier, program: ts.Program): boolean;
export declare const typeMatchesSomeSpecifier: (type: ts.Type, specifiers: TypeOrValueSpecifier[] | undefined, program: ts.Program) => boolean;
export declare function valueMatchesSpecifier(node: TSESTree.Node, specifier: TypeOrValueSpecifier, program: ts.Program, type: ts.Type): boolean;
export declare const valueMatchesSomeSpecifier: (node: TSESTree.Node, specifiers: TypeOrValueSpecifier[] | undefined, program: ts.Program, type: ts.Type) => boolean;
export {};

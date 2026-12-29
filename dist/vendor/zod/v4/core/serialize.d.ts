import { type $ZodRegistry } from "./registries.js";
import type * as schemas from "./schemas.js";
/** A JSON value. Non-JSON values are tagged: `{ "$bigint": "1" }`, `{ "$date": "…" }`, `{ "$regexp": "/a/i" }`, `{ "$fn": "name" }`. */
export type SerializedValue = null | boolean | number | string | SerializedValue[] | {
    [k: string]: SerializedValue | undefined;
};
/** A schema's def, with its child schemas and checks serialized in place. */
export interface SerializedSchema {
    type: schemas.$ZodTypeDef["type"];
    checks?: (SerializedCheck | SerializedSchema | SerializedRef)[];
    /** Registry metadata, e.g. `description`. */
    meta?: {
        [k: string]: SerializedValue;
    };
    /** Marks a node that a `$ref` elsewhere points to. */
    $id?: string;
    /** An exact optional, whose def matches a plain optional's. */
    exact?: true;
    /** A custom string format, which may share a built-in format's name. */
    custom?: true;
    /** The version of Zod that wrote the document, on its root. */
    $zod?: string;
    [k: string]: SerializedValue | undefined;
}
export type SerializedRef = {
    $ref: string;
};
/** A serialized check def. A string format used as a check (`z.string().email()`) is a full {@link SerializedSchema}. */
export interface SerializedCheck {
    check: string;
    [k: string]: SerializedValue | undefined;
}
/** What `serialize()` returns: the root schema, stamped with the version of Zod that wrote it. */
export type Serialized = SerializedSchema & {
    $zod: string;
};
export interface SerializeParams {
    /** Functions to serialize by name as `{ "$fn": name }`. Pass the same map to `deserialize()`. */
    functions?: Record<string, (...args: any[]) => any>;
    /** Where to read metadata from. Default `z.globalRegistry`. */
    metadata?: $ZodRegistry<any>;
    /** With `false`, leaves out what can't be serialized instead of throwing: a check or message is dropped, and any other schema becomes its inner type or `z.any()`. Default `true`. */
    strict?: boolean;
}
export interface DeserializeParams {
    /** Functions referenced by `{ "$fn": name }`. */
    functions?: Record<string, (...args: any[]) => any>;
    /** Where to register `meta`. Default `z.globalRegistry`. */
    registry?: $ZodRegistry<any>;
    /** With `false`, reads a document from another version of Zod and leaves out what this one can't rebuild, as `serialize()` does. Default `true`. */
    strict?: boolean;
}
type Ctor = new (def: any) => schemas.$ZodType;
/** Looks up the class a flavor builds, by its name less the `Zod` or `ZodMini` prefix. */
export type DeserializeClasses = (name: SerializableClass) => Ctor;
declare const TYPE_CLASSES: {
    readonly string: "String";
    readonly number: "Number";
    readonly boolean: "Boolean";
    readonly bigint: "BigInt";
    readonly symbol: "Symbol";
    readonly null: "Null";
    readonly undefined: "Undefined";
    readonly void: "Void";
    readonly never: "Never";
    readonly any: "Any";
    readonly unknown: "Unknown";
    readonly date: "Date";
    readonly object: "Object";
    readonly record: "Record";
    readonly file: "File";
    readonly array: "Array";
    readonly tuple: "Tuple";
    readonly union: "Union";
    readonly intersection: "Intersection";
    readonly map: "Map";
    readonly set: "Set";
    readonly enum: "Enum";
    readonly literal: "Literal";
    readonly nullable: "Nullable";
    readonly optional: "Optional";
    readonly nonoptional: "NonOptional";
    readonly success: "Success";
    readonly transform: "Transform";
    readonly default: "Default";
    readonly prefault: "Prefault";
    readonly catch: "Catch";
    readonly nan: "NaN";
    readonly pipe: "Pipe";
    readonly readonly: "Readonly";
    readonly template_literal: "TemplateLiteral";
    readonly promise: "Promise";
    readonly lazy: "Lazy";
    readonly function: "Function";
    readonly custom: "Custom";
};
declare const FORMAT_CLASSES: {
    readonly email: "Email";
    readonly url: "URL";
    readonly emoji: "Emoji";
    readonly uuid: "UUID";
    readonly guid: "GUID";
    readonly nanoid: "NanoID";
    readonly cuid: "CUID";
    readonly cuid2: "CUID2";
    readonly ulid: "ULID";
    readonly xid: "XID";
    readonly ksuid: "KSUID";
    readonly datetime: "ISODateTime";
    readonly date: "ISODate";
    readonly time: "ISOTime";
    readonly duration: "ISODuration";
    readonly ipv4: "IPv4";
    readonly ipv6: "IPv6";
    readonly cidrv4: "CIDRv4";
    readonly cidrv6: "CIDRv6";
    readonly mac: "MAC";
    readonly base64: "Base64";
    readonly base64url: "Base64URL";
    readonly e164: "E164";
    readonly credit_card: "CreditCard";
    readonly iban: "IBAN";
    readonly jwt: "JWT";
};
/** Every class `deserialize()` builds, by its name less the `Zod` or `ZodMini` prefix. */
export type SerializableClass = (typeof TYPE_CLASSES)[keyof typeof TYPE_CLASSES] | (typeof FORMAT_CLASSES)[keyof typeof FORMAT_CLASSES] | "CustomStringFormat" | "NumberFormat" | "BigIntFormat" | "ExactOptional" | "DiscriminatedUnion" | "Xor" | "Codec";
/** Serializes a schema to JSON that mirrors its def. Throws on anything the JSON can't carry, like an unnamed function, unless `strict` is `false`. */
export declare function serialize(schema: schemas.$ZodType, params?: SerializeParams): Serialized;
/** @internal Rebuilds a schema from {@link serialize} output with a flavor's classes. */
export declare function _deserialize(doc: SerializedSchema, classes: DeserializeClasses, params?: DeserializeParams): schemas.$ZodType;
export {};

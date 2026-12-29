import { type DeserializeParams, type SerializedSchema } from "../core/serialize.js";
import * as schemas from "./schemas.js";
/** Rebuilds a schema serialized with `z.serialize()`. */
export declare function deserialize(doc: SerializedSchema, params?: DeserializeParams): schemas.ZodType;

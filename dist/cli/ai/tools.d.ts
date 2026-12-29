import { z } from "../../vendor/zod/index.js";
export declare const ReadFileInput: z.ZodObject<{
    path: z.ZodString;
}, z.core.$strict>;
export declare const WriteFilesInput: z.ZodObject<{
    files: z.ZodArray<z.ZodObject<{
        path: z.ZodString;
        content: z.ZodString;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type Approver = (summary: {
    paths: string[];
    overwrites: string[];
}) => Promise<boolean> | boolean;
export interface ToolResult {
    ok: boolean;
    message: string;
    changed?: string[];
}
export declare function readProjectFile(project: string, input: unknown): Promise<ToolResult>;
/**
 * Writes several files as one change. Duplicate paths are rejected. Existing files are
 * overwritten only with approval. Every write goes to a temp file then renames; if any
 * step fails, all earlier changes are restored from backups.
 */
export declare function writeProjectFiles(project: string, input: unknown, approve: Approver): Promise<ToolResult>;

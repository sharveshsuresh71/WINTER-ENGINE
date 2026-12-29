import { z } from "../vendor/zod/index.js";
export declare const ReplySchema: z.ZodObject<{
    files: z.ZodArray<z.ZodObject<{
        path: z.ZodString;
        content: z.ZodString;
    }, z.core.$strip>>;
}, z.core.$strip>;
export type ReplyFile = z.infer<typeof ReplySchema>["files"][number];
export declare function parseReply(text: string): ReplyFile[];
export declare function safeTarget(projectDir: string, relPath: string): string;
export declare function applyFiles(projectDir: string, files: ReplyFile[]): Promise<string[]>;

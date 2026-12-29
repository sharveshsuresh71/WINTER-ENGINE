#!/usr/bin/env node
export interface ParsedArgs {
    flags: Record<string, string | true>;
    positional: string[];
}
export declare function parseArgs(argv: string[]): ParsedArgs;

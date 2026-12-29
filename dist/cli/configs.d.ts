export interface ConfigFile {
    file: string;
    note: string;
    content: string;
}
export declare function mcpServerEntry(projectDir: string): {
    command: string;
    args: string[];
};
export declare function claudeDesktopConfig(projectDir: string): ConfigFile;
export declare function opencodeConfig(projectDir: string, { localModel }?: {
    localModel?: string;
}): ConfigFile;
export declare function chatgptPromptPack(task: string): ConfigFile;

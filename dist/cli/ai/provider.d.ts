export interface ProviderConfig {
    baseUrl: string;
    model: string;
    apiKeyEnv?: string;
    timeoutMs?: number;
}
export interface ChatMessage {
    role: "system" | "user" | "assistant";
    content: string;
}
export interface ChatResult {
    text: string;
    usage?: {
        promptTokens?: number;
        completionTokens?: number;
    };
}
export declare class ProviderError extends Error {
    readonly status?: number | undefined;
    constructor(message: string, status?: number | undefined);
}
export declare function validateConfig(cfg: ProviderConfig): void;
export declare function chat(cfg: ProviderConfig, messages: ChatMessage[], opts?: {
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
}): Promise<ChatResult>;

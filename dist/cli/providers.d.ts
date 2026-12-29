export type Transport = "mcp-stdio" | "manual-bridge";
export interface ProviderInfo {
    label: string;
    transport: Transport;
    summary: string;
}
export declare const PROVIDERS: Record<string, ProviderInfo>;
export interface LocalModelDefault {
    baseURL: string;
    model: string;
}
export declare const LOCAL_MODEL_DEFAULTS: Record<string, LocalModelDefault>;
export declare function getProvider(id: string | undefined): ProviderInfo & {
    id: string;
};

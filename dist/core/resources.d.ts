interface Entry<T> {
    refs: number;
    value: T | undefined;
    error: unknown;
    promise: Promise<T> | null;
}
export declare class ResourceManager {
    entries: Map<string, Entry<any>>;
    acquire<T>(key: string, loader: (key: string) => Promise<T> | T): Promise<T>;
    release<T>(key: string, dispose?: (value: T) => void): boolean;
    has(key: string): boolean;
    size(): number;
}
export {};

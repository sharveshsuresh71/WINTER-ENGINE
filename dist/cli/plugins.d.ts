export declare const VENDOR: string;
export interface BundledPlugin {
    id: string;
    name: string;
    src: string;
    license: string;
    source: string;
    status: string;
}
export declare const BUNDLED_PLUGINS: BundledPlugin[];
export interface InstalledPlugin {
    id: string;
    name: string;
    path: string;
    source: string;
    license: string;
    status: string;
}
export declare function installBundledPlugins(root: string): Promise<InstalledPlugin[]>;

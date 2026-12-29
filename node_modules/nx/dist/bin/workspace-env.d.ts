/**
 * Loads the workspace's root `.env` files, then sends Node's fatal error
 * reports to its workspace data directory. The `.env` files load first because
 * importing `cache-directory` resolves and checks the configured directories,
 * which read `NX_*` variables those files can set.
 */
export declare function loadWorkspaceEnv(workspaceDir: string): Promise<void>;

declare module "@journeyapps/wa-sqlite/src/examples/OPFSCoopSyncVFS.js" {
  import { Base } from "@journeyapps/wa-sqlite/src/VFS.js";
  interface SharedFile {
    accessHandle: { getSize(): number } | null;
    /** Hears other tabs asking for the file; called by hand, it lets go of the file as if one did. */
    handleRequestChannel: { onmessage: ((event: unknown) => void) | null };
  }
  export class OPFSCoopSyncVFS extends Base {
    constructor(name: string, module: unknown);
    lastError: Error | null;
    persistentFiles: Map<string, SharedFile>;
    accessiblePaths: Set<string>;
    isReady(): Promise<boolean>;
    jAccess(name: string, flags: number, result: DataView): number;
  }
}

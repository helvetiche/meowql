import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { InstanceInfo, Overview, QueryResult, RuntimeEvent } from "./types";

/** Typed wrappers around the Tauri commands exposed by src-tauri/src/lib.rs. */
export const api = {
  overview: () => invoke<Overview>("get_overview"),
  install: (engineId: string) =>
    invoke<InstanceInfo>("install_engine", { engineId }),
  start: (instanceId: string) =>
    invoke<InstanceInfo>("start_instance", { instanceId }),
  stop: (instanceId: string) =>
    invoke<InstanceInfo>("stop_instance", { instanceId }),
  uninstall: (engineId: string) =>
    invoke<void>("uninstall_engine", { engineId }),
  query: (instanceId: string, sql: string, database?: string) =>
    invoke<QueryResult>("run_query", { instanceId, sql, database: database ?? null }),
  onProgress: (handler: (event: RuntimeEvent) => void): Promise<UnlistenFn> =>
    listen<RuntimeEvent>("runtime:progress", (event) => handler(event.payload)),
};

export function errorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return String(error);
}

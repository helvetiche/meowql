export type Stage =
  | "downloading"
  | "verifying"
  | "extracting"
  | "initializing"
  | "configuring"
  | "starting"
  | "stopping"
  | "removing"
  | "removed"
  | "ready"
  | "stopped";

export interface RuntimeEvent {
  engine: string;
  instance_id: string | null;
  stage: Stage;
  message: string;
  percent: number | null;
  bytes_done: number | null;
  bytes_total: number | null;
}

export interface ReleaseInfo {
  version: string;
  build: string;
  url: string;
  sha256: string;
  size_bytes: number;
  file_name: string;
}

export interface EngineInfo {
  id: string;
  name: string;
  tagline: string;
  version: string;
  installed: boolean;
  release: ReleaseInfo | null;
}

export interface ConnectionInfo {
  host: string;
  port: number;
  username: string;
  password: string;
  database: string;
}

export type InstanceStatus = "running" | "stopped" | "unhealthy";

export interface InstanceInfo {
  id: string;
  engine: string;
  version: string;
  status: InstanceStatus;
  connection: ConnectionInfo;
  uri: string;
  data_dir: string;
  log_file: string;
  server_version: string | null;
  health_detail: string | null;
}

export interface Overview {
  engines: EngineInfo[];
  instances: InstanceInfo[];
  data_dir: string;
}

export interface ResultSet {
  columns: string[];
  rows: (string | null)[][];
  row_count: number;
  /** True when the backend capped this set at the row or byte budget. */
  truncated?: boolean;
}

export interface QueryResult {
  results: ResultSet[];
  elapsed_ms: number;
}

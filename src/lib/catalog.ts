import type { Icon } from "@phosphor-icons/react";
import { BracketsCurlyIcon } from "@phosphor-icons/react/dist/csr/BracketsCurly";
import { BroadcastIcon } from "@phosphor-icons/react/dist/csr/Broadcast";
import { ChartBarIcon } from "@phosphor-icons/react/dist/csr/ChartBar";
import { ChartLineIcon } from "@phosphor-icons/react/dist/csr/ChartLine";
import { ColumnsIcon } from "@phosphor-icons/react/dist/csr/Columns";
import { CubeIcon } from "@phosphor-icons/react/dist/csr/Cube";
import { DatabaseIcon } from "@phosphor-icons/react/dist/csr/Database";
import { FileTextIcon } from "@phosphor-icons/react/dist/csr/FileText";
import { GaugeIcon } from "@phosphor-icons/react/dist/csr/Gauge";
import { GitBranchIcon } from "@phosphor-icons/react/dist/csr/GitBranch";
import { GraphIcon } from "@phosphor-icons/react/dist/csr/Graph";
import { HardDrivesIcon } from "@phosphor-icons/react/dist/csr/HardDrives";
import { KeyIcon } from "@phosphor-icons/react/dist/csr/Key";
import { LeafIcon } from "@phosphor-icons/react/dist/csr/Leaf";
import { LightningIcon } from "@phosphor-icons/react/dist/csr/Lightning";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/dist/csr/MagnifyingGlass";
import { PulseIcon } from "@phosphor-icons/react/dist/csr/Pulse";
import { ShareNetworkIcon } from "@phosphor-icons/react/dist/csr/ShareNetwork";
import { SparkleIcon } from "@phosphor-icons/react/dist/csr/Sparkle";
import { SquaresFourIcon } from "@phosphor-icons/react/dist/csr/SquaresFour";
import { StackIcon } from "@phosphor-icons/react/dist/csr/Stack";
import { TableIcon } from "@phosphor-icons/react/dist/csr/Table";
import { WaveformIcon } from "@phosphor-icons/react/dist/csr/Waveform";

export type TagTone = "blue" | "green" | "purple" | "amber" | "rose" | "teal";

export type EngineFamily =
  | "relational"
  | "document"
  | "vector"
  | "keyValue"
  | "analytics"
  | "wideColumn"
  | "graph"
  | "timeSeries";

// Muted gradients: darker bottom-left, slightly brighter top-right for a soft shine.
// `ink` matches the bottom-left stop and is used as text color on white buttons.
export const CARD_PALETTES: Record<EngineFamily, { gradient: string; ink: string }> = {
  relational: {
    gradient: "bg-linear-to-tr from-[#522a2d] via-[#653539] to-[#7a4145]",
    ink: "#522a2d",
  },
  document: {
    gradient: "bg-linear-to-tr from-[#243a2c] via-[#304a38] to-[#3d5c46]",
    ink: "#243a2c",
  },
  vector: {
    gradient: "bg-linear-to-tr from-[#332e4f] via-[#423c63] to-[#524a78]",
    ink: "#332e4f",
  },
  keyValue: {
    gradient: "bg-linear-to-tr from-[#4d3819] via-[#604623] to-[#73552c]",
    ink: "#4d3819",
  },
  analytics: {
    gradient: "bg-linear-to-tr from-[#223348] via-[#2c435b] to-[#37536f]",
    ink: "#223348",
  },
  wideColumn: {
    gradient: "bg-linear-to-tr from-[#4a3321] via-[#5d402a] to-[#705035]",
    ink: "#4a3321",
  },
  graph: {
    gradient: "bg-linear-to-tr from-[#1f403c] via-[#29524d] to-[#356660]",
    ink: "#1f403c",
  },
  timeSeries: {
    gradient: "bg-linear-to-tr from-[#213b45] via-[#2b4c59] to-[#365e6e]",
    ink: "#213b45",
  },
};

export interface EngineTag {
  label: string;
  tone: TagTone;
  icon: Icon;
}

export interface CatalogEntry {
  id: string;
  name: string;
  version: string;
  sizeBytes: number;
  description: string;
  tags: EngineTag[];
  family: EngineFamily;
  icon: Icon;
  /** True for engines wired into the runtime; only PostgreSQL today. */
  available: boolean;
}

const MB = 1024 * 1024;

/** Tag shorthands keep the catalog below readable. */
const TAG = {
  relational: { label: "Relational", tone: "blue", icon: TableIcon },
  sql: { label: "SQL", tone: "teal", icon: BracketsCurlyIcon },
  openSource: { label: "Open Source", tone: "green", icon: GitBranchIcon },
  oltp: { label: "OLTP", tone: "green", icon: GaugeIcon },
  nosql: { label: "NoSQL", tone: "amber", icon: LeafIcon },
  nosqlRose: { label: "NoSQL", tone: "rose", icon: LeafIcon },
  document: { label: "Document", tone: "purple", icon: FileTextIcon },
  json: { label: "JSON", tone: "teal", icon: BracketsCurlyIcon },
  vector: { label: "Vector", tone: "purple", icon: CubeIcon },
  ai: { label: "AI", tone: "rose", icon: SparkleIcon },
  search: { label: "Search", tone: "teal", icon: MagnifyingGlassIcon },
  keyValue: { label: "Key-Value", tone: "amber", icon: KeyIcon },
  inMemory: { label: "In-Memory", tone: "teal", icon: LightningIcon },
  cache: { label: "Cache", tone: "rose", icon: GaugeIcon },
  embedded: { label: "Embedded", tone: "green", icon: HardDrivesIcon },
  columnar: { label: "Columnar", tone: "blue", icon: ColumnsIcon },
  olap: { label: "OLAP", tone: "purple", icon: ChartBarIcon },
  analytics: { label: "Analytics", tone: "teal", icon: ChartLineIcon },
  wideColumn: { label: "Wide-Column", tone: "amber", icon: SquaresFourIcon },
  distributed: { label: "Distributed", tone: "teal", icon: ShareNetworkIcon },
  graph: { label: "Graph", tone: "purple", icon: GraphIcon },
  timeSeries: { label: "Time-Series", tone: "teal", icon: WaveformIcon },
  metrics: { label: "Metrics", tone: "blue", icon: PulseIcon },
  iot: { label: "IoT", tone: "amber", icon: BroadcastIcon },
} satisfies Record<string, EngineTag>;

/**
 * Download-hub catalog. Only PostgreSQL is backed by the runtime; every other entry is
 * placeholder data for the hub mockup and is rendered with a disabled "Coming soon" state.
 */
export const CATALOG: CatalogEntry[] = [
  {
    id: "postgresql",
    name: "PostgreSQL",
    version: "18.7",
    sizeBytes: 389_514_203,
    description: "Open source relational database",
    tags: [TAG.relational, TAG.sql, TAG.openSource],
    family: "relational",
    icon: DatabaseIcon,
    available: true,
  },
  {
    id: "mysql",
    name: "MySQL",
    version: "8.4",
    sizeBytes: 286 * MB,
    description: "Relational SQL database server",
    tags: [TAG.relational, TAG.sql, TAG.oltp],
    family: "relational",
    icon: DatabaseIcon,
    available: false,
  },
  {
    id: "mongodb",
    name: "MongoDB",
    version: "8.0",
    sizeBytes: 148 * MB,
    description: "Document-oriented NoSQL data store",
    tags: [TAG.nosql, TAG.document, TAG.json],
    family: "document",
    icon: LeafIcon,
    available: false,
  },
  {
    id: "mariadb",
    name: "MariaDB",
    version: "11.4",
    sizeBytes: 312 * MB,
    description: "Open source SQL database",
    tags: [TAG.relational, TAG.sql, TAG.openSource],
    family: "relational",
    icon: StackIcon,
    available: false,
  },
  {
    id: "qdrant",
    name: "Qdrant",
    version: "1.12",
    sizeBytes: 38 * MB,
    description: "Vector similarity search engine",
    tags: [TAG.vector, TAG.ai, TAG.search],
    family: "vector",
    icon: CubeIcon,
    available: false,
  },
  {
    id: "redis",
    name: "Redis",
    version: "7.4",
    sizeBytes: 12 * MB,
    description: "Fast in-memory key-value store",
    tags: [TAG.keyValue, TAG.inMemory, TAG.cache],
    family: "keyValue",
    icon: LightningIcon,
    available: false,
  },
  {
    id: "clickhouse",
    name: "ClickHouse",
    version: "24.8",
    sizeBytes: 156 * MB,
    description: "Columnar analytics database engine",
    tags: [TAG.columnar, TAG.olap, TAG.analytics],
    family: "analytics",
    icon: ChartBarIcon,
    available: false,
  },
  {
    id: "cassandra",
    name: "Cassandra",
    version: "4.1",
    sizeBytes: 92 * MB,
    description: "Distributed wide-column NoSQL store",
    tags: [TAG.wideColumn, TAG.nosqlRose, TAG.distributed],
    family: "wideColumn",
    icon: ColumnsIcon,
    available: false,
  },
  {
    id: "neo4j",
    name: "Neo4j",
    version: "5.24",
    sizeBytes: 214 * MB,
    description: "Native graph database engine",
    tags: [TAG.graph, TAG.ai, TAG.nosql],
    family: "graph",
    icon: ShareNetworkIcon,
    available: false,
  },
  {
    id: "influxdb",
    name: "InfluxDB",
    version: "3.0",
    sizeBytes: 64 * MB,
    description: "Time-series database for metrics",
    tags: [TAG.timeSeries, TAG.metrics, TAG.iot],
    family: "timeSeries",
    icon: WaveformIcon,
    available: false,
  },
  {
    id: "duckdb",
    name: "DuckDB",
    version: "1.1",
    sizeBytes: 22 * MB,
    description: "In-process analytics SQL database",
    tags: [TAG.analytics, TAG.olap, TAG.embedded],
    family: "analytics",
    icon: HardDrivesIcon,
    available: false,
  },
  {
    id: "couchdb",
    name: "CouchDB",
    version: "3.5",
    sizeBytes: 46 * MB,
    description: "HTTP-based document database with offline sync",
    tags: [TAG.nosql, TAG.document, TAG.distributed],
    family: "document",
    icon: FileTextIcon,
    available: false,
  },
  {
    id: "couchbase",
    name: "Couchbase",
    version: "8.0",
    sizeBytes: 780 * MB,
    description: "Distributed multi-model document and key-value store",
    tags: [TAG.nosql, TAG.document, TAG.keyValue, TAG.distributed],
    family: "document",
    icon: LeafIcon,
    available: false,
  },
  {
    id: "milvus",
    name: "Milvus",
    version: "3.0",
    sizeBytes: 128 * MB,
    description: "Distributed vector database for large-scale AI search",
    tags: [TAG.vector, TAG.ai, TAG.search, TAG.distributed],
    family: "vector",
    icon: CubeIcon,
    available: false,
  },
  {
    id: "weaviate",
    name: "Weaviate",
    version: "1.41",
    sizeBytes: 72 * MB,
    description: "AI-native vector database with built-in hybrid search",
    tags: [TAG.vector, TAG.ai, TAG.search],
    family: "vector",
    icon: CubeIcon,
    available: false,
  },
  {
    id: "valkey",
    name: "Valkey",
    version: "9.0",
    sizeBytes: 16 * MB,
    description: "Open source in-memory key-value store, Redis compatible",
    tags: [TAG.keyValue, TAG.inMemory, TAG.cache, TAG.openSource],
    family: "keyValue",
    icon: LightningIcon,
    available: false,
  },
  {
    id: "memcached",
    name: "Memcached",
    version: "1.6",
    sizeBytes: 2 * MB,
    description: "High-performance distributed memory caching system",
    tags: [TAG.keyValue, TAG.inMemory, TAG.cache],
    family: "keyValue",
    icon: KeyIcon,
    available: false,
  },
  {
    id: "starrocks",
    name: "StarRocks",
    version: "4.2",
    sizeBytes: 210 * MB,
    description: "Real-time analytical SQL database for lakehouse workloads",
    tags: [TAG.columnar, TAG.olap, TAG.analytics, TAG.sql],
    family: "analytics",
    icon: ChartBarIcon,
    available: false,
  },
  {
    id: "scylladb",
    name: "ScyllaDB",
    version: "2026.2",
    sizeBytes: 96 * MB,
    description: "Cassandra-compatible wide-column store with low latency",
    tags: [TAG.wideColumn, TAG.nosqlRose, TAG.distributed],
    family: "wideColumn",
    icon: ColumnsIcon,
    available: false,
  },
  {
    id: "hbase",
    name: "Apache HBase",
    version: "3.0",
    sizeBytes: 240 * MB,
    description: "Distributed wide-column store modeled on Google Bigtable",
    tags: [TAG.wideColumn, TAG.nosqlRose, TAG.distributed],
    family: "wideColumn",
    icon: SquaresFourIcon,
    available: false,
  },
  {
    id: "memgraph",
    name: "Memgraph",
    version: "3.14",
    sizeBytes: 48 * MB,
    description: "In-memory graph database built for real-time analytics",
    tags: [TAG.graph, TAG.inMemory, TAG.ai],
    family: "graph",
    icon: GraphIcon,
    available: false,
  },
  {
    id: "arangodb",
    name: "ArangoDB",
    version: "4.0",
    sizeBytes: 156 * MB,
    description: "Multi-model graph, document and key-value database",
    tags: [TAG.graph, TAG.document, TAG.nosql],
    family: "graph",
    icon: ShareNetworkIcon,
    available: false,
  },
  {
    id: "timescaledb",
    name: "TimescaleDB",
    version: "2.32",
    sizeBytes: 42 * MB,
    description: "PostgreSQL extension for time-series and event data",
    tags: [TAG.timeSeries, TAG.metrics, TAG.iot, TAG.sql],
    family: "timeSeries",
    icon: WaveformIcon,
    available: false,
  },
  {
    id: "questdb",
    name: "QuestDB",
    version: "10.3",
    sizeBytes: 58 * MB,
    description: "High-throughput time-series database with fast SQL queries",
    tags: [TAG.timeSeries, TAG.metrics, TAG.iot, TAG.sql],
    family: "timeSeries",
    icon: PulseIcon,
    available: false,
  },
];

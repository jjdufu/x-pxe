// 管理 API 的响应形状（与 xpxe-control 的 JSON 一致：时间为 Unix 秒；节点状态为小写）。
export type NodeState = "idle" | "armed" | "installing" | "installed" | "configuring" | "ready" | "failed";

export interface Channel {
  type: "lan" | "redfish";
  bmc?: string;
}

export interface NodeSpec {
  hostname: string;
  fqdn: string | null;
  mac: string;
  os_family: string;
  firmware: "uefi" | "bios";
  channel: Channel;
  network: { type: "dhcp" } | { type: "static"; address: string; gateway: string; dns: string[] };
}

export interface NodeRow {
  id: number;
  hostname: string;
  mac: string;
  state: NodeState;
  state_since: number;
  deadline_at: number | null;
  active_session_id: string | null;
  channel: Channel;
  firmware: "uefi" | "bios";
  network: NodeSpec["network"];
  profile_id: number;
  init_plan_id: number;
  alert: string | null;
  last_event_id: string | null;
  spec: NodeSpec;
  spec_object_id: number;
}

export interface EventDetail {
  id: number;
  node_id: number;
  hostname: string;
  session_id: string | null;
  event_id: string;
  at: number;
  source: string;
  kind: string;
  from_state: NodeState | null;
  to_state: NodeState | null;
  payload: unknown;
}

export type ArchivableConfigKind = "profile" | "init_plan" | "bmc";

export interface ConfigObject {
  id: number;
  kind: string;
  name: string;
  head_version: number;
  archived_at?: number | null;
}

export interface BmcDoc {
  endpoint: string;
  username: string;
  pin?: string | null;
  profile?: string | null;
  system_id?: string | null;
}

export interface BmcItem {
  id: number;
  name: string;
  version: VersionRef;
  document: BmcDoc;
}

export interface BmcCreateInput {
  name: string;
  endpoint: string;
  username: string;
  password: string;
  profile?: string | null;
  system_id?: string | null;
}

export interface BmcCreateResponse {
  version: VersionRef;
  document: BmcDoc;
}

export interface BmcUpdateInput {
  endpoint: string;
  username: string;
  password?: string | null;
  profile?: string | null;
  system_id?: string | null;
  expected_head?: number;
}

export interface BmcUpdateResponse {
  id: number;
  version: VersionRef;
  document: BmcDoc;
}

export interface VersionRef {
  object_id: number;
  version: number;
  content_sha256: string;
}

export interface ConfigHead<T = Record<string, unknown>> {
  document: T;
  version: VersionRef;
}

export interface VersionInfo {
  version: number;
  parent_version: number | null;
  author_id: number | null;
  comment: string;
  created_at: number;
  content_sha256: string;
}

export interface FieldIssue {
  path: string;
  code: string;
  message: string;
}

export interface Artifact {
  name: string;
  text: string;
}

export interface DiffLineDto {
  kind: "same" | "add" | "del";
  text: string;
}

export interface Change {
  path: string;
  before: string;
  after: string;
}

export interface RenderedDiff {
  name: string;
  lines: DiffLineDto[];
}

export interface PreviewResult {
  ok: boolean;
  fields: FieldIssue[];
  artifacts?: Artifact[];
  modules?: Artifact[];
  plan?: unknown;
  package_count?: number;
  warnings?: FieldIssue[];
  changes?: Change[];
  rendered_diff?: RenderedDiff[];
}

export interface AssetRecord {
  id: number;
  kind: string;
  label: string;
  sha256: string;
  size: number;
  source: string;
  source_url: string | null;
  kernel_abi: string | null;
  verify: Record<string, unknown> | null;
  stage: string;
  created_at: number;
  created_by: string | null;
}

export interface AssetsView {
  assets: AssetRecord[];
  /** 当前激活通道（含兼容 `channels` 与按套件共存的 `suite_channels`）。 */
  channels: {
    channels: Record<string, { asset_id: number; sha256: string } | undefined>;
    suite_channels?: Record<string, { asset_id: number; sha256: string } | undefined>;
  };
}

export interface Heartbeat {
  at: number;
  version: string;
  rev: number;
  mode: string;
  health: string;
  detail: string | null;
  listening: number[];
  counters: Record<string, number>;
  probe: ProbeReport | null;
}

export interface Responder {
  server: string;
  class: "address_only" | "pxe_capable" | "proxy";
  siaddr: string;
  file: string | null;
  options: number[];
}

export interface ProbeReport {
  at: number;
  responders: Responder[];
  conflicts: string[];
  external: "correct" | "missing_next_server" | "file_mismatch" | "no_dhcp" | null;
}

export interface BootnetStatus {
  healthy: boolean;
  rev: number;
  heartbeat: { heartbeat: Heartbeat; received_at: number } | null;
}

export interface StaticLease {
  mac: string;
  ip: string;
}

export interface DhcpServerConfig {
  server_ip: string;
  netmask: string;
  range_start: string;
  range_end: string;
  router?: string | undefined;
  dns_servers: string[];
  lease_ttl_secs: number;
  authoritative: boolean;
  static_leases: StaticLease[];
}

export interface DhcpLease {
  ip: string;
  mac: string;
  client_id?: string | null;
  hostname?: string | null;
  state: "active" | "declined";
  issued_at: number;
  expires_at: number;
}

export interface PoolSummary {
  server_ip: string;
  netmask: string;
  range_start: string;
  range_end: string;
  total: number;
  active: number;
  declined: number;
  available: number;
}

export interface BootnetLeasesView {
  now: number;
  pool: PoolSummary | null;
  leases: DhcpLease[];
}

export interface Observation {
  id: number;
  at: number;
  mac: string;
  arch: string;
  user_class: string;
  kind: string;
  detail: string;
}

export interface Snippets {
  server: string;
  snippets: { kind: string; text: string }[];
  external: unknown;
}

export interface HistoryRow {
  kind: string;
  object_id: number;
  name: string;
  head_version: number;
  version: number;
  parent_version: number | null;
  author: string | null;
  created_at: number;
  comment: string;
  content_sha256: string;
}

export type UserRole = "admin" | "operator" | "viewer";

export interface Me {
  user: { id: number; username: string; role: string; must_change_password: boolean };
  role: string;
}

export interface UserSummary {
  id: number;
  username: string;
  role: string;
  disabled: boolean;
  must_change_password: boolean;
  created_at: number;
}

export interface SessionInfo {
  key: string;
  created_at: number;
  last_seen_at: number;
  expires_at: number;
  ip: string;
  user_agent: string;
  current: boolean;
}

export interface TokenInfo {
  id: number;
  name: string;
  prefix?: string;
  scopes: string[];
  created_at: number;
  expires_at: number;
  last_used_at?: number | null;
}

export interface Overview {
  now: number;
  states: { by_state: Partial<Record<NodeState, number>>; idle: number };
  outcomes: { day: string; ready: number; failed: number }[];
  events: EventDetail[];
}

export interface InitModuleInfo {
  order: number;
  id: string;
  title: string;
  default_timeout_s: number;
  defaults: ModuleSlot | null;
}

export interface ModuleSlot {
  enabled?: boolean;
  continue_on_error?: boolean;
  timeout_s?: number | null;
  settings?: Record<string, unknown>;
}

export interface InitModules {
  modules: InitModuleInfo[];
  package_groups: { id: string; count: number; packages: string[] }[];
  sysctl_presets: Record<string, unknown>;
}

export interface Presets {
  profile: Record<string, Record<string, unknown>>;
  init_plan: Record<string, Record<string, unknown>>;
}

export interface SystemInfo {
  version: string;
  boot_base_url: string;
  https: boolean;
  offline: boolean;
  admin_listen?: string;
  boot_listen?: string;
  internal_listen?: string;
  data_dir?: string;
  web_dir?: string;
  master_key_file?: string;
  admin_password_file?: string;
  bootnet_token_file?: string;
  agent_file?: string;
  bootnet_allowed_ifaces?: string[];
  tls_cert_file?: string | null;
  [key: string]: unknown;
}

export interface SessionDetail {
  id: string;
  channel: string;
  expires_at: number;
  closed_at: number | null;
  outcome: string | null;
  preseed_served_at: number | null;
  plan_served_at: number | null;
  pinned: Record<string, unknown>;
  token_tail: string | null;
  log: string;
  events: EventDetail[];
}

export interface NodeLogChunk {
  session_id: string | null;
  offset: number;
  next_offset: number;
  size: number;
  truncated: boolean;
  text: string;
}

// ---------- 手动 ISO 网络引导（Step 14） ----------
export interface IsoDetection {
  family: string;
  volume_id?: string;
  hybrid?: boolean;
  el_torito?: boolean;
  joliet?: boolean;
  rock_ridge?: boolean;
  kernel_path?: string | null;
  initrd_path?: string | null;
  embed_iso?: boolean;
  iso_name?: string | null;
  recommended?: "sanboot" | "kernel_initrd";
  error?: string;
}

export interface IsoRecord {
  id: number;
  sha256: string;
  size: number;
  label: string;
  volume_id: string;
  hybrid: boolean;
  detected_family: string;
  detection: IsoDetection;
  uploaded_by: string;
  uploaded_at: number | string;
}

export interface IsoItem {
  iso: IsoRecord;
  referenced_by: string[];
  extracts: { kind: string; source_path: string; sha256: string; size: number }[];
}

export interface IsoList {
  items: IsoItem[];
  usage_bytes: number;
  quota_bytes: number;
  max_bytes: number;
}

export interface IsoTree {
  sha256: string;
  entries: { path: string; dir: boolean; size: number }[];
  detection: IsoDetection;
}

export type EntryKind =
  | { type: "sanboot"; iso: string }
  | { type: "kernel_initrd"; iso: string; kernel_path: string; initrd_path: string; cmdline: string; embed_iso: boolean; iso_name?: string | null }
  | { type: "chain"; url: string }
  | { type: "exit" };

export interface BootMenuEntry {
  id: string;
  title: string;
  enabled: boolean;
  arch: "any" | "bios" | "uefi";
  kind: EntryKind;
}

export interface BootMenuDoc {
  enabled: boolean;
  show_unknown: boolean;
  allow_macs: string[];
  default_entry: string | null;
  timeout_s: number;
  chain_prefixes: string[];
  entries: BootMenuEntry[];
}

export interface BootMenuStatus {
  enabled: boolean;
  entries: { id: string; enabled: boolean; action: { type: string; reason?: string } }[];
}

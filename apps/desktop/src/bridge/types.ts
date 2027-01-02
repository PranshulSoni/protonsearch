// TypeScript mirror of crates/ps-ipc/src/lib.rs (protocol v1).
// Keep this file in sync with the Rust contract; it is owned by the Lead.

export const PROTOCOL_VERSION = 1;
export const DATA_SCHEMA_VERSION = 1;

export type SearchScope =
  | "all"
  | "photos"
  | "files"
  | "folders"
  | "content"
  | "apps"
  | "clipboard"
  | "browser"
  | "git"
  | "ocr"
  | "actions"
  | "commands"
  | "settings"
  | "agent";

export type SourceKind =
  | "application"
  | "file"
  | "folder"
  | "document"
  | "content_match"
  | "ocr_text"
  | "clipboard"
  | "browser_history"
  | "bookmark"
  | "recent"
  | "action"
  | "command"
  | "calculator"
  | "quicklink"
  | "snippet"
  | "git_commit"
  | "git_repository"
  | "git_todo"
  | "setting"
  | "window"
  | "agent"
  | "system";

export interface TextRange {
  start: number;
  end: number;
}

export type IconRef =
  | { type: "app_icon"; path: string }
  | { type: "app_icon_data"; data: string }
  | { type: "file_type"; ext: string }
  | { type: "monogram" }
  | { type: "kind"; kind: SourceKind };

export type NativeCommand =
  | "lock_workstation"
  | "sleep"
  | "shutdown"
  | "restart"
  | "empty_recycle_bin"
  | "open_settings"
  | "open_task_manager"
  | "open_terminal"
  | "toggle_dark_mode"
  | "pause_indexing"
  | "resume_indexing"
  | "circle_to_search";

export type ActionSpec =
  | { type: "open_path"; path: string; line?: number | null; column?: number | null }
  | { type: "reveal_path"; path: string }
  | { type: "open_url"; url: string }
  | { type: "launch_app"; appId: string; target?: string | null }
  | { type: "copy_text"; text: string }
  | { type: "copy_image"; path: string }
  | { type: "run_native"; command: NativeCommand }
  | { type: "run_workflow"; id: string }
  | { type: "none" };

export interface ActionItem {
  id: string;
  label: string;
  action: ActionSpec;
  destructive?: boolean;
  shortcut?: string | null;
}

export interface ResultMeta {
  label?: string | null;
  size?: number | null;
  modified?: number | null;
  itemCount?: number | null;
  line?: number | null;
  snippet?: string | null;
  sourceLabel?: string | null;
  thumbnailDataUrl?: string | null;
  imageWidth?: number | null;
  imageHeight?: number | null;
  mime?: string | null;
  /** Clipboard rows: pinned items are listed first. */
  pinned?: boolean;
  branches?: string[];
  /** Browser rows: the site's favicon from the local browser profile. */
  faviconDataUrl?: string | null;
}

export interface SearchResult {
  id: string;
  kind: SourceKind;
  title: string;
  subtitle: string;
  path?: string | null;
  icon: IconRef;
  score: number;
  matchRanges?: TextRange[];
  meta?: ResultMeta;
  action: ActionSpec;
  actions?: ActionItem[];
}

export interface SearchFilters {
  kinds?: SourceKind[];
  extensions?: string[];
  underPath?: string | null;
  modifiedAfter?: number | null;
  modifiedBefore?: number | null;
  minSize?: number | null;
  maxSize?: number | null;
}

export interface SearchRequest {
  protocol?: number;
  requestId: number;
  query: string;
  scope?: SearchScope;
  filters?: SearchFilters;
  limit?: number;
}

export interface TierTiming {
  tier: number;
  label: string;
  tookMs: number;
  hits: number;
}

export type SearchStatus =
  | { type: "ready"; indexedFiles: number; contentDocs: number }
  | { type: "indexing"; indexedFiles: number; phase: string }
  | { type: "degraded"; reason: string };

export interface SearchResponse {
  protocol: number;
  requestId: number;
  query: string;
  results: SearchResult[];
  total: number;
  tookMs: number;
  timings: TierTiming[];
  status: SearchStatus;
}

export type IndexerState = "starting" | "ready" | "indexing" | "paused" | "error";
export type RootMode = "names_only" | "content" | "content_and_ocr";
export type ThemeMode = "system" | "light" | "dark";
export type Density = "comfortable" | "compact";
export type MotionPreference = "system" | "reduced" | "full";

export interface RootConfig {
  path: string;
  mode: RootMode;
  enabled?: boolean;
}

export interface RootStatus {
  path: string;
  mode: RootMode;
  enabled: boolean;
  indexed: number;
  errors: number;
  state: string;
}

export interface SourceStatus {
  id: string;
  label: string;
  enabled: boolean;
  itemCount: number;
  state: string;
  detail?: string | null;
}

export type AgentState = "not_configured" | "stopped" | "running" | "error";

export interface AgentStatus {
  state: AgentState;
  runtime?: string | null;
  /** `source/model` the agents run on. */
  model?: string | null;
  thinking?: string | null;
  detail?: string | null;
}

export interface EngineStatus {
  protocol: number;
  version: string;
  state: IndexerState;
  reindexing?: boolean;
  filenameEntries: number;
  contentDocuments: number;
  ocrDocuments: number;
  /** Images still queued in the running OCR pass; 0 when idle. */
  ocrPending?: number;
  /** What the running pass is doing ("scanning files", "indexing screenshots", ...). */
  phase?: string;
  /** Items done / total in the current phase; total 0 when it can't be known yet. */
  phaseDone?: number;
  phaseTotal?: number;
  roots: RootStatus[];
  sources: SourceStatus[];
  agent?: AgentStatus | null;
  lastUpdated: number;
  warnings: string[];
}

export interface IndexingSettings {
  roots: RootConfig[];
  excludedPaths: string[];
  contentEnabled: boolean;
  ocrEnabled: boolean;
  respectPowerState: boolean;
  paused: boolean;
}
export type OcrEngine = "windows" | "pp_ocr_v6" | "indra" | "tesseract";
export type OcrEngineAvailability = "available" | "not_installed";
export interface OcrEngineOption {
  engine: OcrEngine;
  availability: OcrEngineAvailability;
}
export interface OcrEngineDetails {
  engine: OcrEngine;
  name: string;
  availability: OcrEngineAvailability;
  sizeLabel: string;
  speedLabel: string;
  badge: string;
  description: string;
  highlights: string[];
  license?: string | null;
  downloadSizeBytes?: number | null;
}
export const OCR_ENGINE_OPTIONS: OcrEngineOption[] = [
  { engine: "windows", availability: "available" },
  { engine: "pp_ocr_v6", availability: "not_installed" },
  { engine: "indra", availability: "not_installed" },
  { engine: "tesseract", availability: "not_installed" },
];

export interface PrivacySettings {
  activityHistory: boolean;
  clipboardHistory: boolean;
  browserHistory: boolean;
  gitIndexing: boolean;
  applications: boolean;
  recentFiles: boolean;
  telemetry: boolean;
}

export interface AgentSettings {
  enabled: boolean;
  piPath?: string | null;
  allowWrites?: boolean;
  workspace?: string | null;
  thinking?: string | null;
  provider?: string | null;
  model?: string | null;
  sidecarPath?: string | null;
}

/** Swoop's own AI, apart from the agents. */
export interface SwoopSettings {
  model: string | null;
  thinking: string | null;
  /** AI apps the user connected. */
  apps: string[];
}

export interface SemanticSettings {
  enabled: boolean;
  model?: string | null;
}

export type WebSearchEngine = "google" | "bing" | "duck_duck_go" | "you_tube";

export type LauncherMode = "normal" | "dynamic_island";

export type IslandCardId =
  | "search"
  | "media"
  | "clipboard"
  | "agent"
  | "controls"
  | "browser"
  | "git"
  | "bell"
  | "weather"
  | "notes"
  | "calendar"
  | "proton"
  | "opensky"
  | "airdrop"
  /** A card plugin's own island card. */
  | `plugin:${string}`;

/** A file or folder in the AirDrop card. */
export interface AirFile {
  path: string;
  name: string;
  /** None for a folder. */
  size: number | null;
  /** What Explorer shows for it, as a data address. */
  picture: string | null;
}

export interface AirDevice {
  name: string;
  /** phone, tablet, laptop or desktop. */
  kind: string;
  available: boolean;
  /** Goes back to nekodrop exactly as it came. */
  target: { id: string };
}

export interface AirNearby {
  /** What is still to do before sending: install nekodrop, start it, let it work with other apps, allow Swoop. */
  state: "missing" | "closed" | "off" | "locked" | "ready";
  devices: AirDevice[];
}

export interface AirJob {
  id: string;
  /** preparing, asking, sending, finishing, sent, declined, cancelled, partial, interrupted or failed. */
  state: string;
  /** From 0 to 1. */
  progress: number;
  terminal: boolean;
  error?: string;
}

/** An island calendar entry (kept on this PC). start/end are local ISO, or YYYY-MM-DD when allDay. */
export interface CalendarEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location?: string | null;
  link?: string | null;
}

export interface NewCalendarEvent {
  title: string;
  start: string;
  end: string;
  allDay: boolean;
}

/** A plugin manifest (see apps/desktop/src-tauri/src/plugins.rs). */
/** One of a plugin's settings (see src-tauri/src/plugins.rs). */
export interface ConfigField {
  key: string;
  label: string;
  type: "text" | "long" | "secret" | "number" | "range" | "boolean" | "choice" | "many" | "color" | "date" | "time" | "list";
  default: unknown;
  description?: string;
  placeholder?: string;
  /** The heading it is shown under. */
  group?: string;
  options?: string[];
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  /** Only shown while other settings have these values. */
  showIf?: Record<string, unknown>;
}

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  apiVersion: number;
  permissions: string[];
  main?: string | null;
  card?: string | null;
  /** The plugin's own program (see src-tauri/src/plugin_program.rs). */
  run?: string[];
  background?: boolean;
  /** Built-in island card this plugin is (calendar, notes, weather). */
  nativeCard?: IslandCardId | null;
  /** Swoop's own card (its id or its plugin's) this plugin's card stands in for. */
  replaces?: string | null;
  /** What is new in this version. */
  changes?: string;
  /** "release" or "beta", shown as a tag. */
  stage?: "release" | "beta" | null;
  /** Logo and 16:9 photo as data:image/... URIs. */
  icon?: string | null;
  photo?: string | null;
  config: ConfigField[];
  /** Parts of the card the user may hide: data-part name to what it is called. */
  parts?: Record<string, string>;
  dependencies: Record<string, string>;
}

/** An answer to swoop.fetch (see src-tauri/src/plugin_net.rs). */
export interface PluginResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

/** A .swoop file the user opened. */
export interface PluginFile {
  manifest: PluginManifest;
  /** In bytes. */
  size: number;
  installedVersion: string | null;
}

export interface PluginStoreVersion {
  version: string;
  beta: boolean;
  /** What changed, in the author's words. */
  notes: string;
  permissions: string[];
  /** It runs its own program, with full access to the PC. */
  runs?: boolean;
  /** Its download, in bytes. */
  size?: number | null;
  /** Names this exact version for pluginStoreInstall. */
  approval: string;
  /** Newer than the installed one. */
  newer: boolean;
  issue: string | null;
}

export interface PluginStoreListing {
  manifest: PluginManifest;
  category: string;
  installedVersion: string | null;
  /** The user wants this plugin's betas. */
  beta: boolean;
  issue: string | null;
  /** Newest first. */
  versions: PluginStoreVersion[];
}

/** What the user fills in to publish a plugin (see src-tauri/src/plugin_store.rs). */
export interface PluginSubmission {
  name: string;
  description: string;
  /** Instead of the plugin's own: a square PNG, and a 16:9 WebP. */
  icon: string | null;
  photo: string | null;
  author: string;
  category: string;
  version: string;
  notes: string;
}

/** What the user filled in when they last published a plugin, and what became of it. */
export interface SentPlugin extends Omit<PluginSubmission, "author" | "notes"> {
  /** Empty: it never arrived. */
  state: "waiting" | "live" | "refused" | "";
  /** Why it was refused. */
  reason: string;
}

export interface Account {
  /** How the Store knows this Swoop; not a secret. */
  id: string;
  sent: Record<string, SentPlugin>;
  /** The Store's owner: `waiting` is what they have to look at. */
  reviewer: boolean;
  waiting: { id: string; plugin: string; version: string; name: string; created_at: string; stranger: boolean }[];
}

/** A plugin someone sent, for the Store's owner (see src-tauri/src/review.rs). */
export interface PluginReview {
  manifest: PluginManifest;
  category: string;
  notes: string;
  files: Record<string, string>;
  /** Names and sizes of what it brings besides its code. */
  bundle: [string, number][];
  problems: string[];
  /** The version and author the Store has. */
  listed: [string, string] | null;
  /** The version on this PC. */
  installed: string | null;
}

export interface PluginInfo {
  manifest: PluginManifest;
  builtin: boolean;
  /** Installed from the Store. */
  fromStore?: boolean;
  enabled: boolean;
  /** Not shown: a built-in card while the user's rebuilt version is used, or the other way round. */
  hidden?: boolean;
  /** When it was last saved. */
  changed?: number;
  runnable: boolean;
  issues: string[];
  /** Its main.js answers searches. */
  searches?: boolean;
  config: Record<string, unknown>;
}

/** A version of a card to go back to; "original" is Swoop's own design. */
export interface CardVersion {
  version: string;
  changes: string;
  /** Milliseconds; 0 for the original. */
  saved: number;
  permissions: string[];
  /** It has its own program, with full access to the PC. */
  runs: boolean;
  current: boolean;
  photo: string | null;
}

/** What a card an agent made would be once it is added. */
export interface PluginDraft {
  /** The id of the card it adds or changes. */
  id: string;
  name: string;
  changes: string;
  /** The user has that card already. */
  update: boolean;
}

/** An AI app on this PC that can use Swoop over MCP (see src-tauri/src/connect.rs). */
export interface AiApp {
  id: string;
  name: string;
  connected: boolean;
  /** It has started Swoop's server since it was connected. */
  used: boolean;
  /** What the user does once it is connected. */
  next: string;
}

/** A newer stable Swoop release (see src-tauri/src/updater.rs). */
export interface AvailableUpdate {
  version: string;
  title: string;
  notes: string;
  publishedAt?: string | null;
  page: string;
  size: number;
}

export interface UpdateCheckResult {
  current: string;
  update: AvailableUpdate | null;
}

export interface IslandCardConfig {
  id: IslandCardId;
  enabled: boolean;
}

export type IslandAnchor =
  | "top_left"
  | "top_center"
  | "top_right"
  | "center_left"
  | "center"
  | "center_right"
  | "bottom_left"
  | "bottom_center"
  | "bottom_right";

export interface IslandPlacement {
  monitor: string | null;
  anchor: IslandAnchor;
  offsetX: number;
  offsetY: number;
  keepInWorkArea: boolean;
  autoFlipExpanded: boolean;
  /** Rests as an orb with its centre here (shares of the monitor's work area); null: the notch. */
  orb?: { monitor: string | null; x: number; y: number } | null;
  /** The orb stays wherever it is dropped, instead of attaching to the nearest edge. */
  orbFree?: boolean;
}

export interface IslandSettings {
  enabled: boolean;
  placement: IslandPlacement;
  cards: IslandCardConfig[];
  /** Order of every plugin's card, added ones ("plugin:<id>") included. */
  order?: string[];
  defaultCard: IslandCardId;
  showDots: boolean;
  glass?: boolean;
  liquidGlassLevel?: number;
  hideOnFocusLoss: boolean;
  /** Opens when the mouse rests against the screen edge above it. */
  openOnHover?: boolean;
  /** A small bar shows where the closed island is. */
  showBar?: boolean;
  /** Closes when the mouse leaves it, after `closeDelayMs`. */
  closeOnLeave?: boolean;
  closeDelayMs?: number;
  /** Percent of the usual speed. */
  animationSpeed?: number;
  skipDisabled: boolean;
  returnToSearch: boolean;
}

export interface LauncherSettings {
  primaryMode: LauncherMode;
  island: IslandSettings;
}

export interface ClipboardSettings {
  captureText: boolean;
  captureImages: boolean;
  retentionDays: number;
  maxItems: number;
  pause: boolean;
  excludeApps: string[];
  clearOnExit: boolean;
}

export interface ControlCapability {
  supported: boolean;
  reason: string | null;
  fallbackUri?: string | null;
}

export interface MediaSessionInfo {
  title: string;
  artist: string;
  album: string | null;
  artworkDataUrl: string | null;
  playing: boolean;
  positionMs: number | null;
  durationMs: number | null;
  canSeek: boolean;
  canShuffle: boolean;
  shuffle: boolean;
  canRepeat: boolean;
  repeat: boolean;
  appId: string | null;
}

export interface AudioDeviceInfo {
  id: string;
  name: string;
  isDefault: boolean;
}

export interface WifiNetworkInfo {
  ssid: string;
  signal: number;
  security: string;
  connected: boolean;
  hasProfile: boolean;
  connectable: boolean;
}

export interface BrightnessMonitorInfo {
  index: number;
  name: string;
  current: number;
  minimum: number;
  maximum: number;
  method: "dxva2" | "ddc_ci" | "panel";
}

export interface BluetoothDeviceInfo {
  id: string;
  name: string;
  connected: boolean;
  paired: boolean;
}

export interface AppNotification {
  id: string;
  title: string;
  body: string;
  source: string;
  createdAt: number;
  read: boolean;
}

export interface ControlsStatus {
  mediaCapability: ControlCapability;
  media: MediaSessionInfo | null;
  audioOutputs: AudioDeviceInfo[];
  defaultAudioId: string | null;
  volumePercent: number | null;
  muted: boolean | null;
  micMuted?: boolean | null;
  darkMode?: boolean | null;
  keepAwake?: boolean;
  batteryPercent?: number | null;
  charging?: boolean;
  brightnessCapability: ControlCapability;
  brightnessPercent: number | null;
  brightnessMonitors: BrightnessMonitorInfo[];
  wifi: ControlCapability;
  wifiEnabled: boolean | null;
  wifiNetworks: WifiNetworkInfo[];
  wifiError: string | null;
  bluetooth: ControlCapability;
  bluetoothEnabled: boolean | null;
  bluetoothDevices: BluetoothDeviceInfo[];
  bluetoothError: string | null;
  airplaneMode: ControlCapability;
  airplaneOn?: boolean | null;
  nightLight: ControlCapability;
  nightLightOn?: boolean | null;
  energySaver: ControlCapability;
  energySaverOn?: boolean;
  notifications: ControlCapability;
  toastCapability: ControlCapability;
}

/** The parts of ControlsStatus that are quick to read, for keeping an open card current. */
export type LiveControls = Pick<
  ControlsStatus,
  | "defaultAudioId" | "volumePercent" | "muted" | "micMuted" | "darkMode" | "keepAwake" | "batteryPercent" | "charging"
  | "wifiEnabled" | "bluetoothEnabled" | "airplaneOn" | "nightLightOn" | "energySaverOn"
> & { panelBrightness: number | null };

/** Changes to one of Swoop's own cards (see src-tauri/src/plugins.rs). Missing means as designed. */
export interface CardEdit {
  name?: string;
  /** "#rrggbb" */
  accent?: string;
  /** "#rrggbb", washed over the top of the card. */
  background?: string;
  font?: "" | "serif" | "mono" | "narrow" | "hand";
  size?: "" | "small" | "large" | "larger";
  corners?: "" | "square";
  css?: string;
  /** Parts that aren't shown (lib/cardEdits.ts lists them). */
  hide?: string[];
}

/** A look for the whole island and the app window (see src-tauri/src/themes.rs and lib/themes.ts). */
export interface Theme {
  id: string;
  name: string;
  /** One to three "#rrggbb" colours that blend into each other. */
  background: string[];
  text: string;
  accent: string;
  /** Light around the island. */
  glow?: string;
  pattern?: "" | "stars" | "glow" | "grid" | "lines" | "dots" | "grain";
  font?: CardEdit["font"];
  corners?: "" | "soft" | "square";
  /** Cards keep their own accents. */
  cardColors?: boolean;
  css?: string;
  /** Made by the user or an AI. */
  mine?: boolean;
}

export interface Themes {
  /** The theme that is on; empty is Swoop's own look. */
  current: string;
  list: Theme[];
}

export interface MonitorInfo {
  id: string;
  name: string;
  primary: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  workX: number;
  workY: number;
  workWidth: number;
  workHeight: number;
  scaleFactor: number;
}

export interface PreviewField {
  label: string;
  value: string;
}

export interface PreviewRange {
  start: number;
  end: number;
}

export interface PreviewPayload {
  resultId: string;
  title: string;
  subtitle: string;
  format: string;
  text: string | null;
  snippet: string | null;
  highlightRanges: PreviewRange[];
  imageDataUrl: string | null;
  ocrText: string | null;
  fields: PreviewField[];
  status: "ok" | "unsupported" | "error";
  truncated: boolean;
  error: string | null;
  imageMime: string | null;
  unsupportedReason: string | null;
}

export interface Settings {
  schemaVersion: number;
  userName?: string | null;
  hotkey: string;
  /** Opens the Swoop agent, ready to type. */
  paiHotkey: string;
  /** Opens the island on a new blank note. */
  noteHotkey: string;
  cardHotkeys?: Record<string, string>;
  /** Check GitHub for a new stable version after start. */
  autoUpdateCheck: boolean;
  theme: ThemeMode;
  density: Density;
  motion: MotionPreference;
  launchAtLogin: boolean;
  indexing: IndexingSettings;
  ocrEngine: OcrEngine;
  privacy: PrivacySettings;
  agent: AgentSettings;
  swoop: SwoopSettings;
  semantic: SemanticSettings;
  launcher: LauncherSettings;
  clipboard: ClipboardSettings;
  webSearchEnabled: boolean;
  webSearchEngine: WebSearchEngine;
  onboardingComplete: boolean;
  legacyMigrated: boolean;
  resultLimit: number;
}

export interface SettingsPatch {
  userName?: string | null;
  hotkey?: string;
  autoUpdateCheck?: boolean;
  theme?: ThemeMode;
  density?: Density;
  motion?: MotionPreference;
  launchAtLogin?: boolean;
  indexing?: IndexingSettings;
  ocrEngine?: OcrEngine;
  privacy?: PrivacySettings;
  agent?: AgentSettings;
  swoop?: SwoopSettings;
  semantic?: SemanticSettings;
  launcher?: LauncherSettings;
  clipboard?: ClipboardSettings;
  webSearchEnabled?: boolean;
  webSearchEngine?: WebSearchEngine;
  resultLimit?: number;
}

export interface RootSuggestion {
  path: string;
  label: string;
  exists: boolean;
  defaultMode: RootMode;
}

export interface LegacySummary {
  detected: boolean;
  appDataPath?: string | null;
  indexedFiles: number;
  contentDocuments: number;
  browserItems: number;
  quicklinks: number;
  snippets: number;
  settings: number;
}

export interface OnboardingState {
  complete: boolean;
  legacy: LegacySummary;
  suggestedRoots: RootSuggestion[];
  defaults: Settings;
}

export interface OnboardingInput {
  userName?: string | null;
  roots: RootConfig[];
  contentEnabled: boolean;
  ocrEnabled: boolean;
  ocrEngine: OcrEngine;
  hotkey: string;
  agentOptIn: boolean;
  skipped?: boolean;
}

export type ActivityKind = "search" | "open" | "launch" | "index" | "workflow" | "error" | "system";

export interface ActivityItem {
  id: number;
  timestamp: number;
  kind: ActivityKind;
  title: string;
  detail?: string | null;
  path?: string | null;
}

export interface ActivityQuery {
  limit?: number;
  since?: number | null;
  kinds?: ActivityKind[];
}

export type IndexCommand =
  | "pause"
  | "resume"
  | "rebuild"
  | "rebuild_content"
  | "rebuild_ocr"
  | "refresh"
  | "shutdown";

export interface OpenOutcome {
  ok: boolean;
  message: string;
}

export type AgentTaskRuntime = "pi" | "pydantic" | "unknown";
export type AgentTaskState =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "cancelled"
  | "offline";
export type AgentTaskProgressKind = "determinate" | "indeterminate";
export type AgentTaskLogLevel = "info" | "warn" | "error";

export interface AgentTaskProgress {
  kind: AgentTaskProgressKind;
  fraction: number | null;
}

export interface AgentTaskLogEntry {
  at: number;
  level: AgentTaskLogLevel;
  message: string;
}

export interface AgentTaskErrorInfo {
  code: string;
  message: string;
}

export interface AgentPermissionState {
  requested: string[];
  granted: string[];
  denied: string[];
  pending: string | null;
  readOnly: boolean;
}

export interface AgentTaskControls {
  canCancel: boolean;
  canPause: boolean;
  canResume: boolean;
  canRetry: boolean;
}

export interface AgentTaskRestart {
  at: number;
  reason: string;
}

export interface AgentTask {
  id: string;
  runtime: AgentTaskRuntime;
  runtimeVersion: string | null;
  parentId: string | null;
  title: string;
  promptSummary: string;
  state: AgentTaskState;
  progress: AgentTaskProgress;
  createdAt: number;
  startedAt: number | null;
  endedAt: number | null;
  updatedAt: number;
  log: AgentTaskLogEntry[];
  error: AgentTaskErrorInfo | null;
  permissions: AgentPermissionState;
  writeAccess: boolean;
  controls: AgentTaskControls;
  restarts: AgentTaskRestart[];
  answer?: string | null;
  model: string | null;
  /** A chat with Swoop's own AI, not an agent's task. */
  swoop?: boolean;
}

export interface AgentTaskNode {
  task: AgentTask;
  children: AgentTaskNode[];
}

export interface AppInfo {
  name: string;
  version: string;
  protocol: number;
  dataSchema: number;
  platform: string;
  arch: string;
  /** True only when the shell runs with SWOOP_PERF_HOOKS=1. */
  perfHooks?: boolean;
  /** Hardware class from cores and RAM; "low" defaults Motion to reduced. */
  deviceTier?: "low" | "mid" | "high";
}

export interface AgentRunRequest {
  runId: string;
  prompt: string;
  contextPaths?: string[];
  model?: string | null;
  maxSteps?: number | null;
  /** Pi thinking level; null uses the settings value. */
  thinking?: string | null;
  /** For Swoop's own AI, which can change Swoop. */
  swoop?: boolean;
}

/** A model from `pi --list-models`. A run sends it as `provider/id`. */
export interface AgentModel {
  provider: string;
  id: string;
  thinking: boolean;
}

/** A model Swoop's AI can run on; `id` is `source/model`. */
export interface AiModel {
  id: string;
  detail: string | null;
  /** Reasoning levels, least first; none when it has nothing to choose. */
  levels: string[];
}

/** Where models come from: an AI app on this PC, or a key or address of the user's. */
export interface AiSource {
  id: string;
  name: string;
  state: "connected" | "off" | "sign_in" | "not_installed";
  app: boolean;
  fromEnv: boolean;
  site: string | null;
  models: AiModel[];
}

/** What Swoop's own AI runs on; no model until one is connected. */
export interface SwoopAiStatus {
  model: string | null;
  thinking: string | null;
}

/** A provider Pi can use, from its auth.json (keys) or models.json (endpoints). Never holds a key. */
export interface PiProvider {
  id: string;
  name: string;
  /** An OpenAI-compatible endpoint. */
  custom: boolean;
  /** Pi's config holds a key for it. */
  saved: boolean;
  /** Its key is set in the environment. */
  fromEnv: boolean;
  baseUrl: string | null;
  models: string[];
}

export interface AgentApprovalResponse {
  runId: string;
  approvalId: string;
  approved: boolean;
}

export type AgentEvent =
  | { type: "started"; runId: string; runtime: string; model: string }
  | { type: "plan"; steps: string[] }
  | { type: "progress"; message: string; fraction?: number | null }
  | {
      type: "approval_request";
      approvalId: string;
      title: string;
      detail: string;
      action: ActionSpec;
      destructive: boolean;
    }
  | { type: "tool_result"; tool: string; ok: boolean; preview: string }
  | { type: "output"; text: string; finalAnswer: boolean }
  | { type: "error"; code: string; message: string }
  | { type: "finished"; ok: boolean; durationMs: number };

export interface PiInstallStatus {
  state: "not_installed" | "needs_authentication" | "ready" | "running" | "version_mismatch" | "error";
  path: string | null;
  version: string | null;
  nodeOk: boolean;
  authenticationConfigured: boolean;
  installationMethod: string | null;
  gitBashAvailable: boolean;
  detail: string;
}
export interface PiInstallPlan {
  version: string;
  unpackedBytes: number;
  integrity: string;
  license: string;
  destination: string;
  sourceUrl: string;
  dependenciesSizeKnown: boolean;
}

// ---------------------------------------------------------------------------
// OpenSky — native Windows computer-use harness
// ---------------------------------------------------------------------------

export type OpenSkyMode = "control" | "guide";
export type MouseSpeed = "deliberate" | "normal" | "fastest";
export type OpenSkyState = "idle" | "observing" | "acting" | "paused_human" | "confirming" | "error";

export interface OpenSkyConfig {
  endpoint?: string;
  apiKey?: string;
  model?: string;
  mode?: OpenSkyMode;
  mouseSpeed?: MouseSpeed;
  maxSteps?: number;
  confirmSensitive?: boolean;
  maxFrameWidth?: number;
  useUia?: boolean;
}

export interface OverlayAnnotation {
  kind: "circle" | "box" | "label" | "reticle";
  x: number;
  y: number;
  width?: number;
  height?: number;
  label?: string;
  color?: string;
}

export interface UiElement {
  id: number;
  name: string;
  role: string;
  bounds: [number, number, number, number];
  enabled: boolean;
  focused: boolean;
}

export interface ScreenFrame {
  originX: number;
  originY: number;
  screenWidth: number;
  screenHeight: number;
  frameWidth: number;
  frameHeight: number;
  capturedAtMs: number;
  frameHash: number;
  jpegBase64?: string;
}

export interface DesktopSnapshot {
  foregroundTitle: string;
  frame: ScreenFrame;
  elements: UiElement[];
  captureMs: number;
  uiaMs: number;
}

export interface PendingConfirmation {
  id: string;
  reason: string;
  action: Record<string, unknown>;
}

export interface OpenSkyStep {
  step: number;
  timestampMs: number;
  summary: string;
  kind: string;
}

export interface OpenSkyStatus {
  state: OpenSkyState;
  mode: OpenSkyMode;
  goal: string;
  stepCount: number;
  lastMessage: string;
  error: string | null;
  pendingConfirmation: PendingConfirmation | null;
  annotations: OverlayAnnotation[];
  steps: OpenSkyStep[];
  hooksActive: boolean;
  overlayActive: boolean;
}

export interface OpenSkyEvent {
  status: OpenSkyStatus;
}

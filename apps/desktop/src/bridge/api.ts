// The only module allowed to talk to the Tauri shell (or the browser mock).
import { invoke } from "@tauri-apps/api/core";
import type {
  AiApp,
  SearchResult,
  ActionSpec,
  AgentApprovalResponse,
  AgentModel,
  AgentRunRequest,
  AgentStatus,
  PiInstallStatus,
  PiInstallPlan,
  AiSource,
  SwoopAiStatus,
  PiProvider,
  AgentTask,
  AgentTaskNode,
  AgentPermissionState,
  CardEdit,
  Theme,
  Themes,
  ControlsStatus,
  LiveControls,
  MediaSessionInfo,
  MonitorInfo,
  PreviewPayload,
  ActivityItem,
  ActivityQuery,
  AppInfo,
  EngineStatus,
  IndexCommand,
  OcrEngine,
  OcrEngineDetails,
  OnboardingInput,
  OnboardingState,
  NativeCommand,
  OpenOutcome,
  SearchRequest,
  SearchResponse,
  Settings,
  SettingsPatch,
  CardVersion,
  PluginDraft,
  PluginFile,
  PluginInfo,
  PluginReview,
  PluginResponse,
  PluginStoreListing,
  Account,
  PluginSubmission,
  UpdateCheckResult,
} from "./types";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in (window as unknown as Record<string, unknown>);
}

/** Which global shortcut set_hotkey changes. */
/** "card:<card id>" opens the island on that card; an empty shortcut removes it. */
export type HotkeyKind = "launcher" | "pai" | "note" | `card:${string}`;

type Bridge = {
  search(req: SearchRequest): Promise<SearchResponse>;
  openResult(action: ActionSpec): Promise<OpenOutcome>;
  getStatus(): Promise<EngineStatus>;
  getSettings(): Promise<Settings>;
  updateSettings(patch: SettingsPatch): Promise<Settings>;
  setHotkey(hotkey: string, kind?: HotkeyKind): Promise<Settings>;
  /** While a new shortcut is being recorded: "hotkey:win" comes for the Windows key, and no Start menu. */
  winKeyAsk(on: boolean): Promise<void>;
  confirmNativeAction(command: NativeCommand): Promise<OpenOutcome>;
  agentStatus(): Promise<AgentStatus>;
  agentModels(): Promise<AgentModel[]>;
  piInstallStatus(refresh?: boolean): Promise<PiInstallStatus>;
  piInstallPlan(): Promise<PiInstallPlan>;
  piInstall(version: string, confirmed: boolean): Promise<void>;
  piInstallCancel(): Promise<void>;
  piConnect(): Promise<void>;
  piProviders(): Promise<PiProvider[]>;
  piProviderSave(provider: string, apiKey: string): Promise<PiProvider[]>;
  piEndpointSave(name: string, baseUrl: string, apiKey: string, models: string[]): Promise<PiProvider[]>;
  piProviderRemove(provider: string): Promise<PiProvider[]>;
  swoopAiStatus(): Promise<SwoopAiStatus>;
  /** Asks every AI app on this PC; about a second. Agents get all of them, Swoop the connected ones. */
  swoopAiSources(agents: boolean): Promise<AiSource[]>;
  swoopAiConnect(id: string, on: boolean): Promise<void>;
  /** Opens the app's own sign-in in a window. */
  swoopAiSignIn(id: string): Promise<void>;
  listMonitors(): Promise<MonitorInfo[]>;
  showIsland(): Promise<void>;
  hideIsland(): Promise<void>;
  setIslandGeometry(width: number, height: number): Promise<void>;
  perfMark(label: string, epochMs: number): Promise<void>;
  /** `context` goes to the agent with the prompt but is no part of the conversation. */
  agentStart(request: AgentRunRequest, parentId?: string | null, context?: string): Promise<void>;
  agentDelete(taskId: string): Promise<void>;
  agentRename(taskId: string, title: string): Promise<void>;
  agentCancel(runId?: string | null): Promise<void>;
  agentApprove(response: AgentApprovalResponse): Promise<void>;
  agentStop(): Promise<void>;
  agentTasks(limit?: number): Promise<AgentTask[]>;
  agentTaskTree(limit?: number): Promise<AgentTaskNode[]>;
  agentTask(taskId: string): Promise<AgentTask | null>;
  agentPermissions(taskId: string): Promise<AgentPermissionState | null>;
  agentStopAll(): Promise<AgentTask[]>;
  agentPause(taskId: string): Promise<void>;
  agentResume(taskId: string): Promise<void>;
  getActivity(query?: ActivityQuery): Promise<ActivityItem[]>;
  getOnboarding(): Promise<OnboardingState>;
  completeOnboarding(input: OnboardingInput): Promise<Settings>;
  getOcrEngines(): Promise<OcrEngineDetails[]>;
  downloadOcrEngine(engine: OcrEngine): Promise<Settings>;
  installTesseractOcr(): Promise<Settings>;
  openWindowsLanguageSettings(): Promise<void>;
  /** Native folder picker; null when cancelled. */
  pickFolder(): Promise<string | null>;
  /** Files for a message to the agent; empty when cancelled. */
  pickFiles(): Promise<string[]>;
  /** Asking is what makes nekodrop search for iPhones. */
  airdropDevices(): Promise<import("./types").AirNearby>;
  /** Starts nekodrop: in the background, or at its settings. */
  airdropStart(settings: boolean): Promise<void>;
  airdropFiles(paths: string[]): Promise<import("./types").AirFile[]>;
  airdropSend(target: import("./types").AirDevice["target"], paths: string[]): Promise<import("./types").AirJob>;
  airdropTransfer(id: string): Promise<import("./types").AirJob>;
  airdropCancel(id: string): Promise<void>;
  /** Files copied in Explorer, or a copied picture saved as a file. Empty when neither was copied. */
  pasteFiles(): Promise<string[]>;
  /** An attached picture to show; null for any other file. */
  picture(path: string): Promise<string | null>;
  indexCommand(command: IndexCommand): Promise<void>;
  setLauncherGeometry(height: number, preview: boolean): Promise<void>;
  getPreview(resultId: string, maxChars?: number): Promise<PreviewPayload>;
  getControlsStatus(): Promise<ControlsStatus>;
  setVolume(percent: number): Promise<void>;
  setMuted(muted: boolean): Promise<void>;
  /** One screen by its index in `brightnessMonitors`, or every one. */
  setBrightness(percent: number, monitor?: number): Promise<void>;
  setAudioOutput(deviceId: string): Promise<void>;
  setWifi(enabled: boolean): Promise<void>;
  setBluetooth(enabled: boolean): Promise<void>;
  connectWifi(ssid: string): Promise<void>;
  openSettings(page: string): Promise<void>;
  /** Any Windows Settings page by its ms-settings name, e.g. "display" or "colors". */
  openSettingsUri(page: string): Promise<void>;
  setDarkMode(on: boolean): Promise<void>;
  setMicMuted(muted: boolean): Promise<void>;
  getLiveControls(): Promise<LiveControls>;
  setAirplane(on: boolean): Promise<void>;
  setNightLight(on: boolean): Promise<void>;
  setKeepAwake(on: boolean): Promise<void>;
  quickAction(action: "screenshot" | "project" | "lock" | "sleep"): Promise<void>;
  /** What was changed about Swoop's own cards, by card id. */
  cardEdits(): Promise<Record<string, CardEdit>>;
  /** Fields left out stay as they are; `reset` puts Swoop's design back first. */
  cardEdit(card: string, patch: Partial<CardEdit> & { reset?: boolean }): Promise<Record<string, CardEdit>>;
  /** The mouse pulls the island off its place: an orb under the cursor takes over. */
  orbGrab(): Promise<void>;
  /** A picture for the orb: base64 RGBA, `unit` of its pixels per page pixel. */
  orbFace(name: string, width: number, height: number, unit: number, rgba: string): Promise<void>;
  /** Every look for the island and the app, and which one is on. */
  themes(): Promise<Themes>;
  /** Puts a theme on by id; "" is Swoop's own look. */
  themeUse(id: string): Promise<Themes>;
  /** Adds a theme, or changes the user's one with the same name or id, and puts it on. */
  themeMake(theme: Omit<Theme, "id"> & { id?: string }): Promise<Themes>;
  themeRemove(id: string): Promise<Themes>;
  pluginsList(): Promise<PluginInfo[]>;
  pluginSource(id: string, file: string): Promise<string>;
  pluginSetEnabled(id: string, enabled: boolean): Promise<PluginInfo[]>;
  pluginSetConfig(id: string, values: Record<string, unknown>): Promise<PluginInfo[]>;
  /** Installs or updates a plugin from a folder holding its manifest.json. */
  pluginInstall(folder: string): Promise<PluginInfo[]>;
  /** What a .swoop file holds: this one, or the one the user opened. Null when none waits. */
  pluginFile(file?: string): Promise<PluginFile | null>;
  /** One was opened while this window was still loading. */
  pluginFileNew(): Promise<boolean>;
  /** Lets the user choose a .swoop file; true when one waits now. */
  pluginFilePick(): Promise<boolean>;
  /** Installs it and turns it on. Show the user what it may do first. */
  pluginFileInstall(file?: string): Promise<PluginInfo[]>;
  /** Saves a plugin as one .swoop file for any Windows PC, in Downloads unless `file` says where. Returns its path. */
  pluginSave(id: string, file?: string): Promise<string>;
  /** Saves a plugin an AI agent wrote. A new one starts switched off. */
  pluginCreate(plugin: { folder?: unknown; manifest?: unknown; files?: unknown }): Promise<PluginInfo[]>;
  /** swoop.fetch: the answer's body is base64. */
  pluginDraft(plugin: { folder?: unknown; manifest?: unknown }): Promise<PluginDraft>;
  /** A card's versions, newest first. */
  pluginVersions(id: string): Promise<CardVersion[]>;
  /** `approved`: the user picked it and saw what it may do. */
  pluginRestore(id: string, version: string, approved: boolean): Promise<PluginInfo[]>;
  pluginFetch(id: string, request: unknown): Promise<PluginResponse>;
  /** Starts a plugin's program; returns what it last showed, if anything. */
  pluginProgramOpen(id: string, restart: boolean): Promise<unknown>;
  pluginProgramCall(id: string, name: string, args: unknown): Promise<unknown>;
  /** Installs the language a plugin's program is missing. */
  pluginInstallLanguage(name: string): Promise<void>;
  /** Keeps an error for the agent that fixes the plugin. */
  pluginLogError(id: string, message: string): Promise<void>;
  aiApps(): Promise<AiApp[]>;
  aiConnect(id: string, on: boolean): Promise<AiApp[]>;
  /** Starts Swoop's MCP server as an AI app does; rejects when it does not answer. */
  aiTest(): Promise<void>;
  /** Swoop's MCP server as other AI apps write it down. */
  aiSetup(): Promise<string>;
  pluginStoreList(): Promise<PluginStoreListing[]>;
  /** Its steps arrive as store:progress events. */
  pluginStoreInstall(id: string, approval: string): Promise<PluginInfo[]>;
  pluginStoreBeta(id: string, on: boolean): Promise<void>;
  /** Saves the package to Downloads and returns the GitHub page to attach it to. */
  /** Without `file` it is sent and `url` is its review; with it the user attaches that file at `url`. */
  pluginPublish(id: string, form: PluginSubmission): Promise<void>;
  account(): Promise<Account>;
  /** Asks the Store for news; "account:changed" follows when there is some. */
  accountCheck(): Promise<void>;
  /** Runs a command of the open right-click menu; "" closes it. */
  editMenu(name: string): Promise<void>;
  // Only Swoop Developer has these, down to devTry (src-tauri/src/developer.rs).
  reviewOpen(id: string): Promise<PluginReview>;
  /** Without a reason it goes in the Store; "review:progress" gives the step. */
  reviewDecide(id: string, refused: string | null): Promise<void>;
  /** Installs it on this PC only. */
  reviewTry(id: string): Promise<void>;
  storeRemove(id: string): Promise<void>;
  /** Whether its program runs, and its last lines. */
  devLog(id: string): Promise<[boolean, string[]]>;
  devRestart(id: string): Promise<void>;
  /** A file in a plugin's folder, or in Swoop's own. */
  devFolder(id: string | null): Promise<string>;
  devInspect(window: "main" | "island"): Promise<void>;
  devReload(): Promise<void>;
  /** Whether it is fine, what to fix, and its picture. */
  devCheck(folder: string): Promise<[boolean, string, string | null]>;
  devTrying(): Promise<string | null>;
  /** Installs it now and after each save; "developer:tried" follows. Null stops. */
  devTry(folder: string | null): Promise<void>;
  pluginUninstall(id: string): Promise<PluginInfo[]>;
  /** Newest stable release from GitHub, when newer than this build. */
  updateCheck(): Promise<UpdateCheckResult>;
  /** Downloads, verifies and starts the installer for that version; the app then closes. */
  updateInstall(version: string): Promise<void>;
  setResolution(width: number, height: number): Promise<void>;
  /** `positionMs` is the target of a "seek". */
  mediaCommand(action: string, positionMs?: number): Promise<void>;
  setClipboardPinned(id: string, pinned: boolean): Promise<void>;
  gitBranchCommits(repo: string, branch: string): Promise<SearchResult[]>;
  getMediaSession(): Promise<MediaSessionInfo | null>;
  showLocalToast(title: string, body: string): Promise<void>;
  notificationsDismiss(notificationId: string): Promise<void>;
  notificationsClear(): Promise<void>;
  hideLauncher(): Promise<void>;
  showLauncher(): Promise<void>;
  showMain(): Promise<void>;
  quitApp(): Promise<void>;
  appInfo(): Promise<AppInfo>;
  osUserName(): Promise<string | null>;
  openskyStatus(): Promise<import("./types").OpenSkyStatus>;
  openskyStart(goal: string, config?: import("./types").OpenSkyConfig): Promise<import("./types").OpenSkyStatus>;
  openskySteer(instruction: string): Promise<import("./types").OpenSkyStatus>;
  openskyResume(): Promise<import("./types").OpenSkyStatus>;
  openskyStop(): Promise<import("./types").OpenSkyStatus>;
  openskyApprove(approved: boolean): Promise<import("./types").OpenSkyStatus>;
  openskyAnnotate(annotations: import("./types").OverlayAnnotation[]): Promise<import("./types").OpenSkyStatus>;
  openskyClearOverlay(): Promise<import("./types").OpenSkyStatus>;
  openskySnapshot(includeImage?: boolean): Promise<import("./types").DesktopSnapshot>;
};

const tauriBridge: Bridge = {
  search: (req) => invoke<SearchResponse>("search", { req }),
  openResult: (action) => invoke<OpenOutcome>("open_result", { action }),
  getStatus: () => invoke<EngineStatus>("get_status"),
  getSettings: () => invoke<Settings>("get_settings"),
  updateSettings: (patch) => invoke<Settings>("update_settings", { patch }),
  setHotkey: (hotkey, kind) => invoke<Settings>("set_hotkey", { hotkey, kind: kind ?? null }),
  winKeyAsk: (on) => invoke<void>("win_key_ask", { on }),
  confirmNativeAction: (command) => invoke<OpenOutcome>("confirm_native_action", { command }),
  agentStatus: () => invoke<AgentStatus>("agent_status"),
  agentModels: () => invoke<AgentModel[]>("agent_models"),
  listMonitors: () => invoke<MonitorInfo[]>("list_monitors"),
  showIsland: () => invoke<void>("show_island"),
  hideIsland: () => invoke<void>("hide_island"),
  setIslandGeometry: (width, height) => invoke<void>("set_island_geometry", { width, height }),
  getPreview: (resultId, maxChars) =>
    invoke<PreviewPayload>("get_preview", {
      req: { resultId, maxChars: maxChars ?? null },
    }),
  getControlsStatus: () => invoke<ControlsStatus>("get_controls_status"),
  setVolume: (percent) => invoke<void>("control_set_volume", { percent }),
  setMuted: (muted) => invoke<void>("control_set_muted", { muted }),
  setBrightness: (percent, monitor) => invoke<void>("control_set_brightness", { percent, monitor }),
  setAudioOutput: (deviceId) => invoke<void>("control_set_audio_output", { deviceId }),
  setWifi: (enabled) => invoke<void>("control_set_wifi", { enabled }),
  setBluetooth: (enabled) => invoke<void>("control_set_bluetooth", { enabled }),
  connectWifi: (ssid) => invoke<void>("control_connect_wifi", { ssid }),
  openSettings: (page) => invoke<void>("control_open_settings", { page }),
  openSettingsUri: (page) => invoke<void>("system_open_settings_uri", { page }),
  setDarkMode: (on) => invoke<void>("system_set_dark_mode", { on }),
  setMicMuted: (muted) => invoke<void>("control_set_mic_muted", { muted }),
  getLiveControls: () => invoke<LiveControls>("get_live_controls"),
  setAirplane: (on) => invoke<void>("control_set_airplane", { on }),
  setNightLight: (on) => invoke<void>("control_set_night_light", { on }),
  setKeepAwake: (on) => invoke<void>("control_set_keep_awake", { on }),
  quickAction: (action) => invoke<void>("control_quick_action", { action }),
  orbGrab: () => invoke<void>("orb_grab"),
  orbFace: (name, width, height, unit, rgba) => invoke<void>("orb_face", { name, width, height, unit, rgba }),
  themes: () => invoke<Themes>("themes"),
  themeUse: (id) => invoke<Themes>("theme_use", { id }),
  themeMake: (theme) => invoke<Themes>("theme_make", { theme }),
  themeRemove: (id) => invoke<Themes>("theme_remove", { id }),
  cardEdits: () => invoke<Record<string, CardEdit>>("card_edits"),
  cardEdit: (card, patch) => invoke<Record<string, CardEdit>>("card_edit", { card, patch }),
  pluginsList: () => invoke<PluginInfo[]>("plugins_list"),
  pluginSource: (id, file) => invoke<string>("plugin_source", { id, file }),
  pluginSetEnabled: (id, enabled) => invoke<PluginInfo[]>("plugin_set_enabled", { id, enabled }),
  pluginSetConfig: (id, values) => invoke<PluginInfo[]>("plugin_set_config", { id, values }),
  pluginInstall: (folder) => invoke<PluginInfo[]>("plugin_install", { folder }),
  pluginFile: (file) => invoke<PluginFile | null>("plugin_file", { file }),
  pluginFileNew: () => invoke<boolean>("plugin_file_new"),
  pluginFilePick: () => invoke<boolean>("plugin_file_pick"),
  pluginFileInstall: (file) => invoke<PluginInfo[]>("plugin_file_install", { file }),
  pluginSave: (id, file) => invoke<string>("plugin_save", { id, file }),
  pluginCreate: ({ folder, manifest, files }) => invoke<PluginInfo[]>("plugin_create", { folder, manifest, files }),
  pluginDraft: ({ folder, manifest }) => invoke<PluginDraft>("plugin_draft", { folder, manifest }),
  pluginVersions: (id) => invoke<CardVersion[]>("plugin_versions", { id }),
  pluginRestore: (id, version, approved) => invoke<PluginInfo[]>("plugin_restore", { id, version, approved }),
  pluginFetch: (id, request) => invoke<PluginResponse>("plugin_fetch", { id, request }),
  pluginProgramOpen: (id, restart) => invoke<unknown>("plugin_program_open", { id, restart }),
  pluginProgramCall: (id, name, args) => invoke<unknown>("plugin_program_call", { id, name, args: args ?? null }),
  pluginInstallLanguage: (name) => invoke<void>("plugin_install_language", { name }),
  pluginLogError: (id, message) => invoke<void>("plugin_log_error", { id, message }),
  aiApps: () => invoke<AiApp[]>("ai_apps"),
  aiConnect: (id, on) => invoke<AiApp[]>("ai_connect", { id, on }),
  aiTest: () => invoke<void>("ai_test"),
  aiSetup: () => invoke<string>("ai_setup"),
  pluginStoreList: () => invoke<PluginStoreListing[]>("plugin_store_list"),
  pluginStoreInstall: (id, approval) => invoke<PluginInfo[]>("plugin_store_install", { id, approval }),
  pluginStoreBeta: (id, on) => invoke<void>("plugin_store_beta", { id, on }),
  pluginPublish: (id, form) => invoke<void>("plugin_publish", { id, form }),
  account: () => invoke<Account>("account"),
  accountCheck: () => invoke<void>("account_check"),
  reviewOpen: (id) => invoke<PluginReview>("review_open", { id }),
  reviewDecide: (id, refused) => invoke<void>("review_decide", { id, refused }),
  reviewTry: (id) => invoke<void>("review_try", { id }),
  storeRemove: (id) => invoke<void>("store_remove", { id }),
  editMenu: (name) => invoke<void>("edit_menu", { name }),
  devLog: (id) => invoke<[boolean, string[]]>("developer_log", { id }),
  devRestart: (id) => invoke<void>("developer_restart", { id }),
  devFolder: (id) => invoke<string>("developer_folder", { id }),
  devInspect: (window) => invoke<void>("developer_inspect", { window }),
  devReload: () => invoke<void>("developer_reload"),
  devCheck: (folder) => invoke<[boolean, string, string | null]>("developer_check", { folder }),
  devTrying: () => invoke<string | null>("developer_trying"),
  devTry: (folder) => invoke<void>("developer_try", { folder }),
  pluginUninstall: (id) => invoke<PluginInfo[]>("plugin_uninstall", { id }),
  updateCheck: () => invoke<UpdateCheckResult>("update_check"),
  updateInstall: (version) => invoke<void>("update_install", { version }),
  setResolution: (width, height) => invoke<void>("system_set_resolution", { width, height }),
  mediaCommand: (action, positionMs) =>
    invoke<void>("control_media", { action, positionMs: positionMs ?? null }),
  setClipboardPinned: (id, pinned) => invoke<void>("clipboard_set_pinned", { id, pinned }),
  gitBranchCommits: (repo, branch) => invoke<SearchResult[]>("git_branch_commits", { repo, branch }),
  getMediaSession: () => invoke<MediaSessionInfo | null>("get_media_session"),
  showLocalToast: (title, body) => invoke<void>("show_local_toast", { title, body }),
  notificationsDismiss: (notificationId) =>
    invoke<void>("notifications_dismiss", { notificationId }),
  notificationsClear: () => invoke<void>("notifications_clear"),
  perfMark: (label, epochMs) => invoke<void>("perf_mark", { label, epochMs }),
  piInstallStatus: (refresh = false) => invoke<PiInstallStatus>("pi_install_status", { refresh }),
  piInstallPlan: () => invoke<PiInstallPlan>("pi_install_plan"),
  piInstall: (version, confirmed) => invoke<void>("pi_install", { version, confirmed }),
  piInstallCancel: () => invoke<void>("pi_install_cancel"),
  piConnect: () => invoke<void>("pi_connect"),
  piProviders: () => invoke<PiProvider[]>("pi_providers"),
  piProviderSave: (provider, apiKey) => invoke<PiProvider[]>("pi_provider_save", { provider, apiKey }),
  piEndpointSave: (name, baseUrl, apiKey, models) =>
    invoke<PiProvider[]>("pi_endpoint_save", { name, baseUrl, apiKey, models }),
  piProviderRemove: (provider) => invoke<PiProvider[]>("pi_provider_remove", { provider }),
  swoopAiStatus: () => invoke<SwoopAiStatus>("swoop_ai_status"),
  swoopAiSources: (agents) => invoke<AiSource[]>("swoop_ai_sources", { agents }),
  swoopAiConnect: (id, on) => invoke<void>("swoop_ai_connect", { id, on }),
  swoopAiSignIn: (id) => invoke<void>("swoop_ai_sign_in", { id }),
  agentStart: (request, parentId, context) => invoke<void>("agent_start", { request, parentId: parentId ?? null, context: context ?? null }),
  agentDelete: (taskId) => invoke<void>("agent_delete", { taskId }),
  agentRename: (taskId, title) => invoke<void>("agent_rename", { taskId, title }),
  agentCancel: (runId) => invoke<void>("agent_cancel", { runId: runId ?? null }),
  agentApprove: (response) => invoke<void>("agent_approve", { response }),
  agentStop: () => invoke<void>("agent_stop"),
  agentTasks: (limit) => invoke<AgentTask[]>("agent_tasks", { limit: limit ?? null }),
  agentTaskTree: (limit) => invoke<AgentTaskNode[]>("agent_task_tree", { limit: limit ?? null }),
  agentTask: (taskId) => invoke<AgentTask | null>("agent_task", { taskId }),
  agentPermissions: (taskId) => invoke<AgentPermissionState | null>("agent_permissions", { taskId }),
  agentStopAll: () => invoke<AgentTask[]>("agent_stop_all"),
  agentPause: (taskId) => invoke<void>("agent_pause", { taskId }),
  agentResume: (taskId) => invoke<void>("agent_resume", { taskId }),
  getActivity: (query) => invoke<ActivityItem[]>("get_activity", { query: query ?? null }),
  getOnboarding: () => invoke<OnboardingState>("get_onboarding"),
  completeOnboarding: (input) => invoke<Settings>("complete_onboarding", { input }),
  getOcrEngines: () => invoke<OcrEngineDetails[]>("get_ocr_engines"),
  downloadOcrEngine: (engine) => invoke<Settings>("download_ocr_engine", { engine }),
  installTesseractOcr: () => invoke<Settings>("install_tesseract_ocr"),
  openWindowsLanguageSettings: () => invoke<void>("open_windows_language_settings"),
  pickFolder: () => invoke<string | null>("pick_folder"),
  pickFiles: () => invoke<string[]>("pick_files"),
  airdropDevices: () => invoke("airdrop_devices"),
  airdropStart: (settings) => invoke("airdrop_start", { settings }),
  airdropFiles: (paths) => invoke("airdrop_files", { paths }),
  airdropSend: (target, paths) => invoke("airdrop_send", { target, paths }),
  airdropTransfer: (id) => invoke("airdrop_transfer", { id }),
  airdropCancel: (id) => invoke("airdrop_cancel", { id }),
  pasteFiles: () => invoke<string[]>("paste_files"),
  picture: (path) => invoke<string | null>("picture", { path }),
  indexCommand: (command) => invoke<void>("index_command", { command }),
  setLauncherGeometry: (height, preview) =>
    invoke<void>("set_launcher_geometry", { height, preview }),
  hideLauncher: () => invoke<void>("hide_launcher"),
  showLauncher: () => invoke<void>("show_launcher"),
  showMain: () => invoke<void>("show_main"),
  quitApp: () => invoke<void>("quit_app"),
  appInfo: () => invoke<AppInfo>("app_info"),
  osUserName: () => invoke<string | null>("os_user_name"),
  openskyStatus: () => invoke("opensky_status"),
  openskyStart: (goal, config) => invoke("opensky_start", { goal, config: config ?? null }),
  openskySteer: (instruction) => invoke("opensky_steer", { instruction }),
  openskyResume: () => invoke("opensky_resume"),
  openskyStop: () => invoke("opensky_stop"),
  openskyApprove: (approved) => invoke("opensky_approve", { approved }),
  openskyAnnotate: (annotations) => invoke("opensky_annotate", { annotations }),
  openskyClearOverlay: () => invoke("opensky_clear_overlay"),
  openskySnapshot: (includeImage) => invoke("opensky_snapshot", { includeImage: includeImage ?? false }),
};

export const api: Bridge = isTauriRuntime()
  ? tauriBridge
  : (await import("./mock")).mockBridge;

export { invoke };
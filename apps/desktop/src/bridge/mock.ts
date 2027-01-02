// Browser-only mock bridge. It exists so the UI can be developed, unit-tested
// and screenshot-audited in a real browser without the Rust engine. It is not
// shipped in the Tauri build path (the app always uses the real bridge there).
import builtinThemes from "../../src-tauri/plugins/themes.json";
import type {
  ActionSpec,
  ActivityItem,
  ActivityQuery,
  AppInfo,
  CardEdit,
  Theme,
  Themes,
  EngineStatus,
  IndexCommand,
  OnboardingInput,
  OnboardingState,
  OpenOutcome,
  SearchRequest,
  SearchResponse,
  SearchResult,
  Settings,
  SettingsPatch,
} from "./types";

const params = new URLSearchParams(typeof location !== "undefined" ? location.search : "");
let mockAiApps = [["claude", "Claude"], ["codex", "Codex"], ["cursor", "Cursor"], ["copilot", "VS Code (Copilot)"], ["antigravity", "Antigravity"], ["opencode", "OpenCode"]].map(
  ([id, name]) => ({ id, name, connected: id === "cursor", used: id === "cursor", next: `Restart ${name}, then ask for a card.` }),
);
const mockVersion = (version: string, notes = "") => ({
  version, beta: version.includes("-beta"), notes, permissions: ["network"], approval: version, newer: false, issue: null,
});
let mockStore: import("./types").PluginStoreListing[] = [
  { id: "moon-phase", name: "Moon Phase", description: "See tonight's moon and the next full one.", author: "Mira", category: "Information",
    versions: [mockVersion("1.2.0-beta.1", "Moonrise and moonset times."), mockVersion("1.1.0", "A bigger moon."), mockVersion("1.0.0")] },
  { id: "color-converter", name: "Color Converter", description: "Type a colour to see it in other formats.", author: "Swoop", category: "Developer", versions: [mockVersion("1.0.0")] },
].map(({ category, versions, ...manifest }) => ({
  manifest: { ...manifest, version: "1.1.0", apiVersion: 1, permissions: [], config: [], dependencies: {} },
  category, versions, installedVersion: null, beta: false, issue: null,
}));
const MOCK_ONBOARDING = params.get("onboard") === "1";
const MOCK_STATE = params.get("state") ?? "ready";
const MOCK_SLOW_MS = params.get("slow") === "1" ? 1200 : 0;
const MOCK_MONITORS = params.get("monitors") ?? "single";
const USER = "C:\\Users\\Pranshul";

let mockCardEdits: Record<string, CardEdit> = {};
let mockThemes: Themes = { current: new URLSearchParams(window.location.search).get("look") ?? "", list: builtinThemes as Theme[] };
const setMockThemes = (next: Themes) => {
  mockThemes = next;
  window.dispatchEvent(new CustomEvent("theme:changed", { detail: next }));
  return next;
};

let settings: Settings = {
  schemaVersion: 1,
  userName: MOCK_ONBOARDING ? null : "Alex",
  hotkey: "Alt+Space",
  paiHotkey: "Alt+Shift+Space",
  noteHotkey: "Alt+Shift+N",
  autoUpdateCheck: false,
  theme: (params.get("theme") as Settings["theme"]) ?? "system",
  density: "comfortable",
  motion: "system",
  launchAtLogin: true,
  ocrEngine: "windows",
  indexing: {
    roots: [
      { path: USER + "\\Documents", mode: "content", enabled: true },
      { path: USER + "\\Desktop", mode: "names_only", enabled: true },
      { path: USER + "\\Downloads", mode: "names_only", enabled: true },
      { path: USER + "\\Pictures", mode: "content_and_ocr", enabled: true },
    ],
    excludedPaths: [],
    contentEnabled: true,
    ocrEnabled: true,
    respectPowerState: true,
    paused: false,
  },
  privacy: {
    activityHistory: true,
    clipboardHistory: true,
    browserHistory: true,
    gitIndexing: true,
    applications: true,
    recentFiles: true,
    telemetry: false,
  },
  agent: { enabled: false, piPath: null, allowWrites: false, workspace: null, thinking: null, provider: null, model: null, sidecarPath: null },
  swoop: { model: null, thinking: null, apps: [] },
  launcher: {
    primaryMode: "normal",
    island: {
      enabled: true,
      placement: {
        monitor: null,
        anchor: "top_center",
        offsetX: 0,
        offsetY: 22,
        keepInWorkArea: true,
        autoFlipExpanded: true,
      },
      cards: [
        { id: "search", enabled: true },
        { id: "media", enabled: true },
        { id: "clipboard", enabled: true },
        { id: "agent", enabled: true },
        { id: "controls", enabled: true },
        { id: "browser", enabled: true },
        { id: "git", enabled: true },
        { id: "bell", enabled: true },
        // ?allcards=1 adds the newer cards for visual QA (tests expect the eight above).
        ...(params.get("allcards") === "1"
          ? [{ id: "weather" as const, enabled: true }, { id: "proton" as const, enabled: true }, { id: "notes" as const, enabled: true }, { id: "calendar" as const, enabled: true }, { id: "opensky" as const, enabled: true }, { id: "airdrop" as const, enabled: true }]
          : []),
      ],
      defaultCard: "search",
      glass: params.get("glass") === "1",
      liquidGlassLevel: Number(params.get("frost") ?? 60),
      showDots: true,
      hideOnFocusLoss: true,
      skipDisabled: true,
      returnToSearch: true,
    },
  },
  clipboard: {
    captureText: true,
    captureImages: true,
    retentionDays: 30,
    maxItems: 500,
    pause: false,
    excludeApps: [],
    clearOnExit: false,
  },
  semantic: { enabled: false, model: null },
  webSearchEnabled: true,
  webSearchEngine: "google",
  onboardingComplete: !MOCK_ONBOARDING,
  legacyMigrated: false,
  resultLimit: 30,
};

/** ?agent=on shows the agent cards set up, with a chat. */
const AGENT = params.get("agent");

function sampleTasks(): import("./types").AgentTask[] {
  const now = Date.now();
  const task = (id: string, minutes: number, title: string, rest: Partial<import("./types").AgentTask>): import("./types").AgentTask => ({
    id, runtime: "pi", runtimeVersion: null, parentId: null, title, promptSummary: title, state: "completed",
    progress: { kind: "indeterminate", fraction: null }, createdAt: now - minutes * 60_000, startedAt: now - minutes * 60_000,
    endedAt: now - minutes * 60_000 + 9_000, updatedAt: now - minutes * 60_000, log: [], error: null,
    permissions: { requested: [], granted: [], denied: [], pending: null, readOnly: false }, writeAccess: true, swoop: true,
    controls: { canCancel: false, canPause: false, canResume: false, canRetry: false }, restarts: [], model: null, ...rest,
  });
  const step = (message: string) => ({ at: now, level: "info" as const, message });
  return [
    task("chat-1", 4, "Which trip plan is newest?", {
      log: [step("tool: find · Documents"), step("tool: read · Documents/Trip plan.docx")],
      answer: "**Trip plan.docx** in Documents, changed yesterday at 18:20.\n\nIt has three stops:\n\n1. Lisbon, 4 days\n2. Porto, 2 days\n3. Madeira, 5 days",
    }),
    task("chat-2", 90, "Make the Media card green", { answer: "Done. The Media card is green now." }),
    task("chat-3", 1500, "Compare these two phone plans", { state: "failed", error: { code: "provider_error", message: '402 {"error":{"message":"This request requires more credits"}}' } }),
    task("agent-1", 1, "Sort my Downloads folder by type", {
      swoop: false, model: "claude-code/sonnet", state: "running", endedAt: null,
      log: [step("tool: ls · Downloads"), step("tool: bash · Get-ChildItem Downloads | Group-Object Extension"), step("tool: write · Downloads/plan.md · +14 -0")],
    }),
    task("agent-2", 35, "Compare the two lease PDFs", {
      swoop: false, model: "codex/gpt-6.2-sol", endedAt: now - 33 * 60_000,
      log: [step("tool: read · Documents/Lease A.pdf"), step("tool: read · Documents/Lease B.pdf"), step("tool: write · Documents/Lease comparison.md · +38 -0")],
      answer: "**Lease B is cheaper over two years**, by about 640.\n\n| | Lease A | Lease B |\n|---|---|---|\n| Rent | 1,450 | 1,390 |\n| Deposit | 2 months | 3 months |\n| Notice | 60 days | 90 days |\n\nI saved the full comparison as `Lease comparison.md` in Documents.",
    }),
    task("agent-2b", 30, "Which one is easier to leave early?", { swoop: false, parentId: "agent-2", model: "codex/gpt-6.2-sol", answer: "Lease A. It asks for 60 days' notice and has no break fee." }),
    task("agent-3", 300, "Find duplicate photos from the summer trip", { swoop: false, model: "opencode/glm-5.2", state: "failed", error: { code: "provider_error", message: "429 rate limit" } }),
    task("agent-4", 1600, "Summarise this week's meeting notes", { swoop: false, model: "claude-code/opus", answer: "Five meetings, three decisions. The launch moved to the 14th." }),
  ];
}

const sample: SearchResult[] = [
  {
    id: "file:arch-notes",
    kind: "document",
    title: "Architecture notes.docx",
    subtitle: "Documents / Projects / Nova",
    path: USER + "\\Documents\\Projects\\Nova\\Architecture notes.docx",
    icon: { type: "file_type", ext: "docx" },
    score: 92,
    matchRanges: [{ start: 0, end: 12 }],
    meta: { label: "Yesterday", size: 184320 },
    action: { type: "open_path", path: USER + "\\Documents\\Projects\\Nova\\Architecture notes.docx" },
    actions: [
      { id: "reveal", label: "Reveal in Explorer", action: { type: "reveal_path", path: USER + "\\Documents\\Projects\\Nova\\Architecture notes.docx" } },
      { id: "copy", label: "Copy path", action: { type: "copy_text", text: USER + "\\Documents\\Projects\\Nova\\Architecture notes.docx" } },
    ],
  },
  {
    id: "file:search-md",
    kind: "document",
    title: "search-architecture.md",
    subtitle: "Projects / Swoop / docs",
    path: USER + "\\Documents\\Projects\\swoop\\docs\\search-architecture.md",
    icon: { type: "file_type", ext: "md" },
    score: 88,
    matchRanges: [{ start: 0, end: 12 }],
    meta: { label: "Today" },
    action: { type: "open_path", path: USER + "\\Documents\\Projects\\swoop\\docs\\search-architecture.md" },
  },
  {
    id: "folder:architecture",
    kind: "folder",
    title: "Architecture",
    subtitle: "Projects / Swoop",
    path: USER + "\\Documents\\Projects\\swoop\\docs\\architecture",
    icon: { type: "file_type", ext: "folder" },
    score: 74,
    meta: { itemCount: 24 },
    action: { type: "open_path", path: USER + "\\Documents\\Projects\\swoop\\docs\\architecture" },
  },
  {
    id: "file:rank-pdf",
    kind: "document",
    title: "Systems and ranking.pdf",
    subtitle: "Documents / Research",
    path: USER + "\\Documents\\Research\\Systems and ranking.pdf",
    icon: { type: "file_type", ext: "pdf" },
    score: 61,
    meta: { label: "2 days ago" },
    action: { type: "open_path", path: USER + "\\Documents\\Research\\Systems and ranking.pdf" },
  },
  {
    id: "app:vscode",
    kind: "application",
    title: "Visual Studio Code",
    subtitle: "Installed app",
    icon: { type: "monogram" },
    score: 48,
    meta: { label: "App" },
    action: { type: "launch_app", appId: "vscode" },
  },
  {
    id: "action:display",
    kind: "action",
    title: "Open display settings",
    subtitle: "Windows / Settings",
    icon: { type: "kind", kind: "action" },
    score: 40,
    meta: { label: "Action" },
    action: { type: "run_native", command: "open_settings" },
  },
  {
    id: "clip:bench-notes",
    kind: "clipboard",
    title: "Indexing benchmark notes",
    subtitle: "Copied recently",
    icon: { type: "monogram" },
    score: 34,
    meta: { label: "Clipboard" },
    action: { type: "copy_text", text: "Indexing benchmark notes" },
  },
  {
    id: "content:search-arch-42",
    kind: "content_match",
    title: "search-architecture.md",
    subtitle: "docs / Swoop",
    path: USER + "\\Documents\\Projects\\swoop\\docs\\search-architecture.md",
    icon: { type: "file_type", ext: "md" },
    score: 30,
    matchRanges: [{ start: 0, end: 12 }],
    meta: {
      label: "line 42",
      line: 42,
      snippet: "The filename architecture keeps a compact arena so warm queries stay under a millisecond.",
    },
    action: {
      type: "open_path",
      path: USER + "\\Documents\\Projects\\swoop\\docs\\search-architecture.md",
      line: 42,
    },
  },
  {
    id: "ocr:system-diagram",
    kind: "ocr_text",
    title: "System Architecture Diagram.png",
    subtitle: "Pictures / Screenshots",
    path: USER + "\\Pictures\\Screenshots\\System Architecture Diagram.png",
    icon: { type: "file_type", ext: "png" },
    score: 85,
    matchRanges: [{ start: 7, end: 19 }],
    meta: {
      label: "Text in screenshot",
      snippet: "Swoop architecture diagram with high performance local-first indexing and OCR pipeline.",
    },
    action: {
      type: "open_path",
      path: USER + "\\Pictures\\Screenshots\\System Architecture Diagram.png",
    },
  },
];

const activity: ActivityItem[] = [
  { id: 1, timestamp: Date.now() - 240000, kind: "search", title: "architecture", detail: "12 results" },
  { id: 2, timestamp: Date.now() - 900000, kind: "open", title: "architecture notes.docx", detail: "Documents / Projects / Nova" },
  { id: 3, timestamp: Date.now() - 3600000, kind: "launch", title: "Visual Studio Code", detail: "Application" },
  { id: 4, timestamp: Date.now() - 7200000, kind: "index", title: "Content indexing checkpoint", detail: "14,609 documents" },
];

function matches(result: SearchResult, terms: string[]): boolean {
  const haystack = (result.title + " " + result.subtitle + " " + (result.meta?.snippet ?? "")).toLowerCase();
  return terms.length === 0 || terms.every((t) => haystack.includes(t));
}

function status(): EngineStatus {
  const state = MOCK_STATE === "error" ? "error" : MOCK_STATE === "indexing" ? "indexing" : "ready";
  return {
    protocol: 1,
    version: "2.0.0",
    state,
    filenameEntries: 124318,
    contentDocuments: 14609,
    ocrDocuments: 8440,
    roots: settings.indexing.roots.map((r, i) => ({
      path: r.path,
      mode: r.mode,
      enabled: r.enabled ?? true,
      indexed: [42018, 12480, 18442, 8440][i] ?? 1000,
      errors: 0,
      state: "ready",
    })),
    sources: [
      { id: "apps", label: "Applications", enabled: true, itemCount: 126, state: "ready" },
      { id: "browser", label: "Browser history & bookmarks", enabled: settings.privacy.browserHistory, itemCount: 4523, state: "ready" },
      { id: "clipboard", label: "Clipboard", enabled: settings.privacy.clipboardHistory, itemCount: 12, state: "ready" },
      { id: "recent", label: "Recent files", enabled: true, itemCount: 40, state: "ready" },
      { id: "git", label: "Git repositories", enabled: settings.privacy.gitIndexing, itemCount: 15, state: "ready" },
    ],
    agent: { state: "not_configured", runtime: null, model: null, detail: "Pi is not configured" },
    lastUpdated: Date.now() - 60000,
    warnings: MOCK_STATE === "error" ? ["Pictures root is unavailable (device disconnected)"] : [],
  };
}

/** Browser-preview plugins: the real built-in manifests and files. */
const MOCK_PLUGIN_FILES = import.meta.glob("../../src-tauri/plugins/*/*", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const mockPluginState = { disabled: new Set<string>(), config: {} as Record<string, Record<string, unknown>> };
function mockPlugins(): import("./types").PluginInfo[] {
  return Object.entries(MOCK_PLUGIN_FILES)
    .filter(([path]) => path.endsWith("/manifest.json"))
    .map(([, text]) => {
      const manifest = { permissions: [], config: [], dependencies: {}, description: "", author: "", ...JSON.parse(text) };
      const config = Object.fromEntries(manifest.config.map((f: { key: string; default: unknown }) => [f.key, mockPluginState.config[manifest.id]?.[f.key] ?? f.default]));
      return { manifest, builtin: true, enabled: !mockPluginState.disabled.has(manifest.id), runnable: true, issues: [], config };
    });
}


/** ?reviewer=1 shows the Store owner's side, with ?developer=1. */
const mockAccount: import("./types").Account = {
  id: "5f2a".repeat(16),
  sent: {},
  reviewer: params.get("reviewer") === "1",
  waiting: params.get("reviewer") === "1" ? [{ id: "r1", plugin: "rain-radar", version: "1.0.0", name: "Rain Radar", created_at: new Date().toISOString(), stranger: false }] : [],
};

export const mockBridge = {
  async search(req: SearchRequest): Promise<SearchResponse> {
    const started = performance.now();
    const terms = req.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const scopeFiltered = sample.filter((r) => {
      if (req.scope && req.scope !== "all") {
        const map: Record<string, string[]> = {
          files: ["file", "folder", "document", "content_match", "recent"],
          folders: ["folder"],
          content: ["document", "content_match", "ocr_text"],
          apps: ["application"],
          clipboard: ["clipboard"],
          browser: ["browser_history", "bookmark"],
          git: ["git_commit", "git_repository", "git_todo"],
          ocr: ["ocr_text", "document", "content_match", "file", "recent"],
          actions: ["action", "calculator", "command"],
        };
        if (map[req.scope] && !map[req.scope].includes(r.kind)) return false;
      }
      return matches(r, terms);
    });
    const results = terms.length === 0 ? sample.slice(0, 6) : scopeFiltered;
    await new Promise((r) => setTimeout(r, MOCK_SLOW_MS || 12));
    return {
      protocol: 1,
      requestId: req.requestId,
      query: req.query,
      results: results.slice(0, req.limit ?? 30),
      total: results.length,
      tookMs: performance.now() - started,
      timings: [
        { tier: 0, label: "exact + prefix", tookMs: 0.7, hits: results.length },
        { tier: 1, label: "fuzzy + content", tookMs: 4.1, hits: 2 },
      ],
      status: status().state === "ready"
        ? { type: "ready", indexedFiles: 124318, contentDocs: 14609 }
        : { type: "indexing", indexedFiles: 42018, phase: "content" },
    };
  },
  async openResult(action: ActionSpec): Promise<OpenOutcome> {
    activity.unshift({
      id: Date.now(),
      timestamp: Date.now(),
      kind: action.type === "launch_app" ? "launch" : "open",
      title: action.type === "launch_app" ? action.appId : action.type === "open_path" ? action.path : action.type,
    });
    return { ok: true, message: "Mock bridge: action recorded (no OS action in browser mode)" };
  },
  async getStatus(): Promise<EngineStatus> {
    return status();
  },
  async getSettings(): Promise<Settings> {
    return settings;
  },
  async updateSettings(patch: SettingsPatch): Promise<Settings> {
    settings = {
      ...settings,
      ...patch,
      privacy: { ...settings.privacy, ...(patch.privacy ?? {}), telemetry: false },
      indexing: { ...settings.indexing, ...(patch.indexing ?? {}) },
      agent: { ...settings.agent, ...(patch.agent ?? {}) },
      swoop: { ...settings.swoop, ...(patch.swoop ?? {}) },
      semantic: { ...settings.semantic, ...(patch.semantic ?? {}) },
      webSearchEnabled: patch.webSearchEnabled ?? settings.webSearchEnabled,
      webSearchEngine: patch.webSearchEngine ?? settings.webSearchEngine,
    };
    return settings;
  },
  async getActivity(query?: ActivityQuery): Promise<ActivityItem[]> {
    return activity.slice(0, query?.limit ?? 50);
  },
  async getOnboarding(): Promise<OnboardingState> {
    return {
      complete: settings.onboardingComplete,
      legacy: {
        detected: true,
        appDataPath: USER + "\\AppData\\Roaming\\protonsearch",
        indexedFiles: 89813,
        contentDocuments: 14609,
        browserItems: 4523,
        quicklinks: 4,
        snippets: 1,
        settings: 2,
      },
      suggestedRoots: [
        { path: USER + "\\Documents", label: "Documents", exists: true, defaultMode: "content" },
        { path: USER + "\\Desktop", label: "Desktop", exists: true, defaultMode: "names_only" },
        { path: USER + "\\Downloads", label: "Downloads", exists: true, defaultMode: "names_only" },
        { path: USER + "\\Pictures", label: "Pictures", exists: true, defaultMode: "content_and_ocr" },
      ],
      defaults: settings,
    };
  },
  async completeOnboarding(input: OnboardingInput): Promise<Settings> {
    settings = {
      ...settings,
      userName: input.userName || null,
      hotkey: input.hotkey,
      onboardingComplete: true,
      indexing: {
        ...settings.indexing,
        roots: input.roots,
        contentEnabled: input.contentEnabled,
        ocrEnabled: input.ocrEnabled,
      },
      ocrEngine: input.ocrEngine,
      agent: { ...settings.agent, enabled: input.agentOptIn },
    };
    return settings;
  },
  async getOcrEngines(): Promise<import("./types").OcrEngineDetails[]> {
    return [
      {
        engine: "windows",
        name: "Windows OCR",
        availability: "available",
        sizeLabel: "Built-in (0 MB)",
        speedLabel: "Fastest (~55ms/img)",
        badge: "Built-in",
        description: "Built into Windows 10 and 11. Nothing to download.",
        highlights: [
          "Built into Windows 10 & 11",
          "Zero setup or downloads required",
          "100% offline and low memory footprint",
        ],
        license: null,
        downloadSizeBytes: null,
      },
      {
        engine: "pp_ocr_v6",
        name: "PP-OCRv6",
        availability: "not_installed",
        sizeLabel: "~6.1 MB",
        speedLabel: "Most accurate (~165ms/img)",
        badge: "Recommended",
        description: "Compact model pack for screenshots, PDFs and printed text.",
        highlights: [
          "High accuracy on screenshots, PDFs & text",
          "Most accurate in our test: 96% of characters read correctly",
          "Compact ~6.1 MB model download",
        ],
        license: "Apache 2.0",
        downloadSizeBytes: 6100000,
      },
      {
        engine: "indra",
        name: "Indra OCR",
        availability: "not_installed",
        sizeLabel: "~27 MB",
        speedLabel: "~150ms/img",
        badge: "Multilingual & Skewed",
        description: "Stronger on skewed, rotated and multilingual text.",
        highlights: [
          "Specialized in skewed and rotated text",
          "Extended multilingual script coverage",
          "Research and non-commercial use",
        ],
        license: "Research & non-commercial",
        downloadSizeBytes: 27000000,
      },
      {
        engine: "tesseract",
        name: "Tesseract OCR",
        availability: "not_installed",
        sizeLabel: "External CLI",
        speedLabel: "Slowest (~650ms/img)",
        badge: "Extensible",
        description: "Open-source engine that uses your installed Tesseract.",
        highlights: [
          "Uses system Tesseract installation",
          "Extensible with custom traineddata packs",
          "Traditional open-source engine",
        ],
        license: "Apache 2.0",
        downloadSizeBytes: null,
      },
    ];
  },
  async installTesseractOcr(): Promise<Settings> {
    return settings;
  },
  async openWindowsLanguageSettings(): Promise<void> {},
  async downloadOcrEngine(engine: import("./types").OcrEngine): Promise<Settings> {
    settings = { ...settings, ocrEngine: engine };
    return settings;
  },
  async indexCommand(_command: IndexCommand): Promise<void> {},
  async pasteFiles(): Promise<string[]> {
    return ["C:\\Users\\Alex\\Pictures\\sketch.png"];
  },
  async picture(path: string): Promise<string | null> {
    return path.endsWith(".png") ? "/brand/transparent-p-128.png" : null;
  },
  async pickFiles(): Promise<string[]> {
    return [USER + "\\Documents\\Trip plan.docx"];
  },
  // ?airdrop=missing, closed, off, locked or none shows that page of the AirDrop card.
  async airdropDevices(): Promise<import("./types").AirNearby> {
    const show = params.get("airdrop") ?? "ready";
    if (show !== "ready" && show !== "none") return { state: show as "missing", devices: [] };
    const device = (name: string) => ({ name, kind: name.endsWith("iPad") ? "tablet" : "phone", available: true, target: { id: name } });
    return { state: "ready", devices: show === "none" ? [] : [device("Alex's iPhone"), device("Sam's iPhone"), device("Studio iPad")] };
  },
  async airdropStart(): Promise<void> {},
  async airdropFiles(paths: string[]): Promise<import("./types").AirFile[]> {
    return paths.map((path) => ({ path, name: path.split("\\").pop() ?? path, size: 2_400_000, picture: "/brand/transparent-p-128.png" }));
  },
  async airdropSend(target: { id: string }): Promise<import("./types").AirJob> {
    return { id: `${target.id}|${Date.now()}`, state: "asking", progress: 0, terminal: false };
  },
  async airdropTransfer(id: string): Promise<import("./types").AirJob> {
    const [name, began] = id.split("|");
    const gone = Date.now() - Number(began) - 1500;
    if (gone < 0) return { id, state: "asking", progress: 0, terminal: false };
    if (name.startsWith("Sam")) return { id, state: "declined", progress: 0, terminal: true };
    const progress = Math.min(1, gone / 4000);
    return { id, state: progress === 1 ? "sent" : "sending", progress, terminal: progress === 1 };
  },
  async airdropCancel(): Promise<void> {},
  async pickFolder(): Promise<string | null> {
    return "C:\\Users\\You\\Projects";
  },
  async confirmNativeAction(): Promise<OpenOutcome> {
    return { ok: false, message: "Browser preview: system actions are disabled." };
  },
  async listMonitors(): Promise<import("./types").MonitorInfo[]> {
    const builtIn = {
      id: "\\\\.\\DISPLAY1",
      name: "Built-in display",
      primary: true,
      x: 0,
      y: 0,
      width: 2560,
      height: 1600,
      workX: 0,
      workY: 0,
      workWidth: 2560,
      workHeight: 1560,
      scaleFactor: 1.5,
    };
    if (MOCK_MONITORS === "multi") {
      return [
        builtIn,
        {
          id: "\\\\.\\DISPLAY2",
          name: "External display",
          primary: false,
          x: 2560,
          y: 0,
          width: 1920,
          height: 1200,
          workX: 2560,
          workY: 0,
          workWidth: 1920,
          workHeight: 1160,
          scaleFactor: 1,
        },
      ];
    }
    if (MOCK_MONITORS === "none") return [];
    return [builtIn];
  },

  async showIsland(): Promise<void> {},
  async hideIsland(): Promise<void> {},
  async setIslandGeometry(): Promise<void> {},

  async getControlsStatus(): Promise<import("./types").ControlsStatus> {
    return {
      mediaCapability: { supported: false, reason: "Media session adapter isn't wired in this build." },
      media: null,
      audioOutputs: [{ id: "default", name: "Laptop speakers", isDefault: true }],
      defaultAudioId: "default",
      volumePercent: 62,
      muted: false,
      micMuted: false,
      darkMode: true,
      keepAwake: false,
      batteryPercent: 82,
      charging: false,
      brightnessCapability: { supported: true, reason: null },
      brightnessPercent: 80,
      brightnessMonitors: [
        { index: 0, name: "Built-in", current: 80, minimum: 0, maximum: 100, method: "panel" },
        { index: 1, name: "DELL U2723QE", current: 55, minimum: 0, maximum: 100, method: "dxva2" },
      ],
      wifi: { supported: true, reason: null },
      wifiEnabled: true,
      wifiNetworks: [
        { ssid: "Home-5G", signal: 87, security: "WPA3", connected: true, hasProfile: true, connectable: true },
        { ssid: "Neighbour", signal: 54, security: "WPA2", connected: false, hasProfile: false, connectable: false },
      ],
      wifiError: null,
      bluetooth: { supported: true, reason: null },
      bluetoothEnabled: false,
      bluetoothDevices: [
        { id: "bt-1", name: "Mivi SuperPods Immersio", connected: true, paired: true },
        { id: "bt-2", name: "Pranshul's iPhone", connected: false, paired: true },
      ],
      bluetoothError: null,
      airplaneMode: { supported: true, reason: null },
      airplaneOn: false,
      nightLight: { supported: true, reason: null },
      nightLightOn: false,
      energySaver: { supported: true, reason: null },
      notifications: { supported: true, reason: null },
      toastCapability: { supported: false, reason: "Windows toast notifications need an app identity." },
    };
  },

  async setVolume(): Promise<void> {},
  async setMuted(): Promise<void> {},
  async setBrightness(): Promise<void> {},
  async setAudioOutput(): Promise<void> {},
  async setWifi(): Promise<void> {},
  async setBluetooth(): Promise<void> {},
  async connectWifi(): Promise<void> {},
  async openSettings(): Promise<void> {},
  async openSettingsUri(): Promise<void> {},
  async setDarkMode(): Promise<void> {},
  async setMicMuted(): Promise<void> {},
  async getLiveControls() {
    const { brightnessPercent, brightnessMonitors: _screens, ...status } = await mockBridge.getControlsStatus();
    return { ...status, panelBrightness: brightnessPercent };
  },
  async setAirplane(): Promise<void> {},
  async setNightLight(): Promise<void> {},
  async setKeepAwake(): Promise<void> {},
  async quickAction(): Promise<void> {},
  async orbGrab(): Promise<void> {},
  async orbFace(): Promise<void> {},
  async themes() {
    return mockThemes;
  },
  async themeUse(id: string) {
    return setMockThemes({ ...mockThemes, current: id });
  },
  async themeMake(theme: Omit<Theme, "id"> & { id?: string }) {
    const id = theme.id || theme.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    return setMockThemes({ current: id, list: [...mockThemes.list.filter((one) => one.id !== id), { ...theme, id, mine: true }] });
  },
  async themeRemove(id: string) {
    return setMockThemes({ current: mockThemes.current === id ? "" : mockThemes.current, list: mockThemes.list.filter((one) => one.id !== id) });
  },
  async cardEdits() {
    return mockCardEdits;
  },
  async cardEdit(card: string, { reset, ...patch }: Partial<CardEdit> & { reset?: boolean }) {
    mockCardEdits = { ...mockCardEdits, [card]: { ...(reset ? {} : mockCardEdits[card]), ...patch } };
    window.dispatchEvent(new CustomEvent("plugins:changed"));
    return mockCardEdits;
  },
  async pluginsList() {
    return mockPlugins();
  },
  async pluginSource(id: string, file: string) {
    const entry = Object.entries(MOCK_PLUGIN_FILES).find(([path]) => path.endsWith(`/${id}/${file}`));
    if (!entry) throw new Error("Missing file.");
    return entry[1];
  },
  async pluginSetEnabled(id: string, enabled: boolean) {
    if (enabled) mockPluginState.disabled.delete(id);
    else mockPluginState.disabled.add(id);
    return mockPlugins();
  },
  async pluginSetConfig(id: string, values: Record<string, unknown>) {
    mockPluginState.config[id] = { ...mockPluginState.config[id], ...values };
    return mockPlugins();
  },
  async pluginInstall(_folder: string): Promise<import("./types").PluginInfo[]> {
    throw new Error("Installing plugins needs the desktop app.");
  },
  async pluginFile(): Promise<import("./types").PluginFile | null> {
    if (!params.has("file")) return null;
    return { manifest: { ...mockStore[0].manifest, run: ["python", "app.py"] }, size: 88_400_000, installedVersion: null };
  },
  async pluginFileNew() {
    return false;
  },
  async pluginFilePick() {
    return true;
  },
  async pluginFileInstall(): Promise<import("./types").PluginInfo[]> {
    throw new Error("Installing plugins needs the desktop app.");
  },
  async pluginSave(id: string) {
    await new Promise((resolve) => setTimeout(resolve, 900));
    return `C:\\Users\\Alex\\Downloads\\${id}.swoop`;
  },
  async pluginCreate(): Promise<import("./types").PluginInfo[]> {
    throw new Error("Installing plugins needs the desktop app.");
  },
  async pluginDraft({ folder, manifest }: { folder?: unknown; manifest?: unknown }): Promise<import("./types").PluginDraft> {
    const { id, name } = (manifest ?? {}) as { id?: string; name?: string };
    const card = id ?? String(folder).split(/[\\/]/).filter(Boolean).pop() ?? "";
    return { id: card, name: name ?? card, changes: "", update: false };
  },
  async pluginVersions(id: string): Promise<import("./types").CardVersion[]> {
    // The preview shows a history for the weather card only.
    const own = { version: "original", changes: "", saved: 0, permissions: [], runs: false, current: id !== "weather", photo: null };
    if (id !== "weather") return [own];
    const at = Date.now();
    return [
      { ...own, version: "1.2.0", changes: "Hourly chart, bigger numbers", saved: at - 3_600_000, permissions: ["network"], current: true },
      { ...own, version: "1.1.0", changes: "Rain chance for every hour", saved: at - 86_400_000, permissions: ["network"] },
      own,
    ];
  },
  async pluginRestore(): Promise<import("./types").PluginInfo[]> {
    return mockPlugins();
  },
  async pluginFetch(): Promise<import("./types").PluginResponse> {
    throw new Error("Plugins reach the internet only in the desktop app.");
  },
  async pluginProgramOpen(): Promise<unknown> {
    throw new Error("Plugins run programs only in the desktop app.");
  },
  async pluginProgramCall(): Promise<unknown> {
    throw new Error("Plugins run programs only in the desktop app.");
  },
  async pluginInstallLanguage(): Promise<void> {
    throw new Error("Installing needs the desktop app.");
  },
  async pluginLogError() {},
  async aiApps() {
    return mockAiApps;
  },
  async aiConnect(id: string, on: boolean) {
    mockAiApps = mockAiApps.map((app) => (app.id === id ? { ...app, connected: on, used: false } : app));
    return mockAiApps;
  },
  async aiTest() {
    await new Promise((resolve) => setTimeout(resolve, 900));
    // Later the app restarts and finds Swoop.
    setTimeout(() => (mockAiApps = mockAiApps.map((app) => ({ ...app, used: app.connected }))), 4000);
  },
  async aiSetup() {
    return '{ "mcpServers": { "swoop": { "command": "Swoop.exe", "args": ["--mcp"] } } }';
  },
  async pluginStoreList(): Promise<import("./types").PluginStoreListing[]> {
    return mockStore;
  },
  async pluginStoreInstall(id: string, approval: string): Promise<import("./types").PluginInfo[]> {
    for (const [step, percent] of [["download", 10], ["download", 60], ["download", 100], ["check", 100], ["install", 100]]) {
      window.dispatchEvent(new CustomEvent("store:progress", { detail: { id, step, percent } }));
      await new Promise((done) => setTimeout(done, 350));
    }
    mockStore = mockStore.map((listing) =>
      listing.manifest.id === id
        ? { ...listing, installedVersion: listing.versions.find((v) => v.approval === approval)?.version ?? null }
        : listing,
    );
    return mockPlugins();
  },
  async pluginStoreBeta() {},
  async pluginPublish(id: string, form: import("./types").PluginSubmission) {
    await new Promise((done) => setTimeout(done, 400));
    mockAccount.sent = { ...mockAccount.sent, [id]: { ...form, state: "waiting", reason: "" } };
  },
  async account() {
    return { ...mockAccount };
  },
  async accountCheck() {},
  async reviewOpen(_id: string): Promise<import("./types").PluginReview> {
    return {
      manifest: { ...mockStore[0].manifest, id: "rain-radar", name: "Rain Radar", version: "1.0.0", description: "Shows rain coming to your town in the next hour.", run: ["python", "app.py"], card: "card.html" },
      category: "Information", notes: "First version", problems: [], listed: null, installed: null, bundle: [],
      files: { "app.py": "import json\nimport urllib.request\n\n# Asks for the rain of the next hour\n", "card.html": "<h2 id=\"when\"></h2>\n" },
    };
  },
  async reviewDecide(id: string, refused: string | null) {
    for (const step of refused === null ? ["pack", "upload"] : []) {
      window.dispatchEvent(new CustomEvent("review:progress", { detail: step }));
      await new Promise((done) => setTimeout(done, 700));
    }
    mockAccount.waiting = mockAccount.waiting.filter((one) => one.id !== id);
  },
  async reviewTry(_id: string) {},
  async storeRemove(_id: string) {},
  async editMenu(_name: string): Promise<void> {},
  async devLog(_id: string): Promise<[boolean, string[]]> {
    return [true, ["2026-12-30 09:14:02  Started", "2026-12-30 09:14:03  Output: 3 fans found", "2026-12-30 09:20:41  Call \"faster\" failed: This is taking too long. Try again."]];
  },
  async devRestart(_id: string) {},
  async devFolder(_id: string | null) {
    return "C:\\Swoop";
  },
  async devInspect() {},
  async devReload() {},
  async devCheck(_folder: string): Promise<[boolean, string, string | null]> {
    return [false, "Fix these and check again:\n- Text must be at least 11px.", null];
  },
  async devTrying(): Promise<string | null> {
    return null;
  },
  async devTry(folder: string | null) {
    if (folder) setTimeout(() => window.dispatchEvent(new CustomEvent("developer:tried", { detail: { name: "Tea Timer" } })), 300);
  },
  async pluginUninstall(_id: string): Promise<import("./types").PluginInfo[]> {
    throw new Error("Built-in plugins can be turned off but not removed.");
  },
  async updateCheck() {
    return { current: "2.0.0", update: null };
  },
  async updateInstall(_version: string): Promise<void> {
    throw new Error("Updating needs the desktop app.");
  },
  async setResolution(): Promise<void> {},
  async mediaCommand(): Promise<void> {},
  async setClipboardPinned(): Promise<void> {},
  async gitBranchCommits(): Promise<SearchResult[]> {
    return [];
  },
  async getMediaSession(): Promise<import("./types").MediaSessionInfo | null> {
    return null;
  },
  async showLocalToast(): Promise<void> {},
  async notificationsDismiss(): Promise<void> {},
  async notificationsClear(): Promise<void> {},

  async getPreview(resultId: string): Promise<import("./types").PreviewPayload> {
    return {
      resultId,
      title: "architecture notes.md",
      subtitle: "Projects / Swoop / docs",
      format: "markdown",
      text: "# Architecture notes\n\nThe search pipeline uses a compact filename arena plus FTS5 content search.",
      snippet: "The search pipeline uses a compact filename arena plus FTS5 content search.",
      highlightRanges: [{ start: 4, end: 18 }],
      imageDataUrl: null,
      ocrText: null,
      fields: [
        { label: "Size", value: "12.4 KB" },
        { label: "Modified", value: "2026-11-09" },
      ],
      status: "ok",
      truncated: false,
      error: null,
      imageMime: null,
      unsupportedReason: null,
    };
  },
  async perfMark(): Promise<void> {},

  async agentTasks(): Promise<import("./types").AgentTask[]> {
    return AGENT ? sampleTasks() : [];
  },

  async agentTaskTree(): Promise<import("./types").AgentTaskNode[]> {
    return [];
  },

  async agentTask(): Promise<import("./types").AgentTask | null> {
    return null;
  },

  async agentPermissions(): Promise<import("./types").AgentPermissionState | null> {
    return null;
  },

  async agentStopAll(): Promise<import("./types").AgentTask[]> {
    return [];
  },

  async agentPause(): Promise<void> {},
  async agentResume(): Promise<void> {},

  async agentModels(): Promise<import("./types").AgentModel[]> {
    return [{ provider: "opencode", id: "beam-free", thinking: true }, { provider: "openai", id: "gpt-6-luna", thinking: true }];
  },

  async agentStatus(): Promise<import("./types").AgentStatus> {
    const { model, thinking } = settings.agent;
    if (AGENT || model) return { state: "stopped", runtime: "Pi", model: model ?? "claude-code/sonnet", thinking: thinking ?? "medium", detail: null };
    return {
      state: "not_configured",
      runtime: null,
      model: null,
      detail: "Browser preview: the optional Python sidecar is only available in the desktop app.",
    };
  },
  async piInstallStatus(): Promise<import("./types").PiInstallStatus> {
    return { state: "not_installed", path: null, version: null, nodeOk: false, authenticationConfigured: false, installationMethod: null, gitBashAvailable: false, detail: "Pi requires the desktop application." };
  },
  async piInstallPlan(): Promise<import("./types").PiInstallPlan> { throw new Error("Pi installation requires the desktop application."); },
  async piInstall(): Promise<void> { throw new Error("Pi installation requires the desktop application."); },
  async piInstallCancel(): Promise<void> {},
  async piConnect(): Promise<void> { throw new Error("Pi connection requires the desktop application."); },
  async piProviders(): Promise<import("./types").PiProvider[]> {
    return [
      { id: "openai", name: "OpenAI", custom: false, saved: false, fromEnv: false, baseUrl: null, models: [] },
      { id: "opencode", name: "OpenCode Zen", custom: false, saved: false, fromEnv: true, baseUrl: null, models: [] },
    ];
  },
  async piProviderSave(): Promise<import("./types").PiProvider[]> { throw new Error("Providers require the desktop application."); },
  async piEndpointSave(): Promise<import("./types").PiProvider[]> { throw new Error("Providers require the desktop application."); },
  async swoopAiStatus(): Promise<import("./types").SwoopAiStatus> {
    const { model, thinking } = settings.swoop;
    return { model: model ?? (AGENT ? "claude-code/sonnet" : null), thinking: thinking ?? (AGENT ? "low" : null) };
  },
  async swoopAiSources(agents: boolean): Promise<import("./types").AiSource[]> {
    const on = (id: string) => (agents && id === "claude-code") || settings.swoop.apps.includes(id) || Boolean(AGENT);
    const levels = ["low", "medium", "high", "xhigh", "max"];
    const list = (source: string, models: [string, string | null][], steps = levels) => models.map(([id, detail]) => ({ id: `${source}/${id}`, detail, levels: steps }));
    return [
      { id: "claude-code", name: "Claude Code", state: on("claude-code") ? "connected" : "off", app: true, fromEnv: false, site: null, models: on("claude-code") ? list("claude-code", [["fable", "The most capable"], ["opus", "For hard work"], ["sonnet", "Good at most things"], ["haiku", "The fastest"]]) : [] },
      { id: "codex", name: "Codex", state: on("codex") ? "connected" : "sign_in", app: true, fromEnv: false, site: null, models: on("codex") ? list("codex", [["gpt-6.3-astra", "Our most capable and intuitive model."], ["gpt-6.2-sol", "Fast, go-to model for coding and everyday work."], ["gpt-6-luna", "Fast and affordable model for easier tasks."]], [...levels, "ultra"]) : [] },
      { id: "gemini-cli", name: "Gemini CLI", state: "not_installed", app: true, fromEnv: false, site: "https://geminicli.com", models: [] },
      { id: "opencode", name: "OpenCode Zen", state: "connected", app: false, fromEnv: true, site: null, models: list("opencode", [["beam-free", null], ["claude-haiku-5-5", null], ["glm-5.2", null]], ["off", "minimal", "low", "medium", "high"]) },
    ];
  },
  async swoopAiConnect(id: string, on: boolean): Promise<void> {
    settings = { ...settings, swoop: { ...settings.swoop, apps: on ? [...settings.swoop.apps, id] : settings.swoop.apps.filter((one) => one !== id), model: on ? settings.swoop.model ?? `${id}/sonnet` : null, thinking: "low" } };
  },
  async swoopAiSignIn(): Promise<void> {},
  async piProviderRemove(): Promise<import("./types").PiProvider[]> { throw new Error("Providers require the desktop application."); },
  async agentDelete(): Promise<void> {},
  async agentRename(): Promise<void> {},
  async agentStart(): Promise<void> {
    throw new Error("Agent workflows require the desktop app (browser preview has no sidecar).");
  },
  async agentCancel(): Promise<void> {},
  async agentApprove(): Promise<void> {},
  async agentStop(): Promise<void> {},
  async winKeyAsk(): Promise<void> {},
  async setHotkey(hotkey: string, kind?: import("./api").HotkeyKind): Promise<Settings> {
    if (kind?.startsWith("card:")) {
      settings = { ...settings, cardHotkeys: { ...settings.cardHotkeys, [kind.slice(5)]: hotkey } };
      return settings;
    }
    const key = kind === "pai" ? "paiHotkey" : kind === "note" ? "noteHotkey" : "hotkey";
    settings = { ...settings, [key]: hotkey };
    return settings;
  },
  async setLauncherGeometry(_height: number, _preview: boolean): Promise<void> {},
  async hideLauncher(): Promise<void> {},
  async showLauncher(): Promise<void> {},
  async showMain(): Promise<void> {},
  async quitApp(): Promise<void> {},
  async osUserName(): Promise<string | null> {
    return "Pranshul";
  },
  async appInfo(): Promise<AppInfo> {
    return { name: "Swoop", version: "2.0.0", protocol: 1, dataSchema: 1, platform: "windows", arch: "x86_64", perfHooks: false };
  },
  async openskyStatus(): Promise<import("./types").OpenSkyStatus> {
    return {
      state: "idle",
      mode: "control",
      goal: "",
      stepCount: 0,
      lastMessage: "Ready. Type a task or switch to Guide mode to annotate your screen.",
      error: null,
      pendingConfirmation: null,
      annotations: [],
      steps: [],
      hooksActive: false,
      overlayActive: false,
    };
  },
  async openskyStart(goal: string, config?: import("./types").OpenSkyConfig): Promise<import("./types").OpenSkyStatus> {
    return {
      state: "idle",
      mode: config?.mode ?? "control",
      goal,
      stepCount: 1,
      lastMessage: "Browser preview: OpenSky native Windows harness runs in the desktop app.",
      error: null,
      pendingConfirmation: null,
      annotations: [],
      steps: [{ step: 1, timestampMs: Date.now(), summary: `Preview task: ${goal}`, kind: "action" }],
      hooksActive: false,
      overlayActive: false,
    };
  },
  async openskySteer(instruction: string): Promise<import("./types").OpenSkyStatus> {
    return {
      state: "idle",
      mode: "control",
      goal: "",
      stepCount: 0,
      lastMessage: `Steered: ${instruction}`,
      error: null,
      pendingConfirmation: null,
      annotations: [],
      steps: [],
      hooksActive: false,
      overlayActive: false,
    };
  },
  async openskyResume(): Promise<import("./types").OpenSkyStatus> {
    return this.openskyStatus();
  },
  async openskyStop(): Promise<import("./types").OpenSkyStatus> {
    return this.openskyStatus();
  },
  async openskyApprove(): Promise<import("./types").OpenSkyStatus> {
    return this.openskyStatus();
  },
  async openskyAnnotate(annotations: import("./types").OverlayAnnotation[]): Promise<import("./types").OpenSkyStatus> {
    const base = await this.openskyStatus();
    return { ...base, annotations, overlayActive: annotations.length > 0 };
  },
  async openskyClearOverlay(): Promise<import("./types").OpenSkyStatus> {
    return this.openskyStatus();
  },
  async openskySnapshot(): Promise<import("./types").DesktopSnapshot> {
    return {
      foregroundTitle: "Swoop Preview",
      frame: {
        originX: 0,
        originY: 0,
        screenWidth: 1920,
        screenHeight: 1080,
        frameWidth: 1280,
        frameHeight: 720,
        capturedAtMs: Date.now(),
        frameHash: 0,
      },
      elements: [
        { id: 1, name: "Search", role: "Edit", bounds: [400, 40, 480, 42], enabled: true, focused: true },
      ],
      captureMs: 6,
      uiaMs: 4,
    };
  },
};

import { describe, expect, it } from "vitest";
import type {
  ActivityItem,
  EngineStatus,
  Settings,
  SourceStatus,
} from "../bridge/types";
import {
  describeAgent,
  describeSource,
  formatClock,
  greetingForTimestamp,
  greetingLine,
  groupActivityByDay,
  hasIndexCount,
  indexCountText,
  indexCounts,
  indexHealth,
  rootStatusText,
  sourceStatusText,
  summarizeWarnings,
  recentAccessed,
  relativeTime,
  stateLabel,
} from "./describe";

function makeSettings(overrides: Partial<Settings> = {}): Settings {
  return {
    schemaVersion: 1,
    userName: null,
    hotkey: "Alt+Space",
    paiHotkey: "Alt+Shift+Space",
    noteHotkey: "Alt+Shift+N",
    assistantName: "Donna",
    wakeWord: false,
    autoUpdateCheck: false,
    theme: "system",
    density: "comfortable",
    motion: "system",
    launchAtLogin: true,
    ocrEngine: "windows",
    indexing: {
      roots: [],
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
    usageStats: false,
    },
    agent: { enabled: false, provider: null, model: null, sidecarPath: null },
    semantic: { enabled: false, model: null },
    onboardingComplete: true,
    legacyMigrated: false,
    webSearchEnabled: true,
    webSearchEngine: "google",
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
      ],
      defaultCard: "search",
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
  resultLimit: 30,
    ...overrides,
  };
}

function makeStatus(overrides: Partial<EngineStatus> = {}): EngineStatus {
  return {
    protocol: 1,
    version: "2.0.0-alpha.1",
    state: "ready",
    filenameEntries: 124318,
    contentDocuments: 14609,
    ocrDocuments: 8440,
    roots: [],
    sources: [
      { id: "apps", label: "Applications", enabled: true, itemCount: 126, state: "ready" },
      {
        id: "browser",
        label: "Browser history",
        enabled: true,
        itemCount: 4523,
        state: "ready",
      },
    ],
    agent: null,
    lastUpdated: 0,
    warnings: [],
    ...overrides,
  };
}

function item(id: number, kind: ActivityItem["kind"], timestamp: number, title = "Title"): ActivityItem {
  return { id, kind, timestamp, title };
}

describe("indexHealth", () => {
  it("reports ready, indexing, paused, starting and error honestly", () => {
    expect(indexHealth(makeStatus())).toMatchObject({ tone: "ok", label: "Index ready" });
    expect(indexHealth(makeStatus({ state: "indexing" }))).toMatchObject({ tone: "busy" });
    expect(indexHealth(makeStatus({ state: "paused" }))).toMatchObject({ tone: "warn", label: "Indexing paused" });
    expect(indexHealth(makeStatus({ state: "starting" }))).toMatchObject({ tone: "busy", label: "Starting" });
    expect(indexHealth(makeStatus({ state: "error" }))).toMatchObject({ tone: "error", label: "Index error" });
  });

  it("shows an OCR engine reindex from the first status, with images left", () => {
    expect(indexHealth(makeStatus({ state: "starting", reindexing: true }))).toMatchObject({ label: "Reindexing" });
    const health = indexHealth(makeStatus({ state: "indexing", reindexing: true, ocrPending: 12 }));
    expect(health).toMatchObject({ tone: "busy", label: "Reindexing" });
    expect(health.detail).toContain("12 left");
  });

  it("uses the first engine warning without inventing one", () => {
    const health = indexHealth(
      makeStatus({ warnings: ["C:\\private\\bad.pdf: extraction failed"] }),
    );
    expect(health).toMatchObject({ tone: "warn", label: "Needs attention" });
    expect(health.detail).toContain("Search still works");
    expect(health.detail).not.toContain("C:\\");
  });

  it("handles a missing status", () => {
    expect(indexHealth(null)).toMatchObject({ tone: "off", label: "Waiting for engine" });
  });
});

describe("stateLabel", () => {
  it("sentence-cases engine states", () => {
    expect(stateLabel("ready")).toBe("Ready");
    expect(stateLabel("unavailable")).toBe("Unavailable");
    expect(stateLabel("weird")).toBe("Weird");
    expect(stateLabel("")).toBe("Unknown");
  });
});

describe("sources", () => {
  const browser: SourceStatus = {
    id: "browser",
    label: "Browser history & bookmarks",
    enabled: true,
    itemCount: 4523,
    state: "ready",
  };

  it("maps browser privacy to settings and respects a disabled switch", () => {
    const enabled = describeSource(browser, makeSettings());
    expect(enabled).toMatchObject({ privacyKey: "browserHistory", tone: "ok", enabled: true });

    const disabled = describeSource(
      browser,
      makeSettings({
        privacy: {
          activityHistory: true,
          clipboardHistory: true,
          browserHistory: false,
          gitIndexing: true,
          applications: true,
          recentFiles: true,
          telemetry: false,
    usageStats: false,
        },
      }),
    );
    expect(disabled).toMatchObject({ tone: "off", enabled: false, stateLabel: "Off" });
  });

  it("gives apps a switch like the other sources", () => {
    const apps = describeSource(
      { id: "apps", label: "Applications", enabled: true, itemCount: 126, state: "ready" },
      makeSettings(),
    );
    expect(apps.privacyKey).toBe("applications");
    expect(apps.tone).toBe("ok");
  });

  it("falls back to engine labels for unknown sources", () => {
    const custom = describeSource(
      { id: "custom", label: "Custom source", enabled: true, itemCount: 1, state: "error", detail: "Boom" },
      makeSettings(),
    );
    expect(custom.title).toBe("Custom source");
    expect(custom.tone).toBe("error");
  });
});

describe("greeting", () => {
  const at = (hour: number, minute = 0) => new Date(2026, 4, 20, hour, minute, 0, 0).getTime();

  it("uses the 05-11 / 12-16 / 17-04 local buckets", () => {
    expect(greetingForTimestamp(at(5))).toBe("Good morning");
    expect(greetingForTimestamp(at(11, 59))).toBe("Good morning");
    expect(greetingForTimestamp(at(12))).toBe("Good afternoon");
    expect(greetingForTimestamp(at(16, 59))).toBe("Good afternoon");
    expect(greetingForTimestamp(at(17))).toBe("Good evening");
    expect(greetingForTimestamp(at(23))).toBe("Good evening");
    expect(greetingForTimestamp(at(4, 59))).toBe("Good evening");
  });

  it("adds the optional name with correct punctuation", () => {
    expect(greetingLine("Pranshul", at(9))).toBe("Good morning, Pranshul.");
    expect(greetingLine("  Alex  ", at(14))).toBe("Good afternoon, Alex.");
    expect(greetingLine(null, at(20))).toBe("Good evening.");
    expect(greetingLine("", at(20))).toBe("Good evening.");
  });
});

describe("relative time and clock", () => {
  const now = new Date(2026, 4, 20, 12, 0, 0, 0).getTime();

  it("formats recent timestamps relative to now", () => {
    expect(relativeTime(now - 5 * 60_000, now)).toMatch(/5/);
    expect(relativeTime(now, now)).toMatch(/now/i);
    expect(relativeTime(null)).toBe("Never");
  });

  it("formats a local clock time", () => {
    expect(formatClock(now)).toMatch(/\d/);
  });
});

describe("activity grouping", () => {
  const now = new Date(2026, 4, 20, 12, 0, 0, 0).getTime();
  const yesterday = new Date(2026, 4, 19, 9, 0, 0, 0).getTime();
  const older = new Date(2026, 4, 12, 9, 0, 0, 0).getTime();

  it("groups today, yesterday and older dates newest-first", () => {
    const groups = groupActivityByDay(
      [
        item(1, "search", now - 60_000),
        item(2, "open", now - 120_000),
        item(3, "launch", yesterday),
        item(4, "index", older),
      ],
      now,
    );
    expect(groups.map((group) => group.label)).toEqual(["Today", "Yesterday", groups[2].label]);
    expect(groups[0].items.map((entry) => entry.id)).toEqual([1, 2]);
    expect(groups[2].label.length).toBeGreaterThan(0);
  });

  it("sorts items inside a day newest-first", () => {
    const groups = groupActivityByDay(
      [item(1, "search", now - 5 * 60_000), item(2, "open", now - 60_000)],
      now,
    );
    expect(groups[0].items.map((entry) => entry.id)).toEqual([2, 1]);
  });
});

describe("recentAccessed", () => {
  const now = Date.now();
  it("includes only opened/launched items and caps at three by default", () => {
    const items: ActivityItem[] = [
      item(1, "search", now, "query"),
      item(2, "open", now - 1, "A"),
      item(3, "launch", now - 2, "B"),
      item(4, "open", now - 3, "C"),
      item(5, "open", now - 4, "D"),
    ];
    expect(recentAccessed(items).map((entry) => entry.id)).toEqual([2, 3, 4]);
  });

  it("deduplicates repeated opens of the same item", () => {
    const items: ActivityItem[] = [
      { ...item(1, "open", now, "Notes"), path: "C:\\Notes.txt" },
      { ...item(2, "open", now - 1, "Notes"), path: "C:\\Notes.txt" },
      { ...item(3, "open", now - 2, "Other"), path: "C:\\Other.txt" },
    ];
    expect(recentAccessed(items).map((entry) => entry.id)).toEqual([1, 3]);
  });
});

describe("indexCounts", () => {
  it("derives real counts and clamps the other-files bucket", () => {
    const counts = indexCounts(makeStatus());
    expect(counts.total).toBe(124318);
    expect(counts.documents).toBe(14609);
    expect(counts.applications).toBe(126);
    expect(counts.imagesOcr).toBe(8440);
    expect(counts.otherFiles).toBe(109709);
    expect(counts.sources).toBe(2);

    const clamped = indexCounts(makeStatus({ filenameEntries: 10, contentDocuments: 20 }));
    expect(clamped.otherFiles).toBe(0);
  });
});

describe("describeAgent", () => {
  it("never pretends the runtime exists when it is not configured", () => {
    const view = describeAgent(null, makeSettings());
    expect(view).toMatchObject({ tone: "off", stateLabel: "Off", installed: false });
    expect(view.detail).toMatch(/works fully without/);
  });

  it("warns when the preference is saved but no runtime is installed", () => {
    const view = describeAgent(null, makeSettings({ agent: { enabled: true } }));
    expect(view.tone).toBe("warn");
    expect(view.detail).toMatch(/preference is saved/);
  });

  it("reports running and error states from the engine", () => {
    expect(
      describeAgent(
        { state: "running", runtime: "python 3.13", model: "local" },
        makeSettings({ agent: { enabled: true } }),
      ),
    ).toMatchObject({ tone: "ok", stateLabel: "Running", installed: true });

    expect(
      describeAgent({ state: "error", detail: "Sidecar exited with code 1" }, makeSettings()),
    ).toMatchObject({ tone: "error", stateLabel: "Unavailable" });
    expect(
      describeAgent({ state: "error", detail: "Sidecar exited with code 1" }, makeSettings()).detail,
    ).not.toMatch(/Sidecar exited/);
  });
});

describe("indexed-count truthfulness", () => {
  it("shows Starting… only before the first real status", () => {
    expect(hasIndexCount(null)).toBe(false);
    expect(indexCountText(null)).toBe("Starting…");
    expect(indexCountText(makeStatus({ state: "starting", filenameEntries: 0 }))).toBe("Starting…");
  });

  it("never hides entries behind Starting…", () => {
    const startingWithEntries = makeStatus({ state: "starting", filenameEntries: 131199 });
    expect(hasIndexCount(startingWithEntries)).toBe(true);
    expect(indexCountText(startingWithEntries)).toBe((131199).toLocaleString());
    expect(indexCountText(makeStatus({ state: "indexing", filenameEntries: 42018 }))).toBe(
      (42018).toLocaleString(),
    );
  });

  it("shows a real zero once the engine reports zero", () => {
    expect(hasIndexCount(makeStatus({ filenameEntries: 0 }))).toBe(true);
    expect(indexCountText(makeStatus({ filenameEntries: 0 }))).toBe("0");
  });

  it("formats source counts without a transient 0-items state", () => {
    expect(
      sourceStatusText(
        { id: "apps", label: "Applications", enabled: true, itemCount: 0, state: "starting" },
        true,
      ),
    ).toBe("Starting…");
    expect(
      sourceStatusText(
        { id: "apps", label: "Applications", enabled: true, itemCount: 126, state: "ready" },
        true,
      ),
    ).toBe("126 items · Ready");
    expect(
      sourceStatusText(
        { id: "browser", label: "Browser", enabled: false, itemCount: 0, state: "ready" },
        false,
      ),
    ).toBe("Off");
  });

  it("formats root statuses with filename counts", () => {
    expect(
      rootStatusText({
        path: "C:\\Docs",
        mode: "content",
        enabled: true,
        indexed: 0,
        errors: 0,
        state: "starting",
      }),
    ).toBe("Starting…");
    expect(
      rootStatusText({
        path: "C:\\Docs",
        mode: "content",
        enabled: true,
        indexed: 130975,
        errors: 0,
        state: "ready",
      }),
    ).toBe("Ready · " + (130975).toLocaleString() + " items");
  });
});

describe("warning aggregation", () => {
  it("returns null with no warnings", () => {
    expect(summarizeWarnings([])).toBeNull();
  });

  it("aggregates many engine strings into one human notice and a safe detail", () => {
    const summary = summarizeWarnings([
      "C:\\secret\\bad.pdf: extraction failed",
      "C:\\Users\\me\\broken.docx: malformed",
      "C:\\private\\scan.png: OCR skipped",
    ]);
    expect(summary?.body).toBe(
      "Some items couldn't be indexed. Search still works with what is available.",
    );
    expect(summary?.details).toContain("3 items");
    expect(summary?.details).not.toContain("secret");
    expect(summary?.details).not.toContain("C:\\");
  });
});

describe("raw engine detail never reaches the surface", () => {
  const secret = "C:\\Users\\private\\engine-trace.log: ENOENT/provider stack";

  it("describeSource drops the engine detail for unknown sources", () => {
    const info = describeSource(
      {
        id: "custom",
        label: "Custom source",
        enabled: true,
        itemCount: 0,
        state: "error",
        detail: secret,
      },
      makeSettings(),
    );
    expect(info.description).not.toContain(secret);
    expect(info.description).not.toContain("C:\\");
    expect(info.description).toBe("Reported by the local engine.");
  });

  it("describeAgent never forwards engine detail strings", () => {
    for (const state of ["running", "stopped", "error", "not_configured"] as const) {
      const view = describeAgent({ state, detail: secret }, makeSettings());
      expect(view.detail).not.toContain(secret);
      expect(view.detail).not.toContain("C:\\");
    }
  });

  it("summarizeWarnings pluralises without raw strings", () => {
    expect(summarizeWarnings([secret])?.details).toContain("1 item");
    expect(summarizeWarnings([secret, secret])?.details).toContain("2 items");
    expect(summarizeWarnings([secret])?.details).not.toContain("C:\\");
  });
});

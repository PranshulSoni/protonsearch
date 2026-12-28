// What each plugin's page can change. Every card has a shortcut; built-in plugins add their
// own settings, keyed by their island card; added plugins describe theirs in the manifest.

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useApp } from "../../App";
import { api, type HotkeyKind } from "../../bridge/api";
import type { ControlsStatus, PluginInfo, SettingsPatch, WebSearchEngine } from "../../bridge/types";
import { loadCity, saveCity, searchCities, type City } from "../../island/cards/WeatherCard";
import { DEFAULT_HOTKEY } from "../hotkey";
import { HotkeyCapture } from "../HotkeyInput";
import { SegmentedControl, StateNotice, Switch } from "../ui";
import AgentsSection from "./AgentsSection";
import AssistantSettings, { assistantName } from "./AssistantSettings";
import NativeCommands from "./NativeCommands";
import PaiVoiceSettings from "./PaiVoiceSettings";
import { PrefRow } from "./PrefRow";
import ReminderList from "./ReminderList";
import SearchIndexSettings from "./SearchIndexSettings";
import { SourceSwitches } from "./SourceSwitches";

/** Search, Donna and Notes had a shortcut before every card could have one. */
const OWN_SHORTCUT: Record<string, { kind: HotkeyKind; fallback: string; description: string }> = {
  search: { kind: "launcher", fallback: DEFAULT_HOTKEY, description: "Opens the island, ready to type." },
  proton: { kind: "pai", fallback: "Alt+Shift+Space", description: "Starts listening." },
  notes: { kind: "note", fallback: "Alt+Shift+N", description: "Starts a new note." },
};

export function CardShortcut({ card, name }: { card: string; name: string }) {
  const { settings, updateSettings } = useApp();
  const own = OWN_SHORTCUT[card];
  const value = !own
    ? (settings.cardHotkeys?.[card] ?? "")
    : own.kind === "launcher"
      ? settings.hotkey
      : own.kind === "pai"
        ? settings.paiHotkey
        : settings.noteHotkey;
  return (
    <PrefRow title="Shortcut" description={own?.description ?? `Opens the island on ${name}.`}>
      <HotkeyCapture
        value={value}
        defaultHotkey={own?.fallback ?? ""}
        onCommit={async (accel) => {
          await api.setHotkey(accel, own?.kind ?? `card:${card}`);
          await updateSettings({});
        }}
      />
    </PrefRow>
  );
}

/** The settings an added plugin's manifest describes. */
export function ConfigFields({ plugin, onSave }: { plugin: PluginInfo; onSave: (values: Record<string, unknown>) => Promise<boolean> }) {
  return (
    <Group title="Settings">
      {plugin.manifest.config.map((field) => {
        const value = plugin.config[field.key];
        return (
          <PrefRow key={field.key} title={field.label}>
            {field.type === "boolean" ? (
              <Switch checked={value === true} label={field.label} onChange={(next) => void onSave({ [field.key]: next })} />
            ) : (
              <input
                className="input"
                aria-label={field.label}
                type={field.type === "number" ? "number" : /key|token|secret|password/i.test(field.key) ? "password" : "text"}
                autoComplete="off"
                defaultValue={value == null ? "" : String(value)}
                onBlur={(event) => {
                  const raw = event.target.value;
                  const next = field.type === "number" ? Number(raw) : raw;
                  if (next !== value) void onSave({ [field.key]: next });
                }}
              />
            )}
          </PrefRow>
        );
      })}
    </Group>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="prefs-group">
      <h2 className="prefs-group-title">{title}</h2>
      <div className="prefs-rows">{children}</div>
    </section>
  );
}

/** Settings rows that save app settings, with one error line for all of them. */
function SettingsGroup({ title, children }: { title: string; children: (save: (patch: SettingsPatch) => void) => ReactNode }) {
  const { updateSettings } = useApp();
  const [failed, setFailed] = useState(false);
  const save = (patch: SettingsPatch) => {
    setFailed(false);
    updateSettings(patch).catch(() => setFailed(true));
  };
  return (
    <>
      <Group title={title}>{children(save)}</Group>
      {failed ? <StateNotice role="alert" title="Couldn't save that change." body="Your previous setting is still active." /> : null}
    </>
  );
}

const WEB_SEARCH_ENGINES: { value: WebSearchEngine; label: string }[] = [
  { value: "google", label: "Google" },
  { value: "bing", label: "Bing" },
  { value: "duck_duck_go", label: "DuckDuckGo" },
  { value: "you_tube", label: "YouTube" },
];

type SearchTab = "results" | "folders" | "commands";

function SearchSettings() {
  const { settings } = useApp();
  const [tab, setTab] = useState<SearchTab>("results");
  return (
    <>
      <div className="plugin-tabs">
        <SegmentedControl
          label="Search settings"
          value={tab}
          options={[
            { value: "results", label: "What it finds" },
            { value: "folders", label: "Folders & index" },
            { value: "commands", label: "Commands" },
          ]}
          onChange={setTab}
        />
      </div>
      {tab === "results" ? (
        <>
          <SourceSwitches />
          <SettingsGroup title="Web">
            {(save) => (
              <>
                <PrefRow title="Offer web search results" description="Adds a “Search the web for …” result.">
                  <Switch
                    checked={settings.webSearchEnabled}
                    label="Offer web search results"
                    onChange={(next) => save({ webSearchEnabled: next })}
                  />
                </PrefRow>
                <PrefRow title="Search engine">
                  <SegmentedControl
                    label="Default web search engine"
                    value={settings.webSearchEngine}
                    options={WEB_SEARCH_ENGINES}
                    disabled={!settings.webSearchEnabled}
                    onChange={(engine) => save({ webSearchEngine: engine })}
                  />
                </PrefRow>
              </>
            )}
          </SettingsGroup>
        </>
      ) : null}
      {tab === "folders" ? <SearchIndexSettings /> : null}
      {tab === "commands" ? <NativeCommands /> : null}
    </>
  );
}

function ClipboardSettings() {
  const { settings } = useApp();
  const { clipboard, privacy } = settings;
  const on = privacy.clipboardHistory;
  return (
    <SettingsGroup title="History">
      {(save) => (
        <>
          <PrefRow title="Keep what I copy" description="Stays on this PC. Unpinned items are cleared each time Swoop starts.">
            <Switch checked={on} label="Keep what I copy" onChange={(next) => save({ privacy: { ...privacy, clipboardHistory: next } })} />
          </PrefRow>
          <PrefRow title="Text">
            <Switch
              checked={clipboard.captureText}
              disabled={!on}
              label="Keep copied text"
              onChange={(next) => save({ clipboard: { ...clipboard, captureText: next } })}
            />
          </PrefRow>
          <PrefRow title="Images">
            <Switch
              checked={clipboard.captureImages}
              disabled={!on}
              label="Keep copied images"
              onChange={(next) => save({ clipboard: { ...clipboard, captureImages: next } })}
            />
          </PrefRow>
          <PrefRow title="Pause" description="Stops saving for now. What you have stays.">
            <Switch
              checked={clipboard.pause}
              disabled={!on}
              label="Pause clipboard history"
              onChange={(next) => save({ clipboard: { ...clipboard, pause: next } })}
            />
          </PrefRow>
        </>
      )}
    </SettingsGroup>
  );
}

/** Browser and Git: one switch for the source they read. */
function SourceSetting({ source, title, description }: { source: "browserHistory" | "gitIndexing"; title: string; description: string }) {
  const { privacy } = useApp().settings;
  return (
    <SettingsGroup title="Settings">
      {(save) => (
        <PrefRow title={title} description={description}>
          <Switch checked={privacy[source]} label={title} onChange={(next) => save({ privacy: { ...privacy, [source]: next } })} />
        </PrefRow>
      )}
    </SettingsGroup>
  );
}

const CAPABILITIES = {
  mediaCapability: { label: "Media controls", page: "sound" },
  wifi: { label: "Wi-Fi", page: "wifi" },
  bluetooth: { label: "Bluetooth", page: "bluetooth" },
  brightnessCapability: { label: "Display brightness", page: "display" },
  nightLight: { label: "Night light", page: "night_light" },
  notifications: { label: "Notifications", page: "notifications" },
} satisfies Partial<Record<keyof ControlsStatus, { label: string; page: string }>>;

/** What this PC lets the card control. Windows decides these, so they are not switches. */
function Capabilities({ keys }: { keys: (keyof typeof CAPABILITIES)[] }) {
  const [status, setStatus] = useState<ControlsStatus | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const load = useCallback(() => {
    setFailed(null);
    api.getControlsStatus().then(setStatus, () => setFailed("Couldn't read what Windows supports."));
  }, []);
  useEffect(load, [load]);
  return (
    <>
      {failed ? <StateNotice title={failed} actionLabel="Try again" onAction={load} /> : null}
      <Group title="On this PC">
        {keys.map((key) => {
          const { label, page } = CAPABILITIES[key];
          const capability = status?.[key];
          const supported = typeof capability === "object" && capability !== null && "supported" in capability && capability.supported === true;
          return (
            <PrefRow key={key} title={label}>
              {status ? <span className={"badge " + (supported ? "badge-quiet" : "badge-muted")}>{supported ? "Available" : "Unavailable"}</span> : null}
              <button
                type="button"
                className="linkbtn"
                aria-label={`${label} in Windows settings`}
                onClick={() => api.openSettings(page).catch(() => setFailed("Couldn't open Windows settings."))}
              >
                Windows settings
              </button>
            </PrefRow>
          );
        })}
      </Group>
    </>
  );
}

function WeatherSettings() {
  const [city, setCity] = useState<City | null>(loadCity);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<City[] | null>(null);
  const [failed, setFailed] = useState(false);
  return (
    <Group title="Settings">
      <PrefRow title="City" description={city ? `${city.name}${city.region ? `, ${city.region}` : ""}` : "Not chosen yet."}>
        <form
          className="plugin-city"
          onSubmit={(event) => {
            event.preventDefault();
            if (!query.trim()) return;
            setFailed(false);
            searchCities(query.trim()).then(setFound, () => {
              setFound(null);
              setFailed(true);
            });
          }}
        >
          <input className="input" aria-label="Find a city" placeholder="Find a city" value={query} onChange={(event) => setQuery(event.target.value)} />
          <button type="submit" className="btn" disabled={!query.trim()}>
            Find
          </button>
        </form>
      </PrefRow>
      {failed ? <StateNotice role="alert" title="Couldn't search for cities." body="Check your internet connection." /> : null}
      {found?.length === 0 ? (
        <p className="inline-note" role="status">
          No city found.
        </p>
      ) : null}
      {found?.map((option) => (
        <PrefRow key={`${option.latitude},${option.longitude}`} title={option.name} description={option.region}>
          <button
            type="button"
            className="btn"
            aria-label={`Use ${option.name}, ${option.region}`}
            onClick={() => {
              saveCity(option);
              setCity(option);
              setFound(null);
              setQuery("");
            }}
          >
            Use
          </button>
        </PrefRow>
      ))}
    </Group>
  );
}

function DonnaSettings() {
  const name = assistantName(useApp().settings);
  const [voiceNotice, setVoiceNotice] = useState<{ text: string; tone: "ok" | "error" } | null>(null);
  return (
    <section className="prefs-group">
      <h2 className="prefs-group-title">{name}</h2>
      <AssistantSettings />
      <PaiVoiceSettings onStatus={(text, tone = "ok") => setVoiceNotice({ text, tone })} />
      {voiceNotice ? (
        <p role={voiceNotice.tone === "error" ? "alert" : "status"} className={voiceNotice.tone === "error" ? "agent-notice" : "inline-note"}>
          {voiceNotice.text}
        </p>
      ) : null}
    </section>
  );
}

/** A built-in plugin's own settings, by its island card id. */
export const NATIVE_PLUGIN_SETTINGS: Record<string, () => ReactNode> = {
  search: () => <SearchSettings />,
  media: () => <Capabilities keys={["mediaCapability"]} />,
  clipboard: () => <ClipboardSettings />,
  agent: () => <AgentsSection />,
  controls: () => <Capabilities keys={["wifi", "bluetooth", "brightnessCapability", "nightLight", "notifications"]} />,
  browser: () => <SourceSetting source="browserHistory" title="Read history and bookmarks" description="From the browsers on this PC. Nothing is sent anywhere." />,
  git: () => <SourceSetting source="gitIndexing" title="Read my repositories" description="Commits and TODO lines in the folders Search looks through." />,
  bell: () => <ReminderList />,
  weather: () => <WeatherSettings />,
  proton: () => <DonnaSettings />,
};

import { useEffect, useRef, useState } from "react";
import { AnimatePresence } from "motion/react";
import {
  BatteryCharging,
  BatteryFull,
  BatteryLow,
  BatteryMedium,
  Bluetooth,
  BluetoothOff,
  ChevronRight,
  Coffee,
  Contrast,
  Crop,
  Leaf,
  Lock,
  Mic,
  MicOff,
  Monitor,
  MonitorUp,
  Moon,
  Plane,
  Power,
  Speaker,
  Sun,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  type LucideIcon,
} from "lucide-react";
import { api } from "../../bridge/api";
import type { ControlCapability, ControlsStatus } from "../../bridge/types";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { runPaiAction } from "../../app/paiActions";
import { TallSlider } from "../ui/Slider";
import { CARD, CardError, CardHeader, GLASS_BUTTON, GROUP, PLAIN_BUTTON, ROW, ROW_DETAIL, ROW_TITLE, RowIcon } from "./CardChrome";
import { CardFrame, DeviceList, DrillHeader, Pane, activeOutput } from "./controlsShared";

type View = "main" | "wifi" | "bluetooth" | "output" | "screen";
type ControlKey = "wifi" | "bluetooth" | "mute" | "volume" | "brightness" | "output" | "dark" | "mic" | "awake" | "night" | "airplane" | "network";
/** Values shown ahead of the engine until the status refresh after the action lands. */
type Optimistic = { wifi?: boolean; bluetooth?: boolean; muted?: boolean; output?: string; dark?: boolean; micMuted?: boolean; awake?: boolean; night?: boolean; airplane?: boolean };

function without(current: Optimistic, shown: Optimistic): Optimistic {
  const next: Optimistic = { ...current };
  for (const name of Object.keys(shown) as (keyof Optimistic)[]) delete next[name];
  return next;
}

/** The screen the brightness slider changes, by name. */
const SCREEN = "swoop.brightness.screen";

const openSettings = (page: string) => {
  void api.openSettings(page).catch(() => undefined);
};

function SettingsLink({ label, page }: { label: string; page: string }) {
  return (
    <button
      type="button"
      onClick={() => openSettings(page)}
      className="self-start rounded-full px-2.5 py-1 text-[13px] font-medium text-hi outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-hi"
    >
      {label}
    </button>
  );
}

const ROUND = "grid size-10 shrink-0 place-items-center rounded-full transition-colors duration-200";

/** Wi-Fi or Bluetooth: the round switch, what it's connected to, and the list behind it. */
function ConnectionRow({
  label,
  drillLabel,
  on,
  icon: Icon,
  detail,
  title,
  disabled,
  onToggle,
  onDrill,
}: {
  label: string;
  drillLabel: string;
  on: boolean;
  icon: LucideIcon;
  detail: string;
  title: string;
  disabled: boolean;
  onToggle: () => void;
  onDrill: () => void;
}) {
  return (
    <div className="flex min-w-0 items-center">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={label}
        title={title}
        disabled={disabled}
        onClick={onToggle}
        className={cn(ROUND, "outline-none focus-visible:ring-2 focus-visible:ring-hi disabled:opacity-50", on ? "bg-[var(--ps-toggle)] text-[var(--ps-on-toggle)]" : "bg-active text-fg-2")}
      >
        <Icon size={19} aria-hidden="true" />
      </button>
      <button type="button" aria-label={drillLabel} onClick={onDrill} className={cn(ROW, "gap-2 px-2.5 py-1 hover:bg-hover")}>
        <span className="min-w-0 flex-1">
          <span className={ROW_TITLE}>{label}</span>
          <span className={ROW_DETAIL}>{detail}</span>
        </span>
        <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-fg-3" />
      </button>
    </div>
  );
}

/** A square button: a switch when `on` is given (it fills with `color`), an action otherwise.
 *  `lit` is the colour of something that is on but isn't switched here. */
function Tile({
  label,
  icon: Icon,
  title,
  on,
  color,
  lit,
  disabled,
  onClick,
}: {
  label: string;
  icon: LucideIcon;
  title?: string;
  on?: boolean;
  color?: string;
  lit?: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  const fill = on ? color : lit;
  return (
    <button
      type="button"
      role={on === undefined ? undefined : "switch"}
      aria-checked={on}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className="flex min-w-0 flex-col items-center gap-1.5 rounded-[18px] bg-raised px-1 pt-2.5 pb-2 outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-hi disabled:opacity-40"
    >
      <span data-accent={fill ? "fill" : undefined} className={cn(ROUND, fill ? "text-white" : "bg-active text-fg")} style={fill ? { background: fill } : undefined}>
        <Icon size={19} aria-hidden="true" />
      </span>
      <span className="w-full truncate text-center text-[12px] leading-4 text-fg-2">{label}</span>
    </button>
  );
}

function Battery({ percent, charging }: { percent: number; charging: boolean }) {
  const Icon = charging ? BatteryCharging : percent <= 20 ? BatteryLow : percent < 80 ? BatteryMedium : BatteryFull;
  return (
    <button
      type="button"
      onClick={() => openSettings("energy_saver")}
      aria-label={`Battery ${percent}%${charging ? ", charging" : ""}`}
      title="Battery settings"
      className={cn(GLASS_BUTTON, "tabular-nums")}
    >
      {percent}%
      <Icon size={18} aria-hidden="true" className={charging ? "text-ok" : percent <= 20 ? "text-danger" : undefined} />
    </button>
  );
}

export function ControlsCard({
  status,
  pending,
  error,
  refresh,
}: {
  status: ControlsStatus | null;
  pending: boolean;
  error: string | null;
  refresh: () => void | Promise<void>;
}) {
  const [view, setView] = useState<View>("main");
  const [volume, setVolume] = useState(status?.volumePercent ?? 0);
  const [screenName, setScreenName] = useState(() => localStorage.getItem(SCREEN));
  const screens = status?.brightnessMonitors ?? [];
  // The main screen comes first.
  const screen = screens.find((one) => one.name === screenName) ?? screens[0];
  const screenBrightness = screen?.current ?? status?.brightnessPercent ?? 0;
  const [brightness, setBrightness] = useState(screenBrightness);
  const [busy, setBusy] = useState<ReadonlySet<ControlKey>>(() => new Set<ControlKey>());
  const [optimistic, setOptimistic] = useState<Optimistic>({});
  const [failure, setFailure] = useState<{ message: string; page: string } | null>(null);
  const inFlight = useRef(new Set<ControlKey>());
  const latestRun = useRef<Partial<Record<ControlKey, number>>>({});

  // Slider values follow the engine between commits.
  useEffect(() => {
    setVolume(status?.volumePercent ?? 0);
  }, [status?.volumePercent]);
  useEffect(() => {
    setBrightness(screenBrightness);
  }, [screenBrightness, screen?.name]);

  if (pending && !status) {
    return (
      <CardFrame logo="quick-settings" title="Quick Settings">
        <p className="px-1 text-[13px] text-fg-3">Loading settings.</p>
      </CardFrame>
    );
  }
  if (!status) {
    return (
      <CardFrame logo="quick-settings" title="Quick Settings">
        <p className="px-1 text-[13px] text-fg-2">Controls are unavailable right now.</p>
        {error ? <CardError>{error}</CardError> : null}
        <button
          type="button"
          onClick={() => refresh()}
          className={cn(PLAIN_BUTTON, "self-start")}
        >
          Retry
        </button>
      </CardFrame>
    );
  }

  const wifiOn = (optimistic.wifi ?? status.wifiEnabled) === true;
  const btOn = (optimistic.bluetooth ?? status.bluetoothEnabled) === true;
  const muted = (optimistic.muted ?? status.muted) === true;
  const dark = (optimistic.dark ?? status.darkMode) === true;
  const micMuted = (optimistic.micMuted ?? status.micMuted) === true;
  const awake = (optimistic.awake ?? status.keepAwake) === true;
  const night = (optimistic.night ?? status.nightLightOn) === true;
  const airplane = (optimistic.airplane ?? status.airplaneOn) === true;
  const outputId = optimistic.output ?? status.defaultAudioId;
  const outputs =
    optimistic.output === undefined
      ? status.audioOutputs
      : status.audioOutputs.map((output) => ({ ...output, isDefault: output.id === optimistic.output }));
  const current = activeOutput(outputs, outputId);
  const connectedNetwork = status.wifiNetworks.find((network) => network.connected)?.ssid;
  const connectedDevices = status.bluetoothDevices.filter((device) => device.connected).length;

  const setInFlight = (key: ControlKey, on: boolean) => {
    if (on) inFlight.current.add(key);
    else inFlight.current.delete(key);
    setBusy(new Set(inFlight.current));
  };
  const run = (
    key: ControlKey,
    label: string,
    action: () => Promise<unknown>,
    page = "display",
    shown: Optimistic = {},
  ) => {
    if (inFlight.current.has(key)) return;
    const runId = (latestRun.current[key] ?? 0) + 1;
    latestRun.current[key] = runId;
    const settleShown = () => {
      // A newer action on this control owns the shown value; leave it alone.
      if (latestRun.current[key] === runId) setOptimistic((previous) => without(previous, shown));
    };
    setInFlight(key, true);
    setFailure(null);
    setOptimistic((previous) => ({ ...previous, ...shown }));
    action().then(
      () => {
        // Busy ends with the action; the status refresh is slow and runs behind it.
        setInFlight(key, false);
        void Promise.resolve(refresh()).catch(() => undefined).finally(settleShown);
      },
      (reason: unknown) => {
        setInFlight(key, false);
        settleShown();
        const message = reason instanceof Error ? reason.message : typeof reason === "string" ? reason : "";
        // Location-consent failures from the Wi-Fi toggle point at the privacy page.
        const consent = page === "wifi" && /location|permission|consent|denied/i.test(message);
        setVolume(status.volumePercent ?? 0);
        setBrightness(screenBrightness);
        setFailure({ message: message || `Couldn't change ${label}.`, page: consent ? "privacy_location" : page });
      },
    );
  };
  const commitVolume = () => {
    if (volume !== status.volumePercent) run("volume", "volume", () => api.setVolume(volume));
  };
  const commitBrightness = () => {
    if (brightness !== screenBrightness) run("brightness", "brightness", () => api.setBrightness(brightness, screen?.index));
  };
  const back = () => setView("main");

  const failureNote = failure ? (
            <div role="alert" className="flex items-center justify-between gap-3 rounded-[20px] bg-raised py-1.5 pr-1.5 pl-3.5">
              <span className="min-w-0 text-[12px] text-danger">{failure.message}</span>
              <SettingsLink label="Open Windows settings" page={failure.page} />
            </div>
  ) : null;

  const networksPane = (
    <Pane key="wifi" onEscape={back}>
      <DrillHeader title="Wi-Fi" onBack={back} />
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-2">
          {!status.wifi.supported ? (
            <p className="px-1 text-[13px] text-fg-2">{status.wifi.reason || "Wi-Fi can't be changed here."}</p>
          ) : null}
          {status.wifiError ? <CardError>{status.wifiError}</CardError> : null}
          {status.wifiNetworks.length === 0 ? (
            <p className="px-1 text-[13px] text-fg-3">
              {status.wifiEnabled === false ? "Turn Wi-Fi on to see networks." : "No networks found."}
            </p>
          ) : (
            <ul className={cn(GROUP, "flex flex-col gap-0.5")}>
              {status.wifiNetworks.map((network, index) => (
                <li
                  key={`${network.ssid}-${index}`}
                  className={ROW}
                >
                  <RowIcon color={network.connected ? "var(--ps-toggle)" : undefined}>
                    <Wifi size={17} aria-hidden="true" />
                  </RowIcon>
                  <span className="min-w-0 flex-1">
                    <span className={ROW_TITLE}>{network.ssid}</span>
                    <span className={ROW_DETAIL}>{network.security}</span>
                  </span>
                  {network.connected ? (
                    <span className="shrink-0 text-[12px] text-ok">Connected</span>
                  ) : (
                    // A saved network connects here; a new one needs its password, which Windows asks for.
                    <button
                      type="button"
                      disabled={busy.has("network")}
                      onClick={() => (network.hasProfile ? run("network", "the network", () => api.connectWifi(network.ssid), "wifi") : openSettings("wifi"))}
                      className={cn(PLAIN_BUTTON, "shrink-0")}
                    >
                      Connect
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {failureNote}
          <SettingsLink label="Open Wi-Fi settings" page="wifi" />
        </div>
      </ScrollArea>
    </Pane>
  );

  const devicesPane = (
    <Pane key="bluetooth" onEscape={back}>
      <DrillHeader title="Bluetooth" onBack={back} />
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-2">
          {!status.bluetooth.supported ? (
            <p className="px-1 text-[13px] text-fg-2">{status.bluetooth.reason || "Bluetooth can't be changed here."}</p>
          ) : null}
          {status.bluetoothError ? <CardError>{status.bluetoothError}</CardError> : null}
          {status.bluetoothDevices.length === 0 ? (
            <p className="px-1 text-[13px] text-fg-3">
              {status.bluetoothEnabled === false ? "Turn Bluetooth on to see devices." : "No devices found."}
            </p>
          ) : (
            <ul className={cn(GROUP, "flex flex-col gap-0.5")}>
              {status.bluetoothDevices.map((device, index) => (
                <li key={`${device.id}-${index}`} className={ROW}>
                  <RowIcon color={device.connected ? "var(--ps-toggle)" : undefined}>
                    <Bluetooth size={17} aria-hidden="true" />
                  </RowIcon>
                  <span className={cn(ROW_TITLE, "min-w-0 flex-1")}>{device.name}</span>
                  <span
                    className={cn(
                      "shrink-0 text-[12px]",
                      device.connected ? "text-ok" : device.paired ? "text-fg-2" : "text-fg-3",
                    )}
                  >
                    {device.connected ? "Connected" : device.paired ? "Paired" : "Not paired"}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <SettingsLink label="Open Bluetooth settings" page="bluetooth" />
        </div>
      </ScrollArea>
    </Pane>
  );

  const outputPane = (
    <Pane key="output" onEscape={back}>
      <DrillHeader title="Audio output" onBack={back} />
      <ScrollArea className="min-h-0 flex-1">
        <DeviceList
          label="Audio output"
          icon={Speaker}
          devices={outputs}
          defaultId={outputId}
          onSelect={(deviceId) => {
            setView("main");
            run("output", "audio output", () => api.setAudioOutput(deviceId), "display", { output: deviceId });
          }}
        />
      </ScrollArea>
    </Pane>
  );

  const screenPane = (
    <Pane key="screen" onEscape={back}>
      <DrillHeader title="Choose a screen" onBack={back} />
      <ScrollArea className="min-h-0 flex-1">
        <DeviceList
          label="Screen"
          icon={Monitor}
          devices={screens.map(({ name }) => ({ id: name, name, isDefault: false }))}
          defaultId={screen?.name ?? null}
          onSelect={(name) => {
            localStorage.setItem(SCREEN, name);
            setScreenName(name);
            setView("main");
          }}
        />
      </ScrollArea>
    </Pane>
  );

  const quick = (action: "screenshot" | "project" | "lock" | "sleep") => {
    // The island gets out of the way first.
    void runPaiAction({ do: "hide" });
    void api.quickAction(action).catch(() => undefined);
  };
  /** For what this PC lets only Windows change: shows whether it's on, and opens its page. */
  const link = (label: string, icon: LucideIcon, capability: ControlCapability, page: string, lit?: string) => (
    <Tile label={label} icon={icon} lit={lit} title={capability.reason || `Open ${label.toLowerCase()} settings`} onClick={() => openSettings(page)} />
  );

  const mainPane = (
    <Pane key="main">
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-2">
          <div className="flex h-[156px] gap-2">
            <div data-part="connections" className="flex min-w-0 flex-1 flex-col justify-between rounded-[22px] bg-raised p-2">
              <ConnectionRow
                label="Wi-Fi"
                drillLabel="Wi-Fi networks"
                on={wifiOn}
                icon={wifiOn ? Wifi : WifiOff}
                detail={
                  !status.wifi.supported
                    ? "Can't change"
                    : status.wifiEnabled == null
                      ? "Unavailable"
                      : !wifiOn
                        ? "Off"
                        : (connectedNetwork ?? "On")
                }
                title={status.wifi.supported ? "Turn Wi-Fi on or off" : status.wifi.reason || "Wi-Fi can't be changed here."}
                disabled={!status.wifi.supported || status.wifiEnabled == null || busy.has("wifi")}
                onToggle={() => run("wifi", "Wi-Fi", () => api.setWifi(!wifiOn), "wifi", { wifi: !wifiOn })}
                onDrill={() => setView("wifi")}
              />
              <ConnectionRow
                label="Bluetooth"
                drillLabel="Bluetooth devices"
                on={btOn}
                icon={btOn ? Bluetooth : BluetoothOff}
                detail={
                  !status.bluetooth.supported
                    ? "Can't change"
                    : status.bluetoothEnabled == null
                      ? "Unavailable"
                      : !btOn
                        ? "Off"
                        : connectedDevices > 0
                          ? `${connectedDevices} connected`
                          : "On"
                }
                title={
                  status.bluetooth.supported ? "Turn Bluetooth on or off" : status.bluetooth.reason || "Bluetooth can't be changed here."
                }
                disabled={!status.bluetooth.supported || status.bluetoothEnabled == null || busy.has("bluetooth")}
                onToggle={() => run("bluetooth", "Bluetooth", () => api.setBluetooth(!btOn), "bluetooth", { bluetooth: !btOn })}
                onDrill={() => setView("bluetooth")}
              />
              <div data-part="output" className="flex min-w-0 items-center">
                <span className={cn(ROUND, "bg-active text-fg-2")}>
                  <Speaker size={18} aria-hidden="true" />
                </span>
                <button type="button" disabled={outputs.length === 0} onClick={() => setView("output")} className={cn(ROW, "gap-2 px-2.5 py-1 hover:bg-hover disabled:opacity-50")}>
                  <span className="min-w-0 flex-1">
                    <span className={ROW_TITLE}>Sound</span>
                    <span className={ROW_DETAIL}>{current?.name ?? "No audio output"}</span>
                  </span>
                  <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-fg-3" />
                </button>
              </div>
            </div>

            <div data-part="sliders" className="flex gap-2">
              {status.brightnessCapability.supported ? (
                <div onPointerUp={commitBrightness} onKeyUp={commitBrightness}>
                  <TallSlider
                    label="Brightness"
                    value={brightness}
                    onChange={setBrightness}
                    disabled={status.brightnessPercent == null || busy.has("brightness")}
                  >
                    {screen && screens.length > 1 ? (
                      <button
                        type="button"
                        aria-label={`Screen: ${screen.name}`}
                        title="Choose the screen"
                        onClick={() => setView("screen")}
                        className="pointer-events-auto flex w-[60px] flex-col items-center gap-0.5 rounded-[14px] outline-none focus-visible:ring-2 focus-visible:ring-hi"
                      >
                        <Sun size={21} aria-hidden="true" />
                        <span className="w-full truncate text-center text-[11px] font-medium leading-4">{screen.name}</span>
                      </button>
                    ) : (
                      <span className="grid size-8 place-items-center">
                        <Sun size={21} aria-hidden="true" />
                      </span>
                    )}
                  </TallSlider>
                </div>
              ) : null}
              <div onPointerUp={commitVolume} onKeyUp={commitVolume}>
                {/* Muted reads as 0; unmuting returns to the kept volume. Dragging unmutes. */}
                <TallSlider
                  label="Volume"
                  value={muted ? 0 : volume}
                  onChange={(next) => {
                    setVolume(next);
                    if (muted && next > 0) run("mute", "mute", () => api.setMuted(false), "display", { muted: false });
                  }}
                  disabled={status.volumePercent == null || busy.has("volume")}
                >
                  <button
                    type="button"
                    aria-label={muted ? "Unmute" : "Mute"}
                    title={muted ? "Unmute" : "Mute"}
                    disabled={status.muted == null || busy.has("mute")}
                    onClick={() => run("mute", "mute", () => api.setMuted(!muted), "display", { muted: !muted })}
                    className="pointer-events-auto grid size-8 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-hi"
                  >
                    {muted ? <VolumeX size={21} aria-hidden="true" /> : <Volume2 size={21} aria-hidden="true" />}
                  </button>
                </TallSlider>
              </div>
            </div>
          </div>

          <div data-part="toggles" className="grid grid-cols-5 gap-2">
            <Tile
              label="Dark mode"
              icon={Contrast}
              on={dark}
              color="#5e5ce6"
              disabled={status.darkMode == null || busy.has("dark")}
              onClick={() => run("dark", "dark mode", () => api.setDarkMode(!dark), "display", { dark: !dark })}
            />
            <Tile
              label={status.micMuted == null ? "No mic" : micMuted ? "Mic muted" : "Mic on"}
              icon={micMuted || status.micMuted == null ? MicOff : Mic}
              title={status.micMuted == null ? "No microphone is connected" : micMuted ? "Turn the microphone on" : "Mute the microphone"}
              on={micMuted}
              color="#e0383e"
              disabled={status.micMuted == null || busy.has("mic")}
              onClick={() => run("mic", "the microphone", () => api.setMicMuted(!micMuted), "sound", { micMuted: !micMuted })}
            />
            <Tile
              label="Stay awake"
              icon={Coffee}
              title="Keeps the screen on until you turn this off"
              on={awake}
              color="#c77700"
              disabled={busy.has("awake")}
              onClick={() => run("awake", "that", () => api.setKeepAwake(!awake), "display", { awake: !awake })}
            />
            {status.nightLight.supported ? (
              <Tile
                label="Night light"
                icon={Moon}
                title="Warmer colours for the evening"
                on={night}
                color="#b25a00"
                disabled={busy.has("night")}
                onClick={() => run("night", "night light", () => api.setNightLight(!night), "night_light", { night: !night })}
              />
            ) : (
              link("Night light", Moon, status.nightLight, "night_light")
            )}
            {status.airplaneMode.supported ? (
              <Tile
                label="Airplane"
                icon={Plane}
                title="Turns off Wi-Fi and Bluetooth"
                on={airplane}
                color="#c77700"
                disabled={busy.has("airplane")}
                onClick={() => run("airplane", "airplane mode", () => api.setAirplane(!airplane), "airplane_mode", { airplane: !airplane })}
              />
            ) : (
              link("Airplane", Plane, status.airplaneMode, "airplane_mode")
            )}
          </div>

          <div data-part="actions" className="grid grid-cols-5 gap-2">
            <Tile label="Screenshot" icon={Crop} onClick={() => quick("screenshot")} />
            <Tile label="Project" icon={MonitorUp} title="Choose what a second screen shows" onClick={() => quick("project")} />
            {link("Energy saver", Leaf, status.energySaver, "energy_saver", status.energySaverOn ? "#2e8b57" : undefined)}
            <Tile label="Lock" icon={Lock} onClick={() => quick("lock")} />
            <Tile label="Sleep" icon={Power} onClick={() => quick("sleep")} />
          </div>

          {failureNote}
        </div>
      </ScrollArea>
    </Pane>
  );

  return (
    <div className={CARD}>
      {view === "main" ? (
        <CardHeader
          logo="quick-settings"
          title="Quick Settings"
          end={status.batteryPercent == null ? null : <Battery percent={status.batteryPercent} charging={status.charging === true} />}
        />
      ) : null}
      <AnimatePresence mode="wait" initial={false}>
        {view === "wifi" ? networksPane : view === "bluetooth" ? devicesPane : view === "output" ? outputPane : view === "screen" ? screenPane : mainPane}
      </AnimatePresence>
    </div>
  );
}

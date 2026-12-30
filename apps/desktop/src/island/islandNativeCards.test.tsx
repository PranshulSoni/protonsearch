import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../bridge/api";
import type { ControlsStatus } from "../bridge/types";
import { useIslandControls } from "./islandNativeCards";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("follows a mute made elsewhere, and a slow full status can't undo it", async () => {
  vi.useFakeTimers();
  const full = { ...(await api.getControlsStatus()), micMuted: false };
  const { brightnessPercent, ...quick } = full;
  let micMuted = false;
  const late: ((status: ControlsStatus) => void)[] = [];
  vi.spyOn(api, "getControlsStatus").mockResolvedValueOnce(full).mockImplementation(() => new Promise((resolve) => late.push(resolve)));
  const read = vi.spyOn(api, "getLiveControls").mockImplementation(async () => ({ ...quick, micMuted, panelBrightness: brightnessPercent }));

  let seen: ReturnType<typeof useIslandControls> | null = null;
  function Card({ live }: { live: "controls" | null }) {
    seen = useIslandControls(true, live);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Card live="controls" />));
  const before = seen!.status;
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(seen!.status).toBe(before);

  await act(async () => void Promise.resolve(seen!.refresh()).catch(() => undefined));
  micMuted = true;
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(seen!.status!.micMuted).toBe(true);
  // Asked for before the mute, answered after it.
  await act(async () => late[0]!(full));
  expect(seen!.status!.micMuted).toBe(true);

  // Off screen, nothing is read.
  await act(async () => root.render(<Card live={null} />));
  read.mockClear();
  await act(async () => vi.advanceTimersByTimeAsync(5000));
  expect(read).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});

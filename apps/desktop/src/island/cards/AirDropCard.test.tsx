import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../../bridge/api";
import { addFiles, clearTray, MOST_FILES, summary } from "../../lib/airdrop";
import { AirDropCard } from "./AirDropCard";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });

let root: Root;
let box: HTMLDivElement;
const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const button = (name: string) => [...box.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const press = async (name: string) => {
  await act(async () => button(name)!.click());
  await tick();
};

beforeEach(async () => {
  vi.useFakeTimers();
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
  await act(async () => root.render(<AirDropCard />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  clearTray();
  box.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("keeps what is dropped, once each and with one name each", async () => {
  await act(() => addFiles(["C:\\a\\one.png", "C:\\a\\two.png"]));
  await act(() => addFiles(["C:\\A\\ONE.png", "C:\\b\\two.png"]));
  expect(box.querySelectorAll('[role="listitem"]')).toHaveLength(2);
  expect(box.textContent).toContain("There is already a two.png here.");
  await act(() => addFiles(Array.from({ length: 20 }, (_, i) => `C:\\c\\${i}.png`)));
  expect(box.querySelectorAll('[role="listitem"]')).toHaveLength(MOST_FILES);
  await press("Remove one.png");
  expect(box.querySelectorAll('[role="listitem"]')).toHaveLength(MOST_FILES - 1);
  expect(summary([{ path: "", name: "", size: 3_900_000, picture: null }])).toBe("1 item · 3.7 MB");
});

it("finds iPhones, sends to the one picked and says how it went", async () => {
  const send = vi.spyOn(api, "airdropSend");
  await act(() => addFiles(["C:\\a\\one.png"]));
  await press("Send");
  await press("Send to Alex's iPhone");
  expect(send).toHaveBeenCalledWith({ id: "Alex's iPhone" }, ["C:\\a\\one.png"]);
  expect(box.textContent).toContain("Waiting for a yes");
  await press("Cancel sending to Alex's iPhone");
  expect(send).toHaveBeenCalledTimes(1);
  await tick(3600);
  expect(box.textContent).toMatch(/\d+%/);
  await tick(4000);
  expect(box.textContent).toContain("Sent");
  await press("Done");
  expect(box.textContent).toContain("Drag files onto the island");
});

it("says what is still to do, and stops searching when it closes", async () => {
  const look = vi.spyOn(api, "airdropDevices").mockResolvedValue({ state: "locked", devices: [] });
  const start = vi.spyOn(api, "airdropStart");
  await act(() => addFiles(["C:\\a\\one.png"]));
  await press("Send");
  expect(box.textContent).toContain("Allow Swoop once");
  await press("Open nekodrop");
  expect(start).toHaveBeenCalledWith(true);
  await press("Back to the files");
  const asked = look.mock.calls.length;
  await tick(9000);
  expect(look).toHaveBeenCalledTimes(asked);
});

import { describe, expect, it, vi } from "vitest";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { OpenSkyCard } from "./OpenSkyCard";
import { api } from "../../bridge/api";

describe("OpenSkyCard", () => {
  it("renders controls, switches to Guide mode, and submits a task", async () => {
    const startSpy = vi.spyOn(api, "openskyStart");
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<OpenSkyCard />);
    });

    expect(container.textContent).toContain("OpenSky");
    expect(container.textContent).toContain("Esc×2 kill switch");

    const modeBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Control"),
    )!;
    await act(async () => {
      modeBtn.click();
    });
    expect(modeBtn.textContent).toBe("Guide only");

    const input = container.querySelector<HTMLInputElement>('input[aria-label="OpenSky instruction"]')!;
    const form = container.querySelector("form")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "Show me dark mode");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(startSpy).toHaveBeenCalledWith("Show me dark mode", { mode: "guide", mouseSpeed: "normal" });

    await act(async () => {
      root.unmount();
    });
    container.remove();
    startSpy.mockRestore();
  });
});

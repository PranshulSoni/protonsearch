import { describe, expect, it } from "vitest";
import { isStopCommand } from "./ProtonCard";

describe("Donna stop command", () => {
  it("stops on a bare stop phrase, with or without her name", () => {
    for (const said of ["stop", "Stop.", "stop listening", "That's all", "never mind", "Donna, stop", "hey Donna stop", "okay thanks", "bye", "please stop", "stop now"]) {
      expect(isStopCommand(said, "Donna"), said).toBe(true);
    }
    expect(isStopCommand("Friday stop", "Friday")).toBe(true);
  });

  it("leaves real requests to the assistant", () => {
    for (const said of ["stop the music", "cancel my 3pm meeting", "close the browser", "what's the weather", "set a timer", "don't stop"]) {
      expect(isStopCommand(said, "Donna"), said).toBe(false);
    }
  });
});

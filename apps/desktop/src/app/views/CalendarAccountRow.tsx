// Settings > General > Accounts: Google Calendar connect / disconnect. Sign-in happens
// in the browser; the token never reaches this window.

import { useEffect, useState } from "react";
import { api } from "../../bridge/api";
import type { CalendarStatus } from "../../bridge/types";
import { PrefRow } from "./PrefRow";

export default function CalendarAccountRow({ onStatus }: { onStatus: (text: string, tone?: "ok" | "error") => void }) {
  const [status, setStatus] = useState<CalendarStatus | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.calendarStatus().then(setStatus, () => setStatus({ available: false, connected: false }));
  }, []);

  const run = async (action: () => Promise<CalendarStatus>, done: string) => {
    setBusy(true);
    try {
      setStatus(await action());
      onStatus(done, "ok");
    } catch (reason) {
      onStatus(String(reason), "error");
    } finally {
      setBusy(false);
    }
  };

  const description = !status
    ? "Checking…"
    : !status.available
      ? "Not set up in this build."
      : status.connected
        ? "Connected. Events show in the island's Calendar card."
        : "See and add events from the island.";

  return (
    <PrefRow title="Google Calendar" description={description}>
      {status?.available ? (
        status.connected ? (
          <button type="button" className="btn" disabled={busy} onClick={() => void run(api.calendarDisconnect, "Google Calendar disconnected.")}>
            Disconnect
          </button>
        ) : (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run(api.calendarConnect, "Google Calendar connected.")}>
            {busy ? "Waiting for sign-in…" : "Connect"}
          </button>
        )
      ) : null}
    </PrefRow>
  );
}

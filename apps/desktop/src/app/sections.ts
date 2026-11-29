// Desktop-app navigation taxonomy. Kept separate from the shell so views and
// the sidebar can share section ids without importing each other.

export type Section = "home" | "indexes" | "workflows" | "appearance" | "todo" | "preferences" | "activity";

export const SECTION_TITLES: Record<Section, string> = {
  home: "Home",
  indexes: "Search & Indexing",
  workflows: "AI",
  appearance: "Appearance",
  todo: "Reminders",
  preferences: "Settings",
  activity: "Activity",
};

export const SECTION_EYEBROWS: Record<Section, string> = {
  home: "Your workspace / Home",
  indexes: "Your workspace / Search & Indexing",
  workflows: "Your workspace / AI",
  appearance: "Your workspace / Appearance",
  todo: "Your workspace / Reminders",
  preferences: "Your workspace / Settings",
  activity: "Your workspace / Activity",
};

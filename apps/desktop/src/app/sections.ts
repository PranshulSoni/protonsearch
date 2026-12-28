// Desktop-app pages. Every feature is a plugin and has the page "plugin:<id>".

export type Section = "plugins" | "plugin-store" | "appearance" | "preferences";
export type Page = Section | `plugin:${string}`;

export const SECTION_TITLES: Record<Section, string> = {
  plugins: "Plugins",
  "plugin-store": "Plugin Store",
  appearance: "Appearance",
  preferences: "Settings",
};

/** The id in "plugin:<id>", or null for the other pages. */
export const pluginOf = (page: Page): string | null => (page.startsWith("plugin:") ? page.slice(7) : null);

/** The menu entry a page belongs to. */
export const sectionOf = (page: Page): Section => (pluginOf(page) === null ? (page as Section) : "plugins");

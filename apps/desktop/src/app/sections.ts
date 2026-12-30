// Desktop-app pages. Every feature is a plugin and has the page "plugin:<id>"; one the user made
// is published from "publish:<id>". "review:<id>" is one the Store's owner looks at, in Swoop Developer. "file" is a .swoop file the user opened.

export type Section = "plugins" | "plugin-store" | "appearance" | "preferences" | "account" | "developer";
export type Page = Section | "connect" | "file" | `plugin:${string}` | `publish:${string}` | `review:${string}`;

export const SECTION_TITLES: Record<Section, string> = {
  plugins: "Plugins",
  "plugin-store": "Plugin Store",
  appearance: "Appearance",
  preferences: "Settings",
  account: "Account",
  developer: "Developer",
};

/** The id in "plugin:<id>", or null for the other pages. */
export const pluginOf = (page: Page): string | null => (page.startsWith("plugin:") ? page.slice(7) : null);

/** The id in "publish:<id>". */
export const publishOf = (page: Page): string | null => (page.startsWith("publish:") ? page.slice(8) : null);

/** The id in "review:<id>". */
export const reviewOf = (page: Page): string | null => (page.startsWith("review:") ? page.slice(7) : null);

/** The menu entry a page belongs to. */
export const sectionOf = (page: Page): Section => (reviewOf(page) ? "developer" : page === "connect" || page === "file" || page.includes(":") ? "plugins" : (page as Section));

/** This is Swoop Developer, the same app with a Developer page (`npm run developer`). In the
 *  browser preview, ?developer=1 shows it. */
export const DEVELOPER: boolean = import.meta.env.VITE_DEVELOPER === "1" || (import.meta.env.DEV && new URLSearchParams(window.location.search).get("developer") === "1");

// Full desktop application shell (docs/design/SCREENS.md §3.1).
// A notch at the top holds the roving-tabindex nav, skip link, route h1 focus,
// document.title updates and four pages: plugins (each has its own page), store, look, settings.

import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Code, Palette, Puzzle, Settings as SettingsIcon, Store, type LucideIcon } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useApp } from "../App";
import { api } from "../bridge/api";
import { Wordmark } from "../components/Logo";
import { DEVELOPER } from "../developer";
import AccountView, { Avatar } from "./views/AccountView";
import AppearanceView from "./views/AppearanceView";
import PluginStoreView from "./views/PluginStoreView";
import ConnectView from "./views/ConnectView";
import PluginsView from "./views/PluginsView";
import PreferencesView from "./views/PreferencesView";
import PluginFile from "./views/PluginFile";
import PublishPlugin from "./views/PublishPlugin";
import { pluginOf, publishOf, reviewOf, SECTION_TITLES, sectionOf, type Page, type Section } from "./sections";
import { takeOnboardingCrossfade } from "./transition";
import { onPai, PAI_NAVIGATE_EVENT, takeWaitingPage } from "./paiActions";
import { IndexProgress, isIndexBusy } from "./ui";
import "./desktop.css";

interface NavItem {
  id: Section;
  label: string;
  icon: LucideIcon;
}

const NAV: NavItem[] = [
  { id: "plugins", label: "Plugins", icon: Puzzle },
  { id: "plugin-store", label: "Plugin Store", icon: Store },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "preferences", label: "Settings", icon: SettingsIcon },
  ...(DEVELOPER ? [{ id: "developer", label: "Developer", icon: Code } as const] : []),
];

// Not in the normal app at all.
// Spelled out: behind the imported DEVELOPER, the build puts these files in the normal app, unused.
const MAY = import.meta.env.DEV || import.meta.env.VITE_DEVELOPER === "1";
const DeveloperView = MAY ? lazy(() => import("./views/DeveloperView")) : null;
const ReviewPlugin = MAY ? lazy(() => import("./views/ReviewPlugin")) : null;

export default function DesktopApp() {
  const { settings, status } = useApp();
  const [page, setPage] = useState<Page>("plugins");
  const [opened, setOpened] = useState(0);
  const section = sectionOf(page);
  const publishing = publishOf(page);
  const reviewing = reviewOf(page);
  const [navFocus, setNavFocus] = useState(0);
  // 160 ms fade/raise when the main window is shown (app start, tray "Open
  // Swoop", launcher footer). Route changes never replay it.
  const [opening, setOpening] = useState(() => !takeOnboardingCrossfade());
  const navRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const mainRef = useRef<HTMLElement>(null);
  const reduceMotion = useReducedMotion();

  const userName = settings.userName?.trim() || null;
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    if (!DEVELOPER) return;
    const load = () => void api.account().then((account) => setWaiting(account.waiting.length), () => undefined);
    load();
    return onPai("account:changed", load);
  }, []);

  useEffect(() => {
    if (!opening) return;
    // animationend normally clears this; the timer is the reduced-motion /
    // no-animation-environment fallback so the class never sticks.
    const timer = window.setTimeout(() => setOpening(false), 240);
    return () => window.clearTimeout(timer);
  }, [opening]);

  useEffect(() => {
    let hidden = document.visibilityState === "hidden";
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        if (hidden) setOpening(true);
        hidden = false;
      } else {
        hidden = true;
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);

  useEffect(() => {
    document.title = SECTION_TITLES[section] + " — Swoop";
    const activeIndex = NAV.findIndex((item) => item.id === section);
    if (activeIndex >= 0) setNavFocus(activeIndex);
  }, [section]);

  const navigate = (next: Page) => {
    setPage(next);
    // Another file can be opened while the last one is still shown.
    if (next === "file") setOpened((count) => count + 1);
    mainRef.current?.scrollTo?.(0, 0);
  };

  // Swoop's agent can open any page of the app.
  useEffect(() => onPai<Page>(PAI_NAVIGATE_EVENT, navigate), []);
  // What was asked for while this window was still opening.
  useEffect(() => {
    const page = takeWaitingPage();
    if (page) navigate(page as Page);
    void api.pluginFileNew().then((waits) => waits && navigate("file"), () => undefined);
  }, []);

  const onNavKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    let next: number | null = null;
    if (event.key === "ArrowRight") next = (navFocus + 1) % NAV.length;
    else if (event.key === "ArrowLeft") next = (navFocus - 1 + NAV.length) % NAV.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = NAV.length - 1;
    if (next === null) return;
    event.preventDefault();
    setNavFocus(next);
    navRefs.current[next]?.focus();
  };

  const skipToMain = () => {
    mainRef.current?.focus();
  };

  return (
    <div
      className={"app-shell" + (opening ? " is-opening" : "")}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) setOpening(false);
      }}
    >
      <a
        className="skip-link"
        href="#main"
        onClick={(event) => {
          event.preventDefault();
          skipToMain();
        }}
      >
        Skip to main content
      </a>

      <header className="topbar">
        <div className="topbar-brand">
          <Wordmark size={24} />
          {DEVELOPER ? <span className="badge">Developer</span> : null}
        </div>
        <nav className="topnav" aria-label="Main">
          <ul className="nav-list">
            {NAV.map(({ id, label, icon: NavIcon }, index) => (
              <li key={id}>
                <button
                  ref={(element) => {
                    navRefs.current[index] = element;
                  }}
                  type="button"
                  className="navbtn"
                  aria-current={section === id ? "page" : undefined}
                  tabIndex={navFocus === index ? 0 : -1}
                  title={label}
                  onClick={() => navigate(id)}
                  onFocus={() => setNavFocus(index)}
                  onKeyDown={onNavKeyDown}
                >
                  {section === id ? (
                    <motion.span
                      className="nav-pill"
                      layoutId="nav-pill"
                      transition={reduceMotion ? { duration: 0 } : { type: "spring", stiffness: 480, damping: 38 }}
                    />
                  ) : null}
                  <span className="navglyph" aria-hidden="true">
                    <NavIcon size={17} strokeWidth={2} />
                  </span>
                  <span className="navtext">{label}</span>
                  {id === "developer" && waiting ? <span className="nav-count" aria-label={`${waiting} waiting for you`}>{waiting}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <button type="button" className="userfoot" aria-label="Account" aria-current={section === "account" ? "page" : undefined} onClick={() => navigate("account")}>
          <span className="user-name">{userName ?? "Account"}</span>
          <Avatar name={userName} />
        </button>
      </header>

      <main id="main" className="app-main" tabIndex={-1} ref={mainRef}>
        {/* Keyed on the route: each change replays a short fade and rise; reduced motion skips it. */}
        <motion.div
          key={page}
          className={"workspace" + (page === "plugins" || page === "plugin-store" ? " is-wide" : "")}
          initial={reduceMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2, ease: "easeOut" }}
        >
          {page === "connect" ? <ConnectView onBack={() => navigate("plugins")} onFile={() => navigate("file")} /> : null}
          {page === "file" ? <PluginFile key={opened} onNavigate={navigate} /> : null}
          {publishing ? <PublishPlugin id={publishing} onNavigate={navigate} /> : null}
          <Suspense fallback={null}>
            {reviewing && ReviewPlugin ? <ReviewPlugin id={reviewing} onNavigate={navigate} /> : null}
            {page === "developer" && DeveloperView ? <DeveloperView onNavigate={navigate} /> : null}
          </Suspense>
          {section === "account" ? <AccountView onNavigate={navigate} /> : null}
          {section === "plugins" && page !== "connect" && page !== "file" && !publishing ? <PluginsView open={pluginOf(page)} onNavigate={navigate} /> : null}
          {section === "appearance" ? <AppearanceView /> : null}
          {section === "plugin-store" ? <PluginStoreView onOpen={(id) => navigate(`plugin:${id}`)} onPublish={() => navigate("account")} /> : null}
          {section === "preferences" ? <PreferencesView onNavigate={navigate} /> : null}
        </motion.div>
      </main>

      {/* On every page, so a change that starts indexing shows at once. */}
      {status && isIndexBusy(status) ? (
        <div className="index-float">
          <IndexProgress status={status} compact />
        </div>
      ) : null}

      <div className="sr-only" role="status" aria-live="polite">
        {SECTION_TITLES[section]}
      </div>
    </div>
  );
}
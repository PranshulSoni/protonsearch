// Full desktop application shell (docs/design/SCREENS.md §3.1).
// Native-feeling sidebar with roving-tabindex nav, skip link, route h1 focus,
// document.title updates and the five workspace routes.

import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { useApp } from "../App";
import { Wordmark } from "../components/Logo";
import HomeView from "./views/HomeView";
import IndexesView from "./views/IndexesView";
import WorkflowsView from "./views/WorkflowsView";
import AppearanceView from "./views/AppearanceView";
import PluginStoreView from "./views/PluginStoreView";
import PluginsView from "./views/PluginsView";
import TodoView from "./views/TodoView";
import PreferencesView from "./views/PreferencesView";
import { SECTION_TITLES, type Section } from "./sections";
import { takeOnboardingCrossfade } from "./transition";
import { onPai, PAI_NAVIGATE_EVENT } from "./paiActions";
import { Icon, IndexProgress, isIndexBusy, type IconName } from "./ui";
import "./desktop.css";

interface NavItem {
  id: Section;
  label: string;
  icon: IconName;
}

const NAV: NavItem[] = [
  { id: "home", label: "Home", icon: "home" },
  { id: "indexes", label: "Search & Indexing", icon: "search" },
  { id: "workflows", label: "AI", icon: "workflows" },
  { id: "appearance", label: "Appearance", icon: "palette" },
  { id: "plugins", label: "Plugins", icon: "grid" },
  { id: "plugin-store", label: "Plugin Store", icon: "download" },
  { id: "todo", label: "Reminders", icon: "todo" },
  { id: "preferences", label: "Settings", icon: "settings" },
];

export default function DesktopApp() {
  const { settings, status } = useApp();
  const [section, setSection] = useState<Section>("home");
  const [navFocus, setNavFocus] = useState(0);
  // 160 ms fade/raise when the main window is shown (app start, tray "Open
  // ProtonSearch", launcher footer). Route changes never replay it.
  const [opening, setOpening] = useState(() => !takeOnboardingCrossfade());
  const navRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const mainRef = useRef<HTMLElement>(null);
  const reduceMotion = useReducedMotion();

  const userName = settings.userName?.trim() || null;
  const initial = userName ? userName.charAt(0).toUpperCase() : null;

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
    document.title = SECTION_TITLES[section] + " — ProtonSearch";
    const activeIndex = NAV.findIndex((item) => item.id === section);
    if (activeIndex >= 0) setNavFocus(activeIndex);
  }, [section]);

  const navigate = (next: Section) => {
    setSection(next);
  };

  // P.AI can open any page of the app.
  useEffect(() => onPai<Section>(PAI_NAVIGATE_EVENT, (page) => navigate(page)), []);

  const onNavKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    let next: number | null = null;
    if (event.key === "ArrowDown") next = (navFocus + 1) % NAV.length;
    else if (event.key === "ArrowUp") next = (navFocus - 1 + NAV.length) % NAV.length;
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

      <aside className="sidebar">
        <div className="sidebar-brand">
          <Wordmark />
        </div>
        <nav aria-label="Main">
          <p className="sidebar-label" id="nav-label">
            Workspace
          </p>
          <ul className="nav-list" aria-labelledby="nav-label">
            {NAV.map((item, index) => (
              <li key={item.id}>
                <button
                  ref={(element) => {
                    navRefs.current[index] = element;
                  }}
                  type="button"
                  className="navbtn"
                  aria-current={section === item.id ? "page" : undefined}
                  tabIndex={navFocus === index ? 0 : -1}
                  title={item.label}
                  onClick={() => navigate(item.id)}
                  onFocus={() => setNavFocus(index)}
                  onKeyDown={onNavKeyDown}
                >
                  <span className="navglyph" aria-hidden="true">
                    <Icon name={item.icon} size={16} />
                  </span>
                  <span className="navtext">{item.label}</span>
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <div className="sidebar-foot">
          {/* Visible on every page, so a change that starts indexing shows at once. */}
          {status && isIndexBusy(status) ? <IndexProgress status={status} compact /> : null}
          <div className="userfoot">
            <span className="avatar" aria-hidden="true">
              {initial ?? <Icon name="person" size={16} />}
            </span>
            <span className="user-name">{userName ?? "This PC"}</span>
          </div>
        </div>
      </aside>

      <main id="main" className="app-main" tabIndex={-1} ref={mainRef}>
        {/* Keyed on the route: each change replays a short fade and rise; reduced motion skips it. */}
        <motion.div
          key={section}
          className="workspace"
          initial={reduceMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2, ease: "easeOut" }}
        >
          {section === "home" ? <HomeView /> : null}
          {section === "indexes" ? <IndexesView /> : null}
          {section === "workflows" ? <WorkflowsView /> : null}
          {section === "appearance" ? <AppearanceView /> : null}
          {section === "plugins" ? <PluginsView /> : null}
          {section === "plugin-store" ? <PluginStoreView onManage={() => navigate("plugins")} /> : null}
          {section === "todo" ? <TodoView /> : null}
          {section === "preferences" ? <PreferencesView onNavigate={navigate} /> : null}
        </motion.div>
      </main>

      <div className="sr-only" role="status" aria-live="polite">
        {SECTION_TITLES[section]}
      </div>
    </div>
  );
}
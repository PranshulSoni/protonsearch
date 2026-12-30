// Swoop's calendar, times and colours in place of Edge's, for every date, time and colour field in the
// app and in plugin cards (Rust puts this file in front of each card, so it imports nothing).
// Typing into a date or time works as always; this is what a click adds.
(() => {
  const SWATCHES = ["#ff5f57", "#ff9500", "#ffcc00", "#34c759", "#30b0a0", "#4ea1ff", "#a78bfa", "#ff5fa2", "#8b1e1e", "#8a5300", "#5c4a00", "#17733a", "#0f5c55", "#0a5fd0", "#5b3fb5", "#ffffff"];
  const OPENS = ["date", "time", "datetime-local", "color"];
  const IN_CARD = parent !== window;
  let box;
  let field;

  const make = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  // Out of the Tab order: the field itself takes the keyboard.
  const button = (label, onclick, props = {}) => make("button", { type: "button", tabIndex: -1, onclick, ...props }, label);
  const two = (number) => String(number).padStart(2, "0");
  const iso = (day) => `${String(day.getFullYear()).padStart(4, "0")}-${two(day.getMonth() + 1)}-${two(day.getDate())}`;

  const put = (value) => {
    // React only notices a value set through the browser's own setter.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
  };

  const close = () => {
    box?.remove();
    if (IN_CARD) document.body.style.minHeight = "";
    box = field = undefined;
  };

  const calendar = (month) => {
    const both = field.type === "datetime-local";
    const [day = "", time = ""] = field.value.split("T");
    const [min, max] = [field.min.slice(0, 10), field.max.slice(0, 10)];
    const today = iso(new Date());
    const pick = (value) => {
      put(both && value ? `${value}T${time || "09:00"}` : value);
      if (both && value) draw(month);
      else close();
    };
    const step = (by) => draw(new Date(month.getFullYear(), month.getMonth() + by, 1));
    const locale = new Intl.Locale(navigator.language);
    const first = (locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 1;
    const start = new Date(month.getFullYear(), month.getMonth(), 1);
    start.setDate(1 - ((start.getDay() - first + 7) % 7));
    const days = make("div", { className: "days" });
    for (let at = 0; at < 7; at++) {
      const name = new Date(start.getFullYear(), start.getMonth(), start.getDate() + at);
      days.append(make("span", {}, name.toLocaleDateString(undefined, { weekday: "short" }).slice(0, 2)));
    }
    for (const one = new Date(start); one <= new Date(month.getFullYear(), month.getMonth() + 1, 0); one.setDate(one.getDate() + 1)) {
      if (one.getMonth() !== month.getMonth()) {
        days.append(make("span"));
        continue;
      }
      const value = iso(one);
      const cell = button(String(one.getDate()), () => pick(value), { disabled: Boolean((min && value < min) || (max && value > max)) });
      cell.ariaPressed = String(value === day);
      if (value === today) cell.ariaCurrent = "date";
      days.append(cell);
    }
    return make(
      "div",
      {},
      make(
        "div",
        { className: "bar" },
        make("strong", {}, month.toLocaleDateString(undefined, { month: "long", year: "numeric" })),
        button("‹", () => step(-1), { ariaLabel: "Earlier month" }),
        button("›", () => step(1), { ariaLabel: "Later month" }),
      ),
      days,
      make(
        "div",
        { className: "bar" },
        button("Clear", () => pick(""), { disabled: field.required || !field.value }),
        button("Today", () => pick(today), { disabled: Boolean((min && today < min) || (max && today > max)) }),
      ),
    );
  };

  const times = () => {
    const both = field.type === "datetime-local";
    const [day, now = ""] = both ? field.value.split("T") : ["", field.value];
    const list = make("div", { className: "times" });
    for (let at = 0; at < 48; at++) {
      const value = `${two(at >> 1)}:${at % 2 ? "30" : "00"}`;
      const label = new Date(2000, 0, 1, at >> 1, (at % 2) * 30).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
      const one = button(label, () => {
        put(both ? `${day || iso(new Date())}T${value}` : value);
        close();
      });
      one.ariaPressed = String(value === now.slice(0, 5));
      list.append(one);
    }
    // Once it is on the page: near the time that is set, or the morning.
    queueMicrotask(() => (list.scrollTop = 32 * Math.max(0, (now ? parseInt(now, 10) : 9) * 2 - 2)));
    return list;
  };

  const hsl = (hex) => {
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
    const [top, low] = [Math.max(r, g, b), Math.min(r, g, b)];
    const [light, range] = [(top + low) / 2, top - low];
    if (!range) return [0, 0, light * 100];
    const hue = top === r ? ((g - b) / range + 6) % 6 : top === g ? (b - r) / range + 2 : (r - g) / range + 4;
    return [hue * 60, (range / (1 - Math.abs(2 * light - 1))) * 100, light * 100];
  };
  const hex = ([hue, full, light]) => {
    const part = (n) => {
      const k = (n + hue / 30) % 12;
      const value = light / 100 - (full / 100) * Math.min(light / 100, 1 - light / 100) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
      return two(Math.round(value * 255).toString(16));
    };
    return `#${part(0)}${part(8)}${part(4)}`;
  };

  const colours = () => {
    let now = hsl(field.value);
    const code = make("input", { type: "text", ariaLabel: "Colour code", maxLength: 7, spellcheck: false });
    const sliders = [["Colour", 360], ["Strength", 100], ["Brightness", 100]].map(([ariaLabel, max], at) =>
      make("input", { type: "range", min: "0", max: String(max), ariaLabel, oninput: (event) => {
        now[at] = Number(event.target.value);
        put(hex(now));
        show();
      } }),
    );
    const show = (typing) => {
      const [hue, full, light] = now;
      const tracks = ["red, yellow, lime, cyan, blue, magenta, red", `hsl(${hue} 0% ${light}%), hsl(${hue} 100% ${light}%)`, `#000, hsl(${hue} ${full}% 50%), #fff`];
      sliders.forEach((slider, at) => {
        slider.value = String(now[at]);
        slider.style.setProperty("--track", `linear-gradient(to right, ${tracks[at]})`);
        slider.style.setProperty("--now", at ? hex(now) : `hsl(${hue} 100% 50%)`);
      });
      if (!typing) code.value = hex(now);
    };
    const set = (value, typing) => {
      now = hsl(value);
      put(value);
      show(typing);
    };
    code.oninput = () => /^#[0-9a-f]{6}$/i.test(code.value) && set(code.value.toLowerCase(), true);
    const swatches = SWATCHES.map((colour) => {
      const one = button("", () => set(colour), { ariaLabel: colour, tabIndex: 0 });
      one.style.setProperty("--swatch", colour);
      return one;
    });
    show();
    return make("div", { className: "colours" }, make("div", { className: "swatch-grid" }, ...swatches), ...sliders, code);
  };

  const place = () => {
    // It can't leave the card, so the card grows; "resize" then places it again.
    if (IN_CARD) document.body.style.minHeight = `${scrollY + field.getBoundingClientRect().bottom + box.scrollHeight + 18}px`;
    const [at, size] = [field.getBoundingClientRect(), box.getBoundingClientRect()];
    const below = at.bottom + 6 + size.height <= innerHeight - 8;
    box.style.left = `${Math.max(8, Math.min(at.left, innerWidth - size.width - 8))}px`;
    box.style.top = `${Math.max(8, below ? at.bottom + 6 : at.top - size.height - 6)}px`;
  };

  const draw = (month) => {
    const parts = field.type === "color" ? [colours()] : field.type === "time" ? [times()] : field.type === "date" ? [calendar(month)] : [calendar(month), times()];
    box.replaceChildren(...parts);
    place();
  };

  const open = (input) => {
    close();
    field = input;
    const look = getComputedStyle(field);
    box = make("div", { className: "swoop-pick", popover: "manual", role: "dialog", ariaLabel: "Choose" });
    box.style.colorScheme = look.colorScheme;
    // The colours belong to the part of the page the field is in, and this isn't inside it.
    for (const name of ["--ps-hi", "--ps-accent", "--accent"]) box.style.setProperty(name, look.getPropertyValue(name) || "initial");
    // The field keeps the keyboard, and whatever is behind doesn't take the click for one outside itself.
    box.addEventListener("pointerdown", (event) => event.stopPropagation());
    box.addEventListener("mousedown", (event) => event.target.closest("input") || event.preventDefault());
    document.body.append(box);
    box.showPopover();
    const set = field.value.match(/^(\d{4,})-(\d\d)/);
    draw(set ? new Date(Number(set[1]), Number(set[2]) - 1, 1) : new Date());
    if (field.type === "color") box.querySelector("button").focus({ preventScroll: true });
  };

  const fieldOf = (event) => {
    const input = event.composedPath()[0];
    return input instanceof HTMLInputElement && !box?.contains(input) && OPENS.includes(input.type) ? input : undefined;
  };

  addEventListener("click", (event) => {
    const input = fieldOf(event);
    if (!input) return;
    event.preventDefault();
    if (!input.disabled && !input.readOnly && field !== input) open(input);
  }, true);
  addEventListener("pointerdown", (event) => {
    const path = event.composedPath();
    if (box && !path.includes(box) && !path.includes(field)) close();
  }, true);
  addEventListener("keydown", (event) => {
    if (box && event.key === "Escape") {
      // Only the picker closes, not what is behind it.
      event.preventDefault();
      event.stopImmediatePropagation();
      const back = field;
      close();
      back.focus();
      return;
    }
    // Edge closes the dropdown; what is behind it stays.
    if (event.key === "Escape" && document.querySelector("select:open")) return event.stopImmediatePropagation();
    const input = fieldOf(event);
    // The keys that open Edge's.
    if (input && input.type !== "color" && (event.key === "F4" || event.key === " " || (event.altKey && event.key === "ArrowDown"))) {
      event.preventDefault();
      if (!input.disabled && !input.readOnly) open(input);
    }
  }, true);
  addEventListener("focusin", (event) => box && event.target !== field && !box.contains(event.target) && close());
  addEventListener("blur", close);
  addEventListener("resize", () => box && place());
})();

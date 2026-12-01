// Color Converter: "#ff8800", "#f80", "rgb(255,136,0)" or "hsl(32,100%,50%)" in, the other formats out.
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

function parse(text) {
  const q = text.trim().toLowerCase();
  let m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(q);
  if (m && (q.startsWith("#") || /[a-f]/.test(m[1]))) {
    const h = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1];
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  }
  m = /^rgb\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*\)$/.exec(q);
  if (m) return m.slice(1, 4).map((v) => clamp(Number(v), 0, 255));
  m = /^hsl\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})%?\s*[, ]\s*(\d{1,3})%?\s*\)$/.exec(q);
  if (m) {
    const h = Number(m[1]) % 360, s = clamp(Number(m[2]), 0, 100) / 100, l = clamp(Number(m[3]), 0, 100) / 100;
    const k = (n) => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return [f(0), f(8), f(4)].map((v) => Math.round(v * 255));
  }
  return null;
}

function toHsl([r, g, b]) {
  const [rr, gg, bb] = [r / 255, g / 255, b / 255];
  const max = Math.max(rr, gg, bb), min = Math.min(rr, gg, bb), l = (max + min) / 2;
  if (max === min) return [0, 0, Math.round(l * 100)];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === rr ? (gg - bb) / d + (gg < bb ? 6 : 0) : max === gg ? (bb - rr) / d + 2 : (rr - gg) / d + 4;
  return [Math.round(h * 60), Math.round(s * 100), Math.round(l * 100)];
}

protonsearch.onSearch((query) => {
  const rgb = parse(query);
  if (!rgb) return [];
  const hex = "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("");
  const [h, s, l] = toHsl(rgb);
  return [
    { title: hex, subtitle: "Hex · Enter copies", copy: hex, score: 90 },
    { title: `rgb(${rgb.join(", ")})`, subtitle: "RGB · Enter copies", copy: `rgb(${rgb.join(", ")})`, score: 89 },
    { title: `hsl(${h}, ${s}%, ${l}%)`, subtitle: "HSL · Enter copies", copy: `hsl(${h}, ${s}%, ${l}%)`, score: 88 },
  ];
});

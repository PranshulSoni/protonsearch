// "10 km to mi" / "72 f in c": converts and copies the answer.
const UNITS = {
  // length, metres
  mm: ["length", 0.001], cm: ["length", 0.01], m: ["length", 1], km: ["length", 1000],
  in: ["length", 0.0254], ft: ["length", 0.3048], yd: ["length", 0.9144], mi: ["length", 1609.344],
  // weight, grams
  mg: ["weight", 0.001], g: ["weight", 1], kg: ["weight", 1000], oz: ["weight", 28.349523125], lb: ["weight", 453.59237],
  // volume, litres
  ml: ["volume", 0.001], l: ["volume", 1], gal: ["volume", 3.785411784], cup: ["volume", 0.2365882365],
  // data, bytes
  b: ["data", 1], kb: ["data", 1e3], mb: ["data", 1e6], gb: ["data", 1e9], tb: ["data", 1e12],
  kib: ["data", 1024], mib: ["data", 1048576], gib: ["data", 1073741824],
  // temperature, handled apart
  c: ["temp"], f: ["temp"], k: ["temp"],
};
const ALIASES = { meter: "m", meters: "m", metre: "m", kilometers: "km", miles: "mi", mile: "mi", feet: "ft", foot: "ft",
  inch: "in", inches: "in", pounds: "lb", pound: "lb", lbs: "lb", kilograms: "kg", grams: "g", litres: "l", liters: "l",
  celsius: "c", fahrenheit: "f", kelvin: "k", "°c": "c", "°f": "f" };

const unit = (word) => {
  const key = word.toLowerCase();
  return UNITS[key] ? key : ALIASES[key] && UNITS[ALIASES[key]] ? ALIASES[key] : null;
};

function convert(value, from, to) {
  const [kindA, factorA] = UNITS[from];
  const [kindB, factorB] = UNITS[to];
  if (kindA !== kindB) return null;
  if (kindA !== "temp") return (value * factorA) / factorB;
  const celsius = from === "c" ? value : from === "f" ? ((value - 32) * 5) / 9 : value - 273.15;
  return to === "c" ? celsius : to === "f" ? (celsius * 9) / 5 + 32 : celsius + 273.15;
}

protonsearch.onSearch((query) => {
  const match = /^\s*(-?\d+(?:\.\d+)?)\s*([a-z°]+)\s+(?:to|in|into|=)\s+([a-z°]+)\s*$/i.exec(query);
  if (!match) return [];
  const from = unit(match[2]);
  const to = unit(match[3]);
  if (!from || !to) return [];
  const result = convert(Number(match[1]), from, to);
  if (result === null || !Number.isFinite(result)) return [];
  const decimals = Math.max(0, Math.min(10, Number(protonsearch.config.decimals ?? 4)));
  const text = String(Number(result.toFixed(decimals)));
  return [{ title: `${text} ${to}`, subtitle: `${match[1]} ${from} = ${text} ${to} · Enter copies`, copy: text, score: 100 }];
});

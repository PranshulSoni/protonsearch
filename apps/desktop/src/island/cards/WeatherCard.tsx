import { useEffect, useState, type FormEvent } from "react";
import { Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { CARD, CardEmpty, CardHeader, FIELD, GROUP, INPUT, GLASS_BUTTON, ROW, ROW_DETAIL, ROW_TITLE } from "./CardChrome";

/** Live weather from Open-Meteo (free, no key). The city is picked in the card and kept in localStorage. */

export interface City {
  name: string;
  region: string;
  latitude: number;
  longitude: number;
}

interface Forecast {
  temp: number;
  feels: number;
  humidity: number;
  wind: number;
  code: number;
  day: boolean;
  high: number;
  low: number;
  hours: { time: string; temp: number; code: number; day: boolean }[];
}

const CITY_KEY = "ps.weather.city";
const REFRESH_MS = 15 * 60 * 1000;
/** Last forecast, kept across card switches so the card opens at its final size. */
let cached: { key: string; forecast: Forecast } | null = null;
const cityKey = (city: City) => `${city.latitude},${city.longitude}`;

export function loadCity(): City | null {
  try {
    return JSON.parse(localStorage.getItem(CITY_KEY) ?? "null") as City | null;
  } catch {
    return null;
  }
}

export const saveCity = (city: City) => localStorage.setItem(CITY_KEY, JSON.stringify(city));

type Sky = "clear" | "partly" | "cloudy" | "fog" | "rain" | "snow" | "storm";

/** WMO weather code -> label and sky. */
export function describeCode(code: number): { label: string; sky: Sky } {
  if (code === 0) return { label: "Clear", sky: "clear" };
  if (code <= 2) return { label: "Partly cloudy", sky: "partly" };
  if (code === 3) return { label: "Overcast", sky: "cloudy" };
  if (code <= 48) return { label: "Fog", sky: "fog" };
  if (code <= 57) return { label: "Drizzle", sky: "rain" };
  if (code <= 67 || (code >= 80 && code <= 82)) return { label: "Rain", sky: "rain" };
  if (code <= 77 || code === 85 || code === 86) return { label: "Snow", sky: "snow" };
  return { label: "Thunderstorm", sky: "storm" };
}

/** The panel is the sky itself. White text keeps its contrast on every one of these. */
const SKY: Record<Sky, [day: string, night: string]> = {
  clear: ["#1558b0, #2f7dcf", "#0a1233, #2a3a78"],
  partly: ["#1c5aa6, #4379b4", "#0f1838, #35426f"],
  cloudy: ["#46566a, #64758a", "#1b2331, #3b475a"],
  fog: ["#4f5a66, #6b7682", "#20262e, #434c57"],
  rain: ["#2f4259, #4c647e", "#141c29, #33445a"],
  snow: ["#4a6480, #64809c", "#1c2838, #40536b"],
  storm: ["#2b2f4a, #4b5073", "#12132a, #34375c"],
};

const CLOUD = "M7 18.5a4.3 4.3 0 0 1-.4-8.58 5.9 5.9 0 0 1 11.38 1.5A3.6 3.6 0 0 1 17.6 18.5Z";

function SkyIcon({ sky, day, size }: { sky: Sky; day: boolean; size: number }) {
  const wet = sky === "rain" || sky === "snow" || sky === "storm";
  const orb = sky === "clear" ? { cx: 12, cy: 12, r: 5.2 } : { cx: 16, cy: 8.2, r: 4.6 };
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" className="shrink-0">
      {sky === "clear" || sky === "partly" ? (
        day ? (
          <g fill="#ffd426" stroke="#ffd426" strokeWidth="1.8" strokeLinecap="round">
            <circle {...orb} stroke="none" />
            {sky === "clear" ? <path d="M12 2.4v1.4M12 20.2v1.4M2.4 12h1.4M20.2 12h1.4M5.2 5.2l1 1M17.8 17.8l1 1M5.2 18.8l1-1M17.8 6.2l1-1" /> : null}
          </g>
        ) : (
          <path
            d="M19.5 14.6A8 8 0 1 1 9.4 4.5a6.4 6.4 0 0 0 10.1 10.1Z"
            fill="#f4efd8"
            transform={sky === "partly" ? "translate(9 0) scale(0.6)" : undefined}
          />
        )
      ) : null}
      {sky === "clear" ? null : <path d={CLOUD} fill="#fff" transform={wet || sky === "fog" ? "translate(0 -3.5)" : undefined} />}
      {sky === "rain" ? <path d="m8.4 17.6-1 3M12.4 17.6l-1 3M16.4 17.6l-1 3" stroke="#7fd0ff" strokeWidth="1.8" strokeLinecap="round" /> : null}
      {sky === "snow" ? <path d="M8 18.2v.01M12 20.4v.01M16 18.2v.01" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" /> : null}
      {sky === "storm" ? <path d="m12.8 13.5-3.2 4.6h2.6l-.9 3.9 3.7-5h-2.7l1.3-3.5Z" fill="#ffd426" /> : null}
      {sky === "fog" ? <path d="M6 18h12M8 21h8" stroke="#fff" strokeOpacity=".7" strokeWidth="1.8" strokeLinecap="round" /> : null}
    </svg>
  );
}

export async function searchCities(query: string): Promise<City[]> {
  const url = `https://geocoding-api.open-meteo.com/v1/search?count=5&name=${encodeURIComponent(query)}`;
  const data = await (await fetch(url)).json();
  return (data.results ?? []).map((r: Record<string, unknown>) => ({
    name: String(r.name),
    region: [r.admin1, r.country].filter(Boolean).join(", "),
    latitude: Number(r.latitude),
    longitude: Number(r.longitude),
  }));
}

async function fetchForecast(city: City): Promise<Forecast> {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${city.latitude}&longitude=${city.longitude}` +
    "&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day" +
    "&hourly=temperature_2m,weather_code,is_day&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=2";
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Weather service answered ${response.status}`);
  const d = await response.json();
  const now = String(d.current.time).slice(0, 13);
  const start = Math.max(0, (d.hourly.time as string[]).findIndex((t) => t.slice(0, 13) === now));
  return {
    temp: d.current.temperature_2m,
    feels: d.current.apparent_temperature,
    humidity: d.current.relative_humidity_2m,
    wind: d.current.wind_speed_10m,
    code: d.current.weather_code,
    day: d.current.is_day === 1,
    high: d.daily.temperature_2m_max[0],
    low: d.daily.temperature_2m_min[0],
    hours: (d.hourly.time as string[]).slice(start + 1, start + 7).map((time, i) => ({
      time: time.slice(11, 16),
      temp: d.hourly.temperature_2m[start + 1 + i],
      code: d.hourly.weather_code[start + 1 + i],
      day: d.hourly.is_day?.[start + 1 + i] !== 0,
    })),
  };
}

const deg = (value: number) => `${Math.round(value)}°`;

export function WeatherCard() {
  const [city, setCity] = useState<City | null>(loadCity);
  const [picking, setPicking] = useState(city === null);
  const [forecast, setForecast] = useState<Forecast | null>(() =>
    city && cached?.key === cityKey(city) ? cached.forecast : null,
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!city) return;
    let live = true;
    const load = () =>
      fetchForecast(city)
        .then((next) => {
          cached = { key: cityKey(city), forecast: next };
          if (live) {
            setForecast(next);
            setError(null);
          }
        })
        .catch((err: unknown) => live && setError(err instanceof Error ? err.message : "Couldn't load the weather."));
    void load();
    const id = window.setInterval(load, REFRESH_MS);
    return () => {
      live = false;
      window.clearInterval(id);
    };
  }, [city]);

  // The city was changed on the plugin's page, in the app window.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== CITY_KEY) return;
      setForecast(null);
      setCity(loadCity());
      setPicking(false);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const pick = (next: City) => {
    saveCity(next);
    setForecast(null);
    setCity(next);
    setPicking(false);
  };

  if (picking || !city) {
    return <CityPicker onPick={pick} onCancel={city ? () => setPicking(false) : undefined} />;
  }

  const now = forecast ? describeCode(forecast.code) : null;
  return (
    <div className={CARD}>
      <CardHeader
        logo="weather"
        ownTitle
        title={city.name}
        subtitle={city.region || undefined}
        end={
          <button type="button" onClick={() => setPicking(true)} title="Change city" className={GLASS_BUTTON}>
            Change
          </button>
        }
      />
      {/* One fixed-height body for loading, error and data, so the island never resizes mid-switch. */}
      <div className="flex h-[236px] shrink-0 flex-col gap-2">
        {error && !forecast ? (
          <CardEmpty title="Weather is unavailable." hint={error} />
        ) : !forecast || !now ? (
          <div aria-hidden="true" className="h-full rounded-[20px] bg-raised" />
        ) : (
          <>
            <div
              data-accent="fill"
              className="flex flex-1 flex-col justify-between rounded-[20px] px-4 pt-3 pb-3 text-white"
              style={{ background: `linear-gradient(170deg, ${SKY[now.sky][forecast.day ? 0 : 1]})` }}
            >
              <div className="flex items-center justify-between gap-4">
                <span className="text-[60px] font-light leading-[56px] tracking-[-0.05em] tabular-nums">{deg(forecast.temp)}</span>
                <div className="flex items-center gap-3">
                  <div className="text-right">
                    <p className="text-[15px] font-semibold leading-5">{now.label}</p>
                    <p className="text-[13px] tabular-nums leading-[18px]">
                      H:{deg(forecast.high)} L:{deg(forecast.low)}
                    </p>
                  </div>
                  <SkyIcon sky={now.sky} day={forecast.day} size={48} />
                </div>
              </div>
              <div data-part="hours" className="grid grid-cols-6 border-t border-white/20 pt-2.5">
                {forecast.hours.map((hour) => {
                  const { sky, label } = describeCode(hour.code);
                  return (
                    <div key={hour.time} className="flex flex-col items-center gap-1" title={label}>
                      <span className="text-[12px] font-medium tabular-nums">{hour.time}</span>
                      <SkyIcon sky={sky} day={hour.day} size={24} />
                      <span className="text-[14px] font-semibold tabular-nums">{deg(hour.temp)}</span>
                    </div>
                  );
                })}
              </div>
            </div>
            <dl data-part="details" className="grid shrink-0 grid-cols-3 gap-2">
              {[
                ["Feels like", deg(forecast.feels)],
                ["Humidity", `${forecast.humidity}%`],
                ["Wind", `${Math.round(forecast.wind)} km/h`],
              ].map(([name, value]) => (
                <div key={name} className="rounded-[16px] bg-raised px-3 py-1.5">
                  <dt className="text-[12px] leading-4 text-fg-3">{name}</dt>
                  <dd className="text-[15px] font-semibold leading-5 tabular-nums text-fg">{value}</dd>
                </div>
              ))}
            </dl>
          </>
        )}
      </div>
    </div>
  );
}

function CityPicker({ onPick, onCancel }: { onPick: (city: City) => void; onCancel?: () => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<City[] | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!query.trim()) return;
    setBusy(true);
    try {
      setResults(await searchCities(query.trim()));
    } catch {
      setResults([]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={CARD}>
      <CardHeader
        logo="weather"
        title="Weather"
        subtitle="Choose your city"
        end={
          onCancel ? (
            <button type="button" onClick={onCancel} className={GLASS_BUTTON}>
              Cancel
            </button>
          ) : null
        }
      />
      <form onSubmit={submit} className={cn(FIELD, "flex h-10 shrink-0 items-center gap-2.5 px-3.5")}>
        <Search size={16} aria-hidden="true" className="shrink-0 text-fg-3" />
        <input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search for a city"
          aria-label="City"
          className={cn(INPUT, "flex-1")}
        />
      </form>
      {busy ? <p className="px-1 pb-2 text-[13px] text-fg-3">Searching…</p> : null}
      {results?.length === 0 && !busy ? <p className="px-1 pb-2 text-[13px] text-fg-3">No city found.</p> : null}
      {results?.length ? (
        <div className={cn(GROUP, "flex min-h-0 flex-col overflow-y-auto")}>
          {results.map((city) => (
            <button key={`${city.latitude},${city.longitude}`} type="button" onClick={() => onPick(city)} className={cn(ROW, "shrink-0 hover:bg-hover")}>
              <span className="min-w-0">
                <span className={ROW_TITLE}>{city.name}</span>
                <span className={ROW_DETAIL}>{city.region}</span>
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

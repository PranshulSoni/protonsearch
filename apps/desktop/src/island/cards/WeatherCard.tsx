import { useEffect, useState, type FormEvent } from "react";
import {
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Droplets,
  MapPin,
  Moon,
  Search,
  Sun,
  Wind,
  type LucideIcon,
} from "lucide-react";
import { CardEmpty } from "./CardChrome";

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
  hours: { time: string; temp: number; code: number }[];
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

/** WMO weather code -> label and icon. */
export function describeCode(code: number, day = true): { label: string; Icon: LucideIcon } {
  if (code === 0) return { label: "Clear", Icon: day ? Sun : Moon };
  if (code <= 2) return { label: "Partly cloudy", Icon: day ? CloudSun : Cloud };
  if (code === 3) return { label: "Overcast", Icon: Cloud };
  if (code <= 48) return { label: "Fog", Icon: CloudFog };
  if (code <= 57) return { label: "Drizzle", Icon: CloudDrizzle };
  if (code <= 67 || (code >= 80 && code <= 82)) return { label: "Rain", Icon: CloudRain };
  if (code <= 77 || code === 85 || code === 86) return { label: "Snow", Icon: CloudSnow };
  return { label: "Thunderstorm", Icon: CloudLightning };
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
    "&hourly=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=2";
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

  const now = forecast ? describeCode(forecast.code, forecast.day) : null;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
      <button
        type="button"
        onClick={() => setPicking(true)}
        className="flex w-fit items-center gap-1.5 rounded-full px-2 py-1 text-[13px] font-medium text-fg-2 hover:bg-raised"
        title="Change city"
      >
        <MapPin size={14} strokeWidth={1.75} />
        {city.name}
        <span className="text-fg-3">· change</span>
      </button>
      {/* One fixed-height body for loading, error and data, so the island never resizes mid-switch. */}
      <div className="flex h-[152px] flex-col gap-3">
      {error && !forecast ? (
        <CardEmpty title="Weather is unavailable." hint={error} />
      ) : !forecast || !now ? (
        <div aria-hidden="true" className="h-full animate-pulse rounded-[14px] bg-raised" />
      ) : (
        <>
          <div className="flex items-center gap-4 px-1">
            <now.Icon size={56} strokeWidth={1.4} className="shrink-0 text-fg" />
            <div className="min-w-0 flex-1">
              <div className="text-[44px] font-semibold leading-none tabular-nums text-fg">{deg(forecast.temp)}</div>
              <div className="mt-1 text-[13px] text-fg-2">
                {now.label} · H {deg(forecast.high)} L {deg(forecast.low)}
              </div>
            </div>
            <div className="flex flex-col gap-1 text-[12px] text-fg-3">
              <span>Feels {deg(forecast.feels)}</span>
              <span className="flex items-center gap-1"><Droplets size={12} />{forecast.humidity}%</span>
              <span className="flex items-center gap-1"><Wind size={12} />{Math.round(forecast.wind)} km/h</span>
            </div>
          </div>
          <div className="grid grid-cols-6 gap-1 rounded-[14px] border border-line bg-raised p-2">
            {forecast.hours.map((hour) => {
              const { Icon, label } = describeCode(hour.code);
              return (
                <div key={hour.time} className="flex flex-col items-center gap-1 py-1" title={label}>
                  <span className="text-[11px] text-fg-3">{hour.time}</span>
                  <Icon size={18} strokeWidth={1.6} className="text-fg-2" />
                  <span className="text-[13px] font-medium tabular-nums text-fg">{deg(hour.temp)}</span>
                </div>
              );
            })}
          </div>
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
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
      <div className="flex items-baseline justify-between">
        <h2 className="text-[15px] font-semibold text-fg">Which city's weather?</h2>
        {onCancel ? (
          <button type="button" onClick={onCancel} className="text-[12px] text-fg-3 hover:text-fg">
            Cancel
          </button>
        ) : null}
      </div>
      <form onSubmit={submit} className="flex items-center gap-2 rounded-[12px] border border-line bg-raised px-3">
        <Search size={15} className="shrink-0 text-fg-3" />
        <input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search a city, e.g. Ahmedabad"
          aria-label="City"
          className="h-10 min-w-0 flex-1 bg-transparent text-[14px] text-fg outline-none placeholder:text-fg-3"
        />
      </form>
      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
        {busy ? <p className="px-1 text-[12px] text-fg-3">Searching…</p> : null}
        {results?.length === 0 && !busy ? <p className="px-1 text-[12px] text-fg-3">No city found.</p> : null}
        {results?.map((city) => (
          <button
            key={`${city.latitude},${city.longitude}`}
            type="button"
            onClick={() => onPick(city)}
            className="flex items-center gap-2 rounded-[10px] px-2 py-2 text-left hover:bg-raised"
          >
            <MapPin size={14} className="shrink-0 text-fg-3" />
            <span className="truncate text-[13px] font-medium text-fg">{city.name}</span>
            <span className="truncate text-[12px] text-fg-3">{city.region}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

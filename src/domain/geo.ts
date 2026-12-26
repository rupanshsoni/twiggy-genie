import type { City } from "./types.js";

/** Default drop-off points. Users pick an area at sign-up, so no geocoding service is needed. */
export const AREAS: Record<City, Array<{ name: string; lat: number; lng: number }>> = {
  Bengaluru: [
    { name: "MG Road", lat: 12.9756, lng: 77.6068 },
    { name: "Koramangala", lat: 12.9352, lng: 77.6245 },
    { name: "Indiranagar", lat: 12.9719, lng: 77.6412 },
    { name: "Jayanagar", lat: 12.925, lng: 77.5938 },
  ],
  Mumbai: [
    { name: "Bandra Kurla Complex", lat: 19.0669, lng: 72.8687 },
    { name: "Andheri", lat: 19.1197, lng: 72.8468 },
    { name: "Powai", lat: 19.1176, lng: 72.906 },
    { name: "Dadar", lat: 19.0178, lng: 72.8478 },
  ],
  Delhi: [
    { name: "Connaught Place", lat: 28.6315, lng: 77.2167 },
    { name: "Karol Bagh", lat: 28.6519, lng: 77.1909 },
    { name: "Lajpat Nagar", lat: 28.5677, lng: 77.2433 },
    { name: "Hauz Khas", lat: 28.5494, lng: 77.2001 },
  ],
  Hyderabad: [
    { name: "Banjara Hills", lat: 17.4156, lng: 78.4347 },
    { name: "Charminar", lat: 17.3616, lng: 78.4747 },
    { name: "Begumpet", lat: 17.4447, lng: 78.4664 },
    { name: "Secunderabad", lat: 17.4399, lng: 78.4983 },
  ],
  Chennai: [
    { name: "T. Nagar", lat: 13.0418, lng: 80.2341 },
    { name: "Egmore", lat: 13.0732, lng: 80.2609 },
    { name: "Anna Nagar", lat: 13.085, lng: 80.2101 },
    { name: "Mylapore", lat: 13.0368, lng: 80.2676 },
  ],
  Pune: [
    { name: "Shivajinagar", lat: 18.5308, lng: 73.8475 },
    { name: "Koregaon Park", lat: 18.5362, lng: 73.894 },
    { name: "Kothrud", lat: 18.5074, lng: 73.8077 },
    { name: "Viman Nagar", lat: 18.5679, lng: 73.9143 },
  ],
};

const CITY_ALIASES: Record<string, City> = { bangalore: "Bengaluru", bombay: "Mumbai", "new delhi": "Delhi", madras: "Chennai", poona: "Pune" };

export function resolveCity(raw: string): City | null {
  const text = raw.trim().toLowerCase();
  const exact = (Object.keys(AREAS) as City[]).find((c) => c.toLowerCase() === text);
  return exact ?? CITY_ALIASES[text] ?? null;
}

interface Point { lat: number; lng: number }

export function distanceKm(a: Point, b: Point): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** Straight-line distance, 1.3x road detour, 25 km/h city scooter. */
export const travelMinutes = (km: number) => Math.ceil(((km * 1.3) / 25) * 60);

/** Delivery ETA = prep time + travel time. Dishes cook in parallel, so a cart waits for its slowest dish. */
export const etaMinutes = (prepMinutes: number[], km: number) => Math.max(0, ...prepMinutes) + travelMinutes(km);

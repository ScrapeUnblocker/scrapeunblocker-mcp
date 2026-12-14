/**
 * Short answers for plugins whose full JSON is too big for a chat.
 *
 * A Skyscanner flight search returns every itinerary with every fare (tens
 * of megabytes), hotels and car hire around a megabyte, an AutoScout24 search
 * hundreds of KB, mostly image links. MCP clients keep only tens of thousands
 * of tokens of a tool result, so the whole JSON never reaches the model.
 * For these plugins the tool answers with the fields a person compares
 * (price, times, place, link) for the first `limit` results; `full: true`
 * returns the plugin's own JSON as before. Plugins and the API are unchanged:
 * SDK, n8n and Apify users keep the full JSON.
 *
 * The extra parameters below are read here and never sent to the API.
 * This file is the same in scrapeunblocker-mcp and scrapeunblocker-mcp-remote.
 */

import type { PluginParam } from "./plugin-catalog.js";

type ParamValue = string | number | boolean | Array<string | number>;
type Opts = Record<string, ParamValue | undefined>;
// The plugins' JSON comes from other sites; every field is read defensively.
type Any = any;

export interface CompactView {
  /** Parameters this server reads itself; never sent to the API. */
  params: PluginParam[];
  /** Why these parameters cannot be used, or null; checked before the billed call. */
  check?(opts: Opts): string | null;
  /** The short answer from the plugin's JSON and the call's parameters. */
  compact(result: Any, opts: Opts): unknown;
}

/** Booking links are long (about 1,100 characters each), so only the first few results carry them: at most this many links. */
const LINKS = 5;

const FULL: PluginParam = {
  name: "full",
  type: "boolean",
  required: false,
  description:
    "Return the plugin's whole JSON instead of the short list. It can run to megabytes and then comes back cut.",
  default: false,
};

const limit = (what: string, dflt: number, max: number): PluginParam => ({
  name: "limit",
  type: "integer",
  required: false,
  description: `How many ${what} the short list shows, 1-${max}.`,
  default: dflt,
});

function count(opts: Opts, dflt: number, max: number): number {
  const n = Number(opts.limit ?? dflt);
  return Number.isFinite(n) ? Math.min(Math.max(Math.trunc(n), 1), max) : dflt;
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const arr = (v: unknown): Any[] => (Array.isArray(v) ? v : []);

/** Drop undefined, null and empty-string fields so the answer stays short. */
function clean<T extends Record<string, unknown>>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== "")) as Partial<T>;
}

/** A link the API returns relative to the Skyscanner site, made absolute. */
function absolute(url: unknown, host: unknown): string | undefined {
  const u = str(url);
  if (!u) return undefined;
  if (/^https?:\/\//.test(u)) return u;
  const site = (str(host) ?? "www.skyscanner.net").replace(/^https?:\/\//, "").replace(/\/+$/, "");
  return `https://${site}${u.startsWith("/") ? "" : "/"}${u}`;
}

// ---------------------------------------------------------------- flights

const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const TIME_FILTERS = ["depart_after", "depart_before", "return_after", "return_before"] as const;

/** "6:05" -> "06:05"; undefined when not set. */
function hhmm(v: unknown): string | undefined {
  if (v === undefined || v === "") return undefined;
  const m = TIME.exec(String(v).trim());
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : undefined;
}

const timeParam = (name: string, leg: string, side: string): PluginParam => ({
  name,
  type: "string",
  required: false,
  description: `Only itineraries whose ${leg} flight leaves ${side} this local time, HH:MM (inclusive).`,
});

function place(p: Any): string | undefined {
  const name = str(p?.name);
  const code = str(p?.displayCode) ?? str(p?.id);
  return name && code ? `${name} (${code})` : (name ?? code);
}

function flightLeg(leg: Any) {
  return clean({
    origin: place(leg?.origin),
    destination: place(leg?.destination),
    departure: str(leg?.departure)?.slice(0, 16),
    arrival: str(leg?.arrival)?.slice(0, 16),
    durationMinutes: num(leg?.durationInMinutes),
    stops: num(leg?.stopCount),
    carriers: arr(leg?.carriers?.marketing)
      .map((c) => str(c?.name))
      .filter(Boolean)
      .join(", "),
  });
}

/**
 * Skyscanner's code in a search URL for one end of the trip. A city with
 * several airports in the results goes by its city code (lond); otherwise the
 * airport's (bcn), as Skyscanner's own links do: they never use barc.
 */
function skyCode(leg: Any, end: "origin" | "destination", airportsIn: Map<string, number>): string | undefined {
  const segs = arr(leg?.segments);
  const seg = end === "origin" ? segs[0] : segs[segs.length - 1];
  const p = seg?.[end];
  const city = p?.parent?.type === "City" ? p.parent : undefined;
  const several = (airportsIn.get(str(city?.name) ?? "") ?? 0) > 1;
  const code = several ? str(city?.flightPlaceId) : str(p?.flightPlaceId);
  return code?.toLowerCase();
}

const yymmdd = (d: unknown) => (str(d) && /^\d{4}-\d{2}-\d{2}$/.test(String(d)) ? String(d).slice(2).replace(/-/g, "") : undefined);

function flightSearchUrl(first: Any, filterStats: Any, opts: Opts): string | undefined {
  const airportsIn = new Map(arr(filterStats?.airports).map((c) => [str(c?.city) ?? "", arr(c?.airports).length]));
  const from = str(opts.origin_iata)?.toLowerCase() ?? skyCode(first?.legs?.[0], "origin", airportsIn);
  const to = str(opts.dest_iata)?.toLowerCase() ?? skyCode(first?.legs?.[0], "destination", airportsIn);
  const out = yymmdd(opts.depart_date);
  if (!from || !to || !out) return undefined;
  const back = yymmdd(opts.return_date);
  const q = new URLSearchParams({
    adults: String(opts.adults ?? 1),
    cabinclass: String(opts.cabin ?? "economy"),
    rtn: back ? "1" : "0",
    market: String(opts.market ?? "UK"),
    locale: String(opts.locale ?? "en-GB"),
    currency: String(opts.currency ?? "GBP"),
  });
  return `https://www.skyscanner.net/transport/flights/${from}/${to}/${out}${back ? `/${back}` : ""}/?${q}`;
}

function between(departure: unknown, after?: string, before?: string): boolean {
  const t = str(departure)?.slice(11, 16);
  if (!t) return !after && !before;
  return (!after || t >= after) && (!before || t <= before);
}

const skyscannerFlights: CompactView = {
  params: [
    FULL,
    limit("itineraries", 20, 50),
    {
      name: "max_stops",
      type: "integer",
      required: false,
      description: "Only itineraries with at most this many stops on every flight; 0 = direct only.",
    },
    timeParam("depart_after", "outbound", "at or after"),
    timeParam("depart_before", "outbound", "at or before"),
    timeParam("return_after", "return", "at or after"),
    timeParam("return_before", "return", "at or before"),
  ],
  check(opts) {
    const bad = TIME_FILTERS.filter((k) => opts[k] !== undefined && opts[k] !== "" && !hhmm(opts[k]));
    if (bad.length) return `${bad.join(", ")} must be a time as HH:MM, e.g. 16:00.`;
    if (!opts.return_date && (opts.return_after || opts.return_before))
      return "return_after and return_before need a return_date.";
    const stops = opts.max_stops;
    if (stops !== undefined && !(Number.isInteger(stops) && Number(stops) >= 0)) return "max_stops must be 0 or more.";
    return null;
  },
  compact(result, opts) {
    const it = result?.itineraries;
    if (!Array.isArray(it?.results)) return undefined;
    const agents = new Map(arr(it.agents).map((a) => [a?.id, str(a?.name)]));
    const after = hhmm(opts.depart_after);
    const before = hhmm(opts.depart_before);
    const backAfter = hhmm(opts.return_after);
    const backBefore = hhmm(opts.return_before);
    const maxStops = opts.max_stops === undefined ? undefined : Number(opts.max_stops);
    const matching = (it.results as Any[])
      .filter((r) => {
        const legs = arr(r?.legs);
        if (maxStops !== undefined && legs.some((l) => (num(l?.stopCount) ?? 0) > maxStops)) return false;
        if ((after || before) && !between(legs[0]?.departure, after, before)) return false;
        if ((backAfter || backBefore) && !between(legs[1]?.departure, backAfter, backBefore)) return false;
        return true;
      })
      .sort((a, b) => (num(a?.price?.raw) ?? Infinity) - (num(b?.price?.raw) ?? Infinity));
    const shown = matching.slice(0, count(opts, 20, 50));
    let links = LINKS;
    const stopPrices = it.filterStats?.stopPrices;
    const cheapest = clean({
      direct: stopPrices?.direct?.isPresent ? num(stopPrices.direct.rawPrice) : undefined,
      oneStop: stopPrices?.one?.isPresent ? num(stopPrices.one.rawPrice) : undefined,
      twoOrMoreStops: stopPrices?.twoOrMore?.isPresent ? num(stopPrices.twoOrMore.rawPrice) : undefined,
    });
    return clean({
      status: str(it.context?.status) ?? str(result?.context?.status),
      currency: str(opts.currency) ?? "GBP",
      totalResults: num(it.context?.totalResults) ?? it.results.length,
      matching: matching.length,
      shown: shown.length,
      cheapestByStops: Object.keys(cheapest).length ? cheapest : undefined,
      searchUrl: flightSearchUrl(it.results[0], it.filterStats, opts),
      itineraries: shown.map((r) => {
        const option = arr(r?.pricingOptions).find((p) => p?.pricingOptionId === r?.price?.pricingOptionId);
        // A fare sold as separate tickets has one booking link per ticket; give all of them or none.
        const urls = arr(option?.items)
          .map((item) => absolute(item?.url, "www.skyscanner.net"))
          .filter((u): u is string => !!u);
        const linked = urls.length > 0 && urls.length <= links;
        if (linked) links -= urls.length;
        return clean({
          price: num(r?.price?.raw),
          tags: arr(r?.tags).length ? r.tags : undefined,
          legs: arr(r?.legs).map(flightLeg),
          separateTickets: urls.length > 1 ? urls.length : undefined,
          bookVia: arr(option?.agentIds)
            .map((id) => agents.get(id))
            .filter(Boolean)
            .join(", "),
          bookingUrl: linked && urls.length === 1 ? urls[0] : undefined,
          bookingUrls: linked && urls.length > 1 ? urls : undefined,
        });
      }),
      note:
        `Cheapest ${shown.length} of ${matching.length} matching itineraries` +
        (matching.length !== (num(it.context?.totalResults) ?? it.results.length)
          ? ` (${num(it.context?.totalResults) ?? it.results.length} before filters)`
          : "") +
        `, prices in ${str(opts.currency) ?? "GBP"}. Booking links (up to ${LINKS}) on the first itineraries, ` +
        "searchUrl opens the same search on Skyscanner; full: true returns Skyscanner's whole JSON with every fare and link.",
    });
  },
};

// ---------------------------------------------------------------- hotels

/** The hotel page with the stay in it, without Skyscanner's tracking parameters. */
function hotelUrl(url: unknown): string | undefined {
  const u = str(url);
  if (!u) return undefined;
  try {
    const parsed = new URL(u);
    const keep = new URLSearchParams();
    for (const k of ["adults", "rooms", "checkin", "checkout"]) {
      const v = parsed.searchParams.get(k);
      if (v) keep.set(k, v);
    }
    const query = keep.toString();
    return `${parsed.origin}${parsed.pathname}${query ? `?${query}` : ""}`;
  } catch {
    return u;
  }
}

const skyscannerHotels: CompactView = {
  params: [FULL, limit("hotels", 30, 100)],
  compact(result, opts) {
    if (!Array.isArray(result?.hotels)) return undefined;
    const hotels = result.hotels as Any[];
    const shown = hotels.slice(0, count(opts, 30, 100));
    const summary = result.searchSummary;
    return clean({
      status: str(result.searchStatus),
      currency: str(opts.currency) ?? "GBP",
      totalHotels: num(summary?.hotelTotal),
      medianPricePerNight: num(summary?.medianMinPrice),
      shown: shown.length,
      hotels: shown.map((h) =>
        clean({
          name: str(h?.name),
          type: str(h?.accommodationTypeInfo?.text),
          stars: num(h?.stars?.level),
          rating: num(h?.reviewSummary?.score),
          ratingText: str(h?.reviewSummary?.scoreDescription),
          reviews: num(h?.reviewSummary?.reviewCount),
          area: str(h?.distance?.distanceDescription),
          address: str(h?.location?.address),
          pricePerNight: num(h?.cheapestPrice?.pricePerNight?.displayPrice),
          priceTotal: num(h?.cheapestPrice?.priceTotal?.displayPrice),
          url: hotelUrl(h?.detailsPageUrl),
        }),
      ),
      note:
        `${shown.length} of ${hotels.length} hotels returned, in Skyscanner's order. ` +
        "Prices are the cheapest offer per night and for the whole stay. " +
        "full: true returns Skyscanner's whole JSON with every provider's offer.",
    });
  },
};

// ---------------------------------------------------------------- car hire

const skyscannerCarhire: CompactView = {
  params: [FULL, limit("quotes", 20, 50)],
  compact(result, opts) {
    if (!Array.isArray(result?.quotes)) return undefined;
    const groups = result.groups ?? {};
    const providers = result.providers ?? {};
    const quotes = [...(result.quotes as Any[])].sort(
      (a, b) => (num(a?.price) ?? Infinity) - (num(b?.price) ?? Infinity),
    );
    const shown = quotes.slice(0, count(opts, 20, 50));
    return clean({
      currency: str(result.query?.ccy) ?? str(opts.currency) ?? "GBP",
      pickup: str(result.query?.pu_dt),
      dropoff: str(result.query?.do_dt),
      totalQuotes: num(result.quotes_count) ?? quotes.length,
      shown: shown.length,
      quotes: shown.map((q, i) => {
        const g = groups[q?.group] ?? {};
        return clean({
          price: num(q?.price),
          car: str(q?.car_name),
          class: str(g.cls),
          transmission: str(g.trans),
          seats: num(q?.seat),
          bags: num(q?.bags),
          supplier: str(q?.vndr),
          bookVia: str(providers[q?.prv_id]?.provider_name),
          rating: num(q?.new_score) || undefined,
          pickupType: str(q?.pickup_type),
          freeCancellation: typeof q?.adds?.free_cancel === "boolean" ? q.adds.free_cancel : undefined,
          unlimitedMileage: typeof q?.adds?.unlim_mlg === "boolean" ? q.adds.unlim_mlg : undefined,
          fuelPolicy: str(q?.fuel_pol),
          bookingUrl: i < LINKS ? absolute(q?.dplnk, opts.host) : undefined,
        });
      }),
      note:
        `Cheapest ${shown.length} of ${quotes.length} quotes. ` +
        `Booking links on the first ${LINKS}; full: true returns Skyscanner's whole JSON.`,
    });
  },
};

// ---------------------------------------------------------------- AutoScout24

/** The listing by its id: AutoScout24 redirects /offers/<id> to the full page, a third of the length. */
function listingUrl(l: Any): string | undefined {
  const url = str(l?.url);
  const id = str(l?.id);
  if (!url || !id || !/^[0-9a-f-]{36}$/i.test(id)) return url;
  try {
    return `${new URL(url).origin}/offers/${id}`;
  } catch {
    return url;
  }
}

const autoscout24: CompactView = {
  params: [FULL, limit("listings", 40, 100)],
  compact(result, opts) {
    if (!Array.isArray(result?.listings)) return undefined;
    const listings = result.listings as Any[];
    const shown = listings.slice(0, count(opts, 40, 100));
    return clean({
      totalResults: num(result.totalResults),
      collected: listings.length,
      shown: shown.length,
      listings: shown.map((l) => {
        const loc = l?.location ?? {};
        return clean({
          car: [str(l?.make), str(l?.model), str(l?.title)].filter(Boolean).join(" "),
          price: num(l?.price?.raw),
          priceLabel: str(l?.price?.label),
          condition: str(l?.condition),
          firstRegistration: str(l?.firstRegistration),
          mileageKm: num(l?.mileageKm),
          fuel: str(l?.fuel),
          transmission: str(l?.transmission),
          powerHp: num(l?.powerHp),
          location: [str(loc.city), str(loc.country)].filter(Boolean).join(", "),
          seller: str(l?.seller?.type),
          url: listingUrl(l),
        });
      }),
      note:
        `${shown.length} of ${listings.length} listings collected (${num(result.totalResults) ?? "?"} on AutoScout24), prices in EUR. ` +
        "full: true returns the whole JSON with photos, seller details and engine size.",
    });
  },
};

export const COMPACT_VIEWS: Record<string, CompactView> = {
  skyscanner_flights: skyscannerFlights,
  skyscanner_hotels: skyscannerHotels,
  skyscanner_carhire: skyscannerCarhire,
  autoscout24_search: autoscout24,
};

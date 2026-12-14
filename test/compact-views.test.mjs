// Short answers for big plugin results, end to end: the built server
// (dist/index.js) runs over stdio against a local stand-in for the API.

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

let requests = [];
let api;
let client;

const place = (code, name, city, cityName) => ({
  flightPlaceId: code,
  displayCode: code,
  name,
  parent: { flightPlaceId: city, displayCode: city.slice(0, 3), name: cityName, type: "City" },
});

/** One round trip, London -> Barcelona and back, `stops` on both flights. */
function itinerary(n, price, out, back, stops = 0, tickets = 1) {
  const leg = (from, to, departure) => ({
    origin: { id: from.flightPlaceId, displayCode: from.displayCode, name: from.name },
    destination: { id: to.flightPlaceId, displayCode: to.displayCode, name: to.name },
    departure: `2027-02-${departure}:00`,
    arrival: `2027-02-${departure.slice(0, 3)}23:00:00`,
    durationInMinutes: 125,
    stopCount: stops,
    carriers: { marketing: [{ name: "Wizz Air UK", logoUrl: "https://logos.example/w.png" }] },
    segments: [{ origin: from, destination: to }],
  });
  const ltn = place("LTN", "London Luton", "LOND", "London");
  const bcn = place("BCN", "Barcelona", "BARC", "Barcelona");
  return {
    id: `it-${n}`,
    token: "x".repeat(150),
    price: { raw: price, formatted: `£${price}`, pricingOptionId: `po-${n}` },
    legs: [leg(ltn, bcn, `12T${out}`), leg(bcn, ltn, `14T${back}`)],
    tags: n === 0 ? ["cheapest"] : [],
    pricingOptions: [
      { pricingOptionId: `other-${n}`, agentIds: ["ba__"], items: [{ url: "/transport_deeplink/other" }] },
      {
        pricingOptionId: `po-${n}`,
        agentIds: ["wizz"],
        items: Array.from({ length: tickets }, (_, t) => ({ url: `/transport_deeplink/4.0/UK/${n}/${t}?q=${"q".repeat(900)}` })),
      },
    ],
    emissions: { emissionsKg: 180 },
  };
}

const FLIGHTS = {
  context: { status: "incomplete", sessionId: "s".repeat(230) },
  itineraries: {
    context: { status: "complete", totalResults: 12 },
    agents: [{ id: "wizz", name: "Wizz Air" }, { id: "ba__", name: "British Airways" }],
    filterStats: {
      stopPrices: { direct: { isPresent: true, rawPrice: 50 }, one: { isPresent: true, rawPrice: 40 }, twoOrMore: { isPresent: false } },
      airports: [{ city: "Barcelona", airports: [{ id: "BCN" }] }, { city: "London", airports: [{ id: "LGW" }, { id: "LTN" }] }],
    },
    results: [
      itinerary(0, 90, "06:00", "16:10"),
      itinerary(1, 50, "20:50", "20:55"),
      itinerary(2, 40, "17:00", "18:00", 1),
      itinerary(3, 70, "16:00", "09:00", 0, 2),
      itinerary(4, 60, "15:59", "21:00"),
      itinerary(5, 80, "18:30", "19:00", 0, 3),
      ...Array.from({ length: 6 }, (_, i) => itinerary(6 + i, 100 + i, "19:00", "21:00")),
    ],
  },
  rail: { results: [] },
};

const AUTOSCOUT = {
  make: "bmw",
  model: "x5",
  totalResults: 8895,
  resultsCollected: 2,
  listings: [
    {
      id: "c9746b90-a6ba-4660-81db-cf5598e13462",
      url: "https://www.autoscout24.com/offers/bmw-x5-xdrive40d-black-cat_ma13mo16406-c9746b90-a6ba-4660-81db-cf5598e13462",
      title: "xDrive40d",
      make: "BMW",
      model: "X5",
      condition: "used",
      price: { raw: 12990, formatted: "€ 12,990", label: "top-price" },
      mileageKm: 345400,
      firstRegistration: "03/2014",
      fuel: "Diesel",
      transmission: "Automatic",
      powerKw: 230,
      powerHp: 313,
      location: { country: "DE", zip: "67549", city: "Worms", street: "Alzeyer Straße 44" },
      seller: { type: "Dealer", name: "Autohaus", phones: ["+49 1"] },
      images: Array.from({ length: 40 }, (_, i) => `https://pictures.example/${i}.jpg`),
    },
    { id: "not-a-guid", url: "https://www.autoscout24.com/offers/audi-q5-not-a-guid", make: "Audi", model: "Q5", price: { raw: 9000 } },
  ],
};

const HOTELS = {
  searchStatus: "SEARCH_STATUS_COMPLETED",
  searchSummary: { hotelTotal: 1394, medianMinPrice: 194 },
  hotels: Array.from({ length: 3 }, (_, i) => ({
    id: String(i),
    name: `Hotel ${i}`,
    stars: { level: 3, label: "3 stars" },
    reviewSummary: { score: 4.3, scoreDescription: "Very good", reviewCount: 1767 },
    distance: { distanceDescription: "Eixample, Barcelona" },
    location: { address: "Carrer 1, Barcelona" },
    accommodationTypeInfo: { text: "Hotel" },
    cheapestPrice: { pricePerNight: { displayPrice: 68 }, priceTotal: { displayPrice: 136 } },
    detailsPageUrl: `https://www.skyscanner.net/hotels/spain/h-${i}?adults=2&checkin=2027-02-12&checkout=2027-02-14&context_token=abc&correlation_id=def&rooms=1`,
    partnerOffers: [{ partner: { name: "Agoda" }, offers: [{ url: "x".repeat(2000) }] }],
    llmSummary: { summaryPhrases: ["Near landmarks"] },
  })),
};

const CARHIRE = {
  query: { ccy: "EUR", pu_dt: "2027-02-12T10:00", do_dt: "2027-02-14T10:00" },
  quotes_count: 7,
  providers: { vipd: { provider_name: "VIPCars" } },
  groups: { g1: { cls: "intermediate", trans: "manual" } },
  quotes: Array.from({ length: 7 }, (_, i) => ({
    price: 100 - i,
    car_name: `Car ${i}`,
    group: "g1",
    prv_id: "vipd",
    vndr: "Final Rentals",
    seat: 5,
    bags: 1,
    new_score: 8.25,
    pickup_type: "desk in terminal",
    fuel_pol: "same_to_same",
    adds: { free_cancel: true, unlim_mlg: false },
    dplnk: `/carhire_deeplink/2.0/vipd/${i}`,
  })),
};

const BODIES = {
  "/flights/skyscanner-quotes": FLIGHTS,
  "/vehicles/autoscout24": AUTOSCOUT,
  "/hotels/skyscanner-quotes": HOTELS,
  "/carhire/skyscanner-quotes": CARHIRE,
};

function answer(req, res) {
  const url = new URL(req.url, "http://localhost");
  const query = Object.fromEntries(url.searchParams);
  requests.push({ path: url.pathname, query });
  const body = query.origin === "Nowhere" ? { detail: "no such place" } : BODIES[url.pathname] ?? { items: [] };
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function run(name, params) {
  const result = await client.callTool({ name: "run_plugin", arguments: { name, params } });
  const text = result.content.map((c) => c.text).join("\n");
  return { text, isError: Boolean(result.isError) };
}

before(async () => {
  api = createServer(answer);
  await new Promise((resolve) => api.listen(0, "127.0.0.1", resolve));
  client = new Client({ name: "compact-test", version: "1.0.0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL("../dist/index.js", import.meta.url))],
      env: {
        ...process.env,
        SCRAPEUNBLOCKER_KEY: "test-key",
        SCRAPEUNBLOCKER_BASE_URL: `http://127.0.0.1:${api.address().port}`,
      },
    }),
  );
});

after(async () => {
  await client?.close();
  await new Promise((resolve) => api.close(resolve));
});

beforeEach(() => {
  requests = [];
});

const FLIGHT_ARGS = { origin: "London", dest: "Barcelona", depart_date: "2027-02-12", return_date: "2027-02-14" };

test("flights come back as the cheapest itineraries, short, with links on the first few", async () => {
  const { text, isError } = await run("skyscanner_flights", FLIGHT_ARGS);
  assert.equal(isError, false);
  const out = JSON.parse(text);
  assert.equal(out.status, "complete");
  assert.equal(out.totalResults, 12);
  assert.equal(out.matching, 12);
  assert.equal(out.shown, 12);
  assert.deepEqual(out.cheapestByStops, { direct: 50, oneStop: 40 });
  assert.deepEqual(out.itineraries.map((i) => i.price), [40, 50, 60, 70, 80, 90, 100, 101, 102, 103, 104, 105]);
  const first = out.itineraries[0];
  assert.deepEqual(first.legs[0], {
    origin: "London Luton (LTN)",
    destination: "Barcelona (BCN)",
    departure: "2027-02-12T17:00",
    arrival: "2027-02-12T23:00",
    durationMinutes: 125,
    stops: 1,
    carriers: "Wizz Air UK",
  });
  assert.equal(first.bookVia, "Wizz Air");
  assert.match(first.bookingUrl, /^https:\/\/www\.skyscanner\.net\/transport_deeplink\/4\.0\/UK\/2\/0\?/);
  // 5 links: one each for 40, 50, 60, then 70 sold as two tickets; 80 needs three, so none.
  assert.equal(out.itineraries[3].separateTickets, 2);
  assert.equal(out.itineraries[3].bookingUrls.length, 2);
  assert.equal(out.itineraries[4].separateTickets, 3);
  assert.equal(out.itineraries[4].bookingUrls, undefined);
  assert.equal(out.itineraries[5].bookingUrl, undefined);
  assert.equal(
    out.searchUrl,
    "https://www.skyscanner.net/transport/flights/lond/bcn/270212/270214/?adults=1&cabinclass=economy&rtn=1&market=UK&locale=en-GB&currency=GBP",
  );
  assert.ok(!text.includes("emissions") && !text.includes("token"));
  assert.ok(text.length < 15_000, `${text.length} characters`);
});

test("flight filters run here and are not sent to the API", async () => {
  const { text } = await run("skyscanner_flights", {
    ...FLIGHT_ARGS,
    max_stops: 0,
    depart_after: "16:00",
    return_before: "20:00",
    limit: 2,
    full: false,
  });
  assert.equal(requests.length, 1);
  assert.deepEqual(Object.keys(requests[0].query).sort(), ["depart_date", "dest", "origin", "return_date"]);
  const out = JSON.parse(text);
  // direct, leaving at or after 16:00, back at or before 20:00: 70 (16:00 / 09:00) and 80 (18:30 / 19:00)
  assert.equal(out.matching, 2);
  assert.deepEqual(out.itineraries.map((i) => i.price), [70, 80]);
  assert.match(out.note, /\(12 before filters\)/);
});

test("full: true returns the plugin's whole JSON", async () => {
  const { text } = await run("skyscanner_flights", { ...FLIGHT_ARGS, full: true });
  assert.equal(requests[0].query.full, undefined);
  assert.deepEqual(JSON.parse(text), FLIGHTS);
});

test("a bad time or a return filter without a return date is refused before the billed call", async () => {
  let res = await run("skyscanner_flights", { ...FLIGHT_ARGS, depart_after: "4pm" });
  assert.equal(res.isError, true);
  assert.match(res.text, /depart_after must be a time as HH:MM/);
  res = await run("skyscanner_flights", { origin: "London", dest: "Barcelona", depart_date: "2027-02-12", return_after: "10:00" });
  assert.equal(res.isError, true);
  assert.match(res.text, /need a return_date/);
  assert.equal(requests.length, 0);
});

test("an answer of another shape goes out whole", async () => {
  const { text } = await run("skyscanner_flights", { ...FLIGHT_ARGS, origin: "Nowhere" });
  assert.deepEqual(JSON.parse(text), { detail: "no such place" });
});

test("AutoScout24 listings come back without photos, seller details or long links", async () => {
  const { text } = await run("autoscout24_search", { make: "bmw", model: "x5" });
  const out = JSON.parse(text);
  assert.equal(out.totalResults, 8895);
  assert.deepEqual(out.listings[0], {
    car: "BMW X5 xDrive40d",
    price: 12990,
    priceLabel: "top-price",
    condition: "used",
    firstRegistration: "03/2014",
    mileageKm: 345400,
    fuel: "Diesel",
    transmission: "Automatic",
    powerHp: 313,
    location: "Worms, DE",
    seller: "Dealer",
    url: "https://www.autoscout24.com/offers/c9746b90-a6ba-4660-81db-cf5598e13462",
  });
  assert.equal(out.listings[1].url, "https://www.autoscout24.com/offers/audi-q5-not-a-guid");
  assert.ok(!text.includes("pictures.example") && !text.includes("+49"));
});

test("hotels keep the stay in the link and drop the tracking", async () => {
  const out = JSON.parse((await run("skyscanner_hotels", { destination: "Barcelona", checkin: "2027-02-12", checkout: "2027-02-14", limit: 2 })).text);
  assert.equal(out.totalHotels, 1394);
  assert.equal(out.shown, 2);
  assert.equal(out.hotels[0].pricePerNight, 68);
  assert.equal(out.hotels[0].url, "https://www.skyscanner.net/hotels/spain/h-0?adults=2&rooms=1&checkin=2027-02-12&checkout=2027-02-14");
});

test("car hire quotes come cheapest first with links on the first five, on the requested site", async () => {
  const out = JSON.parse(
    (await run("skyscanner_carhire", { pickup: "Barcelona", pickup_datetime: "2027-02-12T10:00", dropoff_datetime: "2027-02-14T10:00", host: "www.skyscanner.es" })).text,
  );
  assert.equal(out.currency, "EUR");
  assert.deepEqual(out.quotes.map((q) => q.price), [94, 95, 96, 97, 98, 99, 100]);
  assert.equal(out.quotes[0].bookingUrl, "https://www.skyscanner.es/carhire_deeplink/2.0/vipd/6");
  assert.equal(out.quotes[0].bookVia, "VIPCars");
  assert.equal(out.quotes[0].class, "intermediate");
  assert.equal(out.quotes[5].bookingUrl, undefined);
});

test("list_plugins shows the extra parameters; other plugins do not take them", async () => {
  const docs = await client.callTool({ name: "list_plugins", arguments: { name: "skyscanner_flights" } });
  const text = docs.content[0].text;
  for (const p of ["full", "limit", "max_stops", "depart_after", "return_before"]) assert.match(text, new RegExp(`- ${p} \\(`));
  const other = await run("amazon_search", { keyword: "tv", full: true });
  assert.equal(other.isError, true);
  assert.match(other.text, /has no parameter full/);
  assert.equal(requests.length, 0);
});

# Changelog

All notable changes to `scrapeunblocker-mcp` are documented here.

## 0.16.2

- Plugin catalog: the Wish plugin is gone. Wish closed the wish.com store it
  read, and the API deactivated it (its paths answer 410, not billed).

## 0.16.1

- `trustpilot_reviews` (through `run_plugin`): the description now says that
  Trustpilot shows 10 pages (200 reviews) of each filter combination without a
  login, that a `page` above 10 is refused with a free `400`, how to reach more
  reviews (split by `stars`, `search` or `language`, see
  `pagination.reachablePages`), and that each page fetched is billed as one
  request.

## 0.16.0

- `skyscanner_flights`, `skyscanner_hotels`, `skyscanner_carhire` and
  `autoscout24_search` (through `run_plugin`) answer with a short list
  instead of the plugin's whole JSON, which was too big for a chat: one
  London-Barcelona weekend of flights is 25 MB, hotels and car hire about
  1 MB, 40 AutoScout24 listings 210,000 characters (mostly photo links).
  MCP clients keep a tool result to about 25,000 tokens, so the model got
  the start of the JSON cut mid-way. The short list is under 15,000
  characters:
  - flights: the cheapest itineraries (`limit`, default 20, up to 50) with
    price, and for each flight origin, destination, departure, arrival,
    duration, stops and airline; who sells the fare; booking links on the
    first ones (up to 5 links: a fare sold as separate tickets has one per
    ticket); `searchUrl` opens the same search on Skyscanner; the cheapest
    price for direct, one-stop and two-or-more-stop flights.
  - new flight filters, applied by the server to the full result:
    `max_stops` (0 = direct only), `depart_after` / `depart_before` for the
    outbound flight and `return_after` / `return_before` for the return
    flight, as local times HH:MM. A badly written time is refused before
    the API is called.
  - hotels: name, type, stars, rating and review count, area, address,
    the cheapest price per night and for the stay, and the hotel's page
    with the stay in its link (`limit`, default 30, up to 100).
  - car hire: the cheapest quotes (`limit`, default 20, up to 50) with car,
    class, transmission, seats, bags, supplier, who sells it, rating,
    pickup type, free cancellation, unlimited mileage, fuel policy and
    booking links on the first 5.
  - AutoScout24: make, model and title, price and AutoScout24's price
    label, condition, first registration, mileage, fuel, transmission,
    power in hp, city and country, seller type and a short link
    (`/offers/<id>`, which AutoScout24 redirects to the listing); no photos,
    phone numbers or engine size (`limit`, default 40, up to 100).
- `full: true` on these four returns the plugin's whole JSON as before.
  `full`, `limit` and the flight filters are read by the server and not
  sent to the API; billing is unchanged.
- Any other answer (an error body, a changed site) goes out whole, as
  before. Other plugins are unchanged. A cut result now says the JSON is
  incomplete, and mentions `max_results` only for plugins that have it.

## 0.15.1

- `google_lens` (through `run_plugin`) takes two new parameters. `tab` picks
  which Lens results come back: `visual` (default) - the visual matches, as
  before; `exact` - Lens's Exact matches: the pages that use this same image
  (any size or crop), returned in `exactMatches`, each with `title`, `url`,
  `domain`, `source`, `date` when Google shows one, the image's `width` and
  `height` on that page, `thumbnailUrl` and `position`, with `totalMatches`
  for how many the tab lists. An image no other page uses returns an empty
  `exactMatches`. `full_urls: true` (with `tab: "exact"`) waits up to about
  40 seconds longer for the matches' real page URLs; without it, a match
  whose link has not come yet has a Google redirect link as its `url` and
  `domain` null. Billed the same. The plugin catalog is regenerated from the
  public OpenAPI spec for that one entry.

## 0.15.0

- `google_search` takes an optional `language`: the language of the Google
  interface as a language code (`de`, `fr`, `pt-BR`, `zh-TW`, Google's `hl`).
  English when omitted. Google ranks by it too, so `language: "de"` with
  `proxy_country: "DE"` returns what a German user sees. The result's
  `language` field says which language was used; a value that is not a
  language code gets a 422 from the API. It is sent to `/serpApi` only when
  set, so calls without it are unchanged.
- The tool description lists the results page's new blocks: short videos,
  images, discussions and forums, related websites, hotels and sponsored
  products (videos also carry `views`).
- `full_urls` also follows the links of video, short video, discussion and
  related-website cards to the real page.

## 0.14.1

- `google_local` takes `pages` (1-10, default 1): how many result pages to
  fetch, about 20 businesses each, merged into one `results` list without
  repeats. Each page that returned new businesses is billed as one request;
  `pagesFetched` in the result shows how many were.

## 0.14.0

- New `screenshot` tool, for the API's `screenshot` parameter: the page is
  loaded in a real browser and comes back as an MCP image content block, with
  a line giving its size in pixels, format and bytes, and whether a long page
  was cut. `full_page` (default false: the visible window; true: the whole
  page, cut at 16,000 px), `format` (`jpeg` by default, `png`),
  `proxy_country` and optional `steps` run before the shot. A failed step is
  reported without the page HTML; the target's own 404/410 page comes back as
  an image, marked as such.
- JPEG is the default because the image goes into the model's context: on
  the pages tried it was 20-63% smaller than PNG (a full-page shot of
  books.toscrape.com: 290 KB against 775 KB) with readable text.
- An image over 8,000 px a side or 5 MB encoded (the Claude API's limit for
  one image) is still returned, with a note that a client may scale it down
  or refuse it.

## 0.13.3

- `search_and_read` no longer reads a result whose page Google had not given
  out yet. Until Google releases a result's link, the API has only the site's
  home page as its `url` (the breadcrumb `displayedUrl` still names the deeper
  page), so the tool read the site's home page under the result's title. Such
  a result is now passed over for the next one and listed under Other results.
- `google_search` without `full_urls` adds a note saying how many organic
  results have only the site's home page as `url`.
- Shopee removed from the plugin catalog: the API deactivated the plugin (its
  paths answer 410, not billed).
- Dependencies: `npm audit` clean again (cross-spawn, hono and
  @hono/node-server patch releases, all through the MCP SDK).

## 0.13.0

- New `capture_xhr` tool, for the API's `capture_xhr` parameter: the page is
  loaded in a real browser and every XHR/fetch response whose URL contains the
  given fragment comes back in order, with status and body (up to 20; the page
  HTML is not returned). Optional `steps` make the page fire the call (a
  search, "load more"). For sites that render from a JSON API that refuses
  direct requests. A failed step is reported with the calls made before it.
- The server reports its own version again (it still said 0.12.9).

## 0.12.10

- Without an API key, the tools now say where to get one for both readers of
  the message: a person signs up free at app.scrapeunblocker.com (500
  requests, no card), and an AI agent can, with its user's OK, buy a key
  itself with no signup at agents.scrapeunblocker.com and use it over the REST
  API right away, until the server is restarted with the key.

## 0.12.9

- `google_search` takes an optional `full_urls` (boolean). Google gives out a
  results page's real links a few at a time, the last ones up to about 40
  seconds after the search; by default the call returns sooner, and a result
  whose link has not come yet has the site's home page as its `url` (or a
  Google redirect link). With `full_urls: true` the API waits for (nearly)
  every result's real URL, so the call takes up to about 40 seconds longer.
  Billed the same. It is sent to `/serpApi` only when true, so calls without
  it are unchanged.

## 0.12.8

- Calls to the API name the app the server runs in (`mcp-host/<app>` in the
  User-Agent, taken from the MCP client's name, e.g. Visual Studio Code or
  Cursor), so ScrapeUnblocker can see which apps its MCP server is used from.
  Tools and API requests are otherwise unchanged.

## 0.12.7

- Plugin tool descriptions list the new response fields for Walmart product and
  search, Amazon product, Trustpilot reviews, Zillow property detail and Google
  Shopping. Taobao item tools describe the catalogue key. Tools and API requests
  are otherwise unchanged.

## 0.12.6

- `shopee_product` describes the new `originalPriceStatus` field, which says
  what a null `originalPrice` means (`found`, `no_discount`, `pix`,
  `not_shown`, `lookup_failed`). Tools and API requests are otherwise
  unchanged.

## 0.12.5

- Every call to the API now names the MCP server in its User-Agent
  (`scrapeunblocker-node/<sdk> scrapeunblocker-mcp/<version>`), so we can see
  how the server is really used. Needs `scrapeunblocker` 0.18.4 (new
  `userAgent` option). Tools and requests are otherwise unchanged.

## 0.12.4

- Zod 4 (4.6.7) replaces Zod 3, which carried a high-severity advisory
  (GHSA-mrhx-c7xc-m3w5: memory exhaustion while validating oversized
  constrained collections, fixed only in 4.6.6). Tools, parameters and
  requests to the API are unchanged; validation error messages read
  slightly differently, and the advertised input schemas no longer set
  `additionalProperties: false` (unknown arguments are still ignored).

## 0.12.3

- The `crunchbase_company`, `meta_ad_library` and `wellfound_jobs` plugin
  descriptions list the new fields: Crunchbase gaps filled from the
  company's homepage (SEO description, cover image, head count, LinkedIn id,
  street address, Instagram / YouTube / GitHub, `fromWebsite`), the full
  Meta ad record (Ad Library link, sensitive and AI-media flags, active
  time, impressions, spend, countries, Page picture and categories, media
  split into images / videos / cards) and Wellfound's `title_match`.

## 0.12.2

- `google_search` describes the new fields: organic results and ads with
  `favicon` and `sitelinks`, organic results with `rating`, `richSnippet`
  and `thumbnail`, and `relatedSearchLinks`.
- The `bing_search` plugin's description lists the richer Bing results
  (site name, favicon, date, sitelinks, rating, the advertiser's real ad
  URL, related search links, Bing's AI summary, spelling correction).

## 0.12.1

- `google_search` returns the whole results page the API now parses: every
  organic result with its real URL, `displayedUrl`, `domain`, `source` and
  `date`; ads with `advertiser`; the AI Overview; and `peopleAlsoAsk`,
  `relatedSearches`, `knowledgeGraph`, `topStories`, `videos`,
  `localResults`, `shoppingResults` and `spellingCorrection`. The tool
  description says so.

## 0.12.0

- 6 new site plugins in `list_plugins` / `run_plugin`, in a new Sports
  category: `sofascore_events`, `sofascore_match`, `sofascore_search`,
  `sofascore_team`, `sofascore_player` and `sofascore_tournament` (SofaScore
  live scores, fixtures, results and stats for 26 sports). 185 plugins in all.

## 0.11.1

- 2 new site plugins in `list_plugins` / `run_plugin`:
  `bodegaaurrera_search` and `bodegaaurrera_product` (Bodega Aurrera,
  Walmart de Mexico's discount chain; Groceries). 179 plugins in all.

## 0.11.0

- 29 new site plugins in `list_plugins` / `run_plugin`: `mediamarkt_search`,
  `mediamarkt_product`, `cdiscount_search`, `cdiscount_product`,
  `idealo_search`, `idealo_offers`, `rakuten_search`, `rakuten_product`,
  `indiamart_search`, `indiamart_product`, `bedbathandbeyond_search`,
  `bedbathandbeyond_product`, `petco_search`, `petco_product`,
  `neobits_product`, `lowes_search`, `lowes_product`, `menards_search`,
  `menards_product`, `grainger_search` and `grainger_product`, product pages
  next to existing searches (`walmart_product`, `ebay_product`,
  `etsy_product`, `bestbuy_product`, `target_category`, `target_product`,
  `aliexpress_product`), and `chatgpt` (AI). 177 plugins in all.
- Plugin descriptions no longer mention exit or proxy details
  (`exitProvider`); API responses no longer carry them.

## 0.10.0

- New site plugin `maps_reviews` (Google) in `list_plugins` / `run_plugin`:
  Google Maps reviews of a place in Google's sort orders (relevant, newest,
  highest, lowest) with exact ISO dates, original and translated text,
  authors, photos, owner replies and page tokens. `POST /maps/reviews`.
  148 plugins in all.

## 0.9.1

- `shopee_product` and `shopee_search` plugin descriptions now cover
  `availability` and `inStock`, sold-out variations (`models[].available`,
  `tierIndex`), `categories` as the breadcrumb path plus `browseCategories`,
  `isPixPrice`, and the JSON `{"status": "not_found", ...}` answer for a
  product that does not exist. Tool names and inputs are unchanged.

## 0.9.0

- 23 new site plugins in `list_plugins` / `run_plugin`: `kroger_search`,
  `kroger_product`, `instacart_search`, `instacart_product`,
  `publix_search` and `publix_product` (Groceries), `amazon_offers`,
  `amazon_seller`, `costco_search`, `costco_product`, `flipkart_search`,
  `flipkart_product`, `lazada_search`, `lazada_product`, `allegro_search`,
  `allegro_product`, `falabella_search`, `falabella_product`,
  `magazineluiza_search` and `magazineluiza_product` (E-commerce),
  `google_ai_mode` and `google_lens` (Google), and `gemini` in a new AI
  category. 147 plugins in all.
- Dependency updates (`body-parser`, `fast-uri`) for `npm audit`.

## 0.8.1

- Skyscanner flights, hotels and car hire plugins: every input now has a
  description in `list_plugins` / `run_plugin` (origin and destination,
  entity IDs, dates, passengers, `max_polls`, `max_results` and the rest).
  Tool names and inputs are unchanged.

## 0.8.0

- 16 new site plugins in `list_plugins` / `run_plugin`: `google_hotels`,
  `google_hotels_property`, `google_news`, `google_ads_transparency` and
  `google_ads_transparency_advertisers` (Google), `shopee_search`,
  `shopee_product`, `taobao_search`, `taobao_product`, `smyths_inventory`,
  `smyths_details`, `smyths_search`, `smyths_category`, `wish_search` and
  `wish_product` (E-commerce), and `upwork_jobs` (Jobs). 124 plugins in all.
- `google_shopping`: its description lists the `currencyCode` and Google
  product ids (`productId`, `catalogId`, `offerId`) the results now carry.
- No tool names or inputs changed.

## 0.7.0

- `fetch_markdown` and `search_and_read` get the Markdown from the API
  (`/getPageSource` with `markdown=true` and `main_content_only`) instead of
  converting HTML here. The API converts the page as served, so text split
  across inline tags stays whole: a price `$<span>19</span><span>.99</span>`
  reads `$19.99`, where converting the API's prettified HTML gave `$ 19 .99`.
  Tool names, inputs and annotations are unchanged.
- The page header is now just `URL: ...`; the page's own heading opens the
  Markdown, since the API sends no page title.
- `turndown`, `turndown-plugin-gfm` and `linkedom` are no longer dependencies.

## 0.6.0

- Browser `steps` moved from `fetch_html` to a new tool, `browse_page`.
  Steps click, type and submit on the target website, so the tool that runs
  them is annotated as not read-only (`readOnlyHint: false`,
  `destructiveHint: true`); `fetch_html` and every other tool stay read-only.
  Clients that called `fetch_html` with `steps` call `browse_page` instead.

## 0.5.0

- New `fetch_markdown` tool: reads a page in a real browser and returns clean
  Markdown (main content, absolute links, no scripts, styles, navigation or
  footer; tables as GFM tables). Usually 2-25% the size of `fetch_html`'s HTML.
  `main_content_only: false` keeps the whole page.
- New `search_and_read` tool: a Google search plus its top 1-5 result pages as
  Markdown in one call, with Google's AI Overview when there is one and the
  other results as title, URL and snippet. Billed as one search plus one
  request per page read.
- The core tools (`fetch_html`, `list_elements`, `fetch_parsed`,
  `google_search`) now carry read-only tool annotations, as the plugin tools do.

## 0.4.0

- The 15 most-used site plugins are now tools of their own: `amazon_search`,
  `amazon_product`, `amazon_reviews`, `walmart_search`, `ebay_search`,
  `google_shopping`, `google_local`, `maps_place_details`, `google_images`,
  `youtube_search`, `youtube_transcript`, `zillow_search`, `indeed_jobs`,
  `trustpilot_reviews`, `booking_hotels`. Their parameters are in the tool
  schema, so a model calls them in one step. Every plugin, these included,
  still runs through `list_plugins` / `run_plugin`.

## 0.3.5

- Dependencies: `@modelcontextprotocol/sdk` 1.32.1 (GHSA-6qxp-vccf-f47h, fixed in
  1.31.0) and patched transitive `proxy-addr`, `fast-uri`, `hono`, `ip-address`
  and `qs`; `npm audit` is clean. No behaviour change.

## 0.3.4

- Plugin catalog follows SDK 0.12.0: `google_images` takes `time_range` (hour,
  day, week, month or year) or `date_from` / `date_to` (YYYY-MM-DD) to return
  only the images Google found in that period.

## 0.3.3

- Plugin catalog: the Temu plugins are no longer listed.

## 0.3.2

- Plugin catalog follows SDK 0.11.0: the YouTube comments, Telegram and Quora
  plugins are no longer listed.

## 0.3.1

- Plugin catalog: `tiktok_shop_search` keyword optional, `aldi_au_specials` takes
  `category` (a Special Buys drop date), `capterra_search` without `page`,
  `app_store_reviews` without `lang`.

## 0.3.0

- **Site plugins.** Two new tools: `list_plugins` lists ScrapeUnblocker's
  ready-made scrapers for specific sites (100+: e-commerce, groceries, travel,
  Google Trends / Shopping / Maps, search engines, real estate, vehicles,
  jobs, reviews, apps, YouTube, Spotify, SEO tools) with their parameters,
  and `run_plugin` runs one and returns its JSON. Two tools over a catalog
  rather than a tool per plugin, so the tool list stays small. Unknown or
  missing parameters come back as a clear message with the plugin's docs.
- Needs `scrapeunblocker` 0.10.0.

## 0.2.3

- **An empty parse returns the page.** When `fetch_parsed` reaches a page
  that holds no structured data, the API now answers HTTP 200 with
  `data_extracted: false` and the rendered HTML (billed like `fetch_html`),
  instead of the 422 `no_data_extracted` handled in 0.2.2. The tool says
  nothing could be extracted and returns that HTML, so no second
  `fetch_html` call is needed.

## 0.2.2

- **An empty parse is reported as such.** When `fetch_parsed` reaches a page
  that holds no structured data, the API now answers HTTP 422
  `no_data_extracted` (not billed, no HTML). The tool returns a plain result
  saying nothing could be extracted, that the call was not billed, and to use
  `fetch_html` for the page itself - instead of a generic HTTP 422 error.

## 0.2.1

- **A missing target page is reported as such.** When the page you asked for
  does not exist (the website answers HTTP 404 or 410), `fetch_html`,
  `list_elements` and `fetch_parsed` now return a plain result that says so -
  the target's own answer, billed, and not worth retrying - followed by the
  target's page, instead of a generic API error. Works with both the current
  API (a 404/410 with `X-Origin-Status`) and the earlier one (a 200 carrying
  `X-Origin-Status`).

## 0.2.0

- **Browser steps.** `fetch_html` now accepts an optional `steps` array: ordered
  browser actions (`wait_for`, `wait_for_text`, `wait`, `click`, `type`,
  `select`, `press_key`, `scroll`) that run in a real browser after the page
  loads, before the HTML is captured. Lets an agent accept cookie banners, click
  tabs, fill and submit forms, or scroll to trigger lazy loading, then get the
  resulting HTML. Steps run once (not idempotent); a failed step is surfaced
  clearly with the failing step, reason and the page HTML at that moment.
- **New `list_elements` tool.** Returns a JSON list of a page's notable elements
  with a ready-to-use `selector` for each (plus tag, text, name, id, type,
  placeholder, aria_label, href, ...). Read-only. It is the discovery half of
  interactive scraping: list elements, then build `steps` against those
  selectors.

## 0.1.4

- README now points Claude Code users at the official
  [Claude Code plugin](https://github.com/ScrapeUnblocker/claude-code-plugin),
  which installs this same server, prompts for the API key and stores it in the
  OS keychain, and adds a `/scrape-url` command plus reference skills. The
  `claude mcp add` route is still documented below it. No functional changes to
  the tools.

## 0.1.3

- README and registry links to scrapeunblocker.com now carry UTM parameters
  for traffic attribution. No functional changes to the tools.

## 0.1.2

- Use the DNS-verified `com.scrapeunblocker/*` namespace for the official MCP
  registry. No functional changes to the tools.

## 0.1.1

- Add `mcpName` and a `server.json` manifest so the package can be listed in the
  official MCP registry. No functional changes to the tools.

## 0.1.0

- Initial release.
- MCP server (stdio) exposing three tools backed by the ScrapeUnblocker API:
  - `fetch_html` - fully rendered HTML of any URL, anti-bot bypassed.
  - `fetch_parsed` - AI-parsed structured JSON for a page.
  - `google_search` - Google organic results as JSON.
- Per-user API key via the `SCRAPEUNBLOCKER_KEY` environment variable
  (`SCRAPEUNBLOCKER_API_KEY` also accepted).

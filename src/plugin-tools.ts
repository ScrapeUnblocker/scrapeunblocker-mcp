/**
 * The plugin tools: `list_plugins` finds a ready-made scraper for a site and
 * its parameters, `run_plugin` runs it and returns its JSON - or, for the
 * plugins in the compact views file, a short list unless `full` is set.
 *
 * Two tools over a catalog rather than one tool per plugin: a hundred tool
 * definitions would fill the model's context before the user asked anything.
 * A short list of the most-asked-for plugins (FEATURED_PLUGINS) also gets a
 * tool of its own, so a model reaches them in one call and MCP directories show
 * them; the rest stay behind list_plugins / run_plugin.
 * The catalog (./plugin-catalog.ts) is generated from the public OpenAPI spec;
 * this file is the same in scrapeunblocker-mcp and scrapeunblocker-mcp-remote.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { CATEGORIES as ALL_CATEGORIES, PLUGINS, type PluginInfo, type PluginParam } from "./plugin-catalog.js";
import { COMPACT_VIEWS } from "./compact-views.js";

/** Longest tool text returned; a bigger result is cut with a note. */
const MAX_OUTPUT_CHARS = 100_000;

const BY_NAME = new Map(PLUGINS.map((p) => [p.name, p]));
const NAMES = PLUGINS.map((p) => p.name) as [string, ...string[]];
const CATEGORIES = ALL_CATEGORIES as [string, ...string[]];

/**
 * Plugins registered as tools of their own, named as in the catalog. Every
 * extra tool costs context in every conversation, so keep this list short.
 * A name the catalog no longer has is skipped rather than breaking startup.
 */
export const FEATURED_PLUGINS = [
  "amazon_search",
  "amazon_product",
  "amazon_reviews",
  "walmart_search",
  "ebay_search",
  "google_shopping",
  "google_local",
  "maps_place_details",
  "google_images",
  "youtube_search",
  "youtube_transcript",
  "zillow_search",
  "indeed_jobs",
  "trustpilot_reviews",
  "booking_hotels",
];

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

export interface PluginToolsOptions {
  /** POST a plugin endpoint with these query parameters; resolves to its JSON. */
  call(path: string, params: Record<string, string | number | boolean | Array<string | number>>): Promise<unknown>;
  /** The tool text for a thrown error. */
  errorText(err: unknown): string;
  /** A result to answer with instead of calling the API (e.g. no account), or null. */
  blocked?(): ToolResult | null;
  /** Extra MCP annotations for both tools. */
  annotations?: Record<string, unknown>;
}

const text = (t: string, isError = false): ToolResult =>
  isError ? { content: [{ type: "text", text: t }], isError: true } : { content: [{ type: "text", text: t }] };

/** The plugin's API parameters plus the ones this server reads itself (compact-views.ts). */
function paramsOf(p: PluginInfo): PluginParam[] {
  return [...p.params, ...(COMPACT_VIEWS[p.name]?.params ?? [])];
}

function signature(p: PluginInfo): string {
  return `${p.name}(${paramsOf(p).map((q) => (q.required ? `${q.name}*` : q.name)).join(", ")})`;
}

function paramLine(q: PluginParam): string {
  const type = q.type === "array" ? `list of ${q.items ?? "string"}` : q.join ? `${q.type} or list` : q.type;
  const extras = [
    q.enum ? `one of: ${q.enum.join(", ")}` : "",
    q.default !== undefined ? `default: ${String(q.default)}` : "",
  ].filter(Boolean);
  const tail = extras.length ? ` (${extras.join("; ")})` : "";
  return `- ${q.name} (${type}${q.required ? ", required" : ""}) - ${q.description}${tail}`;
}

function details(p: PluginInfo): string {
  const fixed = Object.entries(p.fixed);
  return [
    `${p.name} - ${p.title}`,
    `Category: ${p.category}. Endpoint: POST ${p.path}` +
      (fixed.length ? ` (sets ${fixed.map(([k, v]) => `${k}=${v}`).join(", ")} itself)` : ""),
    "",
    p.description,
    "",
    "Parameters:",
    ...paramsOf(p).map(paramLine),
  ].join("\n");
}

function listing(plugins: PluginInfo[]): string {
  const lines: string[] = [];
  for (const category of CATEGORIES) {
    const group = plugins.filter((p) => p.category === category);
    if (!group.length) continue;
    lines.push(`## ${category}`);
    for (const p of group) lines.push(`- ${signature(p)} - ${p.title}`);
    lines.push("");
  }
  lines.push(
    "* = required. Call list_plugins with `name` for a plugin's full parameter docs, " +
      "then run_plugin with that name and `params`.",
  );
  return lines.join("\n");
}

type ParamValue = string | number | boolean | Array<string | number>;

/**
 * Check `params` against the plugin and shape list values the way the API reads them.
 * Returns the API's parameters and, apart, the ones this server reads itself.
 */
function prepare(
  p: PluginInfo,
  params: Record<string, ParamValue>,
): { api: Record<string, ParamValue>; own: Record<string, ParamValue> } | string {
  const ownNames = new Set((COMPACT_VIEWS[p.name]?.params ?? []).map((q) => q.name));
  const known = new Map(paramsOf(p).map((q) => [q.name, q]));
  const unknown = Object.keys(params).filter((k) => !known.has(k));
  if (unknown.length) {
    const fixed = unknown.filter((k) => k in p.fixed);
    if (fixed.length) return `${p.name} sets ${fixed.join(", ")} itself - leave it out.`;
    return `${p.name} has no parameter ${unknown.join(", ")}. Its parameters: ${[...known.keys()].join(", ")}.`;
  }
  const missing = p.params.filter((q) => q.required && (params[q.name] === undefined || params[q.name] === ""));
  if (missing.length) return `${p.name} needs ${missing.map((q) => q.name).join(", ")}.`;
  const out: Record<string, ParamValue> = { ...p.fixed };
  const own: Record<string, ParamValue> = {};
  for (const [key, value] of Object.entries(params)) {
    const q = known.get(key)!;
    if (ownNames.has(key)) own[key] = value;
    else if (q.join && Array.isArray(value)) out[key] = value.join(q.join);
    else if (q.type === "array" && !Array.isArray(value)) out[key] = [value as string | number];
    else out[key] = value;
  }
  return { api: out, own };
}

/** The tool text for a whole result, cut with a note when it is too long. */
function whole(p: PluginInfo, result: unknown): ToolResult {
  const body = JSON.stringify(result);
  if (body.length <= MAX_OUTPUT_CHARS) return text(body);
  const narrower = p.params.some((q) => q.name === "max_results") ? "fewer results (max_results)" : "a narrower search";
  return text(
    body.slice(0, MAX_OUTPUT_CHARS) +
      `\n\n[Cut at ${MAX_OUTPUT_CHARS} of ${body.length} characters; the JSON above is incomplete. ` +
      `Ask for ${narrower} to get the whole answer.]`,
  );
}

/** The zod type for one catalog parameter; list values are accepted where the API takes several. */
function paramType(q: PluginParam): z.ZodTypeAny {
  const scalar = (t: string | undefined): z.ZodTypeAny =>
    t === "integer" ? z.number().int() : t === "number" ? z.number() : t === "boolean" ? z.boolean() : z.string();
  let type: z.ZodTypeAny;
  if (q.type === "array") {
    const item = scalar(q.items);
    type = z.union([z.array(item), item]);
  } else if (q.enum && q.enum.length && q.enum.every((v) => typeof v === "string")) {
    type = z.enum(q.enum as [string, ...string[]]);
    if (q.join) type = z.union([type, z.array(type)]);
  } else {
    type = scalar(q.type);
    if (q.join) type = z.union([type, z.array(type)]);
  }
  const extras = [
    q.enum && !(q.enum.every((v) => typeof v === "string")) ? `One of: ${q.enum.join(", ")}.` : "",
    q.default !== undefined ? `Default: ${String(q.default)}.` : "",
  ].filter(Boolean);
  const description = [q.description, ...extras].filter(Boolean).join(" ");
  if (description) type = type.describe(description);
  return q.required ? type : type.optional();
}

export function registerPluginTools(server: McpServer, options: PluginToolsOptions): void {
  const annotations = { readOnlyHint: true, openWorldHint: true, destructiveHint: false, ...options.annotations };

  async function run(plugin: PluginInfo, raw: Record<string, ParamValue>): Promise<ToolResult> {
    const blocked = options.blocked?.();
    if (blocked) return blocked;
    const params = prepare(plugin, raw);
    if (typeof params === "string") return text(`${params}\n\n${details(plugin)}`, true);
    const view = COMPACT_VIEWS[plugin.name];
    const opts = { ...params.api, ...params.own };
    const invalid = view?.check?.(opts);
    if (invalid) return text(`${invalid}\n\n${details(plugin)}`, true);
    try {
      const result = await options.call(plugin.path, params.api);
      if (view && params.own.full !== true) {
        let short: unknown;
        try {
          short = view.compact(result, opts);
        } catch {
          short = undefined; // an answer of another shape (an error body, a changed site) goes out whole
        }
        if (short !== undefined) return text(JSON.stringify(short));
      }
      return whole(plugin, result);
    } catch (err) {
      return text(options.errorText(err), true);
    }
  }

  server.registerTool(
    "list_plugins",
    {
      title: "List site plugins",
      annotations: { title: "List site plugins", ...annotations },
      description:
        "List ScrapeUnblocker's ready-made site plugins: scrapers for specific sites that " +
        "return clean structured JSON (Amazon, Walmart, Target, eBay, Zillow, Redfin, " +
        "Booking.com, Airbnb, Indeed, Glassdoor, Google Trends / Shopping / Maps, YouTube, " +
        "Spotify, App Store, Google Play, Trustpilot, Yelp, Ahrefs, Semrush and 100+ more). " +
        "A plugin returns a site's data already parsed. Without arguments it lists every plugin with its parameters " +
        "(* = required); `category` or `search` narrow the list; `name` returns one " +
        "plugin's full parameter docs. Free - it calls nothing.",
      inputSchema: {
        name: z.string().optional().describe("A plugin name, for its full parameter docs."),
        category: z.enum(CATEGORIES).optional().describe("Only plugins in this category."),
        search: z
          .string()
          .optional()
          .describe("Only plugins whose name or description mentions this, e.g. 'zillow' or 'reviews'."),
      },
    },
    async (args) => {
      if (args.name) {
        const plugin = BY_NAME.get(args.name.trim());
        if (plugin) return text(details(plugin));
        return text(`No plugin named ${args.name}. Call list_plugins without a name for the list.`, true);
      }
      const needle = args.search?.toLowerCase().trim();
      const found = PLUGINS.filter(
        (p) =>
          (!args.category || p.category === args.category) &&
          (!needle ||
            [p.name, p.title, p.category, p.description].some((s) => s.toLowerCase().includes(needle))),
      );
      if (!found.length) return text(`No plugin matches. Categories: ${CATEGORIES.join(", ")}.`);
      if (found.length <= 3 && needle) return text(found.map(details).join("\n\n---\n\n"));
      return text(listing(found));
    },
  );

  server.registerTool(
    "run_plugin",
    {
      title: "Run a site plugin",
      annotations: { title: "Run a site plugin", ...annotations },
      description:
        "Run one ScrapeUnblocker site plugin and return its JSON - e.g. a Target or Walmart " +
        "search, a Zillow listing search, Google Trends for some keywords, an app's App Store " +
        "reviews. `params` uses the plugin's own parameter names (snake_case); a list value " +
        "is fine where a parameter takes several. Each run is billed like an API request; " +
        "listing plugins bill one unit per result page they fetch, so max_results sets the " +
        "cost.",
      inputSchema: {
        name: z.enum(NAMES).describe("The plugin to run, by its plugin name."),
        params: z
          .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.union([z.string(), z.number()]))]))
          .optional()
          .describe("The plugin's parameters, e.g. {\"query\": \"coffee maker\", \"max_results\": 20}."),
      },
    },
    async (args) => run(BY_NAME.get(args.name)!, args.params ?? {}),
  );

  for (const name of FEATURED_PLUGINS) {
    const plugin = BY_NAME.get(name);
    if (!plugin) continue;
    const shape = Object.fromEntries(paramsOf(plugin).map((q) => [q.name, paramType(q)]));
    server.registerTool(
      plugin.name,
      {
        title: plugin.title,
        annotations: { title: plugin.title, ...annotations },
        description:
          `${plugin.description} Returns JSON. Billed like an API request; listing plugins ` +
          "bill one unit per result page they fetch, so keep max_results modest.",
        inputSchema: shape,
      },
      async (args) => {
        const raw = Object.fromEntries(
          Object.entries(args as Record<string, unknown>).filter(([, v]) => v !== undefined),
        ) as Record<string, ParamValue>;
        return run(plugin, raw);
      },
    );
  }
}

/**
 * The `screenshot` tool: a page loaded in a real browser, returned as an image
 * (`/getPageSource` with `screenshot=true`).
 *
 * This file is identical in scrapeunblocker-mcp (src/screenshot-tool.ts) and
 * scrapeunblocker-mcp-remote (api/_lib/screenshotTool.ts); change both together.
 * Each server passes in how it calls the API and its own schema for a browser
 * step, so the file carries no auth or transport.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

/** The API gives up on a screenshot at 90 s; the rest covers the round trip. */
const SCREENSHOT_TIMEOUT_MS = 120_000;

/**
 * JPEG unless asked otherwise: the image goes into the model's context as
 * base64, and a page screenshot in JPEG is smaller than in PNG (often half the
 * size or less) while its text stays readable.
 */
const DEFAULT_FORMAT = "jpeg";

/**
 * The most the Claude API takes in one image: 8000 px a side and 5 MB of
 * base64. Some clients scale a larger image down before sending it on; one that
 * passes it on unchanged gets the model call refused, so a larger one comes
 * with a note.
 */
const CLIENT_MAX_SIDE_PX = 8000;
const CLIENT_MAX_BASE64 = 5 * 1024 * 1024;

type TextBlock = { type: "text"; text: string };
type ImageBlock = { type: "image"; data: string; mimeType: string };
type ToolResult = { content: (TextBlock | ImageBlock)[]; isError?: boolean };

/** `/getPageSource` query params; undefined ones are left out of the request. */
export type ScreenshotParams = Record<string, string | number | boolean | undefined>;

export interface ScreenshotToolOptions {
  /**
   * POST `/getPageSource` with `params` and return the response unread. Not
   * retried: steps act on the website.
   */
  post: (params: ScreenshotParams, signal: AbortSignal) => Promise<Response>;
  /** The server's schema for one browser step, as browse_page takes it. */
  stepSchema: z.ZodType;
  errorText: (err: unknown) => string;
  /** A result to answer with instead of calling the API (e.g. no account), or null. */
  blocked?: () => ToolResult | null;
}

function text(body: string, isError = false): ToolResult {
  return isError ? { content: [{ type: "text", text: body }], isError } : { content: [{ type: "text", text: body }] };
}

function size(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const TARGET_GONE = new Set([404, 410]);

/** The target's own 404/410 (the screenshot shows its error page), or null. */
function goneStatus(status: number, originStatus: string | null): number | null {
  const origin = Number(originStatus);
  if (TARGET_GONE.has(origin)) return origin;
  return TARGET_GONE.has(status) ? status : null;
}

/** A 422 answer as text: a failed or invalid step, or a parameter the API refused. */
function rejectionText(body: string): string {
  let parsed: Record<string, unknown> | null = null;
  try {
    const j = JSON.parse(body);
    if (j && typeof j === "object") parsed = j as Record<string, unknown>;
  } catch {
    // Not JSON: the raw body is reported below.
  }
  if (parsed?.error === "step_failed") {
    return (
      "Browser step failed" +
      (typeof parsed.step_index === "number" ? ` at index ${parsed.step_index}` : "") +
      (parsed.action ? ` (${parsed.action})` : "") +
      (parsed.selector ? ` on selector ${JSON.stringify(parsed.selector)}` : "") +
      `: ${String(parsed.reason ?? "unknown reason").replace(/\.+$/, "")}. No screenshot was taken.`
    );
  }
  if (parsed?.error === "invalid_steps") {
    const idx = parsed.step_index;
    return `Invalid steps: ${parsed.detail}` + (typeof idx === "number" ? ` (step ${idx})` : "") + ".";
  }
  if (typeof parsed?.detail === "string") {
    return `ScrapeUnblocker refused the request (HTTP 422): ${parsed.detail}`;
  }
  return `ScrapeUnblocker returned HTTP 422: ${body.slice(0, 500)}`;
}

export function registerScreenshotTool(server: McpServer, options: ScreenshotToolOptions): void {
  server.registerTool(
    "screenshot",
    {
      title: "Take a screenshot of a page",
      annotations: {
        title: "Take a screenshot of a page",
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
      description:
        "Load a web page in a real browser through the ScrapeUnblocker API " +
        "(https://docs.scrapeunblocker.com) and return a screenshot of it as an image, " +
        "with its size in pixels. Shows what the HTML does not: layout, images, charts " +
        "and content drawn on a canvas. The visible window by default, or the whole page " +
        "with `full_page` (cut at 16,000 px). Optional `steps` run before the shot " +
        "(accept a cookie banner, open a tab, scroll); steps act on the website and run " +
        "once. Billed as one request.",
      inputSchema: {
        url: z.string().url().describe("The absolute URL to open (http/https)."),
        full_page: z
          .boolean()
          .optional()
          .describe(
            "Capture the whole page instead of the visible window (default false). " +
              "A page taller than 16,000 px is cut there.",
          ),
        format: z
          .enum(["jpeg", "png"])
          .optional()
          .describe(
            "Image format (default 'jpeg'). 'jpeg' is smaller; 'png' is lossless, for " +
              "sharp text and exact colours, and larger.",
          ),
        proxy_country: z
          .string()
          .length(2)
          .optional()
          .describe("Optional ISO country code to route through, e.g. 'US'."),
        steps: z
          .array(options.stepSchema)
          .optional()
          .describe(
            "Optional browser actions, run in order after the page loads and before the " +
              "screenshot (click, type, select, press a key, scroll, wait). Runs once.",
          ),
      },
    },
    async (args) => {
      const blocked = options.blocked?.();
      if (blocked) return blocked;
      const format = args.format ?? DEFAULT_FORMAT;
      const fullPage = args.full_page ?? false;

      let response: Response;
      let body: Buffer;
      try {
        response = await options.post(
          {
            url: args.url,
            screenshot: true,
            screenshot_full_page: fullPage,
            screenshot_format: format,
            proxy_country: args.proxy_country,
            steps: args.steps && args.steps.length ? JSON.stringify(args.steps) : undefined,
          },
          AbortSignal.timeout(SCREENSHOT_TIMEOUT_MS),
        );
        body = Buffer.from(await response.arrayBuffer());
      } catch (err) {
        if (err instanceof Error && err.name === "TimeoutError") {
          return text(`No answer from ScrapeUnblocker within ${SCREENSHOT_TIMEOUT_MS / 1000} s.`, true);
        }
        return text(options.errorText(err), true);
      }

      const contentType = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
      const gone = goneStatus(response.status, response.headers.get("x-origin-status"));
      if (!(response.ok || gone !== null) || !contentType.startsWith("image/")) {
        const answer = body.toString("utf8");
        if (response.status === 422) return text(rejectionText(answer), true);
        return text(`ScrapeUnblocker returned HTTP ${response.status}: ${answer.slice(0, 500)}`, true);
      }

      const width = Number(response.headers.get("x-screenshot-width")) || 0;
      const height = Number(response.headers.get("x-screenshot-height")) || 0;
      const clipped = (response.headers.get("x-screenshot-clipped") ?? "").toLowerCase() === "true";
      const mimeType = contentType === "image/png" || contentType === "image/jpeg" ? contentType : `image/${format}`;
      const label = mimeType === "image/png" ? "PNG" : "JPEG";
      const area = !fullPage
        ? "the visible window"
        : clipped
          ? `the whole page, cut at ${height} px (the page is longer)`
          : "the whole page";
      const lines = [
        `Screenshot of ${args.url}: ` +
          (width && height ? `${width} x ${height} px, ` : "") +
          `${label}, ${size(body.length)}, ${area}.`,
      ];
      if (gone !== null) {
        lines.push(
          `The target answered HTTP ${gone} (${gone === 410 ? "Gone" : "Not Found"}): the screenshot ` +
            "shows its own error page. The call was billed, and retrying returns the same result.",
        );
      }

      const data = body.toString("base64");
      const smaller = [fullPage ? "without full_page" : "", label === "PNG" ? "as JPEG" : ""]
        .filter(Boolean)
        .join(" or ");
      if (width > CLIENT_MAX_SIDE_PX || height > CLIENT_MAX_SIDE_PX || data.length > CLIENT_MAX_BASE64) {
        lines.push(
          `The image is larger than some model clients take in one image (${CLIENT_MAX_SIDE_PX} px ` +
            `a side, ${size(CLIENT_MAX_BASE64)} encoded): some scale it down, others refuse it.` +
            (smaller ? ` A screenshot ${smaller} is smaller.` : ""),
        );
      }
      return {
        content: [
          { type: "text", text: lines.join("\n") },
          { type: "image", data, mimeType },
        ],
      };
    },
  );
}

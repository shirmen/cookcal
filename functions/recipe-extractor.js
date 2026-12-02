import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { Agent } from "undici";
import ipaddr from "ipaddr.js";

const MAX_HTML_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 5;

export class ExtractionError extends Error {
  constructor(message, statusCode = 422, code = "EXTRACTION_FAILED") {
    super(message);
    this.name = "ExtractionError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

function isPublicAddress(address) {
  try {
    return ipaddr.parse(address).range() === "unicast";
  } catch {
    return false;
  }
}

export async function resolvePublicUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    throw new ExtractionError(
      "Request body must include a non-empty 'url' string.",
      400,
      "INVALID_URL",
    );
  }

  let url;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new ExtractionError("Invalid URL format.", 400, "INVALID_URL");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ExtractionError(
      "Only http and https URLs are supported.",
      400,
      "UNSUPPORTED_PROTOCOL",
    );
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (
    url.username ||
    url.password ||
    url.port ||
    !hostname ||
    isIP(hostname) ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new ExtractionError(
      "Requests to local, private, or unsupported addresses are not allowed.",
      400,
      "BLOCKED_HOST",
    );
  }

  let addresses;
  try {
    addresses = await lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new ExtractionError("Could not resolve the recipe website.", 502, "DNS_LOOKUP_FAILED");
  }

  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new ExtractionError(
      "Requests to local or private network addresses are not allowed.",
      400,
      "BLOCKED_HOST",
    );
  }

  url.hostname = hostname;
  return { url: url.toString(), hostname, addresses };
}

function createPinnedAgent(hostname, addresses) {
  return new Agent({
    connect: {
      lookup(requestedHost, options, callback) {
        if (typeof options === "function") {
          callback = options;
          options = {};
        }
        if (requestedHost.toLowerCase().replace(/\.$/, "") !== hostname) {
          callback(new Error("Unexpected hostname during recipe fetch."));
          return;
        }
        if (options?.all) callback(null, addresses);
        else callback(null, addresses[0].address, addresses[0].family);
      },
    },
  });
}

async function readHtml(response) {
  const contentLength = Number(response.headers.get("content-length"));
  if (contentLength > MAX_HTML_BYTES) {
    throw new ExtractionError("The recipe page is too large to import.", 502, "PAGE_TOO_LARGE");
  }

  const reader = response.body?.getReader();
  if (!reader) return "";

  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_HTML_BYTES) {
      await reader.cancel();
      throw new ExtractionError("The recipe page is too large to import.", 502, "PAGE_TOO_LARGE");
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, size).toString("utf8");
}

async function fetchOnce(url, signal) {
  const { url: safeUrl, hostname, addresses } = await resolvePublicUrl(url);
  const dispatcher = createPinnedAgent(hostname, addresses);
  try {
    const response = await fetch(safeUrl, {
      dispatcher,
      signal,
      redirect: "manual",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location) {
        throw new ExtractionError("The recipe website returned an invalid redirect.", 502, "INVALID_REDIRECT");
      }
      return { redirect: new URL(location, safeUrl).toString() };
    }

    if (!response.ok) {
      await response.body?.cancel();
      throw new ExtractionError(
        `Upstream server responded with HTTP ${response.status} (${response.statusText}).`,
        502,
        "UPSTREAM_HTTP_ERROR",
      );
    }

    return { html: await readHtml(response) };
  } finally {
    await dispatcher.close();
  }
}

async function fetchHtml(url, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let currentUrl = url;
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
      const result = await fetchOnce(currentUrl, controller.signal);
      if (!result.redirect) return result.html;
      if (redirects === MAX_REDIRECTS) {
        throw new ExtractionError("The recipe website redirected too many times.", 502, "TOO_MANY_REDIRECTS");
      }
      currentUrl = result.redirect;
    }
    throw new ExtractionError("The recipe website redirected too many times.", 502, "TOO_MANY_REDIRECTS");
  } catch (error) {
    if (error instanceof ExtractionError) throw error;
    if (error.name === "AbortError") {
      throw new ExtractionError(`Timed out after ${timeoutMs}ms while fetching the URL.`, 504, "FETCH_TIMEOUT");
    }
    throw new ExtractionError(`Failed to fetch URL: ${error.message}`, 502, "FETCH_ERROR");
  } finally {
    clearTimeout(timer);
  }
}

function decodeHtmlEntities(value = "") {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)));
}

function stripTags(value = "") {
  return decodeHtmlEntities(value.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function isRecipeType(typeField) {
  const types = Array.isArray(typeField) ? typeField : [typeField];
  return types.some((type) => typeof type === "string" && type.toLowerCase().includes("recipe"));
}

function findRecipeNode(node) {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findRecipeNode(item);
      if (found) return found;
    }
    return null;
  }
  if (isRecipeType(node["@type"])) return node;
  for (const value of Object.values(node)) {
    if (value && typeof value === "object") {
      const found = findRecipeNode(value);
      if (found) return found;
    }
  }
  return null;
}

export function extractJsonLdRecipes(html) {
  const scriptRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  const recipes = [];
  let match;

  while ((match = scriptRegex.exec(html)) !== null) {
    const rawJson = decodeHtmlEntities(match[1]).trim();
    if (!rawJson) continue;
    try {
      const recipe = findRecipeNode(JSON.parse(rawJson));
      if (recipe) recipes.push(recipe);
    } catch {
      // Ignore malformed JSON-LD blocks and continue searching.
    }
  }
  return recipes;
}

function normalizeInstructions(rawInstructions) {
  const steps = [];
  function walk(item) {
    if (typeof item === "string") {
      const cleaned = stripTags(item);
      if (cleaned) steps.push(cleaned);
    } else if (Array.isArray(item)) {
      item.forEach(walk);
    } else if (item && typeof item === "object") {
      if (Array.isArray(item.itemListElement)) item.itemListElement.forEach(walk);
      else if (item.text || item.name) walk(item.text || item.name);
    }
  }
  walk(rawInstructions);
  return steps;
}

function normalizeImage(rawImage) {
  if (typeof rawImage === "string") return rawImage;
  if (Array.isArray(rawImage)) return rawImage.map(normalizeImage).find(Boolean) || "";
  if (rawImage && typeof rawImage === "object") return rawImage.url || rawImage.contentUrl || "";
  return "";
}

export function formatRecipe(raw) {
  return {
    name: raw.name ? stripTags(String(raw.name)) : "",
    image: normalizeImage(raw.image),
    ingredients: Array.isArray(raw.recipeIngredient)
      ? raw.recipeIngredient.map((ingredient) => stripTags(String(ingredient))).filter(Boolean)
      : [],
    instructions: normalizeInstructions(raw.recipeInstructions),
  };
}

export async function extractRecipeFromUrl(url) {
  const html = await fetchHtml(url);
  const candidates = extractJsonLdRecipes(html);
  if (!candidates.length) {
    throw new ExtractionError(
      "No Schema.org Recipe JSON-LD found on this page.",
      422,
      "RECIPE_NOT_FOUND",
    );
  }
  return formatRecipe(candidates[0]);
}

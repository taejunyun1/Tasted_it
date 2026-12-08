import { z } from "zod";

const KAKAO_KEYWORD_SEARCH_URL = "https://dapi.kakao.com/v2/local/search/keyword.json";
const KAKAO_CATEGORY_SEARCH_URL = "https://dapi.kakao.com/v2/local/search/category.json";
const KAKAO_BLOG_SEARCH_URL = "https://dapi.kakao.com/v2/search/blog";
const KAKAO_CAFE_SEARCH_URL = "https://dapi.kakao.com/v2/search/cafe";
const KAKAO_VCLIP_SEARCH_URL = "https://dapi.kakao.com/v2/search/vclip";
const KAKAO_IMAGE_SEARCH_URL = "https://dapi.kakao.com/v2/search/image";
const KAKAO_SEARCH_TIMEOUT_MS = 3_000;
const KAKAO_SEARCH_SIZE = 5;
const KAKAO_SEARCH_MAX_SIZE = 15;
const KAKAO_CATEGORY_SEARCH_SIZE = 15;
const KAKAO_BLOG_SEARCH_SIZE = 5;
const KAKAO_MAX_RADIUS_METERS = 1_000;

const candidateSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  categoryGroupCode: z.string(),
  address: z.string(),
  roadAddress: z.string(),
  longitude: z.number().finite(),
  latitude: z.number().finite(),
  phone: z.string().nullable(),
  placeUrl: z.string().optional(),
}).strict();

const responseSchema = z.object({
  documents: z.array(candidateSchema),
}).strict();

export type KakaoPlaceCandidate = z.infer<typeof candidateSchema>;

const blogCandidateSchema = z.object({
  title: z.string(),
  contents: z.string(),
  url: z.string().min(1),
  thumbnail: z.string(),
  datetime: z.string().min(1),
}).strict();

const blogResponseSchema = z.object({
  documents: z.array(blogCandidateSchema).max(KAKAO_BLOG_SEARCH_SIZE),
}).strict();

export type KakaoBlogCandidate = {
  title: string;
  contents: string;
  url: string;
  thumbnail: string | null;
  datetime: string;
};

export type KakaoBlogSearchResult = {
  documents: KakaoBlogCandidate[];
};

const imageCandidateSchema = z.object({
  collection: z.string(),
  datetime: z.string().min(1),
  display_sitename: z.string(),
  doc_url: z.string().min(1),
  image_url: z.string().min(1),
  thumbnail_url: z.string(),
  width: z.number(),
  height: z.number(),
}).strict();

const imageResponseSchema = z.object({
  documents: z.array(imageCandidateSchema).max(KAKAO_BLOG_SEARCH_SIZE),
}).strict();

export type KakaoImageCandidate = {
  collection: string;
  datetime: string;
  displaySitename: string;
  docUrl: string;
  imageUrl: string;
  width: number;
  height: number;
};

export type KakaoImageSearchResult = {
  documents: KakaoImageCandidate[];
};


export class KakaoLocalError extends Error {
  readonly code: string;
  readonly retryable: boolean;

  constructor(code: string, retryable = false) {
    super(code);
    this.name = "KakaoLocalError";
    this.code = code;
    this.retryable = retryable;
  }
}

export type KakaoPlaceSearchResult = {
  documents: KakaoPlaceCandidate[];
};

export async function searchKakaoPlaces(input: {
  apiKey: string;
  query: string;
  longitude: number;
  latitude: number;
  radius?: number;
  size?: number;
  includePlaceUrl?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<KakaoPlaceSearchResult> {
  if (!validInput(input)) throw new KakaoLocalError("KAKAO_REQUEST_INVALID");

  const url = new URL(KAKAO_KEYWORD_SEARCH_URL);
  url.search = new URLSearchParams({
    query: input.query,
    x: String(input.longitude),
    y: String(input.latitude),
    radius: String(normalizedRadius(input.radius)),
    size: String(normalizedSize(input.size)),
  }).toString();
  return requestKakaoPlaces(url, input);
}

export async function searchKakaoPlacesByCategory(input: {
  apiKey: string;
  categoryGroupCode: "FD6" | "CE7";
  longitude: number;
  latitude: number;
  radius?: number;
  includePlaceUrl?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<KakaoPlaceSearchResult> {
  if (!input.apiKey.trim() || !Number.isFinite(input.longitude) || !Number.isFinite(input.latitude)
    || (input.radius !== undefined && (!Number.isFinite(input.radius) || input.radius <= 0))) {
    throw new KakaoLocalError("KAKAO_REQUEST_INVALID");
  }

  const url = new URL(KAKAO_CATEGORY_SEARCH_URL);
  url.search = new URLSearchParams({
    category_group_code: input.categoryGroupCode,
    x: String(input.longitude),
    y: String(input.latitude),
    radius: String(normalizedRadius(input.radius)),
    size: String(KAKAO_CATEGORY_SEARCH_SIZE),
    sort: "distance",
  }).toString();
  return requestKakaoPlaces(url, input);
}

async function requestKakaoPlaces(url: URL, input: {
  apiKey: string;
  includePlaceUrl?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<KakaoPlaceSearchResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), KAKAO_SEARCH_TIMEOUT_MS);
  try {
    let response: Response;
    try {
      response = await (input.fetchImpl ?? fetch)(url.toString(), {
        headers: { Authorization: `KakaoAK ${input.apiKey}` },
        signal: controller.signal,
      });
    } catch {
      if (controller.signal.aborted) throw new KakaoLocalError("KAKAO_REQUEST_TIMEOUT");
      throw new KakaoLocalError("KAKAO_REQUEST_FAILED");
    }

    if (!response.ok) throw httpError(response.status);

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      if (controller.signal.aborted) throw new KakaoLocalError("KAKAO_REQUEST_TIMEOUT");
      throw new KakaoLocalError("KAKAO_RESPONSE_INVALID");
    }

    const parsed = responseSchema.safeParse(projectResponse(body, input.includePlaceUrl === true));
    if (!parsed.success) throw new KakaoLocalError("KAKAO_RESPONSE_INVALID");
    return parsed.data;
  } finally {
    clearTimeout(timeout);
  }
}

export async function searchKakaoBlogPosts(input: {
  apiKey: string;
  query: string;
  fetchImpl?: typeof fetch;
}): Promise<KakaoBlogSearchResult> {
  return searchKakaoDocuments(KAKAO_BLOG_SEARCH_URL, input);
}

export async function searchKakaoCafePosts(input: {
  apiKey: string;
  query: string;
  fetchImpl?: typeof fetch;
}): Promise<KakaoBlogSearchResult> {
  return searchKakaoDocuments(KAKAO_CAFE_SEARCH_URL, input);
}

export async function searchKakaoVclipPosts(input: {
  apiKey: string;
  query: string;
  fetchImpl?: typeof fetch;
}): Promise<KakaoBlogSearchResult> {
  return searchKakaoDocuments(KAKAO_VCLIP_SEARCH_URL, input);
}

export async function searchKakaoImagePosts(input: {
  apiKey: string;
  query: string;
  fetchImpl?: typeof fetch;
}): Promise<KakaoImageSearchResult> {
  if (!input.apiKey.trim() || !input.query.trim() || input.query.length > 240) throw new KakaoLocalError("KAKAO_REQUEST_INVALID");
  const url = new URL(KAKAO_IMAGE_SEARCH_URL);
  url.search = new URLSearchParams({
    query: input.query,
    sort: "accuracy",
    page: "1",
    size: String(KAKAO_BLOG_SEARCH_SIZE),
  }).toString();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), KAKAO_SEARCH_TIMEOUT_MS);
  try {
    let response: Response;
    try {
      response = await (input.fetchImpl ?? fetch)(url.toString(), {
        headers: { Authorization: `KakaoAK ${input.apiKey}` },
        signal: controller.signal,
      });
    } catch {
      if (controller.signal.aborted) throw new KakaoLocalError("KAKAO_REQUEST_TIMEOUT");
      throw new KakaoLocalError("KAKAO_REQUEST_FAILED");
    }
    if (!response.ok) throw httpError(response.status);
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      if (controller.signal.aborted) throw new KakaoLocalError("KAKAO_REQUEST_TIMEOUT");
      throw new KakaoLocalError("KAKAO_RESPONSE_INVALID");
    }
    const parsed = imageResponseSchema.safeParse(body);
    if (!parsed.success) throw new KakaoLocalError("KAKAO_RESPONSE_INVALID");
    return {
      documents: parsed.data.documents.map((document) => ({
        collection: document.collection.trim(),
        datetime: document.datetime,
        displaySitename: document.display_sitename.trim(),
        docUrl: document.doc_url.trim(),
        imageUrl: document.image_url.trim(),
        width: document.width,
        height: document.height,
      })),
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function searchKakaoDocuments(endpoint: string, input: {
  apiKey: string;
  query: string;
  fetchImpl?: typeof fetch;
}): Promise<KakaoBlogSearchResult> {
  if (!input.apiKey.trim() || !input.query.trim() || input.query.length > 240) throw new KakaoLocalError("KAKAO_REQUEST_INVALID");
  const url = new URL(endpoint);
  url.search = new URLSearchParams({
    query: input.query,
    sort: "accuracy",
    page: "1",
    size: String(KAKAO_BLOG_SEARCH_SIZE),
  }).toString();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), KAKAO_SEARCH_TIMEOUT_MS);
  try {
    let response: Response;
    try {
      response = await (input.fetchImpl ?? fetch)(url.toString(), {
        headers: { Authorization: `KakaoAK ${input.apiKey}` },
        signal: controller.signal,
      });
    } catch {
      if (controller.signal.aborted) throw new KakaoLocalError("KAKAO_REQUEST_TIMEOUT");
      throw new KakaoLocalError("KAKAO_REQUEST_FAILED");
    }
    if (!response.ok) throw httpError(response.status);
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      if (controller.signal.aborted) throw new KakaoLocalError("KAKAO_REQUEST_TIMEOUT");
      throw new KakaoLocalError("KAKAO_RESPONSE_INVALID");
    }
    const parsed = blogResponseSchema.safeParse(projectBlogResponse(body));
    if (!parsed.success) throw new KakaoLocalError("KAKAO_RESPONSE_INVALID");
    return {
      documents: parsed.data.documents.map((document) => ({
        title: stripMarkup(document.title).trim(),
        contents: stripMarkup(document.contents).trim(),
        url: document.url.trim(),
        thumbnail: document.thumbnail.trim() ? document.thumbnail.trim() : null,
        datetime: document.datetime,
      })),
    };
  } finally {
    clearTimeout(timeout);
  }
}

function validInput(input: { apiKey: string; query: string; longitude: number; latitude: number; radius?: number }) {
  return input.apiKey.trim().length > 0
    && input.query.trim().length > 0
    && Number.isFinite(input.longitude)
    && Number.isFinite(input.latitude)
    && (input.radius === undefined || (Number.isFinite(input.radius) && input.radius > 0));
}

function normalizedRadius(radius: number | undefined) {
  return Math.min(KAKAO_MAX_RADIUS_METERS, Math.round(radius ?? KAKAO_MAX_RADIUS_METERS));
}

function normalizedSize(size: number | undefined) {
  return Math.min(KAKAO_SEARCH_MAX_SIZE, Math.max(1, Math.round(size ?? KAKAO_SEARCH_SIZE)));
}

function httpError(status: number) {
  if (status === 429) return new KakaoLocalError("KAKAO_RATE_LIMITED", true);
  if (status >= 500 && status <= 599) return new KakaoLocalError("KAKAO_SERVER_ERROR", true);
  if (status === 401 || status === 403) return new KakaoLocalError("KAKAO_AUTH_FAILED");
  return new KakaoLocalError("KAKAO_REQUEST_FAILED");
}

function projectResponse(body: unknown, includePlaceUrl = false) {
  if (!body || typeof body !== "object" || !("documents" in body) || !Array.isArray(body.documents)) return body;
  return {
    documents: body.documents.map((document) => {
      if (!document || typeof document !== "object") return document;
      const value = document as Record<string, unknown>;
      return {
        id: value.id,
        name: value.place_name,
        categoryGroupCode: value.category_group_code,
        address: value.address_name,
        roadAddress: value.road_address_name,
        longitude: numberValue(value.x),
        latitude: numberValue(value.y),
        phone: typeof value.phone === "string" && value.phone.trim() ? value.phone : null,
        ...(includePlaceUrl && typeof value.place_url === "string" ? { placeUrl: value.place_url } : {}),
      };
    }),
  };
}

function projectBlogResponse(body: unknown) {
  if (!body || typeof body !== "object" || !("documents" in body) || !Array.isArray(body.documents)) return body;
  return {
    documents: body.documents.map((document) => {
      if (!document || typeof document !== "object") return document;
      const value = document as Record<string, unknown>;
      return {
        title: value.title,
        contents: typeof value.contents === "string" ? value.contents : "",
        url: value.url,
        thumbnail: typeof value.thumbnail === "string" ? value.thumbnail : "",
        datetime: value.datetime,
      };
    }),
  };
}

function stripMarkup(value: string) {
  return value.replace(/<[^>]+>/g, "");
}

function numberValue(value: unknown) {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim()) return Number(value);
  return value;
}

const KAKAO_ADDRESS_SEARCH_URL = "https://dapi.kakao.com/v2/local/search/address.json";

export async function searchKakaoAddress(input: {
  apiKey: string;
  query: string;
  fetchImpl?: typeof fetch;
}): Promise<{ longitude: number; latitude: number } | null> {
  if (!input.apiKey.trim() || !input.query.trim()) throw new KakaoLocalError("KAKAO_REQUEST_INVALID");
  const url = new URL(KAKAO_ADDRESS_SEARCH_URL);
  url.search = new URLSearchParams({ query: input.query, size: "1" }).toString();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), KAKAO_SEARCH_TIMEOUT_MS);
  try {
    let response: Response;
    try {
      response = await (input.fetchImpl ?? fetch)(url.toString(), { headers: { Authorization: `KakaoAK ${input.apiKey}` }, signal: controller.signal });
    } catch {
      if (controller.signal.aborted) throw new KakaoLocalError("KAKAO_REQUEST_TIMEOUT");
      throw new KakaoLocalError("KAKAO_REQUEST_FAILED");
    }
    if (!response.ok) throw httpError(response.status);
    const body = await response.json();
    const first = (body as { documents?: Array<{ x?: unknown; y?: unknown }> })?.documents?.[0];
    const x = numberValue(first?.x), y = numberValue(first?.y);
    return typeof x === "number" && Number.isFinite(x) && typeof y === "number" && Number.isFinite(y) ? { longitude: x, latitude: y } : null;
  } finally {
    clearTimeout(timeout);
  }
}

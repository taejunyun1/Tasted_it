const CANONICAL_HOST = "retaste.dev";
const REDIRECT_HOSTS = new Set([`www.${CANONICAL_HOST}`]);

/** www 등 별칭 호스트를 canonical apex로 영구 리다이렉트. 해당 없으면 null. */
export function canonicalHostRedirect(request: Request): Response | null {
  const url = new URL(request.url);
  if (!REDIRECT_HOSTS.has(url.hostname)) return null;
  url.hostname = CANONICAL_HOST;
  url.protocol = "https:";
  return new Response(null, { status: 301, headers: { location: url.href } });
}

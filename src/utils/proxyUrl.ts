/** Builds the app proxy URL that fetches `url` from the server side. */
export function proxyFetchUrl(url: string, referer?: string): string {
  const params = new URLSearchParams({ url });
  if (referer) params.set("referer", referer);
  return `/api/proxy?${params.toString()}`;
}

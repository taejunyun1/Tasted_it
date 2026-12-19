export type PlaceIdentity = { id: string; name: string; address: string };

export type PlacePhotoOriginalSource = {
  url: string;
  publisher: string;
  disclosure?: string;
  imageUrl?: string;
  extraImageUrls?: readonly string[];
  mediaKind?: "video";
  embed?: { provider: "threads" | "youtube"; url: string };
};
export type PlaceVisualFlags = { threads?: string; youtube?: string };

export function allowsPlaceVisualFrames(pathname: string) {
  return pathname === "/" || /^\/(?:places|maps)(?:\/|$)/u.test(pathname);
}

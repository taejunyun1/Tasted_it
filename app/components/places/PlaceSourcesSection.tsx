import type { PlaceVerifiedSource } from "../../features/poi-media/photo-original-sources";
import { VISUAL_IMAGE_OBJECT_POSITIONS } from "../../features/poi-media/visual-image-focal-points";

type SourceItem = PlaceVerifiedSource & { key: string; visualKind?: "photo" };

function mediaLabel(source: PlaceVerifiedSource & { visualKind?: "photo" }) {
  if (source.mediaKind === "video") return "영상";
  if (source.imageUrl || source.visualKind === "photo") return "사진";
  return "링크";
}

export function PlaceSourcesSection({ sources, instagramPostUrl, instagramMediaKind, primaryUrl }: { sources: PlaceVerifiedSource[]; instagramPostUrl?: string | null; instagramMediaKind?: "photo" | "video" | null; primaryUrl?: string | null }) {
  const items: SourceItem[] = [];
  const seen = new Set<string>();
  for (const source of sources) {
    if (seen.has(source.url)) continue;
    seen.add(source.url);
    items.push({ ...source, key: source.url });
  }
  if (instagramPostUrl && !seen.has(instagramPostUrl)) {
    seen.add(instagramPostUrl);
    items.push({ publisher: "Instagram · 게시물", url: instagramPostUrl, mediaKind: instagramMediaKind === "video" ? "video" : undefined, key: instagramPostUrl, ...(instagramMediaKind === "photo" ? { visualKind: "photo" as const } : {}) });
  }
  if (!items.length) return null;
  const additionalCount = items.filter((item) => item.url !== primaryUrl).length;
  return <section className="place-sources" aria-labelledby="place-sources-title">
    <h2 id="place-sources-title" className="text-sm font-semibold">출처 모음 <span className="font-normal text-neutral-500">{items.length}곳</span></h2>
    <p className="text-xs text-neutral-600">사진·영상 등 시각자료와 장소 정보의 검증된 원출처입니다.{additionalCount > 0 ? " 주요 시각자료 외 추가 출처도 함께 확인할 수 있어요." : ""}</p>
    <ul className="mt-2 space-y-2">
      {items.map((item) => <li key={item.key} className="flex min-h-11 items-center gap-3 rounded-md border border-neutral-200 bg-white px-3 py-2">
        {item.imageUrl && <span className="flex shrink-0 gap-1">
          <img src={item.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-11 w-11 rounded-sm object-cover" style={VISUAL_IMAGE_OBJECT_POSITIONS[item.imageUrl] ? { objectPosition: VISUAL_IMAGE_OBJECT_POSITIONS[item.imageUrl] } : undefined} />
          {item.extraImageUrls?.slice(0, 2).map((extraUrl) => <img key={extraUrl} src={extraUrl} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-11 w-11 rounded-sm object-cover" style={VISUAL_IMAGE_OBJECT_POSITIONS[extraUrl] ? { objectPosition: VISUAL_IMAGE_OBJECT_POSITIONS[extraUrl] } : undefined} />)}
        </span>}
        <div className="min-w-0 flex-1 text-xs [overflow-wrap:anywhere]">
          <span className="font-medium">{item.publisher}</span>
          <span className="text-neutral-500"> · {mediaLabel(item)}{item.disclosure ? ` · ${item.disclosure}` : ""}{item.url === primaryUrl ? " · 대표" : ""}</span>
        </div>
        <a href={item.url} target="_blank" rel="noopener" referrerPolicy="strict-origin" className="inline-flex min-h-11 shrink-0 items-center text-xs underline! underline-offset-4">출처</a>
      </li>)}
    </ul>
  </section>;
}

import type { PlaceDetail } from "../../features/places/place.types";
import "../../styles/place-information.css";

const weekdays = ["일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"];

export function PlaceInformation({ place, phoneLicenseVerified = false }: { place: PlaceDetail; phoneLicenseVerified?: boolean }) {
  const hours = place.operatingHours ?? [];
  const observed = hours.length ? undefined : place.observedHours;
  return <>
    <dl className="place-information">
      <div><dt>주소</dt><dd>{place.address}</dd></div>
      <div><dt>전화</dt><dd>{place.phone?.trim() || (place.observedPhone ? <>{place.observedPhone.phone}{" "}<span className="place-information-source">· 출처: <a href={place.observedPhone.sourceUrl} target="_blank" rel="noopener" referrerPolicy="strict-origin">{place.observedPhone.sourcePublisher}</a>{place.observedPhone.publishedOn ? `(${place.observedPhone.publishedOn} 게시)` : ""} 기준</span></> : "정보 미제공")}{place.phone?.trim() && phoneLicenseVerified ? <span className="place-information-source"> · 공공데이터 인허가 정보</span> : null}</dd></div>
      <div><dt>주차</dt><dd>{place.parkingSummary?.trim() || (place.observedParking ? <>{place.observedParking.labels.join(", ")}{" "}<span className="place-information-source">· 출처: <a href={place.observedParking.sourceUrl} target="_blank" rel="noopener" referrerPolicy="strict-origin">{place.observedParking.sourcePublisher}</a>{place.observedParking.publishedOn ? `(${place.observedParking.publishedOn} 게시)` : ""} 기준</span></> : "정보 미확인")}</dd></div>
      <div><dt>장소 정보 확인일</dt><dd>{place.informationVerifiedOn ? <time dateTime={place.informationVerifiedOn}>{place.informationVerifiedOn}</time> : "확인 기록 없음"}</dd></div>
      <div><dt>영업시간</dt><dd>{hours.length ? <ul>{hours.map((day) => <li key={day.weekday}>
        <span>{weekdays[day.weekday]} {day.summary}</span>
        {day.verifiedOn && <> · <time dateTime={day.verifiedOn}>{day.verifiedOn}</time> 확인</>}
      </li>)}</ul> : observed ? <ul>{observed.days.map((day) => <li key={day.weekday}>
        <span>{weekdays[day.weekday]} {day.summary}</span>
      </li>)}</ul> : "정보 미확인"}
      {!hours.length && observed ? <span className="place-information-source"> · 출처: <a href={observed.sourceUrl} target="_blank" rel="noopener" referrerPolicy="strict-origin">{observed.sourcePublisher}</a>{observed.publishedOn ? `(${observed.publishedOn} 게시)` : ""} 기준</span> : null}</dd></div>
    </dl>
    <p className="place-information-note">{(hours.length > 0 || (observed && observed.days.length < 7)) && "표시되지 않은 요일의 영업시간은 미확인입니다. "}{(observed || place.observedParking || place.observedPhone) ? "출처가 표시된 정보는 공개된 방문 후기 등 출처에 게시된 내용으로, 실제와 다를 수 있습니다. " : ""}확인일 이후 정보가 달라질 수 있어요. 현재 영업 여부는 방문 전에 매장에 확인해 주세요.</p>
  </>;
}

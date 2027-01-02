import { useState } from "react";
import { Form } from "react-router";

import { REVIEW_BATCH_MAX } from "../../features/places/place-review-io";
import type { ReviewStage } from "../../features/places/place-review-pipeline";
import type { PlaceReviewQueueRow } from "../../features/places/place-review-query.server";
import { PlaceReviewCard } from "./PlaceReviewCard";

export function PlaceReviewExcludedList({ rows, expectedStage }: { rows: PlaceReviewQueueRow[]; expectedStage: ReviewStage }) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const selected = rows.filter((row) => selectedIds.includes(row.workItemId));
  const toggle = (id: string) => setSelectedIds((current) => current.includes(id)
    ? current.filter((item) => item !== id)
    : selected.length >= REVIEW_BATCH_MAX ? current : [...current, id]);

  return <Form method="post" className="place-review-batch-form">
    <input type="hidden" name="expectedStage" value={expectedStage} />
    {selected.map((row) => <input key={row.workItemId} type="hidden" name="workItem" value={`${row.workItemId}|${row.stageVersion}`} />)}
    <div className="place-review-selection-bar">
      <strong>{selected.length} / {REVIEW_BATCH_MAX} 선택</strong>
      <span>되돌린 곳은 1단계 원천 검수부터 다시 확인합니다. 바로 공개되지 않습니다.</span>
      <button type="button" className="secondary" onClick={() => setSelectedIds(selected.length ? [] : rows.slice(0, REVIEW_BATCH_MAX).map((row) => row.workItemId))}>
        {selected.length ? "선택 해제" : `현재 페이지 ${Math.min(rows.length, REVIEW_BATCH_MAX)}곳 선택`}
      </button>
    </div>
    <div className="place-review-grid">
      {rows.map((row) => <div key={row.workItemId} className="place-review-card-wrap">
        <PlaceReviewCard row={row} checked={selectedIds.includes(row.workItemId)} onToggle={() => toggle(row.workItemId)} />
      </div>)}
    </div>
    {!rows.length && <p className="place-review-empty">이 조건에 해당하는 제외 항목이 없습니다.</p>}
    <div className="place-review-actions">
      <p>체인·유흥·배달전문·마트·유통처럼 자동 제외 기준에 걸리는 업체는 되돌릴 수 없습니다.</p>
      <label>되돌리는 이유<input name="reason" required minLength={20} maxLength={300} placeholder="잘못 제외했다고 판단한 근거를 20자 이상 입력" /></label>
      <button name="intent" value="restore-excluded-review-items" disabled={!selected.length}>선택 항목 검수 대기로 되돌리기</button>
    </div>
  </Form>;
}

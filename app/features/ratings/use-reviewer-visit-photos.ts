import { useEffect, useRef, useState } from "react";

import {
  prepareReviewerPhotoFiles,
  releaseReviewerPhotoPreviews,
  reviewerPhotoErrorMessage,
} from "./reviewer-photo.client";

export type ReviewerVisitPhoto = { file: File; position: number; previewUrl: string; selectionKey: string };

type Notifiers = {
  clearFormError: () => void;
  showError: (message: string) => void;
  showInfo: (message: string) => void;
};

export function useReviewerVisitPhotos({ clearFormError, showError, showInfo }: Notifiers) {
  const [photos, setPhotos] = useState<ReviewerVisitPhoto[]>([]);
  const photosRef = useRef(photos);
  const [preparingPhotos, setPreparingPhotos] = useState(false);

  useEffect(() => () => {
    releaseReviewerPhotoPreviews(photosRef.current);
  }, []);

  function replacePhotos(nextPhotos: Array<{ file: File; position: number; previewUrl: string }>) {
    releaseReviewerPhotoPreviews(photosRef.current);
    const selected = nextPhotos.map((photo) => ({ ...photo, selectionKey: crypto.randomUUID() }));
    photosRef.current = selected;
    setPhotos(selected);
  }

  async function selectPhotos(sourceFiles: File[], input: HTMLInputElement) {
    clearFormError();
    setPreparingPhotos(true);
    try {
      const prepared = await prepareReviewerPhotoFiles(sourceFiles);
      replacePhotos(prepared.map((photo) => ({
        ...photo,
        previewUrl: URL.createObjectURL(photo.file),
      })));
      showInfo(`${prepared.length}장 사진을 제출 준비했어요.`);
    } catch (error) {
      const code = error instanceof Error ? error.message : "PHOTO_DECODE_FAILED";
      showError(reviewerPhotoErrorMessage(code));
    } finally {
      input.value = "";
      setPreparingPhotos(false);
    }
  }

  function removePhoto(position: number) {
    const removed = photosRef.current.find((photo) => photo.position === position);
    if (removed) releaseReviewerPhotoPreviews([removed]);
    const next = photosRef.current.filter((photo) => photo.position !== position);
    photosRef.current = next;
    setPhotos(next);
  }

  return { photos, preparingPhotos, selectPhotos, removePhoto, replacePhotos };
}

import { createRequestHandler } from "react-router";
import { canonicalHostRedirect } from "../app/features/http/canonical-host";
import { withDeploymentFence } from "../app/features/operations/deployment-fence";
import { runScheduledCandidateSync } from "../app/features/candidates/scheduled-sync.server";
import { withSecurityHeaders } from "../app/features/http/security-headers";
import { runScheduledRatingMaintenance } from "../app/features/ratings/scheduled-rating.server";
import { runScheduledPlaceMaintenance } from "../app/features/places/scheduled-place.server";
import { runScheduledParkingSync } from "../app/features/parking/scheduled-parking.server";
import { runScheduledOnboardingDataLifecycle } from "../app/features/onboarding/data-lifecycle.server";
import { isRsiCron } from "../app/features/operations/rsi-self-check";
import { createDb } from "../app/db/client.server";
import { cleanupPilotPhotos } from "../app/features/ratings/student-review-pilot-photo.server";
import { handleIntakeNaverVerificationRequest } from "../app/features/operations/intake-naver-verification.server";
import { handlePublicSyncCatchupRequest } from "../app/features/operations/public-sync-catchup.server";
import { handleRsiOnDemandRequest, runScheduledRsiSelfCheck } from "../app/features/operations/rsi-self-check.server";
import { runIsolatedCronTasks, type CronTask } from "../app/features/operations/cron-runner.server";
import { handleVisualSourceDiscoveryRequest } from "../app/features/operations/visual-source-discovery.server";
import { handleGooglePlacesProbeRequest } from "../app/features/operations/google-places-probe.server";

const requestHandler = createRequestHandler(
  () => import("virtual:react-router/server-build"),
  import.meta.env.MODE,
);

export default withDeploymentFence<Env & Pick<Cloudflare.Env,
  "POI_INSTAGRAM_PHOTO_ENABLED" | "POI_THREADS_PHOTO_ENABLED" | "POI_YOUTUBE_VISUAL_ENABLED" | "STUDENT_REVIEW_PILOT_PHOTOS"
>>({
  async fetch(request, env) {
    const hostRedirect = canonicalHostRedirect(request);
    if (hostRedirect) return hostRedirect;
    const rsi = await handleRsiOnDemandRequest(request, env);
    if (rsi) return withSecurityHeaders(rsi, request);
    const intakeNaver = await handleIntakeNaverVerificationRequest(request, env);
    if (intakeNaver) return withSecurityHeaders(intakeNaver, request);
    const publicSyncCatchup = await handlePublicSyncCatchupRequest(request, env);
    if (publicSyncCatchup) return withSecurityHeaders(publicSyncCatchup, request);
    const visualSourceDiscovery = await handleVisualSourceDiscoveryRequest(request, env);
    if (visualSourceDiscovery) return withSecurityHeaders(visualSourceDiscovery, request);
    const googlePlacesProbe = await handleGooglePlacesProbeRequest(request, env);
    if (googlePlacesProbe) return withSecurityHeaders(googlePlacesProbe, request);
    return withSecurityHeaders(await requestHandler(request), request, env.POI_INSTAGRAM_PHOTO_ENABLED, {
      threads: env.POI_THREADS_PHOTO_ENABLED,
      youtube: env.POI_YOUTUBE_VISUAL_ENABLED,
    });
  },
  async scheduled(controller, env, ctx) {
    if (isRsiCron(controller.cron)) {
      ctx.waitUntil(runScheduledRsiSelfCheck(env));
      return;
    }
    const tasks: CronTask[] = [
      { name: "candidate-sync", run: () => runScheduledCandidateSync(env) },
      { name: "rating-maintenance", run: () => runScheduledRatingMaintenance(env) },
      { name: "place-maintenance", run: () => runScheduledPlaceMaintenance(env) },
      { name: "parking-sync", run: () => runScheduledParkingSync(env) },
      { name: "onboarding-data-lifecycle", run: () => runScheduledOnboardingDataLifecycle(env) },
    ];
    const pilotPhotos = env.STUDENT_REVIEW_PILOT_PHOTOS;
    if (pilotPhotos) {
      tasks.push({ name: "pilot-photo-cleanup", run: () => cleanupPilotPhotos(createDb(env.DB), pilotPhotos, new Date().toISOString()) });
    }
    ctx.waitUntil(runIsolatedCronTasks(tasks));
  },
});

import type { AppDeps } from "./deps";
import { ExerciseService } from "./exerciseService";
import { HistoryService } from "./historyService";
import { ProfileService } from "./profileService";
import { RecommendationService } from "./recommendationService";
import { RoutineService } from "./routineService";
import { SessionService } from "./sessionService";

export * from "./deps";
export * from "./exerciseService";
export * from "./historyService";
export * from "./profileService";
export * from "./recommendationService";
export * from "./routineService";
export * from "./sessionService";

export interface AppServices {
  deps: AppDeps;
  exercises: ExerciseService;
  profile: ProfileService;
  routines: RoutineService;
  history: HistoryService;
  session: SessionService;
  recommendations: RecommendationService;
}

export function createAppServices(deps: AppDeps): AppServices {
  const exercises = new ExerciseService(deps);
  const profile = new ProfileService(deps);
  const routines = new RoutineService(deps);
  const history = new HistoryService(deps);
  const session = new SessionService(deps, exercises, routines, history, profile);
  const recommendations = new RecommendationService(deps);
  return { deps, exercises, profile, routines, history, session, recommendations };
}

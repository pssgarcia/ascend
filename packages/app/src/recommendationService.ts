import { applyRecommendation, err, rejectRecommendation, type Recommendation, type Routine } from "@ascend/domain";
import type { AppDeps } from "./deps";

/**
 * The user-side of the tutor: accepting or rejecting proposals. Applying is the ONLY way a recommendation
 * becomes a routine change, and it always runs as the user and produces new routine versions (SPEC AI3).
 * Nothing here touches completed workouts.
 */
export class RecommendationService {
  constructor(private deps: AppDeps) {}

  list(): Promise<Recommendation[]> {
    return this.deps.storage.recommendations.list();
  }

  async apply(id: string): Promise<{ recommendation: Recommendation; routines: Routine[] }> {
    const rec = await this.deps.storage.recommendations.get(id);
    if (!rec) throw err.notFound("Recommendation");
    const routines = await this.deps.storage.routines.list({ includeArchived: true });
    const folders = await this.deps.storage.routines.folders.list();
    const result = applyRecommendation({ actor: "user", recommendation: rec, routines, folders, ctx: this.deps });
    for (const f of result.folders) await this.deps.storage.routines.folders.save(f);
    for (const r of result.routines) await this.deps.storage.routines.saveVersion(r);
    await this.deps.storage.recommendations.save(result.recommendation);
    return { recommendation: result.recommendation, routines: result.routines };
  }

  async reject(id: string, feedback?: string): Promise<Recommendation> {
    const rec = await this.deps.storage.recommendations.get(id);
    if (!rec) throw err.notFound("Recommendation");
    const next = rejectRecommendation(rec, this.deps, feedback);
    await this.deps.storage.recommendations.save(next);
    return next;
  }
}

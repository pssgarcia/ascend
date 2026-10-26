import { defaultProfile, err, normalizeDisplayName, type UserProfile } from "@ascend/domain";
import type { AppDeps } from "./deps";

export class ProfileService {
  constructor(private deps: AppDeps) {}

  async get(): Promise<UserProfile> {
    return { ...defaultProfile(), ...(await this.deps.storage.profile.get()) };
  }

  async save(patch: Partial<UserProfile>): Promise<UserProfile> {
    const next = { ...(await this.get()), ...patch };
    if ("displayName" in patch) {
      next.displayName = normalizeDisplayName(patch.displayName);
      if (next.displayName === undefined) delete next.displayName;
    }
    if (!(next.defaultRestSeconds >= 0)) throw err.invalid("Default rest must be zero or more seconds");
    if (!Number.isInteger(next.weekStartsOn) || next.weekStartsOn < 0 || next.weekStartsOn > 6) throw err.invalid("Week start must be 0-6");
    if (next.bodyweightKg !== undefined && !(next.bodyweightKg > 0)) throw err.invalid("Bodyweight must be positive");
    await this.deps.storage.profile.save(next);
    return next;
  }
}

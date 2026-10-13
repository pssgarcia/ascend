export class DomainError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "DomainError";
    this.code = code;
  }
}

export const err = {
  activeSessionExists: () => new DomainError("ActiveSessionExists", "A workout is already in progress"),
  noActiveSession: () => new DomainError("NoActiveSession", "There is no workout in progress"),
  emptyWorkout: () => new DomainError("EmptyWorkout", "The workout has no completed sets"),
  invalidIndex: (what: string) => new DomainError("InvalidIndex", `Invalid ${what} index`),
  limit: (what: string, max: number) => new DomainError("LimitExceeded", `${what} limit of ${max} exceeded`),
  forbiddenActor: (what: string) => new DomainError("ForbiddenActor", `This actor may not ${what}`),
  notFound: (what: string) => new DomainError("NotFound", `${what} not found`),
  invalid: (message: string) => new DomainError("Invalid", message),
  corruptDraft: (message: string) => new DomainError("CorruptDraft", message),
};

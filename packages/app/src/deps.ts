import type { Clock, IdGenerator, Storage } from "@ascend/domain";

export interface AppDeps {
  storage: Storage;
  clock: Clock;
  ids: IdGenerator;
}

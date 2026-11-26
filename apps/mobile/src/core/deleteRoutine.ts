import type { Routine } from "@ascend/domain";
import { t } from "../i18n";
import type { ConfirmOptions } from "../ui/kit";
import { queueCloudDeletions } from "./CloudProvider";
import type { Runtime } from "./runtime";

/** Asks, then deletes the routine here and queues its removal from the account. True when it was deleted. */
export async function confirmDeleteRoutine(
  routine: Routine,
  deps: {
    rt: Runtime;
    act: <T>(fn: () => Promise<T>) => Promise<T | undefined>;
    confirm: (o: ConfirmOptions) => Promise<boolean>;
  },
): Promise<boolean> {
  const ok = await deps.confirm({
    title: t('Delete "{name}"?', { name: routine.name }),
    body: t("The routine is deleted from this phone, from your account and from your programs. Past workouts from it are kept. This cannot be undone."),
    confirmLabel: t("Delete routine"),
    danger: true,
  });
  if (!ok) return false;
  const deleted = await deps.act(async () => {
    const { keys } = await deps.rt.app.routines.delete(routine.id);
    queueCloudDeletions(keys);
    return true;
  });
  return deleted === true;
}

import { useRouter } from "expo-router";
import { t } from "../i18n";
import { useConfirm } from "../ui/kit";
import { canTrainHere } from "./device";
import { useSession } from "./SessionProvider";

type StartSource = Parameters<ReturnType<typeof useSession>["start"]>[0];

/** Starts a workout and opens it, asking first when another one is still in progress. Render `dialog` once. */
export function useStartWorkout() {
  const router = useRouter();
  const { session, start, discard } = useSession();
  const { confirm, dialog } = useConfirm();
  const begin = async (source: StartSource) => {
    // A computer's browser does not log workouts (D77); the screens hide their start buttons there.
    if (!canTrainHere()) return;
    if (session) {
      const ok = await confirm({
        title: t("A workout is already in progress"),
        body: t("Starting a new one discards the current workout. You can also resume it instead."),
        confirmLabel: t("Discard and start new"),
        danger: true,
      });
      if (!ok) return;
      await discard();
    }
    const result = await start(source);
    if (result) router.push("/workout");
  };
  return { begin, confirm, dialog };
}

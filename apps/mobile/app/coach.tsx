import { useEntitlement } from "../src/core/EntitlementProvider";
import Coach from "../src/screens/Coach";
import CoachSoon from "../src/screens/CoachSoon";

// The AI coach is part of Ascend Pro (docs/specs/pro.md 2.1). This only decides what the app shows: the server checks the
// plan itself and answers 403 plan_required to anyone else.
export default function CoachRoute() {
  const { entitlement } = useEntitlement();
  return entitlement?.proAvailable && entitlement.features.coach ? <Coach /> : <CoachSoon offer={entitlement?.proAvailable} />;
}

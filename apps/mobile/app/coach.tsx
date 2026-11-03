import { useCloud } from "../src/core/CloudProvider";
import { isCoachUnlocked } from "../src/core/features";
import Coach from "../src/screens/Coach";
import CoachSoon from "../src/screens/CoachSoon";

// The AI coach needs its server online. FEATURES.coach is off for everyone; the owner allowlist (isCoachUnlocked)
// opens it for one account while it is tested. Everyone else sees what is coming.
export default function CoachRoute() {
  const { userId } = useCloud();
  return isCoachUnlocked(userId) ? <Coach /> : <CoachSoon />;
}

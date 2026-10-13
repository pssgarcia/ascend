import { FEATURES } from "../../src/core/features";
import Coach from "../../src/screens/Coach";
import CoachSoon from "../../src/screens/CoachSoon";

// The AI coach needs its server online; until FEATURES.coach is on, the tab shows what is coming.
export default FEATURES.coach ? Coach : CoachSoon;

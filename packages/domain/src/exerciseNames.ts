// English <-> Portuguese (Brazil) names for exercises that are not in the built-in library, so imported or
// custom exercises read in the app's language. Generic gym vocabulary written for this project.

const BASE: ReadonlyArray<readonly [string, string]> = [
  ["Bench Press", "Supino reto"],
  ["Incline Bench Press", "Supino inclinado"],
  ["Decline Bench Press", "Supino declinado"],
  ["Chest Press", "Supino"],
  ["Incline Chest Press", "Supino inclinado"],
  ["Chest Fly", "Crucifixo"],
  ["Seated Chest Flys", "Crucifixo sentado"],
  ["Cable Fly Crossovers", "Crossover"],
  ["Low Cable Fly Crossovers", "Crossover baixo"],
  ["Cable Crossover", "Crossover"],
  ["Chest Dip", "Paralelas (peito)"],
  ["Push Up", "Flexão de braço"],
  ["Pull Up", "Barra fixa"],
  ["Chin Up", "Barra fixa supinada"],
  ["Lat Pulldown", "Puxada na frente"],
  ["Lat Pulldown - Close Grip", "Puxada fechada"],
  ["Straight Arm Lat Pulldown", "Pulldown com braços estendidos"],
  ["Rope Straight Arm Pulldown", "Pulldown com corda"],
  ["Bent Over Row", "Remada curvada"],
  ["T Bar Row", "Remada cavalinho"],
  ["Seated Row", "Remada sentada"],
  ["Seated Cable Row", "Remada sentada"],
  ["Seated Cable Row - V Grip", "Remada sentada (triângulo)"],
  ["Seated Cable Row - Bar Wide Grip", "Remada sentada (pegada aberta)"],
  ["Iso-Lateral Row", "Remada unilateral"],
  ["Iso-Lateral High Row", "Remada alta unilateral"],
  ["Chest Supported Incline Row", "Remada inclinada com apoio no peito"],
  ["One Arm Row", "Remada unilateral"],
  ["Face Pull", "Face pull"],
  ["Back Extension", "Extensão lombar"],
  ["Deadlift", "Levantamento terra"],
  ["Romanian Deadlift", "Levantamento terra romeno"],
  ["Straight Leg Deadlift", "Stiff"],
  ["Shoulder Press", "Desenvolvimento"],
  ["Seated Shoulder Press", "Desenvolvimento sentado"],
  ["Overhead Press", "Desenvolvimento em pé"],
  ["Lateral Raise", "Elevação lateral"],
  ["Seated Lateral Raise", "Elevação lateral sentado"],
  ["Front Raise", "Elevação frontal"],
  ["Rear Delt Reverse Fly", "Crucifixo inverso"],
  ["Rear Delt Fly", "Crucifixo inverso"],
  ["Reverse Fly", "Crucifixo inverso"],
  ["Upright Row", "Remada alta"],
  ["Shrug", "Encolhimento"],
  ["Rotator Cuff", "Manguito"],
  ["Bicep Curl", "Rosca direta"],
  ["Biceps Curl", "Rosca direta"],
  ["EZ Bar Biceps Curl", "Rosca direta com barra W"],
  ["Hammer Curl", "Rosca martelo"],
  ["Preacher Curl", "Rosca Scott"],
  ["Seated Incline Curl", "Rosca inclinada sentado"],
  ["Incline Curl", "Rosca inclinada"],
  ["Concentration Curl", "Rosca concentrada"],
  ["Reverse Curl", "Rosca inversa"],
  ["Triceps Pushdown", "Tríceps na polia"],
  ["Triceps Extension", "Extensão de tríceps"],
  ["Overhead Triceps Extension", "Tríceps francês"],
  ["Skullcrusher", "Tríceps testa"],
  ["Triceps Dip", "Paralelas (tríceps)"],
  ["Wrist Curl", "Rosca de punho"],
  ["Wrist Roller", "Rolo de punho"],
  ["Squat", "Agachamento"],
  ["Front Squat", "Agachamento frontal"],
  ["Goblet Squat", "Agachamento goblet"],
  ["Hack Squat", "Agachamento hack"],
  ["Bulgarian Split Squat", "Agachamento búlgaro"],
  ["Lunge", "Avanço"],
  ["Walking Lunge", "Avanço caminhando"],
  ["Leg Press", "Leg press"],
  ["Leg Extension", "Cadeira extensora"],
  ["Seated Leg Curl", "Cadeira flexora"],
  ["Lying Leg Curl", "Mesa flexora"],
  ["Hip Thrust", "Elevação de quadril"],
  ["Hip Abduction", "Abdução de quadril"],
  ["Hip Adduction", "Adução de quadril"],
  ["Standing Calf Raise", "Panturrilha em pé"],
  ["Seated Calf Raise", "Panturrilha sentado"],
  ["Calf Extension", "Extensão de panturrilha"],
  ["Calf Press", "Panturrilha no leg press"],
  ["Crunch", "Abdominal"],
  ["Cable Crunch", "Abdominal na polia"],
  ["Hanging Leg Raise", "Elevação de pernas na barra"],
  ["Leg Raise Parallel Bars", "Elevação de pernas nas paralelas"],
  ["Toes to Bar", "Pés na barra"],
  ["Plank", "Prancha"],
  ["Russian Twist", "Giro russo"],
  ["Farmers Walk", "Caminhada do fazendeiro"],
  ["Kettlebell Swing", "Swing com kettlebell"],
];

const QUALIFIERS: ReadonlyArray<readonly [string, string]> = [
  ["Dumbbell", "halteres"],
  ["Barbell", "barra"],
  ["Cable", "polia"],
  ["Machine", "máquina"],
  ["Smith Machine", "Smith"],
  ["Smith", "Smith"],
  ["Machine Plates", "máquina de anilhas"],
  ["Plate Loaded", "máquina de anilhas"],
  ["Weighted", "com peso"],
  ["Weighted Hyperextension", "hiperextensão com peso"],
  ["Bodyweight", "peso corporal"],
  ["Assisted", "assistido"],
  ["Band", "elástico"],
  ["Kettlebell", "kettlebell"],
  ["EZ Bar", "barra W"],
];

const key = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const EN_TO_PT = new Map(BASE.map(([en, pt]) => [key(en), pt]));
const PT_TO_EN = new Map(BASE.map(([en, pt]) => [key(pt), en]));
const Q_EN_TO_PT = new Map(QUALIFIERS.map(([en, pt]) => [key(en), pt]));
const Q_PT_TO_EN = new Map(QUALIFIERS.map(([en, pt]) => [key(pt), en]));

function split(name: string): { base: string; qualifier?: string } {
  const m = /^(.*?)\s*\(([^()]*)\)\s*$/.exec(name.trim());
  return m ? { base: m[1]!.trim(), qualifier: m[2]!.trim() } : { base: name.trim() };
}

/**
 * Both names of an exercise. Known words are translated (base name and the bracketed equipment);
 * anything unknown is kept as written, in both languages.
 */
export function bilingualExerciseName(name: string): { en: string; pt: string } {
  const { base, qualifier } = split(name);
  const k = key(base);
  const qk = qualifier ? key(qualifier) : undefined;
  if (PT_TO_EN.has(k) && !EN_TO_PT.has(k)) {
    // written in Portuguese
    const en = PT_TO_EN.get(k)!;
    const q = qualifier ? (Q_PT_TO_EN.get(qk!) ?? qualifier) : undefined;
    return { en: q ? `${en} (${q})` : en, pt: name.trim() };
  }
  const pt = EN_TO_PT.get(k);
  if (!pt) {
    // unknown base: translate just the qualifier, if any
    if (!qualifier) return { en: name.trim(), pt: name.trim() };
    const qp = Q_EN_TO_PT.get(qk!);
    const qe = Q_PT_TO_EN.get(qk!);
    return { en: qe ? `${base} (${qe})` : name.trim(), pt: qp ? `${base} (${qp})` : name.trim() };
  }
  const q = qualifier ? (Q_EN_TO_PT.get(qk!) ?? qualifier) : undefined;
  // a qualifier already present in the Portuguese base ("Paralelas (peito)") is not repeated
  return { en: name.trim(), pt: q ? (pt.includes("(") ? `${pt.replace(/\)$/, "")}, ${q})` : `${pt} (${q})`) : pt };
}

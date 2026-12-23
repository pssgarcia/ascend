import type { Equipment, ExerciseKind, Muscle, SetType } from "@ascend/domain";
import { getLang } from "./index";

type Table = Record<string, string>;

const en = {
  muscle: {
    abdominals: "Abs", abductors: "Abductors", adductors: "Adductors", biceps: "Biceps", calves: "Calves", cardio: "Cardio",
    chest: "Chest", forearms: "Forearms", full_body: "Full body", glutes: "Glutes", hamstrings: "Hamstrings", lats: "Lats",
    lower_back: "Lower back", neck: "Neck", other: "Other", quadriceps: "Quadriceps", shoulders: "Shoulders", traps: "Traps",
    triceps: "Triceps", upper_back: "Upper back",
  } satisfies Record<Muscle, string>,
  group: { core: "Core", shoulders: "Shoulders", arms: "Arms", legs: "Legs", back: "Back", chest: "Chest" } as Table,
  equipment: {
    none: "Bodyweight", barbell: "Barbell", dumbbell: "Dumbbell", kettlebell: "Kettlebell", machine: "Machine", plate: "Plate",
    resistance_band: "Resistance band", suspension: "Suspension", other: "Other",
  } satisfies Record<Equipment, string>,
  kind: {
    weight_reps: "Weight and reps", reps_only: "Reps only", bodyweight_reps: "Bodyweight reps", bodyweight_assisted_reps: "Assisted bodyweight",
    duration: "Duration", weight_duration: "Weight and duration", distance_duration: "Distance and duration",
    short_distance_weight: "Weight and distance", floors_duration: "Floors and duration", steps_duration: "Steps and duration",
  } satisfies Record<ExerciseKind, string>,
  setType: { normal: "Normal set", warmup: "Warm-up", dropset: "Drop set", failure: "Failure", backoff: "Back-off set", cluster: "Cluster set" } satisfies Record<SetType, string>,
  pr: {
    best_weight: "Heaviest weight", best_volume: "Best set volume", best_1rm: "Best estimated 1RM", best_reps: "Most reps", best_distance: "Longest distance",
    best_duration: "Longest time", most_floors: "Most floors", most_steps: "Most steps",
  } as Table,
};

const pt: typeof en = {
  muscle: {
    abdominals: "Abdômen", abductors: "Abdutores", adductors: "Adutores", biceps: "Bíceps", calves: "Panturrilha", cardio: "Cardio",
    chest: "Peito", forearms: "Antebraço", full_body: "Corpo todo", glutes: "Glúteos", hamstrings: "Posterior de coxa", lats: "Dorsais",
    lower_back: "Lombar", neck: "Pescoço", other: "Outro", quadriceps: "Quadríceps", shoulders: "Ombros", traps: "Trapézio",
    triceps: "Tríceps", upper_back: "Costas (superior)",
  },
  group: { core: "Core", shoulders: "Ombros", arms: "Braços", legs: "Pernas", back: "Costas", chest: "Peito" },
  equipment: {
    none: "Peso corporal", barbell: "Barra", dumbbell: "Halter", kettlebell: "Kettlebell", machine: "Máquina", plate: "Anilha",
    resistance_band: "Elástico", suspension: "Suspensão", other: "Outro",
  },
  kind: {
    weight_reps: "Peso e repetições", reps_only: "Só repetições", bodyweight_reps: "Repetições com peso corporal", bodyweight_assisted_reps: "Peso corporal assistido",
    duration: "Duração", weight_duration: "Peso e duração", distance_duration: "Distância e duração",
    short_distance_weight: "Peso e distância", floors_duration: "Andares e duração", steps_duration: "Passos e duração",
  },
  setType: { normal: "Série normal", warmup: "Aquecimento", dropset: "Drop set", failure: "Até a falha", backoff: "Série back-off", cluster: "Série cluster" },
  pr: {
    best_weight: "Maior carga", best_volume: "Maior volume da série", best_1rm: "Melhor 1RM estimado", best_reps: "Mais repetições", best_distance: "Maior distância",
    best_duration: "Maior tempo", most_floors: "Mais andares", most_steps: "Mais passos",
  },
};

const pick = () => (getLang() === "pt" ? pt : en);

export const L = {
  muscle: (m: string) => (pick().muscle as Table)[m] ?? m.replace(/_/g, " "),
  group: (g: string) => pick().group[g] ?? g,
  equipment: (e: string) => (pick().equipment as Table)[e] ?? e,
  kind: (k: string) => (pick().kind as Table)[k] ?? k.replace(/_/g, " "),
  setType: (s: string) => (pick().setType as Table)[s] ?? s,
  pr: (p: string) => pick().pr[p] ?? p,
};

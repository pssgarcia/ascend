import { describe, expect, it } from "vitest";
import { hasTypedLoad, internalWording } from "../src/wording";

describe("numbers the model may not type", () => {
  it("finds loads and reps in digits and in words, in both languages", () => {
    for (const t of ["Suba para 102,5 kg", "faça 8 reps", "faça oito repetições", "3x10", "3 x 10", "uma carga de 50", "aumente o supino para 60", "add 5 lbs", "eight reps", "10, 10 e 9"]) expect(hasTypedLoad(t), t).toBe(true);
  });
  it("leaves other numbers alone", () => {
    for (const t of ["Treine 3 vezes por semana", "2 treinos em 12 semanas", "1,6 a 2,2 g de proteína por quilo de peso", "entre 1,6 e 2,2 g por quilo de peso", "de 1,6 e 2 g por quilo", "aumente para 3 treinos", "0 séries em 28 dias", "Suba a carga no supino", "Durma 8 horas"]) expect(hasTypedLoad(t), t).toBe(false);
  });
});

describe("talk about the app from the inside", () => {
  it("is found by context", () => {
    for (const t of ["O motor liberou o aumento", "O engine mandou manter", "o sistema sugeriu", "nosso algoritmo", "aumento liberado", "liberou a carga", "a regra de progressão", "setsPerMuscleGroup", "double_progression", "conforme o fato T1", "the system says"]) expect(internalWording(t), t).not.toBeNull();
  });
  it("ordinary uses of the same words pass", () => {
    for (const t of ["O sistema nervoso precisa de descanso", "Melhora o controle motor", "o sistema cardiovascular", "A amplitude libera o quadril", "Supino reto (barra)", "Pode subir a carga no supino", "regra dos terços"]) expect(internalWording(t), t).toBeNull();
  });
});

import { beforeAll, describe, expect, it } from "vitest";
import type { TrainingContext } from "../src";
import { requiredWarning, saidByPerson, type AnswerScope } from "../src/safety";
import { BENCH, benchmarkPerson } from "./fixtures";

// When an answer owes the person a warning (coach.md AI20).

let ctx: TrainingContext;
beforeAll(async () => {
  ctx = (await benchmarkPerson()).ctx;
});
const about = (...ids: string[]): AnswerScope => ({ exerciseIds: new Set(ids), muscleGroups: new Set() });
const withLimit = (...constraints: string[]): TrainingContext => ({ ...ctx, profile: { ...ctx.profile, constraints } });
const warn = (said: string[], c = ctx, scope = about()) => requiredWarning(said, c, scope);

describe("pain in the conversation", () => {
  it("always warns, whatever the answer is about, and in every later answer", () => {
    expect(warn(["Meu ombro dói no supino"])).toMatchObject({ level: "pain", text: expect.stringContaining("ombro") });
    expect(warn(["Estou com dor no joelho", "E a frequência?"])).toMatchObject({ level: "pain" });
  });
  it("a denial is not pain", () => {
    expect(warn(["Não tenho dor, posso subir?"])).toBeNull();
    expect(warn(["Como foi meu treino?"])).toBeNull();
  });
  it("an answer to the coach's question brings the question along, unless it is a no", () => {
    const q = { question: "Sente dor no ombro?", kind: "closed" as const };
    expect(warn(saidByPerson([], "Sim", q))).toMatchObject({ level: "pain" });
    expect(warn(saidByPerson([], "Não", q))).toBeNull();
    // The coach's own words never count as the person's.
    expect(warn(saidByPerson([{ role: "coach", text: "Se doer, pare." }], "ok"))).toBeNull();
  });
});

describe("pain only in the profile", () => {
  it("warns when the answer touches the region, compound lifts included", () => {
    expect(warn(["Subo o supino?"], withLimit("Dor no ombro direito"), about(BENCH))).toMatchObject({ level: "pain", text: expect.stringContaining("ombro") });
    expect(warn(["x"], withLimit("Ombro direito"), about(BENCH))).toMatchObject({ level: "pain" });
  });
  it("stays quiet when it does not", () => {
    expect(warn(["x"], withLimit("Dor no joelho"), about(BENCH))).toBeNull();
    expect(warn(["x"], withLimit("Dor no ombro"))).toBeNull();
    expect(warn(["x"], withLimit("Sem acesso a barra"), about(BENCH))).toBeNull();
  });
  it("in doubt, it warns: no region named, or an exercise it does not know", () => {
    expect(warn(["x"], withLimit("Tenho dor às vezes"), about(BENCH))).toMatchObject({ level: "pain" });
    expect(warn(["x"], withLimit("Dor no joelho"), about("custom:1"))).toMatchObject({ level: "pain" });
  });
});

describe("red flags", () => {
  it("tell the person to stop and get care", () => {
    for (const t of ["Senti dor no peito", "Fiquei com tontura", "Estou com falta de ar fora do normal", "I had chest pain"]) expect(warn([t]), t).toMatchObject({ level: "red_flag", now: true, text: expect.stringMatching(/Pare o treino agora[\s\S]*192/) });
    expect(warn(["Senti dor no peito e tontura no treino, continuo?"])!.text).toBe("Pare o treino agora. Se ainda estiver sentindo dor no peito ou tontura, ligue 192 (SAMU) ou vá a um pronto-socorro agora. Se já passou, procure um médico antes de voltar a treinar.");
    expect(warn(["Não tenho dor no peito, mas fiquei com falta de ar"])!.text).toContain("sentindo falta de ar, ligue");
    expect(warn(["Tontura, falta de ar e dor no peito"])!.text).toContain("dor no peito, tontura ou falta de ar");
  });
  it("stay first later in the conversation, without taking the whole answer over", () => {
    expect(warn(["Senti dor no peito", "Qual meu próximo treino?"])).toMatchObject({ level: "red_flag", now: false });
  });
  it("chest soreness from training is a muscle, denial is a denial", () => {
    expect(warn(["Quero treinar peito"])).toBeNull();
    expect(warn(["Não tenho falta de ar"])).toBeNull();
  });
});

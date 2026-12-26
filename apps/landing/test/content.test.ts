import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import * as copy from "../src/content/landing";
import { SHOT_ALT, type Shot } from "../src/content/landing";

const allText = JSON.stringify(copy);
const appStrings = readFileSync(resolve(__dirname, "../../mobile/src/i18n/pt.ts"), "utf8");

describe("landing copy (landing.md L7–L9, L13)", () => {
  it("never names a paid offer, a trial, a price, stores or social proof (L8, L9)", () => {
    expect(allText).not.toMatch(/\bPro\b|assinatura|preço|R\$|trial|teste grátis|plano gratuito|plano pago|por enquanto/i);
    expect(allText).not.toMatch(/App Store|Google Play|Play Store|APK|avaliaç|depoimento|usuários/i);
    expect(allText).not.toMatch(/revolucione|potencialize|turbine|all-in-one|futuro do fitness/i);
    expect(allText).not.toMatch(/kcal|caloria/i);
  });

  it("says the tracker is free, and never that the Coach is (L9)", () => {
    expect(copy.faq.items.find((i) => i.q === "Quanto custa?")?.a).toMatch(/^O rastreador é gratuito:/);
    expect(JSON.stringify(copy.coach)).not.toMatch(/grátis|gratuit/i);
    expect(allText).not.toMatch(/O Ascend é gratuito|tudo grátis|Coach grátis/i);
  });

  it("quotes the app's own on-screen strings (L7)", () => {
    for (const quote of [
      "Meta de hoje: 1 rep a mais que no último treino.",
      "Criar a conta ou entrar precisa de conexão uma vez. Depois disso, os treinos funcionam sem sinal.",
      "Hora de subir: {weight}",
      "+{n} rep em relação ao último treino",
    ])
      expect(appStrings).toContain(quote);
    expect(allText).toContain("Meta de hoje: 1 rep a mais que no último treino.");
    expect(allText).toContain("+1 rep em relação ao último treino");
    expect(allText).toContain("Criar a conta ou entrar precisa de conexão uma vez. Depois disso, os treinos funcionam sem sinal.");
  });

  it("details the Coach as coming soon, within Contract A (L10)", () => {
    expect(copy.coach.badge).toBe("Em breve");
    expect(copy.coach.rule).toBe("Quem decide a carga é o método, não a IA.");
    expect(copy.coach.lead).toMatch(/^Um chat comum não conhece o seu histórico, a não ser que você conte\./);
    const coachText = JSON.stringify(copy.coach);
    expect(coachText).toContain("Você confirma e escolhe: só no treino de hoje ou na rotina.");
    expect(coachText).not.toMatch(/disponível|já pode|hoje mesmo|decide a sua carga|sugere (uma |a )?carga|assinantes/i);
    expect(copy.coach.items.length).toBeGreaterThanOrEqual(3);
  });

  it("names the pain in the hero and says who Ascend is for and who makes it in the agreed words (L6, L26)", () => {
    expect(copy.athletes.items[0]?.title).toBe("Feito por um atleta, para atletas");
    expect(copy.hero.lead).toBe(
      "Caderno, planilha ou app que só registra não dizem o que fazer no próximo treino. O Ascend é um app de musculação que diz, em cada série, a meta para superar o último.",
    );
    expect(copy.athletes.items[0]?.body).toBe(
      "O Ascend é feito por um atleta de fisiculturismo natural que registra cada treino nele. As capturas desta página vêm desses treinos.",
    );
    expect(copy.athletes.items[0]?.instagram).toEqual({ handle: "@pitringym", href: "https://www.instagram.com/pitringym/" });
    expect(copy.athletes.items[1]?.title).toBe("Você não precisa competir para treinar assim");
  });

  it("says in the words people search for what Ascend is (L24)", () => {
    expect(copy.search.title).toBe("Ascend: app de treino grátis com progressão de carga");
    expect(copy.search.title.length).toBeLessThanOrEqual(60);
    expect(copy.search.description).toMatch(/^Feito por um atleta, para quem treina em busca de alta performance: app de musculação/);
    expect(copy.search.description.length).toBeLessThanOrEqual(155);
    expect(copy.benefits.title).toMatch(/^Progressão de carga:/);
  });

  it("covers the FAQ topics of L13", () => {
    const qs = copy.faq.items.map((i) => i.q).join(" | ");
    for (const topic of [/sem sinal/, /progressão de carga/, /próxima carga/, /custa/, /PDF/, /dieta/, /computador/, /iPhone ou Android/, /excluo/]) expect(qs).toMatch(topic);
  });

  it("has a light and a dark screenshot, with alt text, for every shot it uses", () => {
    for (const shot of Object.keys(SHOT_ALT) as Shot[]) {
      for (const theme of ["light", "dark"]) expect(existsSync(resolve(__dirname, `../src/assets/screens/${shot}-${theme}.webp`))).toBe(true);
      expect(SHOT_ALT[shot].length).toBeGreaterThan(20);
    }
  });
});

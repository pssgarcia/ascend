import { VISUAL_REQUESTS, visualFollowUps, visualLegacyChat, visualLegacyQuestion, visualReply } from "./coach-visual.fixture";

describe("coach visual fixture", () => {
  it("keeps the canonical questions and the legacy list stable and in order", () => {
    expect(visualFollowUps.closed).toEqual({ question: "Qual e seu objetivo atual?", kind: "closed", options: ["Ganhar massa", "Manter peso", "Perder gordura"] });
    expect(visualFollowUps.open).toEqual({ question: "Como seu peso mudou nas ultimas semanas?", kind: "open", options: null });
    expect(visualLegacyQuestion).toEqual(["Qual e seu objetivo atual?", "Quantos dias voce treina?", "Que equipamento tem?"]);
    expect(Object.values(VISUAL_REQUESTS)).toEqual(["Quanta proteina devo comer por dia?", "Quero orientacao para o meu treino", "Meu progresso esta lento", "Como esta meu volume semanal?"]);
  });

  it("answers every scripted request with the canonical follow-up and its legacy alias", () => {
    for (const request of Object.values(VISUAL_REQUESTS)) {
      const reply = visualReply(request) as { message: string; followUp: { question: string } | null; followUpQuestions: string[]; analysis: unknown; swapProposal: unknown };
      expect(reply.message.length).toBeGreaterThan(0);
      expect(reply.message.length).toBeLessThanOrEqual(700);
      expect(reply.followUpQuestions).toEqual(reply.followUp ? [reply.followUp.question] : []);
      expect(reply.swapProposal).toBeNull();
    }
    expect(visualReply("unscripted")).toBeUndefined();
  });

  it("has a short answer whose first recommendation repeats a sentence of the message", () => {
    const reply = visualReply(VISUAL_REQUESTS.normal) as { message: string; analysis: { recommendations: Array<{ text: string }> } };
    expect(reply.message).toContain(reply.analysis.recommendations[0]!.text);
    expect(reply.message).not.toContain(reply.analysis.recommendations[1]!.text);
  });

  it("stores the historical chat the way an older build did", () => {
    const [user, coach] = visualLegacyChat.messages as unknown as [{ role: string; text: string; at: number }, { role: string; followUps?: string[]; analysis?: { summary?: string }; at: number }];
    expect(user.role).toBe("user");
    expect(coach.role).toBe("coach");
    expect(coach.followUps).toEqual(visualLegacyQuestion);
    expect(coach.analysis?.summary).toBeTruthy();
    expect(coach.at).toBeGreaterThan(user.at);
    expect(visualLegacyChat.id).toBe("visual-legacy-chat");
  });
});

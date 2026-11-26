import { DomainError } from "@ascend/domain";
import { GatewayError } from "@ascend/tutor";
import { errorText } from "../src/i18n/errors";
import { setLang } from "../src/i18n";

// What the coach server and the swap gate say, in the user's language.
describe("coach error messages in Portuguese", () => {
  beforeAll(() => setLang("pt"));
  afterAll(() => setLang("en"));

  it("translates the fixed server messages", () => {
    expect(errorText(new GatewayError("forbidden", "The AI coach is not available for this account yet"))).toBe("O coach de IA ainda não está disponível para esta conta");
    expect(errorText(new GatewayError("plan_required", "The AI coach is part of Ascend Pro"))).toBe("O coach de IA faz parte do Ascend Pro");
    expect(errorText(new GatewayError("rate_limited", "The coach model is busy right now; try again in a minute"))).toMatch(/ocupado/);
    expect(errorText(new GatewayError("timeout", "The coach model took too long to answer; try again"))).toMatch(/demorou demais/);
    expect(errorText(new GatewayError("provider_unavailable", "The coach model is unavailable right now; try again in a moment"))).toMatch(/indisponível/);
    expect(errorText(new GatewayError("provider_policy", "No private model endpoint is available right now; try again later"))).toMatch(/privado/);
    expect(errorText(new GatewayError("invalid_output", "The coach could not produce a reliable answer; try rephrasing the question"))).toMatch(/reformular/);
  });

  it("translates the swap gate's refusals", () => {
    expect(errorText(new DomainError("Invalid", 'This swap is not compatible: Primary muscle shoulders does not match chest'))).toMatch(/não é mais compatível/);
    expect(errorText(new DomainError("Invalid", 'The coach may only propose exercise swaps (got "set_set_target")'))).toBe("O coach só pode propor trocas de exercício.");
  });
});

import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import Diet from "../src/screens/Diet";
import ImportDiet from "../src/screens/ImportDiet";
import { mockParams, mockRouter, renderScreen, runtime } from "./harness";

/** A one-page PDF with a simple font, written by hand (the extractor runs for real). */
function tinyPdf(lines: string[]): Uint8Array {
  return pdfOf(lines.map((l, i) => [l, 72, 760 - i * 20]));
}

/** The same with each text at its own place on the page. */
function pdfOf(texts: Array<[text: string, x: number, y: number]>): Uint8Array {
  const content = texts.map(([l, x, y]) => `BT /F1 12 Tf ${x} ${y} Td (${l}) Tj ET`).join("\n");
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let body = "%PDF-1.4\n";
  objs.forEach((o, i) => (body += `${i + 1} 0 obj\n${o}\nendobj\n`));
  body += "trailer\n<< /Root 1 0 R >>\n%%EOF\n";
  return Uint8Array.from(body, (c) => c.charCodeAt(0));
}

const mockPdf: { bytes: Uint8Array } = { bytes: new Uint8Array() };
jest.mock("expo-document-picker", () => ({ getDocumentAsync: async () => ({ canceled: false, assets: [{ uri: "file:///tmp/dieta.pdf", name: "dieta.pdf" }] }) }));
jest.mock("../src/core/files", () => ({ readPickedBytes: async () => mockPdf.bytes }));

const add = async (label: string, text: string, nth = 0) => {
  const field = screen.getAllByLabelText(label)[nth]!;
  await fireEvent.changeText(field, text);
  await fireEvent(field, "submitEditing");
};

afterEach(() => {
  mockParams.current = {};
});

describe("Diet by hand", () => {
  it("the empty Diet tab offers to create the diet by hand", async () => {
    await renderScreen(<Diet />);
    await fireEvent.press(await screen.findByText("Create by hand"));
    expect(mockRouter.push).toHaveBeenCalledWith("/import-diet?mode=manual");
  });

  it("creates a diet from an empty draft and saves it as manual", async () => {
    mockParams.current = { mode: "manual" };
    await renderScreen(<ImportDiet />);
    expect(await screen.findByText("New diet")).toBeTruthy();
    expect(screen.queryByText("Choose PDF")).toBeNull();
    // Nothing is suggested: empty targets, and saving waits for a name and a meal with food.
    expect(screen.getByLabelText("kcal").props.defaultValue).toBe("");
    expect(screen.getByText("Add a name and at least one meal with food to save.")).toBeTruthy();

    await fireEvent.changeText(screen.getByLabelText("Name"), "Plano de teste");
    await add("Add meal", "Café da manhã");
    await fireEvent(screen.getByLabelText("Time of Café da manhã"), "endEditing", { nativeEvent: { text: "7h30" } });
    await fireEvent.press(screen.getByText("Add option"));
    await add("Add to option A", "2 ovos mexidos");
    await add("Add to option A", "1 fruta");
    await fireEvent.press(screen.getByText("Add option"));
    await add("Add to option B", "Iogurte");
    await add("Add choice group", "Pão");
    await add("Add to Pão", "1 fatia de pão integral");
    await add("Add fixed item", "Café sem açúcar");

    await fireEvent.press(screen.getByText("Add supplement"));
    await fireEvent.changeText(screen.getByLabelText("Supplement"), "Creatina");
    await fireEvent.press(screen.getByText("Dose per kg of bodyweight"));
    await fireEvent.changeText(screen.getByLabelText("Amount"), "1");
    await fireEvent.changeText(screen.getByLabelText("Unit"), "g");
    await fireEvent.changeText(screen.getByLabelText("Per (kg)"), "10");
    await fireEvent.changeText(screen.getByLabelText("When to take (optional)"), "Manhã");
    await fireEvent.press(screen.getByText("Save supplement"));
    expect(await screen.findByText("Creatina")).toBeTruthy();

    await fireEvent(screen.getByLabelText("Free meal"), "valueChange", true);
    await fireEvent(screen.getByLabelText("Last meals it replaces"), "endEditing", { nativeEvent: { text: "1" } });

    await add("Add table", "Carboidratos");
    await add("Add food", "100g de arroz cozido");
    await add("Add food", "arroz"); // no amount: rejected, the text stays
    expect(screen.getByDisplayValue("arroz")).toBeTruthy();

    await fireEvent.changeText(screen.getByLabelText("Method"), "Air fryer");
    await fireEvent.changeText(screen.getByLabelText("Loss (%)"), "30");
    await fireEvent.press(screen.getByLabelText("Add cooking loss"));

    await fireEvent.press(screen.getByText("Save diet"));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());

    const p = (await runtime().app.diet.active())!;
    expect(p.source).toBe("manual");
    expect(p.name).toBe("Plano de teste");
    expect(p.targets).toEqual({});
    expect(p.waterMl).toBeUndefined();
    expect(p.meals).toHaveLength(1);
    expect(p.meals[0]).toMatchObject({
      name: "Café da manhã",
      time: "07:30",
      options: [
        { label: "A", items: ["2 ovos mexidos", "1 fruta"] },
        { label: "B", items: ["Iogurte"] },
      ],
      groups: [{ label: "Pão", choices: ["1 fatia de pão integral"] }],
      fixed: ["Café sem açúcar"],
    });
    expect(p.supplements).toEqual([expect.objectContaining({ name: "Creatina", dose: "", timing: "Manhã", perKg: { amount: 1, perKg: 10, unit: "g" } })]);
    expect(p.freeMeal).toEqual({ perWeek: 1, replacesLastMeals: 1, lostIfOffPlan: false });
    expect(p.equivalences).toEqual([{ label: "Carboidratos", items: [{ food: expect.stringMatching(/^Arroz cozido$/i), amount: 100, unit: "g" }] }]);
    expect(p.cookingLoss).toEqual([{ method: "Air fryer", lossPct: 30 }]);
  });

  it("keeps option letters in sequence when an option is removed", async () => {
    mockParams.current = { mode: "manual" };
    await renderScreen(<ImportDiet />);
    await add("Add meal", "Almoço");
    await fireEvent.press(screen.getByText("Add option"));
    await fireEvent.press(screen.getByText("Add option"));
    await add("Add to option B", "Frango");
    await fireEvent.press(screen.getByLabelText("Remove option A"));
    expect(screen.getByText("Option A")).toBeTruthy();
    expect(screen.queryByText("Option B")).toBeNull();
    expect(screen.getByText("• Frango")).toBeTruthy();
  });

  it("edits the foods of a meal read from the PDF before saving", async () => {
    mockPdf.bytes = tinyPdf(["Refeicao 1 - Cafe da manha", "Opcao A", "2 ovos", "1 banana", "Opcao B", "Iogurte natural"]);
    await renderScreen(<ImportDiet />);
    await fireEvent.press(await screen.findByText("Choose PDF"));
    await fireEvent.press(await screen.findByText("Edit foods"));
    expect(screen.getByText("• 1 banana")).toBeTruthy();

    await fireEvent.press(screen.getByLabelText("Remove 1 banana"));
    await add("Add to option A", "1 maçã");
    await fireEvent.press(screen.getByLabelText("Remove option B"));
    await fireEvent.press(screen.getByText("Save diet"));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());

    const p = (await runtime().app.diet.active())!;
    expect(p.source).toBe("pdf");
    expect(p.meals[0]!.options).toEqual([{ label: "A", items: ["2 ovos", "1 maçã"] }]);
  });

  it("reads a table by the position of its columns", async () => {
    const rows = [["Refeicao", "Alimento", "Quantidade"], ["Almoco", "Arroz", "150 g"], ["", "Frango", "120 g"], ["Jantar", "Omelete", "1 unidade"]];
    mockPdf.bytes = pdfOf(rows.flatMap((r, i) => r.map((text, col): [string, number, number] => [text, [40, 160, 360][col]!, 760 - i * 30]).filter(([text]) => text)));
    await renderScreen(<ImportDiet />);
    await fireEvent.press(await screen.findByText("Choose PDF"));
    await fireEvent.press(await screen.findByText("Save diet"));
    await waitFor(async () => expect(await runtime().app.diet.active()).toBeTruthy());
    const p = (await runtime().app.diet.active())!;
    expect(p.meals.map((m) => [m.name, m.fixed])).toEqual([
      ["Almoco", ["150 g de arroz", "120 g de frango"]],
      ["Jantar", ["1 unidade de omelete"]],
    ]);
  });
});

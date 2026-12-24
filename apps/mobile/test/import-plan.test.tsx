import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import ImportPlan from "../src/screens/ImportPlan";
import { mockRouter, renderScreen, runtime } from "./harness";

/** A one-page PDF with a simple font, written by hand (the extractor runs for real). */
function tinyPdf(lines: string[]): Uint8Array {
  const content = lines.map((l, i) => `BT /F1 12 Tf 72 ${760 - i * 20} Td (${l}) Tj ET`).join("\n");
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

const mockPdf: { bytes: Uint8Array; size?: number } = { bytes: new Uint8Array() };
jest.mock("expo-document-picker", () => ({
  getDocumentAsync: async () => ({ canceled: false, assets: [{ uri: "file:///tmp/plano-treino.pdf", name: "plano-treino.pdf", size: mockPdf.size }] }),
}));
jest.mock("../src/core/files", () => ({ readPickedBytes: async () => mockPdf.bytes }));

describe("Import training plan (PDF)", () => {
  it("reads the PDF, shows the matches for review, and creates routines in a folder", async () => {
    mockPdf.bytes = tinyPdf(["Descanse entre 60 e 90 segundos", "TREINO A", "CADEIRA EXTENSORA", "3X 6-10", "MANGUITO POLIA", "2X 8-12", "TREINO B", "STIFF", "1X 5-9"]);
    await renderScreen(<ImportPlan />);
    await fireEvent.press(await screen.findByTestId("plan-choose"));
    expect(await screen.findByDisplayValue("Treino A")).toBeTruthy();
    expect(screen.getByDisplayValue("Plano treino")).toBeTruthy();
    expect(screen.getByText("1min 15s")).toBeTruthy();
    expect(screen.getByText("Leg Extension (Machine)")).toBeTruthy();
    expect(screen.getByText("3 sets · 6-10 reps")).toBeTruthy();
    // no match in the library: a new exercise is proposed
    expect(screen.getByText("Rotator Cuff (Cable)")).toBeTruthy();
    expect(screen.getAllByText("new exercise")).toHaveLength(1);

    // switch the leg extension to a new exercise and rename it
    await fireEvent.press(screen.getByLabelText("Change exercise for CADEIRA EXTENSORA 3X 6-10"));
    expect(await screen.findByText("Which exercise is this?")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Create a new exercise"));
    await fireEvent.changeText(screen.getByDisplayValue("Leg Extension"), "Single-leg extension");

    await fireEvent.press(screen.getByTestId("plan-save"));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    const rt = runtime();
    const routines = await rt.app.routines.list();
    expect(routines.map((r) => r.name)).toEqual(["Treino A", "Treino B"]);
    const [folder] = await rt.app.routines.folders();
    expect(folder!.name).toBe("Plano treino");
    expect(routines.every((r) => r.folderId === folder!.id)).toBe(true);
    const a = routines[0]!;
    expect(a.exercises.map((e) => e.restSeconds)).toEqual([75, 75]);
    expect(a.exercises[0]!.sets[0]).toEqual({ type: "normal", target: { repRange: { min: 6, max: 10 } } });
    const customs = (await rt.app.exercises.all()).filter((e) => e.isCustom).map((e) => [e.name, e.namePt]).sort();
    expect(customs).toEqual([["Rotator Cuff (Cable)", "Manguito (polia)"], ["Single-leg extension", "Cadeira extensora"]]);
    expect(routines[1]!.exercises[0]!.exerciseId).toBe("lib:romanian-deadlift");
  });

  it("leaves the review after saving when the page was reloaded and there is no screen behind it", async () => {
    mockPdf.bytes = tinyPdf(["TREINO A", "CADEIRA EXTENSORA", "3X 6-10"]);
    mockRouter.canGoBack.mockReturnValue(false);
    try {
      await renderScreen(<ImportPlan />);
      await fireEvent.press(await screen.findByLabelText("Back"));
      expect(mockRouter.replace).toHaveBeenCalledWith("/train");
      mockRouter.replace.mockClear();

      await fireEvent.press(await screen.findByTestId("plan-choose"));
      await fireEvent.press(await screen.findByTestId("plan-save"));
      await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith("/train"));
      expect(mockRouter.back).not.toHaveBeenCalled();
      expect(await runtime().app.routines.list()).toHaveLength(1);
    } finally {
      mockRouter.canGoBack.mockReturnValue(true);
    }
  });

  it("adds an exercise the reader missed, from the library, and saves it in the routine", async () => {
    mockPdf.bytes = tinyPdf(["TREINO A", "CADEIRA EXTENSORA", "3X 6-10"]);
    await renderScreen(<ImportPlan />);
    await fireEvent.press(await screen.findByTestId("plan-choose"));
    expect(await screen.findByDisplayValue("Treino A")).toBeTruthy();

    // The handler waits for the picker, so do not await the press itself.
    void fireEvent.press(screen.getByTestId("plan-add-0"));
    await fireEvent.changeText(await screen.findByLabelText("Search exercises"), "bench press");
    await fireEvent.press(await screen.findByLabelText("Bench Press (Barbell)"));
    await fireEvent.press(await screen.findByText("Add 1"));
    expect(await screen.findByText("3 sets")).toBeTruthy();
    expect(screen.getAllByText("Bench Press (Barbell)")).toHaveLength(1);
    expect(screen.queryAllByText(/In the PDF/)).toHaveLength(1);

    await fireEvent.press(screen.getByTestId("plan-save"));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    const [routine] = await runtime().app.routines.list();
    expect(routine!.exercises.map((e) => [e.exerciseId, e.sets.length])).toEqual([
      ["lib:leg-extension", 3],
      ["lib:barbell-bench-press", 3],
    ]);
  });

  it("does not list the lines it could not read", async () => {
    mockPdf.bytes = tinyPdf(["TREINO A", "CADEIRA EXTENSORA", "3X 6-10", "FAZER COM CALMA"]);
    await renderScreen(<ImportPlan />);
    await fireEvent.press(await screen.findByTestId("plan-choose"));
    expect(await screen.findByDisplayValue("Treino A")).toBeTruthy();
    expect(screen.queryByText(/Not understood/)).toBeNull();
    expect(screen.queryByText("FAZER COM CALMA")).toBeNull();
  });

  it("explains when the file has no workouts", async () => {
    mockPdf.bytes = tinyPdf(["Relatorio mensal", "Nada aqui"]);
    await renderScreen(<ImportPlan />);
    await fireEvent.press(await screen.findByTestId("plan-choose"));
    expect((await screen.findByTestId("plan-problem")).props.children).toContain("No workouts found in this PDF");
    expect(await runtime().app.routines.list()).toEqual([]);
  });

  it("refuses a file over the size limit without reading it", async () => {
    mockPdf.bytes = tinyPdf(["Treino A", "Supino reto 3x 10-12"]);
    mockPdf.size = 40 * 2 ** 20;
    await renderScreen(<ImportPlan />);
    await fireEvent.press(await screen.findByTestId("plan-choose"));
    expect((await screen.findByTestId("plan-problem")).props.children).toBe("This PDF is too large to import (the limit is 15 MB).");
    mockPdf.size = undefined;
  });

  it("explains when the PDF is too damaged to read", async () => {
    mockPdf.bytes = Uint8Array.from("%PDF-1.4\n1 0 obj\n" + "[".repeat(5000) + "\nendobj\n", (c) => c.charCodeAt(0));
    await renderScreen(<ImportPlan />);
    await fireEvent.press(await screen.findByTestId("plan-choose"));
    expect((await screen.findByTestId("plan-problem")).props.children).toContain("This PDF could not be read");
  });

  it("explains when the file is not a PDF", async () => {
    mockPdf.bytes = Uint8Array.from("title,start_time\n", (c) => c.charCodeAt(0));
    await renderScreen(<ImportPlan />);
    await fireEvent.press(await screen.findByTestId("plan-choose"));
    expect((await screen.findByTestId("plan-problem")).props.children).toBe("This file is not a PDF.");
  });
});

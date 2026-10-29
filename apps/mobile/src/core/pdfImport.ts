import { extractPdfLayoutAsync, PDF_LIMITS, PdfError, type PdfPageLayout } from "@ascend/pdf";
import { readPickedBytes } from "./files";

/** A turn for the UI: lets the spinner paint and touches be handled between slices of work. */
const yieldToUi = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Reads the text of a PDF picked with expo-document-picker. A file over the size limit is refused before it is
 * read; the parsing stays within the reader's work and time limits and gives the UI a turn between pages.
 * Throws PdfError (not_pdf, encrypted, no_text, too_large, unreadable).
 */
export async function readPickedPdf(asset: { uri: string; size?: number | null }): Promise<PdfPageLayout[]> {
  if (asset.size != null && asset.size > PDF_LIMITS.maxFileBytes) throw new PdfError("too_large");
  const bytes = await readPickedBytes(asset.uri, PDF_LIMITS.maxFileBytes);
  return extractPdfLayoutAsync(bytes, { yieldToUi });
}

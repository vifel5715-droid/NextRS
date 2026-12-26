/**
 * Prints a stored PDF attachment: fetches it, loads it into a hidden iframe
 * and opens the browser's print dialog. If the print dialog can't be driven
 * (popup/PDF-viewer restrictions), the PDF is opened in a new tab instead,
 * where the viewer's own print button works.
 */
export async function printAttachment(url: string): Promise<void> {
  const response = await fetch(url, { credentials: "same-origin", cache: "no-store" });
  if (!response.ok) {
    throw new Error(
      response.status === 404
        ? "The attachment could not be found."
        : response.status === 403
        ? "You do not have permission to open this attachment."
        : `The attachment could not be opened (HTTP ${response.status}).`
    );
  }
  const blobUrl = URL.createObjectURL(await response.blob());
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
  frame.src = blobUrl;
  const cleanup = () => {
    frame.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
  };
  frame.onload = () => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
      setTimeout(cleanup, 60_000);
    } catch {
      window.open(blobUrl, "_blank");
      cleanup();
    }
  };
  document.body.appendChild(frame);
}

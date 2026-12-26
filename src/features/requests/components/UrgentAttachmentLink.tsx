import { useRef, useState } from "react";
import { urgentRequestAPI } from "@/lib/api";
import { formatBytes } from "@/lib/utils/formatBytes";
import { getErrorMessage } from "@/lib/utils/errorMessage";
import { openAttachment } from "@/lib/utils/openAttachment";
import { printAttachment } from "@/lib/utils/printAttachment";

interface UrgentAttachmentLinkProps {
  readonly requestId: number;
  readonly attachmentName?: string | null;
  readonly attachmentSize?: number | null;
  /** Offer "Update/Add Attachment" (requester, while the Manager has not reviewed the request). The server re-checks. */
  readonly canReplace?: boolean;
  readonly onReplaced?: () => void;
  /** AP Officer view: the attachment is a "Print" button instead of a link. */
  readonly printButton?: boolean;
}

const MAX_BYTES = 10 * 1024 * 1024;

/** View/download link for a payment request's supporting PDF, with an optional replace button. */
export default function UrgentAttachmentLink({ requestId, attachmentName, attachmentSize, canReplace = false, onReplaced, printButton = false }: UrgentAttachmentLinkProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [printing, setPrinting] = useState(false);

  if (!attachmentName && !canReplace) return null;

  const handleFile = async (file: File | undefined) => {
    if (inputRef.current) inputRef.current.value = "";
    if (!file) return;
    if (file.type !== "application/pdf" || !file.name.toLowerCase().endsWith(".pdf")) {
      alert("Only PDF files can be uploaded as an attachment.");
      return;
    }
    if (file.size > MAX_BYTES) {
      alert("The attachment cannot exceed 10 MB.");
      return;
    }
    if (attachmentName && !confirm(`Replace "${attachmentName}" with "${file.name}"?`)) return;
    setUploading(true);
    try {
      await urgentRequestAPI.replaceAttachment(requestId, file);
      onReplaced?.();
    } catch (error: unknown) {
      // The previous document is kept on any failure.
      alert("Failed to update the attachment: " + getErrorMessage(error));
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="mb-2 small d-flex flex-wrap align-items-center gap-2">
      <span className="text-muted">Attachment: </span>
      {attachmentName && printButton ? (
        <>
          <button
            type="button"
            className="btn btn-sm btn-outline-secondary"
            disabled={printing}
            title={`Print ${attachmentName}`}
            onClick={async () => {
              setPrinting(true);
              try {
                await printAttachment(urgentRequestAPI.attachmentUrl(requestId));
              } catch (error: unknown) {
                alert("Failed to print the attachment: " + getErrorMessage(error));
              } finally {
                setPrinting(false);
              }
            }}
          >
            <i className="bi bi-printer me-1"></i>
            {printing ? "Preparing…" : "Print Attachment"}
          </button>
          <span className="text-muted">{attachmentName}</span>
          {typeof attachmentSize === "number" && <span className="text-muted">({formatBytes(attachmentSize)})</span>}
        </>
      ) : attachmentName ? (
        <>
          <a
            href={urgentRequestAPI.attachmentUrl(requestId)}
            onClick={(event) => {
              event.preventDefault();
              void openAttachment(urgentRequestAPI.attachmentUrl(requestId));
            }}
          >
            {attachmentName}
          </a>
          {typeof attachmentSize === "number" && <span className="text-muted">({formatBytes(attachmentSize)})</span>}
          <a href={urgentRequestAPI.attachmentUrl(requestId, true)} className="text-muted" title="Download">
            <i className="bi bi-download"></i>
          </a>
        </>
      ) : (
        <span className="text-muted">None</span>
      )}
      {canReplace && (
        <>
          <button type="button" className="btn btn-sm btn-outline-primary py-0" disabled={uploading} onClick={() => inputRef.current?.click()}>
            <i className="bi bi-upload me-1"></i>
            {uploading ? "Uploading…" : attachmentName ? "Update Attachment" : "Add Attachment"}
          </button>
          <input ref={inputRef} type="file" accept="application/pdf,.pdf" className="d-none" onChange={(event) => void handleFile(event.target.files?.[0])} />
        </>
      )}
    </div>
  );
}

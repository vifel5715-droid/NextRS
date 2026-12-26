import { urgentRequestAPI } from "@/lib/api";
import { formatBytes } from "@/lib/utils/formatBytes";
import { openAttachment } from "@/lib/utils/openAttachment";

interface UrgentAttachmentLinkProps {
  readonly requestId: number;
  readonly attachmentName?: string | null;
  readonly attachmentSize?: number | null;
}

/** View/download link for a payment request's supporting PDF; renders nothing when there is none. */
export default function UrgentAttachmentLink({ requestId, attachmentName, attachmentSize }: UrgentAttachmentLinkProps) {
  if (!attachmentName) return null;
  return (
    <div className="mb-2 small d-flex flex-wrap align-items-center gap-2">
      <span className="text-muted">Attachment: </span>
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
    </div>
  );
}

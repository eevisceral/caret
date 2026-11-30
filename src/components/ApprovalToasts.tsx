import { useId } from "react";
import type { ApprovalRequest, WorkspaceInfo } from "../types";
import {
  approvalHeadlineFromMethod,
  summarizeApprovalParams,
} from "../utils/approvalToastsFormat";

type ApprovalToastsProps = {
  approvals: ApprovalRequest[];
  workspaces: WorkspaceInfo[];
  onDecision: (request: ApprovalRequest, decision: "accept" | "decline") => void;
};

type ApprovalCardProps = {
  request: ApprovalRequest;
  workspaceName: string | undefined;
  onDecision: (request: ApprovalRequest, decision: "accept" | "decline") => void;
  summaryId: string;
};

function ApprovalCard({
  request,
  workspaceName,
  onDecision,
  summaryId,
}: ApprovalCardProps) {
  const summary =
    summarizeApprovalParams(request.method, request.params) ??
    "This step needs your approval to continue.";

  return (
    <div
      className="approval-toast"
      role="group"
      aria-labelledby={`${summaryId}-h`}
      aria-describedby={summaryId}
    >
      <div className="approval-toast-header">
        <div className="approval-toast-header-text">
          <div className="approval-toast-title">Approval needed</div>
          <div className="approval-toast-headline" id={`${summaryId}-h`}>
            {approvalHeadlineFromMethod(request.method)}
          </div>
        </div>
        {workspaceName ? (
          <div className="approval-toast-workspace">{workspaceName}</div>
        ) : null}
      </div>
      <p className="approval-toast-summary" id={summaryId}>
        {summary}
      </p>
      <details className="approval-toast-details">
        <summary className="approval-toast-details-summary">Details</summary>
        <pre className="approval-toast-details-pre" aria-label="Request parameters">
          {JSON.stringify(
            { method: request.method, request_id: request.request_id, ...request.params },
            null,
            2,
          )}
        </pre>
      </details>
      <div className="approval-toast-actions">
        <button
          type="button"
          className="secondary"
          onClick={() => onDecision(request, "decline")}
        >
          Decline
        </button>
        <button
          type="button"
          className="primary"
          onClick={() => onDecision(request, "accept")}
        >
          Approve
        </button>
      </div>
    </div>
  );
}

export function ApprovalToasts({
  approvals,
  workspaces,
  onDecision,
}: ApprovalToastsProps) {
  const baseId = useId();
  if (!approvals.length) {
    return null;
  }

  const workspaceLabels = new Map(
    workspaces.map((workspace) => [workspace.id, workspace.name]),
  );

  return (
    <div
      className="approval-toasts"
      role="region"
      aria-label="Pending agent approvals"
      aria-live="polite"
    >
      {approvals.map((request, index) => {
        const workspaceName = workspaceLabels.get(request.workspace_id);
        const summaryId = `${baseId}summary-${index}`;
        return (
          <ApprovalCard
            key={request.request_id}
            request={request}
            workspaceName={workspaceName}
            onDecision={onDecision}
            summaryId={summaryId}
          />
        );
      })}
    </div>
  );
}

import type { RescueCase } from "../types";
import { Icon } from "./Icons";
import { useLanguage } from "../language";

export function CaseProgress({ item, onAcknowledge, onAssign, onStart }: {
  item: RescueCase;
  onAcknowledge?: () => void;
  onAssign?: () => void;
  onStart?: () => void;
}) {
  const { tr } = useLanguage();
  const acknowledged = item.actions.some((action) => action.label === "Control Team acknowledged the alert");
  const inProgress = item.status === "in-progress" || item.actions.some((action) => action.label === "Responder status updated: Case in progress");
  const open = item.status !== "resolved";
  const stages = [
    { label: tr("Control Team Notified", "కంట్రోల్ టీమ్‌కు సమాచారం"), done: true, note: tr("Available in the local Control Room; no external notification sent.", "స్థానిక కంట్రోల్ రూమ్‌లో అందుబాటులో ఉంది; బాహ్య సమాచారం పంపబడలేదు.") },
    { label: tr("Control Team Acknowledged", "కంట్రోల్ టీమ్ స్వీకరించింది"), done: acknowledged, action: open && !acknowledged ? onAcknowledge : undefined, actionLabel: tr("Acknowledge", "స్వీకరించండి") },
    { label: tr("Support Member Assigned", "సహాయక సభ్యుడు నియమించబడ్డారు"), done: Boolean(item.responderId), note: item.responderId ? (item.assignmentAcceptedAt ? tr("Accepted by assigned support", "నియమించిన సభ్యుడు అంగీకరించారు") : tr("Waiting for assigned member to accept", "నియమించిన సభ్యుడి అంగీకారం కోసం వేచి ఉంది")) : undefined, action: open && acknowledged && !item.responderId ? onAssign : undefined, actionLabel: tr("Choose support", "సహాయకుడిని ఎంచుకోండి") },
    { label: tr("Police/Emergency Service Contacted", "పోలీసులు/అత్యవసర సేవలను సంప్రదించడం"), done: false, note: tr("Official integration unavailable; no service was contacted.", "అధికారిక అనుసంధానం లేదు; ఎవరినీ సంప్రదించలేదు."), unavailable: true },
    { label: tr("Case In Progress", "కేసు కొనసాగుతోంది"), done: inProgress, action: open && Boolean(item.responderId) && !inProgress ? onStart : undefined, actionLabel: tr("Start case", "కేసు ప్రారంభించండి") },
    { label: tr("Case Resolved", "కేసు పరిష్కరించబడింది"), done: item.status === "resolved" },
  ];

  return (
    <div className="case-status-grid" aria-label="Case progress">
      {stages.map((stage) => (
        <div key={stage.label} className={`case-stage ${stage.done ? "done" : ""} ${stage.unavailable ? "unavailable" : ""}`}>
          <span className="stage-mark" aria-hidden="true">{stage.done && <Icon name="check" size={12} />}</span>
          <span>
            {stage.label}
            <small className="stage-note" style={{ display: "block" }}>{stage.note || (stage.done ? tr("Completed", "పూర్తయింది") : tr("Pending", "పెండింగ్‌లో ఉంది"))}</small>
            {stage.action && <button type="button" className="button button-small progress-action" onClick={stage.action}>{stage.actionLabel}</button>}
          </span>
        </div>
      ))}
    </div>
  );
}

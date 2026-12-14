import type { RescueCase, Responder } from "../types";
import { Icon } from "./Icons";
import { useLanguage } from "../language";

export function CaseProgress({ item, responder, onAcknowledge, onAssign, onAccept, onStart, onResolve, busy = false, needsSupportProfile = false }: {
  item: RescueCase;
  responder?: Responder;
  onAcknowledge?: () => void;
  onAssign?: () => void;
  onAccept?: () => void;
  onStart?: () => void;
  onResolve?: () => void;
  busy?: boolean;
  needsSupportProfile?: boolean;
}) {
  const { tr } = useLanguage();
  const acknowledged = item.actions.some((action) => action.label === "Control Team acknowledged the alert");
  const inProgress = item.status === "in-progress" || item.actions.some((action) => action.label === "Responder status updated: Case in progress");
  const open = item.status !== "resolved";
  const stages = [
    { label: tr("Control Team Notified", "కంట్రోల్ టీమ్‌కు సమాచారం"), done: true, note: tr("Available in the local Control Room; no external notification sent.", "స్థానిక కంట్రోల్ రూమ్‌లో అందుబాటులో ఉంది; బాహ్య సమాచారం పంపబడలేదు.") },
    { label: tr("Control Team Acknowledged", "కంట్రోల్ టీమ్ స్వీకరించింది"), done: acknowledged, note: !open && !acknowledged ? tr("Not recorded before the case was closed.", "కేసు ముగిసే ముందు నమోదు చేయబడలేదు.") : undefined, action: open && !acknowledged ? onAcknowledge : undefined, actionLabel: tr("Acknowledge", "స్వీకరించండి") },
    { label: tr("Support Member Assigned", "సహాయక సభ్యుడు నియమించబడ్డారు"), done: Boolean(item.responderId), support: true, note: item.responderId ? (item.assignmentAcceptedAt ? tr("Assignment accepted", "కేటాయింపును అంగీకరించారు") : item.assignmentHasOperatorAccount === false ? tr("Contact only — no Control Room login linked", "సంప్రదింపు మాత్రమే — కంట్రోల్ రూమ్ లాగిన్ లేదు") : !open ? tr("Assignment was not accepted before the case closed.", "కేసు ముగిసే ముందు కేటాయింపు అంగీకరించబడలేదు.") : tr("Waiting for assigned member to accept", "నియమించిన సభ్యుడి అంగీకారం కోసం వేచి ఉంది")) : !open ? tr("No support member was assigned before the case closed.", "కేసు ముగిసే ముందు సహాయకుడిని కేటాయించలేదు.") : acknowledged ? tr("Select a locally approved member for this case.", "ఈ కేసుకు స్థానికంగా ఆమోదించిన సభ్యుడిని ఎంచుకోండి.") : tr("The Control Room must acknowledge the case and assign support.", "కంట్రోల్ రూమ్ కేసును స్వీకరించి సహాయకుడిని కేటాయించాలి."), action: open && !item.responderId ? onAssign : open && item.responderId && !item.assignmentAcceptedAt ? onAccept : undefined, actionLabel: item.responderId ? tr("Accept my assignment", "నా కేటాయింపును అంగీకరించండి") : needsSupportProfile ? tr("Add support member", "సహాయకుడిని చేర్చండి") : tr("Choose support", "సహాయకుడిని ఎంచుకోండి") },
    { label: tr("Police/Emergency Service Contacted", "పోలీసులు/అత్యవసర సేవలను సంప్రదించడం"), done: false, note: tr("Official integration unavailable; no service was contacted.", "అధికారిక అనుసంధానం లేదు; ఎవరినీ సంప్రదించలేదు."), unavailable: true },
    { label: tr("Case In Progress", "కేసు కొనసాగుతోంది"), done: inProgress, note: !inProgress && !open ? tr("Not recorded before the case was closed.", "కేసు ముగిసే ముందు నమోదు చేయబడలేదు.") : !inProgress && !item.responderId ? tr("Assign support first.", "ముందుగా సహాయకుడిని నియమించండి.") : undefined, action: open && Boolean(item.responderId) && !inProgress ? onStart : undefined, actionLabel: tr("Start case", "కేసు ప్రారంభించండి") },
    { label: tr("Case Resolved", "కేసు పరిష్కరించబడింది"), done: item.status === "resolved", action: open ? onResolve : undefined, actionLabel: tr("Mark resolved", "పరిష్కరించబడినట్లు గుర్తించండి") },
  ];

  return (
    <div className="case-status-grid" aria-label="Case progress">
      {stages.map((stage) => (
        <div key={stage.label} className={`case-stage ${stage.done ? "done" : ""} ${stage.unavailable ? "unavailable" : ""}`}>
          <span className="stage-mark" aria-hidden="true">{stage.done && <Icon name="check" size={12} />}</span>
          <span>
            {stage.label}
            <small className="stage-note" style={{ display: "block" }}>{stage.note || (stage.done ? tr("Completed", "పూర్తయింది") : tr("Pending", "పెండింగ్‌లో ఉంది"))}</small>
            {stage.support && item.responderId && (
              <span className="stage-support-details">
                <strong>{responder?.name || tr("Support profile unavailable", "సహాయకుడి వివరాలు అందుబాటులో లేవు")}</strong>
                {responder && <span>{responder.verified ? tr("Locally approved", "స్థానికంగా ఆమోదించబడింది") : tr("Local approval pending", "స్థానిక ఆమోదం పెండింగ్‌లో ఉంది")}</span>}
                {responder?.phone && <a href={`tel:${responder.phone}`}>{responder.phone}</a>}
                {responder?.contactEmail && <a href={`mailto:${responder.contactEmail}`}>{responder.contactEmail}</a>}
                {item.assignmentAcceptedAt && item.assignmentAcceptedBy && <span>{tr("Accepted by", "అంగీకరించినవారు")}: {item.assignmentAcceptedBy}</span>}
              </span>
            )}
            {stage.action && <button type="button" className="button button-small progress-action" disabled={busy} onClick={stage.action}>{stage.actionLabel}</button>}
          </span>
        </div>
      ))}
    </div>
  );
}

import type { ReactNode } from 'react';

export interface SetupStepItem {
  key: string;
  title: string;
  detail: string;
  status: 'done' | 'current' | 'pending';
}

export function SetupStepper({
  steps,
  hint,
  action,
}: {
  steps: SetupStepItem[];
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <section className="panel-surface setup-stepper" aria-label="配置步骤引导">
      <div className="setup-stepper-grid">
        {steps.map((step, index) => (
          <div key={step.key} className={`setup-step setup-step-${step.status}`}>
            <div className="setup-step-badge">
              {step.status === 'done' ? '✓' : step.status === 'current' ? '●' : index + 1}
            </div>
            <div className="setup-step-body">
              <strong>{step.title}</strong>
              <p>{step.detail}</p>
            </div>
          </div>
        ))}
      </div>
      {(hint || action) && (
        <div className="setup-stepper-footer">
          <span className="settings-note">{hint}</span>
          {action && <div className="setup-stepper-action">{action}</div>}
        </div>
      )}
    </section>
  );
}

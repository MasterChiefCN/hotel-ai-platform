import { planMaterialQuotaLabel } from '../../../packages/contracts/src/materials';
import {
  availablePlanFeatureLabels,
  DEFAULT_PLAN_FEATURES,
  type PlanFeatures,
} from '../../../packages/contracts/src/billing';
import { Icon } from './ui';

export function PlanBenefits({
  benefits,
  materialQuotaBytes,
  features = DEFAULT_PLAN_FEATURES,
  compact = false,
}: {
  benefits: readonly string[];
  materialQuotaBytes: string | null;
  features?: PlanFeatures;
  compact?: boolean;
}) {
  return (
    <ul
      className={compact ? 'plan-benefits compact' : 'plan-benefits'}
      role="list"
      aria-label="套餐权益"
    >
      <li>
        <Icon name="check" size={compact ? 15 : 19} />
        <span>{planMaterialQuotaLabel(materialQuotaBytes ?? null)}</span>
      </li>
      {availablePlanFeatureLabels(features).map((text) => (
        <li key={text}>
          <Icon name="check" size={compact ? 15 : 19} />
          <span>{text}</span>
        </li>
      ))}
      {benefits.map((text) => (
        <li key={text}>
          <Icon name="check" size={compact ? 15 : 19} />
          <span>{text}</span>
        </li>
      ))}
    </ul>
  );
}

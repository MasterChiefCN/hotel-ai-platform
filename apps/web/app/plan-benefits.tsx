import { Icon } from './ui';

export function PlanBenefits({
  benefits,
  compact = false,
}: {
  benefits: readonly string[];
  compact?: boolean;
}) {
  return (
    <ul
      className={compact ? 'plan-benefits compact' : 'plan-benefits'}
      role="list"
      aria-label="套餐权益"
    >
      {benefits.map((text) => (
        <li key={text}>
          <Icon name="check" size={compact ? 15 : 19} />
          <span>{text}</span>
        </li>
      ))}
    </ul>
  );
}

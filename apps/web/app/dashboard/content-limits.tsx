import { useEffect, useState, type ComponentProps } from 'react';
import { api } from '../../../../packages/client/src';
import type {
  GenerationLimits,
  GenerationPolicy,
} from '../../../../packages/contracts/src/generation-limits';
import { useDashboard } from './shell';

export function useGenerationLimits() {
  const { isGuest } = useDashboard();
  const [limits, setLimits] = useState<GenerationLimits>();
  useEffect(() => {
    if (isGuest) return;
    let active = true;
    const refresh = () => {
      void api<GenerationPolicy>('/generations/limits')
        .then((value) => {
          if (active) setLimits(value.limits);
        })
        .catch(() => {
          /* The server still validates every submitted request. */
        });
    };
    refresh();
    const timer = setInterval(refresh, 60000);
    window.addEventListener('focus', refresh);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [isGuest]);
  return limits;
}
export function ContentTextarea(props: ComponentProps<'textarea'>) {
  const count = String(props.value ?? props.defaultValue ?? '').length;
  return (
    <>
      <textarea {...props} />
      <small className="muted" aria-hidden="true">
        {count}
        {props.maxLength === undefined ? '' : ` / ${props.maxLength}`} 字
      </small>
    </>
  );
}

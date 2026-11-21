import { useEffect, useState } from 'react';
import { api } from '../../../../packages/client/src';
import type {
  GenerationLimits,
  GenerationPolicy,
} from '../../../../packages/contracts/src/generation-limits';

export function useGenerationLimits() {
  const [limits, setLimits] = useState<GenerationLimits>();
  useEffect(() => {
    let active = true;
    const refresh = () => {
      void api<GenerationPolicy>('/generations/limits')
        .then((value) => {
          if (active) setLimits(value.limits);
        })
        .catch(() => {
          /* Submitted values are always validated by the API. */
        });
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
    };
  }, []);
  return limits;
}

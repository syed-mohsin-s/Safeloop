import { invoke } from '@forge/bridge';
import { xcss, type LozengeProps } from '@forge/react';
import type { DriftTier } from '../domain/types';

export interface SelectOption {
  label: string;
  value: string;
}

export const FALLBACK_HUMAN_DECISION_NOTICE =
  'Advisory hazard signal only — qualified EHS human review and formal sign-off are required before authorizing production changes or operation (ISO 45001:2018 Clauses 8.1.2, 8.1.3, and 10.2).';

export const cardBoxStyle = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderRadius: 'radius.medium',
  padding: 'space.150',
});

export function getTierLozengeAppearance(tier: DriftTier): LozengeProps['appearance'] {
  switch (tier) {
    case 'CRITICAL_DRIFT':
      return 'removed';
    case 'ELEVATED_WATCH':
      return 'moved';
    case 'LOW_SIGNAL':
      return 'success';
  }
}

export function formatIsoDate(value: string | null | undefined): string {
  if (!value) {
    return 'Unknown';
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : value;
}

export async function invokeResolver<T>(
  functionKey: string,
  payload?: Parameters<typeof invoke>[1],
): Promise<T> {
  const result = await invoke<T>(functionKey, payload);
  if (
    result &&
    typeof result === 'object' &&
    'body' in result &&
    'metadata' in result
  ) {
    return result.body;
  }
  return result as T;
}

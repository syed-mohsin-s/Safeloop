import { invoke } from '@forge/bridge';
import { xcss, type LozengeProps } from '@forge/react';
import type { DriftEvaluationResult, DriftTier } from '../domain/types';
import type { StorageMode } from '../services/storage';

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

export function formatTierLabel(tier: DriftTier): string {
  switch (tier) {
    case 'CRITICAL_DRIFT':
      return 'Critical Drift';
    case 'ELEVATED_WATCH':
      return 'Elevated Watch';
    case 'LOW_SIGNAL':
      return 'Low Signal';
  }
}

const MECHANISM_DISPLAY_LABELS: Record<string, string> = {
  fluid_leak: 'Fluid / hydraulic leak',
  pneumatic_leak: 'Pneumatic / compressed air leak',
  pinch_point: 'Pinch point / crush',
  electrical: 'Electrical hazard',
  ergonomic: 'Ergonomic strain',
  lighting: 'Lighting / visibility',
  housekeeping: 'Housekeeping / slip-trip',
};

export function formatMechanismLabel(mechanism: string): string {
  const known = MECHANISM_DISPLAY_LABELS[mechanism];
  if (known) {
    return known;
  }
  const readable = mechanism.replace(/_/g, ' ').trim();
  return readable ? readable.charAt(0).toUpperCase() + readable.slice(1) : 'Unspecified hazard';
}

export function formatStorageModeLabel(mode: StorageMode): string {
  return mode === 'CONFLUENCE' ? 'Confluence Connected' : 'Jira-Only Mode';
}

export function buildWhyThisScore(evaluation: DriftEvaluationResult): string {
  const reasons: string[] = [];
  if (evaluation.dominantMechanism) {
    const readable = evaluation.dominantMechanism.replace(/_/g, ' ');
    reasons.push(`${evaluation.dominantClusterCount}x ${readable} near-misses in 30 days`);
  } else if (evaluation.recentTicketCount > 0) {
    reasons.push(`${evaluation.recentTicketCount} unrelated near-miss(es) in 30 days`);
  }
  if (evaluation.unreviewedChangesCount > 0) {
    reasons.push(`${evaluation.unreviewedChangesCount} unreviewed post-SOP equipment change(s)`);
  }
  if (evaluation.sopAgeDays > 90) {
    reasons.push(`SOP last reviewed ${evaluation.sopAgeDays} days ago`);
  }
  if (evaluation.breakdown.severityEscalationPts > 0) {
    reasons.push('includes high-energy or line-stop event');
  }
  return reasons.length > 0
    ? `Why this score: ${reasons.join(' + ')}.`
    : 'Why this score: Baseline monitoring only — no active drift triggers.';
}

export function buildUnclassifiedHint(evaluation: DriftEvaluationResult): string | null {
  if (evaluation.unclassifiedTicketCount <= 0) {
    return null;
  }
  const noun = evaluation.unclassifiedTicketCount === 1 ? 'ticket' : 'tickets';
  return `${evaluation.unclassifiedTicketCount} ${noun} unclassified — add a mechanism label (e.g., fluid_leak, pinch_point, housekeeping) so SafeLoop can cluster them.`;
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

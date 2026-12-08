import React, { useEffect, useState } from 'react';
import { rovo } from '@forge/bridge';
import ForgeReconciler, {
  Box,
  Button,
  Heading,
  Inline,
  Label,
  LoadingButton,
  Lozenge,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  useProductContext,
} from '@forge/react';
import type { DriftEvaluationResult } from '../domain/types';
import type {
  IssueDriftContextResponse,
  SopSummary,
  UnreviewedChangeSummary,
  WorkstationDriftResponse,
} from '../resolvers/panel';
import type { StorageMode } from '../services/storage';
import {
  cardBoxStyle,
  FALLBACK_HUMAN_DECISION_NOTICE,
  formatIsoDate,
  getTierLozengeAppearance,
  invokeResolver,
  type SelectOption,
} from './shared';

const ROVO_AGENT_KEY = 'safeloop-ehs-agent';
const ROVO_AGENT_NAME = 'SafeLoop EHS Officer';

interface WorkstationViewProps {
  workstationId: string;
  evaluation: DriftEvaluationResult;
  unreviewedChanges: UnreviewedChangeSummary[];
  storageMode: StorageMode;
  sop: SopSummary;
  humanDecisionNotice: string;
  issueKey?: string | null;
  openingRovo: boolean;
  rovoNotice: string | null;
  onOpenRovo: (workstationId: string) => void;
}

const WorkstationDriftDetails = ({
  workstationId,
  evaluation,
  unreviewedChanges,
  storageMode,
  sop,
  humanDecisionNotice,
  issueKey,
  openingRovo,
  rovoNotice,
  onOpenRovo,
}: WorkstationViewProps) => {
  const isFallbackStorage = storageMode === 'KVS_FALLBACK_NO_CONFLUENCE';

  return (
    <Stack space="space.150">
      <Box xcss={cardBoxStyle}>
        <Stack space="space.100">
          <Inline space="space.100" alignBlock="center" spread="space-between" shouldWrap>
            <Heading size="medium">{workstationId}</Heading>
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Lozenge appearance={getTierLozengeAppearance(evaluation.tier)} isBold>
                {evaluation.tier}
              </Lozenge>
              <Text weight="bold">{`${evaluation.score} / 100`}</Text>
            </Inline>
          </Inline>

          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Lozenge appearance={evaluation.driftConfirmed ? 'removed' : 'default'}>
              {evaluation.driftConfirmed ? 'Drift Confirmed: Yes' : 'Drift Confirmed: No'}
            </Lozenge>
            <Lozenge appearance={isFallbackStorage ? 'moved' : 'success'}>
              {isFallbackStorage ? 'KVS_FALLBACK_NO_CONFLUENCE (Jira-Only)' : 'CONFLUENCE'}
            </Lozenge>
            {issueKey ? <Lozenge appearance="inprogress">{`Issue: ${issueKey}`}</Lozenge> : null}
          </Inline>

          {!evaluation.driftConfirmed && evaluation.tier === 'ELEVATED_WATCH' ? (
            <Text size="small" color="color.text.subtle">
              Multiple unrelated mechanisms without an unreviewed MoC; supervisor bay walkthrough
              recommended before SOP rewrites.
            </Text>
          ) : null}

          {isFallbackStorage ? (
            <Text size="small" color="color.text.warning">
              Running in Jira-only fallback mode (KVS_FALLBACK_NO_CONFLUENCE). Active SOP content
              and draft redlines are persisted in Forge KVS while Confluence is unavailable.
            </Text>
          ) : null}
        </Stack>
      </Box>

      <Box xcss={cardBoxStyle}>
        <Stack space="space.075">
          <Heading size="small">Deterministic 4-Factor Breakdown</Heading>
          <Text>
            {`Mechanism Cluster (mechanismClusterPts): ${evaluation.breakdown.mechanismClusterPts} / 40 pts`}
          </Text>
          <Text size="small" color="color.text.subtle">
            {`30-day tickets: ${evaluation.recentTicketCount} | Dominant mechanism: ${
              evaluation.dominantMechanism ?? 'none'
            } (${evaluation.dominantClusterCount}x)`}
          </Text>
          <Text>
            {`Unreviewed MoC (unreviewedChangePts): ${evaluation.breakdown.unreviewedChangePts} / 35 pts (${evaluation.unreviewedChangesCount} change(s))`}
          </Text>
          <Text>
            {`SOP Staleness (sopStalenessPts): ${evaluation.breakdown.sopStalenessPts} / 15 pts (sopAgeDays: ${evaluation.sopAgeDays} days)`}
          </Text>
          <Text>
            {`Severity Escalation (severityEscalationPts): ${evaluation.breakdown.severityEscalationPts} / 10 pts`}
          </Text>
          <Text size="small" color="color.text.subtle">
            {`Active SOP: ${sop.title} | Page ID: ${sop.pageId ?? 'KVS-local'} | Reviewed: ${formatIsoDate(sop.lastReviewedAt)}`}
          </Text>
        </Stack>
      </Box>

      <Box xcss={cardBoxStyle}>
        <Stack space="space.075">
          <Heading size="small">Post-SOP Engineering Changes (unreviewedChanges)</Heading>
          {unreviewedChanges.length === 0 ? (
            <Text color="color.text.subtle">
              No unreviewed post-SOP engineering changes recorded.
            </Text>
          ) : (
            unreviewedChanges.map((change) => (
              <Text key={change.id}>
                {`• ${change.code}${change.issueKey ? ` (${change.issueKey})` : ''}: ${
                  change.description
                } — Completed ${formatIsoDate(change.completedAt)}`}
              </Text>
            ))
          )}
        </Stack>
      </Box>

      <Box xcss={cardBoxStyle}>
        <Stack space="space.075">
          <Heading size="small">Triggered ISO 45001:2018 Clauses</Heading>
          {evaluation.iso45001References.length === 0 ? (
            <Text color="color.text.subtle">
              No escalation clauses triggered at baseline signal (monitored against ISO 45001:2018
              Clauses 8.1.2, 8.1.3, and 10.2).
            </Text>
          ) : (
            evaluation.iso45001References.map((ref) => (
              <Text key={ref.clause}>{`• Clause ${ref.clause}: ${ref.title}`}</Text>
            ))
          )}
        </Stack>
      </Box>

      <SectionMessage appearance="warning" title="Qualified EHS Human Decision Required">
        <Text>{humanDecisionNotice}</Text>
      </SectionMessage>

      <Inline space="space.100" alignBlock="center" shouldWrap>
        <LoadingButton
          appearance="primary"
          isLoading={openingRovo}
          onClick={() => onOpenRovo(workstationId)}
        >
          Open in Rovo EHS Officer
        </LoadingButton>
      </Inline>

      {rovoNotice ? (
        <SectionMessage appearance="information" title="Rovo Assistant Fallback Notice">
          <Text>{rovoNotice}</Text>
        </SectionMessage>
      ) : null}
    </Stack>
  );
};

const DriftRadarPanel = () => {
  const productContext = useProductContext();
  const contextIssueKey = (
    productContext?.extension as { issue?: { key?: string } } | undefined
  )?.issue?.key;
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [contextData, setContextData] = useState<IssueDriftContextResponse | null>(null);
  const [selectedBay, setSelectedBay] = useState<string>('');
  const [inspectingBay, setInspectingBay] = useState(false);
  const [inspectedBayData, setInspectedBayData] = useState<WorkstationDriftResponse | null>(null);
  const [openingRovo, setOpeningRovo] = useState(false);
  const [rovoNotice, setRovoNotice] = useState<string | null>(null);

  const loadContext = async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const response = await invokeResolver<IssueDriftContextResponse>('getIssueDriftContext');
      setContextData(response);
      if (!response.linked && response.availableBays.length > 0) {
        setSelectedBay((prev) => prev || response.availableBays[0] || '');
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to load SafeLoop issue drift context.',
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadContext();
  }, [contextIssueKey]);

  const handleOpenRovo = async (workstationId: string) => {
    setOpeningRovo(true);
    setRovoNotice(null);
    const prompt = `Audit ${workstationId} for SOP drift using evaluate-workstation-drift and fetch-active-sop.`;

    try {
      if (typeof rovo.isEnabled === 'function') {
        const enabled = await rovo.isEnabled();
        if (!enabled) {
          setRovoNotice(
            `Rovo is currently disabled on this Atlassian site. Review the deterministic breakdown above or run "${prompt}" once Rovo is enabled.`,
          );
          return;
        }
      }

      await rovo.open({
        type: 'forge',
        agentKey: ROVO_AGENT_KEY,
        agentName: ROVO_AGENT_NAME,
        prompt,
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Rovo chat could not be opened.';
      setRovoNotice(
        `Rovo EHS Officer could not be launched automatically (${detail}). Verify Rovo is enabled for this Jira site or inspect bays in the SafeLoop Safety Command Center.`,
      );
    } finally {
      setOpeningRovo(false);
    }
  };

  const handleInspectBay = async () => {
    if (!selectedBay) {
      return;
    }
    setInspectingBay(true);
    setRovoNotice(null);
    try {
      const result = await invokeResolver<WorkstationDriftResponse>('getWorkstationDrift', {
        workstationId: selectedBay,
      });
      setInspectedBayData(result);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to inspect selected workstation drift.',
      );
    } finally {
      setInspectingBay(false);
    }
  };

  if (loading) {
    return (
      <Stack space="space.150">
        <Heading size="medium">SafeLoop Drift Radar</Heading>
        <Inline space="space.100" alignBlock="center">
          <Spinner size="medium" label="Loading SafeLoop Drift Radar" />
          <Text>Evaluating deterministic workstation SOP drift...</Text>
        </Inline>
        <SectionMessage appearance="warning" title="Qualified EHS Human Decision Required">
          <Text>{FALLBACK_HUMAN_DECISION_NOTICE}</Text>
        </SectionMessage>
      </Stack>
    );
  }

  if (errorMessage || !contextData) {
    return (
      <Stack space="space.150">
        <Heading size="medium">SafeLoop Drift Radar</Heading>
        <SectionMessage appearance="error" title="Unable to Load Drift Context">
          <Text>{errorMessage ?? 'No response returned from Drift Radar resolver.'}</Text>
        </SectionMessage>
        <Button appearance="default" onClick={() => void loadContext()}>
          Retry
        </Button>
        <SectionMessage appearance="warning" title="Qualified EHS Human Decision Required">
          <Text>{FALLBACK_HUMAN_DECISION_NOTICE}</Text>
        </SectionMessage>
      </Stack>
    );
  }

  if (contextData.linked) {
    return (
      <Stack space="space.150">
        <Heading size="medium">SafeLoop Drift Radar</Heading>
        <WorkstationDriftDetails
          workstationId={contextData.workstationId}
          evaluation={contextData.evaluation}
          unreviewedChanges={contextData.unreviewedChanges}
          storageMode={contextData.storageMode}
          sop={contextData.sop}
          humanDecisionNotice={contextData.humanDecisionNotice}
          issueKey={contextData.issueKey}
          openingRovo={openingRovo}
          rovoNotice={rovoNotice}
          onOpenRovo={(id) => void handleOpenRovo(id)}
        />
      </Stack>
    );
  }

  const bayOptions: SelectOption[] = contextData.availableBays.map((bay) => ({
    label: bay,
    value: bay,
  }));
  const selectedOption = bayOptions.find((opt) => opt.value === selectedBay) ?? null;

  return (
    <Stack space="space.150">
      <Heading size="medium">SafeLoop Drift Radar</Heading>

      <SectionMessage appearance="information" title="Issue Not Linked to a SafeLoop Workstation">
        <Text>
          {`Issue ${
            contextData.issueKey ?? 'current issue'
          } is not linked to a tracked SafeLoop workstation bay. Open the SafeLoop Safety Command Center in the Jira project sidebar to seed the 3-bay demo plant or import external CMMS near-misses.`}
        </Text>
      </SectionMessage>

      {bayOptions.length > 0 ? (
        <Box xcss={cardBoxStyle}>
          <Stack space="space.100">
            <Heading size="small">Read-Only Bay Drift Lookup</Heading>
            <Label labelFor="unlinked-bay-select">Select Seeded Workstation Bay</Label>
            <Select
              inputId="unlinked-bay-select"
              options={bayOptions}
              value={selectedOption}
              placeholder="Choose a workstation bay"
              onChange={(option) => {
                if (option && !Array.isArray(option) && 'value' in option) {
                  setSelectedBay(String(option.value));
                }
              }}
            />
            <Inline space="space.100">
              <LoadingButton
                appearance="default"
                isLoading={inspectingBay}
                isDisabled={!selectedBay}
                onClick={() => void handleInspectBay()}
              >
                Inspect Workstation Drift
              </LoadingButton>
            </Inline>
          </Stack>
        </Box>
      ) : null}

      {inspectedBayData && inspectedBayData.found ? (
        <WorkstationDriftDetails
          workstationId={inspectedBayData.workstationId}
          evaluation={inspectedBayData.evaluation}
          unreviewedChanges={inspectedBayData.unreviewedChanges}
          storageMode={inspectedBayData.storageMode}
          sop={inspectedBayData.sop}
          humanDecisionNotice={inspectedBayData.humanDecisionNotice}
          openingRovo={openingRovo}
          rovoNotice={rovoNotice}
          onOpenRovo={(id) => void handleOpenRovo(id)}
        />
      ) : null}

      {inspectedBayData && !inspectedBayData.found ? (
        <SectionMessage appearance="warning" title="Workstation Not Found">
          <Text>{inspectedBayData.message}</Text>
        </SectionMessage>
      ) : null}

      <SectionMessage appearance="warning" title="Qualified EHS Human Decision Required">
        <Text>{contextData.humanDecisionNotice}</Text>
      </SectionMessage>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <DriftRadarPanel />
  </React.StrictMode>,
);

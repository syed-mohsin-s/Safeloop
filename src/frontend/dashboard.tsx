import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  DynamicTable,
  ErrorMessage,
  Heading,
  Inline,
  Label,
  LoadingButton,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  StackBarChart,
  Text,
  Textfield,
  Toggle,
  useProductContext,
  type DynamicTableProps,
} from '@forge/react';
import type {
  CommandCenterBaySummary,
  CommandCenterData,
  SeedDemoPlantResponse,
  SubmitExternalCmmsNearMissResponse,
} from '../resolvers/dashboard';
import {
  cardBoxStyle,
  FALLBACK_HUMAN_DECISION_NOTICE,
  getTierLozengeAppearance,
  invokeResolver,
  type SelectOption,
} from './shared';

const DEFAULT_BAY_OPTIONS: SelectOption[] = [
  { label: 'BAY-04-PRESS (Hydraulic Stamping Press #4)', value: 'BAY-04-PRESS' },
  { label: 'BAY-07-ASSY (Sub-Assembly Line #7)', value: 'BAY-07-ASSY' },
  { label: 'BAY-02-WELD (Robotic Weld Cell #2)', value: 'BAY-02-WELD' },
];

const MECHANISM_OPTIONS: SelectOption[] = [
  { label: 'fluid_leak', value: 'fluid_leak' },
  { label: 'pinch_point', value: 'pinch_point' },
  { label: 'electrical', value: 'electrical' },
  { label: 'ergonomic', value: 'ergonomic' },
  { label: 'lighting', value: 'lighting' },
  { label: 'housekeeping', value: 'housekeeping' },
  { label: 'other', value: 'other' },
];

const SCORECARD_HEAD: NonNullable<DynamicTableProps['head']> = {
  cells: [
    { key: 'workstation', content: 'Workstation' },
    { key: 'scoreTier', content: 'Score & Tier' },
    { key: 'driftConfirmed', content: 'Drift Confirmed' },
    { key: 'mocFlag', content: 'Unreviewed MoC Flag' },
    { key: 'sopAge', content: 'SOP Age (days)' },
    { key: 'isoClauses', content: 'ISO 45001 Clauses' },
  ],
};

function buildScorecardRows(
  bays: CommandCenterBaySummary[],
): NonNullable<DynamicTableProps['rows']> {
  return bays.map((bay) => {
    const { evaluation, unreviewedMocLabels } = bay;
    const clausesText =
      evaluation.isoClausesTriggered.length > 0
        ? evaluation.isoClausesTriggered.join(', ')
        : 'None triggered';

    return {
      key: bay.workstationId,
      cells: [
        {
          key: `${bay.workstationId}-id`,
          content: <Text weight="bold">{bay.workstationId}</Text>,
        },
        {
          key: `${bay.workstationId}-score`,
          content: (
            <Inline space="space.100" alignBlock="center">
              <Text weight="bold">{`${evaluation.score} / 100`}</Text>
              <Lozenge appearance={getTierLozengeAppearance(evaluation.tier)}>
                {evaluation.tier}
              </Lozenge>
            </Inline>
          ),
        },
        {
          key: `${bay.workstationId}-confirmed`,
          content: (
            <Lozenge appearance={evaluation.driftConfirmed ? 'removed' : 'default'}>
              {evaluation.driftConfirmed ? 'Yes' : 'No'}
            </Lozenge>
          ),
        },
        {
          key: `${bay.workstationId}-moc`,
          content:
            unreviewedMocLabels.length > 0 ? (
              <Lozenge appearance="removed">{unreviewedMocLabels.join(', ')}</Lozenge>
            ) : (
              <Text color="color.text.subtle">None</Text>
            ),
        },
        {
          key: `${bay.workstationId}-age`,
          content: `${evaluation.sopAgeDays} days`,
        },
        {
          key: `${bay.workstationId}-iso`,
          content: clausesText,
        },
      ],
    };
  });
}

const SafetyCommandCenter = () => {
  const productContext = useProductContext();
  const contextProjectKey = (
    productContext?.extension as { project?: { key?: string } } | undefined
  )?.project?.key;
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [data, setData] = useState<CommandCenterData | null>(null);
  const [seedingMode, setSeedingMode] = useState<'seed' | 'reset' | null>(null);
  const [seedFeedback, setSeedFeedback] = useState<{
    appearance: 'success' | 'information';
    title: string;
    message: string;
  } | null>(null);

  const [isCmmsModalOpen, setIsCmmsModalOpen] = useState(false);
  const [cmmsWorkstationId, setCmmsWorkstationId] = useState<string>('BAY-02-WELD');
  const [cmmsMechanism, setCmmsMechanism] = useState<string>('fluid_leak');
  const [cmmsHighEnergy, setCmmsHighEnergy] = useState<boolean>(false);
  const [cmmsSummary, setCmmsSummary] = useState<string>('');
  const [cmmsFormError, setCmmsFormError] = useState<string | null>(null);
  const [submittingCmms, setSubmittingCmms] = useState(false);
  const [cmmsSuccessNotice, setCmmsSuccessNotice] =
    useState<SubmitExternalCmmsNearMissResponse | null>(null);

  const loadDashboard = async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const response = await invokeResolver<CommandCenterData>('getCommandCenterData');
      setData(response);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to load SafeLoop Command Center.',
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDashboard();
  }, [contextProjectKey]);

  const handleSeedDemo = async (forceReset: boolean) => {
    setSeedingMode(forceReset ? 'reset' : 'seed');
    setErrorMessage(null);
    setSeedFeedback(null);
    setCmmsSuccessNotice(null);

    try {
      const response = await invokeResolver<SeedDemoPlantResponse>('seedDemoPlant', {
        forceReset,
      });
      setData(response);

      if (response.seedStatus === 'already_seeded') {
        setSeedFeedback({
          appearance: 'information',
          title: 'Demo Plant Already Seeded (Idempotent)',
          message: `AutoPress Mfg. bays are already seeded in project ${response.projectKey}. Use "Reset Demo Data" to recreate fresh demo tickets and scores.`,
        });
      } else {
        setSeedFeedback({
          appearance: 'success',
          title: forceReset ? 'Demo Plant Reset Complete' : '3-Bay Demo Plant Seeded',
          message: `Initialized BAY-04-PRESS, BAY-07-ASSY, and BAY-02-WELD in project ${response.projectKey} (${response.storageMode}).`,
        });
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to seed AutoPress demo plant.');
    } finally {
      setSeedingMode(null);
    }
  };

  const handleOpenCmmsModal = () => {
    const firstBay = data?.bays[0]?.workstationId;
    const hasCurrent = data?.bays.some((bay) => bay.workstationId === cmmsWorkstationId);
    if (!hasCurrent && firstBay) {
      setCmmsWorkstationId(firstBay);
    }
    setCmmsFormError(null);
    setCmmsSummary('');
    setCmmsHighEnergy(false);
    setIsCmmsModalOpen(true);
  };

  const handleSubmitCmms = async () => {
    const trimmedSummary = cmmsSummary.trim();
    if (!trimmedSummary) {
      setCmmsFormError('Please enter a near-miss summary before submitting.');
      return;
    }

    const effectiveWorkstationId =
      data?.bays.find((bay) => bay.workstationId === cmmsWorkstationId)?.workstationId ??
      data?.bays[0]?.workstationId ??
      cmmsWorkstationId;

    setSubmittingCmms(true);
    setCmmsFormError(null);
    try {
      const response = await invokeResolver<SubmitExternalCmmsNearMissResponse>(
        'submitExternalCmmsNearMiss',
        {
          workstationId: effectiveWorkstationId,
          mechanism: cmmsMechanism,
          highEnergyOrLineStop: cmmsHighEnergy,
          summary: trimmedSummary,
        },
      );
      setData(response.commandCenterData);
      setCmmsSuccessNotice(response);
      setIsCmmsModalOpen(false);
      setCmmsSummary('');
      setCmmsHighEnergy(false);
    } catch (err) {
      setCmmsFormError(
        err instanceof Error ? err.message : 'Failed to ingest external CMMS near-miss.',
      );
    } finally {
      setSubmittingCmms(false);
    }
  };

  if (loading && !data) {
    return (
      <Stack space="space.200">
        <Heading size="large">SafeLoop Safety Command Center</Heading>
        <Inline space="space.100" alignBlock="center">
          <Spinner size="medium" label="Loading SafeLoop Command Center" />
          <Text>Loading plant SOP drift scorecard and 30-day hazard telemetry...</Text>
        </Inline>
        <SectionMessage appearance="warning" title="Qualified EHS Human Decision Required">
          <Text>{FALLBACK_HUMAN_DECISION_NOTICE}</Text>
        </SectionMessage>
      </Stack>
    );
  }

  const noticeText = data?.humanDecisionNotice ?? FALLBACK_HUMAN_DECISION_NOTICE;
  const storageMode = data?.storageMode ?? 'KVS_FALLBACK_NO_CONFLUENCE';
  const isFallbackStorage = storageMode === 'KVS_FALLBACK_NO_CONFLUENCE';
  const baySelectOptions: SelectOption[] =
    data && data.bays.length > 0
      ? data.bays.map((bay) => ({ label: bay.workstationId, value: bay.workstationId }))
      : DEFAULT_BAY_OPTIONS;

  return (
    <Stack space="space.200">
      <Inline space="space.150" alignBlock="center" spread="space-between" shouldWrap>
        <Heading size="large">SafeLoop Safety Command Center</Heading>
        <Inline space="space.100" alignBlock="center" shouldWrap>
          {data ? <Lozenge appearance="inprogress">{`Project: ${data.projectKey}`}</Lozenge> : null}
          <Lozenge appearance={isFallbackStorage ? 'moved' : 'success'}>
            {isFallbackStorage ? 'KVS_FALLBACK_NO_CONFLUENCE (Jira-Only)' : 'CONFLUENCE'}
          </Lozenge>
        </Inline>
      </Inline>

      <SectionMessage appearance="warning" title="Qualified EHS Human Decision & Storage Status">
        <Stack space="space.075">
          <Text>{noticeText}</Text>
          <Text size="small">
            {data?.seeded
              ? isFallbackStorage
                ? 'Storage Mode: Jira-only Forge KVS fallback active (Confluence space unavailable). SOP baselines and redline drafts persist in KVS.'
                : 'Storage Mode: Live Confluence SOP storage connected alongside Forge KVS telemetry.'
              : 'Plant status: Not yet seeded for this Jira project. Seed the 3-bay demo plant below to run live drift evaluations.'}
          </Text>
        </Stack>
      </SectionMessage>

      <Inline space="space.100" alignBlock="center" shouldWrap>
        <LoadingButton
          appearance="primary"
          isLoading={seedingMode === 'seed'}
          isDisabled={seedingMode !== null || submittingCmms}
          onClick={() => void handleSeedDemo(false)}
        >
          Seed 3-Bay Demo Plant (AutoPress Mfg.)
        </LoadingButton>
        <LoadingButton
          appearance="default"
          isLoading={seedingMode === 'reset'}
          isDisabled={seedingMode !== null || submittingCmms}
          onClick={() => void handleSeedDemo(true)}
        >
          Reset Demo Data
        </LoadingButton>
        <Button
          appearance="default"
          isDisabled={!data?.seeded || seedingMode !== null || submittingCmms}
          onClick={handleOpenCmmsModal}
        >
          Import External CMMS Near-Miss
        </Button>
        <Button
          appearance="subtle"
          isDisabled={loading || seedingMode !== null || submittingCmms}
          onClick={() => void loadDashboard()}
        >
          Refresh
        </Button>
      </Inline>

      {errorMessage ? (
        <SectionMessage appearance="error" title="Command Center Error">
          <Text>{errorMessage}</Text>
        </SectionMessage>
      ) : null}

      {seedFeedback ? (
        <SectionMessage appearance={seedFeedback.appearance} title={seedFeedback.title}>
          <Text>{seedFeedback.message}</Text>
        </SectionMessage>
      ) : null}

      {cmmsSuccessNotice ? (
        <SectionMessage
          appearance="success"
          title={`External CMMS Near-Miss Ingested (${cmmsSuccessNotice.createdIssueKey})`}
        >
          <Stack space="space.050">
            <Text>
              {`${cmmsSuccessNotice.evaluation.workstationId} recomputed deterministically: ${cmmsSuccessNotice.evaluation.score} / 100 (${cmmsSuccessNotice.evaluation.tier}, Drift Confirmed: ${
                cmmsSuccessNotice.evaluation.driftConfirmed ? 'Yes' : 'No'
              }).`}
            </Text>
            <Text size="small">{cmmsSuccessNotice.humanDecisionNotice}</Text>
          </Stack>
        </SectionMessage>
      ) : null}

      {data && data.chartData.length > 0 ? (
        <Box xcss={cardBoxStyle}>
          <StackBarChart
            data={data.chartData}
            xAccessor="workstationId"
            yAccessor="count"
            colorAccessor="mechanism"
            title="30-Day Near-Miss Distribution by Workstation"
            subtitle="Stacked by normalized hazard mechanism (Jira + External CMMS intake)"
            height={320}
            showBorder={false}
          />
        </Box>
      ) : (
        <SectionMessage appearance="information" title="30-Day Near-Miss Distribution Empty">
          <Text>
            No near-miss records exist for this project yet. Click &quot;Seed 3-Bay Demo Plant
            (AutoPress Mfg.)&quot; to create BAY-04-PRESS, BAY-07-ASSY, and BAY-02-WELD.
          </Text>
        </SectionMessage>
      )}

      <Box xcss={cardBoxStyle}>
        <Stack space="space.100">
          <Heading size="medium">Bay-by-Bay SOP Drift Scorecard</Heading>
          <DynamicTable
            head={SCORECARD_HEAD}
            rows={buildScorecardRows(data?.bays ?? [])}
            emptyView={
              <Text color="color.text.subtle">
                Seed the 3-bay AutoPress Mfg. demo plant to view live deterministic drift scores.
              </Text>
            }
          />
        </Stack>
      </Box>

      <ModalTransition>
        {isCmmsModalOpen ? (
          <Modal onClose={() => setIsCmmsModalOpen(false)} width="medium">
            <ModalHeader>
              <ModalTitle>Import External CMMS Near-Miss</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.150">
                <Text size="small" color="color.text.subtle">
                  Creates a linked Jira near-miss issue and immediately recomputes the workstation
                  drift score under ISO 45001:2018 Clauses 8.1.2, 8.1.3, and 10.2.
                </Text>

                <Stack space="space.050">
                  <Label labelFor="cmms-workstation-select">Workstation ID</Label>
                  <Select
                    inputId="cmms-workstation-select"
                    options={baySelectOptions}
                    value={
                      baySelectOptions.find((opt) => opt.value === cmmsWorkstationId) ??
                      baySelectOptions[0] ??
                      null
                    }
                    onChange={(option) => {
                      if (option && !Array.isArray(option) && 'value' in option) {
                        setCmmsWorkstationId(String(option.value));
                      }
                    }}
                  />
                </Stack>

                <Stack space="space.050">
                  <Label labelFor="cmms-mechanism-select">Hazard Mechanism</Label>
                  <Select
                    inputId="cmms-mechanism-select"
                    options={MECHANISM_OPTIONS}
                    value={
                      MECHANISM_OPTIONS.find((opt) => opt.value === cmmsMechanism) ??
                      MECHANISM_OPTIONS[0] ??
                      null
                    }
                    onChange={(option) => {
                      if (option && !Array.isArray(option) && 'value' in option) {
                        setCmmsMechanism(String(option.value));
                      }
                    }}
                  />
                </Stack>

                <Stack space="space.050">
                  <Label labelFor="cmms-high-energy-toggle">High-Energy / Line-Stop</Label>
                  <Toggle
                    id="cmms-high-energy-toggle"
                    name="highEnergyOrLineStop"
                    label="High-Energy or Line-Stop Event"
                    isChecked={cmmsHighEnergy}
                    onChange={(event) => setCmmsHighEnergy(Boolean(event?.target?.checked))}
                  />
                </Stack>

                <Stack space="space.050">
                  <Label labelFor="cmms-summary-input">Near-Miss Summary</Label>
                  <Textfield
                    id="cmms-summary-input"
                    name="summary"
                    value={cmmsSummary}
                    placeholder="Describe the observed near-miss or equipment hazard"
                    onChange={(event) => setCmmsSummary(String(event?.target?.value ?? ''))}
                  />
                </Stack>

                {cmmsFormError ? <ErrorMessage>{cmmsFormError}</ErrorMessage> : null}
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button
                appearance="subtle"
                isDisabled={submittingCmms}
                onClick={() => setIsCmmsModalOpen(false)}
              >
                Cancel
              </Button>
              <LoadingButton
                appearance="primary"
                isLoading={submittingCmms}
                onClick={() => void handleSubmitCmms()}
              >
                Submit CMMS Near-Miss
              </LoadingButton>
            </ModalFooter>
          </Modal>
        ) : null}
      </ModalTransition>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <SafetyCommandCenter />
  </React.StrictMode>,
);

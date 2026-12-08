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
  RecordEhsSignOffResponse,
  SeedDemoPlantResponse,
  SubmitExternalCmmsNearMissResponse,
} from '../resolvers/dashboard';
import {
  buildWhyThisScore,
  cardBoxStyle,
  FALLBACK_HUMAN_DECISION_NOTICE,
  formatStorageModeLabel,
  formatTierLabel,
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
  { label: 'Fluid / Hydraulic Leak', value: 'fluid_leak' },
  { label: 'Pinch Point / Crush', value: 'pinch_point' },
  { label: 'Electrical Hazard', value: 'electrical' },
  { label: 'Ergonomic Strain', value: 'ergonomic' },
  { label: 'Lighting / Visibility', value: 'lighting' },
  { label: 'Housekeeping / Slip-Trip', value: 'housekeeping' },
  { label: 'Other', value: 'other' },
];

const SCORECARD_HEAD: NonNullable<DynamicTableProps['head']> = {
  cells: [
    { key: 'workstation', content: 'Workstation' },
    { key: 'scoreTier', content: 'Score & Status' },
    { key: 'whyScore', content: 'Why This Score' },
    { key: 'mocFlag', content: 'Pending Equipment Changes' },
    { key: 'sopAge', content: 'SOP Age' },
    { key: 'isoClauses', content: 'ISO 45001 Clauses' },
    { key: 'signOff', content: 'EHS Sign-Off' },
  ],
};

function buildScorecardRows(
  bays: CommandCenterBaySummary[],
  onRequestSignOff: (workstationId: string) => void,
  signingOffBay: string | null,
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
                {formatTierLabel(evaluation.tier)}
              </Lozenge>
            </Inline>
          ),
        },
        {
          key: `${bay.workstationId}-why`,
          content: <Text size="small">{buildWhyThisScore(evaluation).replace(/^Why this score:\s*/, '')}</Text>,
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
        {
          key: `${bay.workstationId}-signoff`,
          content: (
            <Button
              appearance="subtle"
              isDisabled={signingOffBay !== null}
              onClick={() => onRequestSignOff(bay.workstationId)}
            >
              Record Sign-Off
            </Button>
          ),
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

  const [signOffModalBay, setSignOffModalBay] = useState<string | null>(null);
  const [signingOffBay, setSigningOffBay] = useState<string | null>(null);
  const [signOffSuccess, setSignOffSuccess] = useState<RecordEhsSignOffResponse | null>(null);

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
    setSignOffSuccess(null);

    try {
      const response = await invokeResolver<SeedDemoPlantResponse>('seedDemoPlant', {
        forceReset,
      });
      setData(response);

      if (response.seedStatus === 'already_seeded') {
        setSeedFeedback({
          appearance: 'information',
          title: 'Demo Plant Already Seeded',
          message: `AutoPress Mfg. bays are already seeded in project ${response.projectKey}. Use "Reset Demo Data" to restore baseline scores.`,
        });
      } else {
        setSeedFeedback({
          appearance: 'success',
          title: forceReset ? 'Demo Plant Reset Complete' : '3-Bay Demo Plant Seeded',
          message: `Initialized BAY-04-PRESS, BAY-07-ASSY, and BAY-02-WELD in project ${response.projectKey} (${formatStorageModeLabel(response.storageMode)}).`,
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

  const handleConfirmEhsSignOff = async () => {
    if (!signOffModalBay) {
      return;
    }
    const targetBay = signOffModalBay;
    setSigningOffBay(targetBay);
    setErrorMessage(null);
    try {
      const response = await invokeResolver<RecordEhsSignOffResponse>('recordEhsSignOff', {
        workstationId: targetBay,
      });
      setData(response.commandCenterData);
      setSignOffSuccess(response);
      setSignOffModalBay(null);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : `Failed to record EHS sign-off for ${targetBay}.`,
      );
    } finally {
      setSigningOffBay(null);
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
            {formatStorageModeLabel(storageMode)}
          </Lozenge>
        </Inline>
      </Inline>

      <SectionMessage appearance="warning" title="Qualified EHS Human Decision & Storage Status">
        <Stack space="space.075">
          <Text>{noticeText}</Text>
          <Text size="small">
            {data?.seeded
              ? isFallbackStorage
                ? 'Storage Status: Jira-only mode active (no accessible Confluence space). SOP baselines and draft redlines persist in Forge storage.'
                : 'Storage Status: Live Confluence SOP storage connected alongside live Jira near-miss telemetry.'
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
              {`${cmmsSuccessNotice.evaluation.workstationId} recomputed: ${cmmsSuccessNotice.evaluation.score} / 100 (${formatTierLabel(cmmsSuccessNotice.evaluation.tier)}, Drift Confirmed: ${
                cmmsSuccessNotice.evaluation.driftConfirmed ? 'Yes' : 'No'
              }).`}
            </Text>
            <Text size="small">{cmmsSuccessNotice.humanDecisionNotice}</Text>
          </Stack>
        </SectionMessage>
      ) : null}

      {signOffSuccess ? (
        <SectionMessage
          appearance="success"
          title={`EHS SOP Sign-Off Recorded (${signOffSuccess.workstationId})`}
        >
          <Stack space="space.050">
            <Text>
              {`SOP review date updated and pending equipment changes marked reviewed. New drift score: ${signOffSuccess.evaluation.score} / 100 (${formatTierLabel(signOffSuccess.evaluation.tier)}).`}
            </Text>
            <Text size="small">{signOffSuccess.humanDecisionNotice}</Text>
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
            subtitle="Stacked by canonical hazard mechanism (Live Jira + External CMMS intake)"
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
            rows={buildScorecardRows(data?.bays ?? [], setSignOffModalBay, signingOffBay)}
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

      <ModalTransition>
        {signOffModalBay ? (
          <Modal onClose={() => setSignOffModalBay(null)} width="small">
            <ModalHeader>
              <ModalTitle>{`Record Qualified EHS Sign-Off — ${signOffModalBay}`}</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.100">
                <Text>
                  Confirm that a qualified EHS engineer has reviewed and published the updated SOP
                  and verified all pending post-SOP equipment changes for this bay.
                </Text>
                <Text size="small" color="color.text.subtle">
                  This human-only action updates the SOP review timestamp and marks pending
                  Management of Change items as reviewed. Physical LOTO verification remains
                  required before production restart.
                </Text>
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button
                appearance="subtle"
                isDisabled={signingOffBay !== null}
                onClick={() => setSignOffModalBay(null)}
              >
                Cancel
              </Button>
              <LoadingButton
                appearance="primary"
                isLoading={signingOffBay === signOffModalBay}
                onClick={() => void handleConfirmEhsSignOff()}
              >
                Confirm EHS Sign-Off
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

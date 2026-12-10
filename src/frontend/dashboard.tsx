import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Checkbox,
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
  buildUnclassifiedHint,
  buildWhyThisScore,
  cardBoxStyle,
  FALLBACK_HUMAN_DECISION_NOTICE,
  formatMechanismLabel,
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
  { label: 'Pneumatic / Compressed Air Leak', value: 'pneumatic_leak' },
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
  onRequestSignOff: (bay: CommandCenterBaySummary) => void,
  signingOffBay: string | null,
): NonNullable<DynamicTableProps['rows']> {
  return bays.map((bay) => {
    const { evaluation, unreviewedMocLabels } = bay;
    const unclassifiedHint = buildUnclassifiedHint(evaluation);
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
          content: (
            <Stack space="space.025">
              <Text size="small">
                {buildWhyThisScore(evaluation).replace(/^Why this score:\s*/, '')}
              </Text>
              {unclassifiedHint ? (
                <Text size="small" color="color.text.warning">
                  {unclassifiedHint}
                </Text>
              ) : null}
            </Stack>
          ),
        },
        {
          key: `${bay.workstationId}-moc`,
          content:
            unreviewedMocLabels.length > 0 ? (
              <Stack space="space.025">
                <Lozenge appearance="removed">{unreviewedMocLabels.join(', ')}</Lozenge>
                {bay.outOfSyncDays !== null ? (
                  <Text size="small" color="color.text.subtle">
                    {`Out of sync for ${bay.outOfSyncDays} ${bay.outOfSyncDays === 1 ? 'day' : 'days'}`}
                  </Text>
                ) : null}
              </Stack>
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
              onClick={() => onRequestSignOff(bay)}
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

  const [signOffModalBay, setSignOffModalBay] = useState<CommandCenterBaySummary | null>(null);
  const [signOffNote, setSignOffNote] = useState<string>('');
  const [selectedChangeIds, setSelectedChangeIds] = useState<string[]>([]);
  const [signOffFormError, setSignOffFormError] = useState<string | null>(null);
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

  const handleOpenSignOffModal = (bay: CommandCenterBaySummary) => {
    setSignOffModalBay(bay);
    setSignOffNote('');
    setSelectedChangeIds(bay.unreviewedChanges.map((change) => change.id));
    setSignOffFormError(null);
  };

  const toggleChangeSelection = (changeId: string, checked: boolean) => {
    setSelectedChangeIds((prev) =>
      checked ? [...new Set([...prev, changeId])] : prev.filter((id) => id !== changeId),
    );
  };

  const handleConfirmEhsSignOff = async () => {
    if (!signOffModalBay) {
      return;
    }
    const trimmedNote = signOffNote.trim();
    if (!trimmedNote) {
      setSignOffFormError('Please enter an EHS review note before recording sign-off.');
      return;
    }
    if (signOffModalBay.unreviewedChanges.length > 0 && selectedChangeIds.length === 0) {
      setSignOffFormError('Please select at least one pending equipment change to cover.');
      return;
    }

    const targetBay = signOffModalBay.workstationId;
    setSigningOffBay(targetBay);
    setSignOffFormError(null);
    setErrorMessage(null);
    try {
      const response = await invokeResolver<RecordEhsSignOffResponse>('recordEhsSignOff', {
        workstationId: targetBay,
        note: trimmedNote,
        changeIds: selectedChangeIds,
      });
      setData(response.commandCenterData);
      setSignOffSuccess(response);
      setSignOffModalBay(null);
      setSignOffNote('');
    } catch (err) {
      setSignOffFormError(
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
          appearance={signOffSuccess.partialSignOff ? 'information' : 'success'}
          title={
            signOffSuccess.partialSignOff
              ? `Partial EHS Sign-Off Recorded (${signOffSuccess.workstationId})`
              : `EHS SOP Sign-Off Recorded (${signOffSuccess.workstationId})`
          }
        >
          <Stack space="space.050">
            <Text>
              {`Recorded by ${signOffSuccess.signOffEntry.signedOffByAccountId} — "${signOffSuccess.signOffEntry.note}". ${
                signOffSuccess.partialSignOff
                  ? `${signOffSuccess.remainingUnreviewedCount} pending equipment change(s) remain unreviewed; SOP review date will advance once all pending changes are covered. `
                  : ''
              }New drift score: ${signOffSuccess.evaluation.score} / 100 (${formatTierLabel(signOffSuccess.evaluation.tier)}).`}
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

      {data && data.plantWideRecurrence.length > 0 ? (
        <SectionMessage
          appearance="warning"
          title="Advisory: Plant-Wide Hazard Recurrence Across Multiple Bays"
        >
          <Stack space="space.075">
            {data.plantWideRecurrence.map((alert) => {
              const bayList = alert.bays
                .map((entry) => `${entry.workstationId} (${entry.count})`)
                .join(' and ');
              return (
                <Text key={alert.mechanism}>
                  {`${formatMechanismLabel(alert.mechanism)} appears in ${bayList} (${alert.totalTickets} tickets in 30 days). Review for a shared plant-wide cause (hose spec, supplier lot, PM interval) alongside bay SOP updates.`}
                </Text>
              );
            })}
            <Text size="small" color="color.text.subtle">
              Advisory cross-bay signal only — workstation drift scores are unchanged; qualified EHS
              review is required before authorizing engineering or SOP changes.
            </Text>
          </Stack>
        </SectionMessage>
      ) : null}

      <Box xcss={cardBoxStyle}>
        <Stack space="space.100">
          <Heading size="medium">Bay-by-Bay SOP Drift Scorecard</Heading>
          <DynamicTable
            head={SCORECARD_HEAD}
            rows={buildScorecardRows(data?.bays ?? [], handleOpenSignOffModal, signingOffBay)}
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
          <Modal onClose={() => setSignOffModalBay(null)} width="medium">
            <ModalHeader>
              <ModalTitle>{`Record Qualified EHS Sign-Off — ${signOffModalBay.workstationId}`}</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.150">
                <Text>
                  Requires Jira Project Admin permission. Confirm that a qualified EHS engineer has
                  reviewed and published the updated SOP for this bay.
                </Text>

                {signOffModalBay.unreviewedChanges.length > 0 ? (
                  <Stack space="space.075">
                    <Label labelFor="signoff-moc-list">
                      Select Pending Equipment Changes Covered by This Review
                    </Label>
                    {signOffModalBay.unreviewedChanges.map((change) => (
                      <Checkbox
                        key={change.id}
                        value={change.id}
                        isChecked={selectedChangeIds.includes(change.id)}
                        label={`${change.issueKey ? `${change.issueKey} (${change.code})` : change.code}: ${change.description}`}
                        onChange={(event) =>
                          toggleChangeSelection(change.id, Boolean(event?.target?.checked))
                        }
                      />
                    ))}
                  </Stack>
                ) : null}

                <Stack space="space.050">
                  <Label labelFor="signoff-note-input">EHS Review &amp; Sign-Off Note</Label>
                  <Textfield
                    id="signoff-note-input"
                    name="note"
                    value={signOffNote}
                    placeholder="e.g., Published SOP v2 with 3,500 PSI seal rating and LOTO check"
                    onChange={(event) => setSignOffNote(String(event?.target?.value ?? ''))}
                  />
                </Stack>

                <Text size="small" color="color.text.subtle">
                  Your Atlassian account ID, timestamp, review note, and selected MoC items are
                  stored in site-scoped Forge storage for ISO 45001 audit traceability. Physical
                  LOTO verification remains mandatory before production restart.
                </Text>

                {signOffFormError ? <ErrorMessage>{signOffFormError}</ErrorMessage> : null}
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
                isLoading={signingOffBay === signOffModalBay.workstationId}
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

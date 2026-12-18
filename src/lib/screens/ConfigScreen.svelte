<script lang="ts">
  import HealthDisclaimer from '../components/HealthDisclaimer.svelte';
  import { onMount, tick } from 'svelte';
  import BackHeader from '../components/BackHeader.svelte';
  import { ptChat } from '../pt/chat.svelte';
  import { listModels } from '../pt/llm';
  import {
    getProfileSettings,
    updateProfileSettings,
    getDeviceSettings,
    updateDeviceSettings,
    getReferenceNotes,
    saveReferenceNotes,
    getAllExercises,
    getAllTemplates,
    createTemplate,
    updateTemplate,
    deleteTemplate,
    addMarker,
    removeMarker,
    getSavedMeals,
    createSavedMeal,
    updateSavedMeal,
    deleteSavedMeal,
    getLatestWeightKg,
    slugOf,
  } from '../db/queries';
  import { dateStr, todayStr, formatMealSummary } from '../format';
  import { BOUNDS, clamp } from '../validate';
  import { CATEGORY_LABELS } from '../categories';
  import { auth } from '../auth.svelte';
  import { checkConnection } from '../syncConnection';
  import { syncManager } from '../sync.svelte';
  import { router } from '../router.svelte';
  import { exportJson, exportCsvBundle, importJson } from '../exportImport';
  import { daysSinceBackup, exportReminderDue, offeredSyncUrl } from '../localOnly';
  import { WEIGHT_UNIT_LABELS, HEIGHT_UNIT_LABELS } from '../units';
  import { ACTIVITY_LEVEL_LABELS, ageFromBirthDate, effectiveAge, resolveTdee, missingTdeeInputs } from '../nutrition';
  import type {
    ActivityLevel,
    DeviceSettingsDoc,
    EventMarker,
    ExerciseDoc,
    GoalMarker,
    MealKind,
    ProfileSettingsDoc,
    ReferenceNotesDoc,
    SavedMealDoc,
    Sex,
    TdeeSource,
    TemplateDoc,
    WeightUnit,
    HeightUnit,
  } from '../db/schema';

  let { openTemplateForm = false, openMarkerForm = null }: { openTemplateForm?: boolean; openMarkerForm?: 'goal' | 'event' | null } =
    $props();

  let loading = $state(true);
  // Split settings (spec 8) — `profile` syncs to CouchDB (training identity:
  // height/goal/units/gym code/rest timer/markers/PT instructions),
  // `device` stays local to this install (sync URL/credentials, LLM
  // server, theme). See schema.ts for the full reasoning.
  let profile = $state<ProfileSettingsDoc | null>(null);
  let device = $state<DeviceSettingsDoc | null>(null);
  let referenceNotes = $state<ReferenceNotesDoc | null>(null);
  let exercises = $state<ExerciseDoc[]>([]);
  let templates = $state<TemplateDoc[]>([]);

  // --- Sync ---
  let syncUrlInput = $state('');
  let syncUsernameInput = $state('');
  let syncPasswordInput = $state('');
  let editingSync = $state(false);
  let testingConnection = $state(false);
  let testResult = $state<{ ok: boolean; message: string } | null>(null);
  let savingSync = $state(false);

  // The stored password is never put back into a field or shown anywhere.
  let credentialsSaved = $derived(!!(device?.couchDbUrl && device.couchDbUsername && device.couchDbPassword));
  let canSaveSync = $derived(!!(syncUrlInput.trim() && syncUsernameInput.trim() && syncPasswordInput));

  async function handleTestConnection(): Promise<void> {
    if (!device?.couchDbPassword) return;
    testingConnection = true;
    testResult = null;
    try {
      const check = await checkConnection(device.couchDbUrl, device.couchDbUsername, device.couchDbPassword);
      testResult = check.ok ? { ok: true, message: 'Connected successfully.' } : { ok: false, message: check.failure.message };
      if (check.ok) syncManager.restart();
    } finally {
      testingConnection = false;
    }
  }

  async function handleSaveSync(): Promise<void> {
    if (!canSaveSync) return;
    savingSync = true;
    testResult = null;
    try {
      device = await updateDeviceSettings({
        couchDbUrl: syncUrlInput.trim(),
        couchDbUsername: syncUsernameInput.trim(),
        couchDbPassword: syncPasswordInput,
      });
      syncPasswordInput = '';
      editingSync = false;
      await auth.credentialsChanged(device);
      syncManager.restart();
    } finally {
      savingSync = false;
    }
  }

  function startEditingSync(): void {
    syncUrlInput = device?.couchDbUrl ?? '';
    syncUsernameInput = device?.couchDbUsername ?? '';
    syncPasswordInput = '';
    testResult = null;
    editingSync = true;
    // Suggest the server this app's own host offers (the Docker image's built-in proxy), if any.
    if (!syncUrlInput) {
      void offeredSyncUrl().then((url) => {
        if (url && editingSync && !syncUrlInput) syncUrlInput = url;
      });
    }
  }

  function cancelEditingSync(): void {
    syncPasswordInput = '';
    editingSync = false;
  }

  async function handleRequireUnlock(input: HTMLInputElement): Promise<void> {
    if (!device) return;
    device = await updateDeviceSettings({ requireUnlock: input.checked });
    await auth.setRequired(device);
  }

  // --- AI personal trainer ---
  let llmUrlInput = $state('');
  let llmModelInput = $state('');
  let llmKeyInput = $state(''); // only ever a newly typed key, never the saved one
  let editingKey = $state(false);
  let llmModels = $state<string[] | null>(null);
  let loadingModels = $state(false);
  let savingLlm = $state(false);
  let llmSaved = $state(false);

  function sameOrigin(a: string, b: string): boolean {
    try {
      return new URL(a).origin === new URL(b).origin;
    } catch {
      return a === b;
    }
  }

  /** A newly typed key, else the saved one, which is never sent to a different server than it was saved for. */
  function keyForInput(): string | undefined {
    if (llmKeyInput) return llmKeyInput;
    return device && sameOrigin(llmUrlInput.trim(), device.llmBaseUrl ?? '') ? device.llmApiKey : undefined;
  }

  async function loadModels(): Promise<void> {
    if (!llmUrlInput.trim()) return;
    loadingModels = true;
    llmModels = await listModels(llmUrlInput.trim(), keyForInput());
    loadingModels = false;
  }

  function fillLlmInputs(d: DeviceSettingsDoc): void {
    llmUrlInput = d.llmBaseUrl ?? '';
    llmModelInput = d.llmModel ?? '';
    llmKeyInput = '';
    editingKey = false;
  }

  async function handlePtEnabled(input: HTMLInputElement): Promise<void> {
    await ptChat.setEnabled(input.checked);
    device = await getDeviceSettings();
    if (input.checked) void loadModels();
  }

  async function saveLlm(apiKey: string | undefined): Promise<void> {
    savingLlm = true;
    llmSaved = false;
    try {
      device = await updateDeviceSettings({
        llmBaseUrl: llmUrlInput.trim(),
        llmModel: llmModelInput.trim(),
        llmApiKey: apiKey,
      });
      fillLlmInputs(device);
      llmSaved = true;
      void loadModels();
      void ptChat.checkReachable(true);
    } finally {
      savingLlm = false;
    }
  }

  // --- PT instructions (profile prompt) ---
  let profilePromptInput = $state('');
  let savingProfilePrompt = $state(false);
  let profilePromptSaved = $state(false);

  async function handleSaveProfilePrompt(): Promise<void> {
    savingProfilePrompt = true;
    profilePromptSaved = false;
    try {
      profile = await updateProfileSettings({ profilePrompt: profilePromptInput });
      profilePromptSaved = true;
    } finally {
      savingProfilePrompt = false;
    }
  }

  // --- PT reference notes ---
  let referenceNotesInput = $state('');
  let savingReferenceNotes = $state(false);
  let referenceNotesSaved = $state(false);

  async function handleSaveReferenceNotes(): Promise<void> {
    savingReferenceNotes = true;
    referenceNotesSaved = false;
    try {
      referenceNotes = await saveReferenceNotes(referenceNotesInput);
      referenceNotesInput = referenceNotes.content; // reflects any silent truncation at the cap
      referenceNotesSaved = true;
    } finally {
      savingReferenceNotes = false;
    }
  }

  // --- Units ---
  async function handleWeightUnitChange(e: Event): Promise<void> {
    const weightUnit = (e.target as HTMLSelectElement).value as WeightUnit;
    profile = await updateProfileSettings({ weightUnit });
  }
  async function handleHeightUnitChange(e: Event): Promise<void> {
    const heightUnit = (e.target as HTMLSelectElement).value as HeightUnit;
    profile = await updateProfileSettings({ heightUnit });
  }

  // --- Gym code ---
  let gymCodeInput = $state('');
  let savingGymCode = $state(false);
  let gymCodeSaved = $state(false);

  async function handleSaveGymCode(): Promise<void> {
    savingGymCode = true;
    gymCodeSaved = false;
    try {
      profile = await updateProfileSettings({ gymCode: gymCodeInput.trim() });
      gymCodeSaved = true;
    } finally {
      savingGymCode = false;
    }
  }

  // --- Nutrition (spec 4.8) ---
  // The typed-in age from before birth dates existed: shown (and used) only until a birth date is saved.
  let ageInput = $state<number | null>(null);
  let birthDateInput = $state('');
  let birthDateError = $state('');
  let shownAge = $derived(effectiveAge({ birthDate: birthDateInput || null, age: ageInput }));
  let sexInput = $state<Sex | null>(null);
  let activityLevelInput = $state<ActivityLevel>('moderate');
  let tdeeSourceInput = $state<TdeeSource>('estimated');
  let manualTdeeInput = $state<number | null>(null);
  let calorieTargetInput = $state<number | null>(null);
  let latestWeightKg = $state<number | null>(null);
  let savingNutrition = $state(false);
  let nutritionSaved = $state(false);

  // Live preview against whatever's currently typed, not just the last-saved
  // values — so changing activity level (say) updates the shown TDEE before
  // the user even taps Save.
  let tdeePreview = $derived(
    resolveTdee(
      {
        age: ageInput,
        birthDate: birthDateInput || null,
        sex: sexInput,
        heightCm: profile?.heightCm ?? 0,
        activityLevel: activityLevelInput,
        tdeeSource: tdeeSourceInput,
        manualTdee: manualTdeeInput,
      },
      latestWeightKg,
    ),
  );
  let tdeeMissing = $derived(
    missingTdeeInputs(
      {
        age: ageInput,
        birthDate: birthDateInput || null,
        sex: sexInput,
        heightCm: profile?.heightCm ?? 0,
        activityLevel: activityLevelInput,
        tdeeSource: tdeeSourceInput,
        manualTdee: manualTdeeInput,
      },
      latestWeightKg,
    ),
  );

  function updateNullableNum(setter: (v: number | null) => void, raw: string, bounds: { min: number; max: number }): void {
    setter(raw.trim() === '' ? null : clamp(Number(raw), bounds.min, bounds.max));
  }

  function handleBirthDateChange(e: Event): void {
    const value = (e.target as HTMLInputElement).value;
    if (value === '') {
      birthDateInput = '';
      birthDateError = '';
      return;
    }
    const age = ageFromBirthDate(value);
    if (age == null || age < BOUNDS.age.min || age > BOUNDS.age.max) {
      birthDateError = `Enter a date that makes you between ${BOUNDS.age.min} and ${BOUNDS.age.max}.`;
      (e.target as HTMLInputElement).value = birthDateInput;
      return;
    }
    birthDateError = '';
    birthDateInput = value;
  }

  function handleSexChange(e: Event): void {
    const value = (e.target as HTMLSelectElement).value;
    sexInput = value === '' ? null : (value as Sex);
  }

  async function handleSaveNutrition(): Promise<void> {
    savingNutrition = true;
    nutritionSaved = false;
    try {
      profile = await updateProfileSettings({
        birthDate: birthDateInput || null,
        // Once a birth date is saved the old typed-in age is dropped.
        age: birthDateInput ? null : ageInput,
        sex: sexInput,
        activityLevel: activityLevelInput,
        tdeeSource: tdeeSourceInput,
        manualTdee: manualTdeeInput,
        calorieTarget: calorieTargetInput,
      });
      nutritionSaved = true;
    } finally {
      savingNutrition = false;
    }
  }

  // --- Saved meals / favourites (spec 4.8) ---
  const VOLUME_PRESETS_ML = [250, 330, 500];
  let savedMeals = $state<SavedMealDoc[]>([]);
  let savedMealFormOpen = $state(false);
  let editingSavedMealSlug = $state<string | null>(null);
  let savedMealNameInput = $state('');
  let savedMealKindInput = $state<MealKind>('food');
  let savedMealVolumeMlInput = $state<number | null>(null);
  let savedMealCaloriesInput = $state<number | null>(null);
  let savedMealProteinInput = $state<number | null>(null);
  let savedMealCarbsInput = $state<number | null>(null);
  let savedMealFatInput = $state<number | null>(null);
  let savedMealFibreInput = $state<number | null>(null);
  let savedMealSugarInput = $state<number | null>(null);
  let savedMealSodiumInput = $state<number | null>(null);
  let savedMealSaturatedFatInput = $state<number | null>(null);
  let savedMealShowAdvanced = $state(false);
  let savingSavedMeal = $state(false);
  // Set on a name collision (assertUniqueSavedMealName in queries.ts) — the
  // form stays open with whatever was typed rather than silently failing.
  let savedMealError = $state<string | null>(null);

  function openNewSavedMealForm(): void {
    editingSavedMealSlug = null;
    savedMealNameInput = '';
    savedMealKindInput = 'food';
    savedMealVolumeMlInput = null;
    savedMealCaloriesInput = null;
    savedMealProteinInput = null;
    savedMealCarbsInput = null;
    savedMealFatInput = null;
    savedMealFibreInput = null;
    savedMealSugarInput = null;
    savedMealSodiumInput = null;
    savedMealSaturatedFatInput = null;
    savedMealShowAdvanced = false;
    savedMealError = null;
    savedMealFormOpen = true;
  }

  function openEditSavedMealForm(m: SavedMealDoc): void {
    editingSavedMealSlug = slugOf(m._id);
    savedMealNameInput = m.name;
    savedMealKindInput = m.kind;
    savedMealVolumeMlInput = m.volumeMl;
    savedMealCaloriesInput = m.calories;
    savedMealProteinInput = m.protein;
    savedMealCarbsInput = m.carbs;
    savedMealFatInput = m.fat;
    savedMealFibreInput = m.fibre;
    savedMealSugarInput = m.sugar;
    savedMealSodiumInput = m.sodium;
    savedMealSaturatedFatInput = m.saturatedFat;
    // Auto-expand when there's already finer detail to show (e.g. saved
    // from the meal logger, which carries all of it) — collapsing it by
    // default would otherwise hide, but not touch, real existing values.
    savedMealShowAdvanced = [m.fibre, m.sugar, m.sodium, m.saturatedFat].some((v) => v != null);
    savedMealError = null;
    savedMealFormOpen = true;
  }

  function closeSavedMealForm(): void {
    savedMealFormOpen = false;
  }

  async function saveSavedMealForm(): Promise<void> {
    const name = savedMealNameInput.trim();
    if (!name || savedMealCaloriesInput == null) return;
    savingSavedMeal = true;
    savedMealError = null;
    try {
      // The "Advanced" section (fibre/sugar/sodium/saturated fat) stays
      // collapsed by default so the common case is a fast 4-field save,
      // but the values in state are the real current ones either way —
      // openEditSavedMealForm populates them from the existing doc even
      // when collapsed, so saving never silently wipes finer detail a
      // favourite already had from being saved via the meal logger.
      const detail = {
        fibre: savedMealFibreInput,
        sugar: savedMealSugarInput,
        sodium: savedMealSodiumInput,
        saturatedFat: savedMealSaturatedFatInput,
      };
      const volumeMl = savedMealKindInput === 'drink' ? savedMealVolumeMlInput : null;
      if (editingSavedMealSlug) {
        await updateSavedMeal(editingSavedMealSlug, {
          name,
          kind: savedMealKindInput,
          volumeMl,
          calories: savedMealCaloriesInput,
          protein: savedMealProteinInput,
          carbs: savedMealCarbsInput,
          fat: savedMealFatInput,
          ...detail,
        });
      } else {
        await createSavedMeal({
          name,
          kind: savedMealKindInput,
          volumeMl,
          calories: savedMealCaloriesInput,
          protein: savedMealProteinInput,
          carbs: savedMealCarbsInput,
          fat: savedMealFatInput,
          ...detail,
        });
      }
      savedMeals = await getSavedMeals();
      savedMealFormOpen = false;
    } catch (err) {
      savedMealError = err instanceof Error ? err.message : 'Could not save this favourite.';
    } finally {
      savingSavedMeal = false;
    }
  }

  async function handleDeleteSavedMeal(slug: string): Promise<void> {
    await deleteSavedMeal(slug);
    savedMeals = await getSavedMeals();
    if (editingSavedMealSlug === slug) savedMealFormOpen = false;
  }

  // --- Export / import ---
  let exportingJson = $state(false);
  let exportingCsv = $state(false);
  let importing = $state(false);
  let pendingImportFile = $state<File | null>(null);
  let importMessage = $state<{ ok: boolean; text: string } | null>(null);
  let importFileInput = $state<HTMLInputElement | null>(null);

  async function handleExportJson(): Promise<void> {
    exportingJson = true;
    try {
      await exportJson();
      device = await getDeviceSettings();
    } finally {
      exportingJson = false;
    }
  }

  async function handleExportCsv(): Promise<void> {
    exportingCsv = true;
    try {
      await exportCsvBundle();
    } finally {
      exportingCsv = false;
    }
  }

  function handleImportFileChosen(e: Event): void {
    const file = (e.target as HTMLInputElement).files?.[0] ?? null;
    pendingImportFile = file;
    importMessage = null;
  }

  function cancelImport(): void {
    pendingImportFile = null;
    if (importFileInput) importFileInput.value = '';
  }

  async function confirmImport(): Promise<void> {
    if (!pendingImportFile) return;
    importing = true;
    try {
      const text = await pendingImportFile.text();
      const result = await importJson(text);
      importMessage = { ok: true, text: `Imported ${result.imported} documents.` };
      const [p, d, notes] = await Promise.all([getProfileSettings(), getDeviceSettings(), getReferenceNotes()]);
      profile = p;
      device = d;
      referenceNotes = notes;
      restTimerInput = p.restTimerSeconds;
      syncUrlInput = d.couchDbUrl;
      syncUsernameInput = d.couchDbUsername;
      fillLlmInputs(d);
      gymCodeInput = p.gymCode;
      profilePromptInput = p.profilePrompt;
      referenceNotesInput = notes.content;
      ageInput = p.age;
      birthDateInput = p.birthDate ?? '';
      sexInput = p.sex;
      activityLevelInput = p.activityLevel;
      tdeeSourceInput = p.tdeeSource;
      manualTdeeInput = p.manualTdee;
      calorieTargetInput = p.calorieTarget;
      exercises = (await getAllExercises()).sort((a, b) => a.name.localeCompare(b.name));
      templates = await getAllTemplates();
      savedMeals = await getSavedMeals();
    } catch (err) {
      importMessage = { ok: false, text: err instanceof Error ? err.message : 'Import failed.' };
    } finally {
      importing = false;
      pendingImportFile = null;
      if (importFileInput) importFileInput.value = '';
    }
  }

  let exercisesWithHistory = $derived(
    [...exercises].filter((e) => e.pb.reps > 0).sort((a, b) => a.name.localeCompare(b.name)),
  );

  // --- Rest timer default ---
  let restTimerInput = $state(90);
  let notificationPermission = $state<NotificationPermission | 'unsupported'>(
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
  );
  async function allowNotifications(): Promise<void> {
    try {
      notificationPermission = await Notification.requestPermission();
    } catch {
      // Older browsers: leave it as it was.
    }
  }
  async function saveRestTimerDefault(): Promise<void> {
    const value = clamp(restTimerInput, BOUNDS.restTimerSeconds.min, BOUNDS.restTimerSeconds.max);
    restTimerInput = value;
    if (!profile || value === profile.restTimerSeconds) return;
    profile = await updateProfileSettings({ restTimerSeconds: value });
  }

  // --- Templates ---
  let templateFormOpen = $state(false);
  let editingTemplateSlug = $state<string | null>(null);
  let templateNameInput = $state('');
  let templateExerciseIds = $state<string[]>([]);
  let exerciseFilter = $state('');
  let savingTemplate = $state(false);

  let filteredExercises = $derived(
    exerciseFilter.trim()
      ? exercises.filter((e) => e.name.toLowerCase().includes(exerciseFilter.trim().toLowerCase()))
      : exercises,
  );
  let orderedTemplateExercises = $derived(
    templateExerciseIds
      .map((id) => exercises.find((e) => e._id === id))
      .filter((e): e is ExerciseDoc => e != null),
  );

  function openNewTemplateForm(): void {
    editingTemplateSlug = null;
    templateNameInput = '';
    templateExerciseIds = [];
    exerciseFilter = '';
    templateFormOpen = true;
  }

  function openEditTemplateForm(t: TemplateDoc): void {
    editingTemplateSlug = slugOf(t._id);
    templateNameInput = t.name;
    templateExerciseIds = [...t.exerciseIds];
    exerciseFilter = '';
    templateFormOpen = true;
  }

  function closeTemplateForm(): void {
    templateFormOpen = false;
  }

  function toggleTemplateExercise(id: string): void {
    templateExerciseIds = templateExerciseIds.includes(id)
      ? templateExerciseIds.filter((x) => x !== id)
      : [...templateExerciseIds, id];
  }

  function moveTemplateExercise(index: number, dir: -1 | 1): void {
    const target = index + dir;
    if (target < 0 || target >= templateExerciseIds.length) return;
    const copy = [...templateExerciseIds];
    [copy[index], copy[target]] = [copy[target], copy[index]];
    templateExerciseIds = copy;
  }

  async function saveTemplateForm(): Promise<void> {
    const name = templateNameInput.trim();
    if (!name || templateExerciseIds.length === 0) return;
    savingTemplate = true;
    try {
      if (editingTemplateSlug) {
        await updateTemplate(editingTemplateSlug, { name, exerciseIds: templateExerciseIds });
      } else {
        await createTemplate({ name, exerciseIds: templateExerciseIds });
      }
      templates = await getAllTemplates();
      templateFormOpen = false;
    } finally {
      savingTemplate = false;
    }
  }

  async function handleDeleteTemplate(slug: string): Promise<void> {
    await deleteTemplate(slug);
    templates = await getAllTemplates();
    if (editingTemplateSlug === slug) templateFormOpen = false;
  }

  // --- Progress markers ---
  let markerFormOpen = $state<'goal' | 'event' | null>(null);

  let goalMetric = $state<'bodyweight' | 'est1rm'>('bodyweight');
  let goalExerciseSlug = $state('');
  let goalTargetInput = $state(0);
  let goalLabelInput = $state('');

  let eventDateInput = $state(todayStr());
  let eventLabelInput = $state('');

  function openGoalForm(): void {
    goalMetric = 'bodyweight';
    goalExerciseSlug = exercisesWithHistory[0] ? slugOf(exercisesWithHistory[0]._id) : '';
    goalTargetInput = 0;
    goalLabelInput = '';
    markerFormOpen = 'goal';
  }

  function openEventForm(): void {
    eventDateInput = todayStr();
    eventLabelInput = '';
    markerFormOpen = 'event';
  }

  async function saveGoalMarker(): Promise<void> {
    const label = goalLabelInput.trim();
    if (goalTargetInput <= 0 || !label) return;
    if (goalMetric === 'est1rm' && !goalExerciseSlug) return;
    profile = await addMarker({
      kind: 'goal',
      metric: goalMetric,
      exerciseId: goalMetric === 'est1rm' ? `exercise:${goalExerciseSlug}` : null,
      targetValue: goalTargetInput,
      label,
    });
    markerFormOpen = null;
  }

  async function saveEventMarker(): Promise<void> {
    const label = eventLabelInput.trim();
    if (!label || !eventDateInput) return;
    profile = await addMarker({ kind: 'event', date: eventDateInput, label });
    markerFormOpen = null;
  }

  async function handleRemoveMarker(id: string): Promise<void> {
    profile = await removeMarker(id);
  }

  function exerciseName(exerciseId: string): string {
    return exercises.find((e) => e._id === exerciseId)?.name ?? 'Exercise';
  }

  onMount(async () => {
    const [p, d, notes, allExercises, allTemplates, allSavedMeals, weightKg] = await Promise.all([
      getProfileSettings(),
      getDeviceSettings(),
      getReferenceNotes(),
      getAllExercises(),
      getAllTemplates(),
      getSavedMeals(),
      getLatestWeightKg(),
    ]);
    profile = p;
    device = d;
    referenceNotes = notes;
    restTimerInput = p.restTimerSeconds;
    syncUrlInput = d.couchDbUrl;
    syncUsernameInput = d.couchDbUsername;
    fillLlmInputs(d);
    if (d.ptEnabled) void loadModels();
    gymCodeInput = p.gymCode;
    profilePromptInput = p.profilePrompt;
    referenceNotesInput = notes.content;
    ageInput = p.age;
    birthDateInput = p.birthDate ?? '';
    sexInput = p.sex;
    activityLevelInput = p.activityLevel;
    tdeeSourceInput = p.tdeeSource;
    manualTdeeInput = p.manualTdee;
    calorieTargetInput = p.calorieTarget;
    latestWeightKg = weightKg;
    exercises = allExercises.sort((a, b) => a.name.localeCompare(b.name));
    templates = allTemplates;
    savedMeals = allSavedMeals;
    loading = false;

    // Home's "+ Add template" shortcut lands here with the form already
    // open, rather than making the user find the Templates card themselves.
    if (openTemplateForm) {
      openNewTemplateForm();
      await tick();
      document.getElementById('templates-card')?.scrollIntoView({ block: 'start' });
    }
    // Same idea for Progress's "+ Goal line"/"+ Event marker" shortcuts.
    if (openMarkerForm === 'goal') {
      openGoalForm();
      await tick();
      document.getElementById('markers-card')?.scrollIntoView({ block: 'start' });
    } else if (openMarkerForm === 'event') {
      openEventForm();
      await tick();
      document.getElementById('markers-card')?.scrollIntoView({ block: 'start' });
    }
  });
</script>

<main class="screen">
  <BackHeader title="Config" variant="home" />

  {#if loading || !profile || !device || !referenceNotes}
    <p class="muted">Loading…</p>
  {:else}
    <section class="card">
      <h2>Sync</h2>
      {#if credentialsSaved && !editingSync}
        <p class="saved-title">Credentials saved</p>
        <p class="muted saved-detail">{device.couchDbUsername} · {device.couchDbUrl}</p>
        <p class:muted={syncManager.status !== 'error'} class:error={syncManager.status === 'error'}>
          {syncManager.status === 'error' && syncManager.failure ? syncManager.failure.message : syncManager.label}
        </p>
        <div class="form-actions">
          <button class="cancel-btn" onclick={handleTestConnection} disabled={testingConnection}>
            {testingConnection ? 'Testing…' : 'Test connection'}
          </button>
          <button class="save-btn" onclick={startEditingSync}>Change</button>
        </div>
        {#if testResult && !(syncManager.status === 'error' && testResult.message === syncManager.failure?.message)}
          <p class:muted={testResult.ok} class:error={!testResult.ok}>{testResult.message}</p>
        {/if}
      {:else if !credentialsSaved && !editingSync}
        <div class="local-only" role="note">
          <p class="saved-title">Local only</p>
          <p>Data lives only on this device; export regularly (Data, below).</p>
        </div>
        <p class="muted card-hint">
          Everything works without a server. Connect a CouchDB sync server to back up and share your data across
          devices. Anything already on this device is uploaded when you connect.
        </p>
        <div class="form-actions">
          <button class="save-btn connect-sync-btn" onclick={startEditingSync}>Connect a sync server</button>
        </div>
      {:else}
        <label class="field">
          <span class="field-label">CouchDB URL</span>
          <input type="url" name="sync-url" placeholder="https://couch.example.com/gymnassa" autocomplete="url" bind:value={syncUrlInput} />
        </label>
        <label class="field">
          <span class="field-label">Username</span>
          <input type="text" name="sync-username" autocomplete="off" autocapitalize="none" bind:value={syncUsernameInput} />
        </label>
        <label class="field">
          <span class="field-label">Password</span>
          <input type="password" name="sync-password" autocomplete="new-password" bind:value={syncPasswordInput} />
        </label>
        <p class="muted card-hint">The password is stored on this device so sync can use it. It is never synced or exported.</p>
        <div class="form-actions">
          <button class="cancel-btn" onclick={cancelEditingSync}>Cancel</button>
          <button class="save-btn" onclick={handleSaveSync} disabled={savingSync || !canSaveSync}>Save</button>
        </div>
      {/if}
    </section>

    <section class="card">
      <h2>App lock</h2>
      <label class="unlock-toggle">
        <input
          type="checkbox"
          checked={device.requireUnlock ?? false}
          disabled={!device.requireUnlock && !credentialsSaved}
          onchange={(e) => handleRequireUnlock(e.currentTarget)}
        />
        <span>Require unlock when opening</span>
      </label>
      <p class="muted unlock-hint">
        {credentialsSaved || device.requireUnlock ? 'Unlock with your sync password. Works offline.' : 'Save your sync credentials first.'}
      </p>
      {#if auth.required}
        <button class="logout-btn" onclick={() => auth.lock()}>Lock now</button>
      {/if}
    </section>

    <section class="card">
      <h2>AI Personal Trainer</h2>
      <HealthDisclaimer />
      <label class="unlock-toggle">
        <input type="checkbox" checked={device.ptEnabled ?? false} onchange={(e) => handlePtEnabled(e.currentTarget)} />
        <span>Enable AI personal trainer</span>
      </label>
      <p class="muted card-hint">
        Optional. Chats with your own OpenAI-compatible server (Ollama, LM Studio, llama.cpp, vLLM, LocalAI). These settings
        stay on this device.
      </p>
      {#if device.ptEnabled}
        <label class="field">
          <span class="field-label">Server URL</span>
          <input type="url" name="llm-url" placeholder="https://llm.example.com:11434/v1" autocomplete="url" bind:value={llmUrlInput} onchange={loadModels} />
        </label>
        {#if device.llmApiKey && !editingKey}
          <div class="field">
            <span class="field-label">API key</span>
            <p class="muted saved-detail">API key saved</p>
            <div class="form-actions">
              <button class="cancel-btn" onclick={() => saveLlm(undefined)} disabled={savingLlm}>Remove key</button>
              <button class="cancel-btn" onclick={() => (editingKey = true)}>Change key</button>
            </div>
          </div>
        {:else}
          <label class="field">
            <span class="field-label">API key (optional)</span>
            <input type="password" name="llm-key" autocomplete="new-password" bind:value={llmKeyInput} onchange={loadModels} />
          </label>
        {/if}
        <label class="field">
          <span class="field-label">Model</span>
          {#if llmModels && llmModels.length > 0}
            <select name="llm-model" bind:value={llmModelInput}>
              <option value="">Choose a model</option>
              {#if llmModelInput && !llmModels.includes(llmModelInput)}
                <option value={llmModelInput}>{llmModelInput} (not on server)</option>
              {/if}
              {#each llmModels as m (m)}
                <option value={m}>{m}</option>
              {/each}
            </select>
          {:else}
            <input type="text" name="llm-model" placeholder="e.g. qwen3:8b" autocomplete="off" bind:value={llmModelInput} />
          {/if}
        </label>
        {#if loadingModels}
          <p class="muted">Asking the server for its models…</p>
        {:else if llmUrlInput && llmModels === null}
          <p class="muted">Couldn't list models. Check the URL, key and that the server allows this app's origin.</p>
        {/if}
        <div class="form-actions">
          <button class="save-btn" onclick={() => saveLlm(keyForInput())} disabled={savingLlm}>
            {savingLlm ? 'Saving…' : 'Save'}
          </button>
        </div>
        {#if llmSaved}
          <p class="muted">Saved.</p>
        {/if}
      {/if}
    </section>

    <section class="card">
      <h2>PT Instructions</h2>
      <p class="muted card-hint">
        Free-text instructions appended to the PT's system prompt — e.g. "I train 4 days a week", "No cable machine
        available", "I prefer RPE 7-8 on compounds", "Speak to me casually". Syncs with your profile. Very long text
        eats into the PT's context budget, so keep it focused.
      </p>
      <label class="field">
        <span class="field-label">Your instructions</span>
        <textarea
          rows="4"
          placeholder={"I train 4 days a week\nNo cable machine available\nI prefer RPE 7-8 on compounds"}
          bind:value={profilePromptInput}
        ></textarea>
      </label>
      <div class="form-actions">
        <button class="save-btn" onclick={handleSaveProfilePrompt} disabled={savingProfilePrompt}>
          {savingProfilePrompt ? 'Saving…' : 'Save'}
        </button>
      </div>
      {#if profilePromptSaved}
        <p class="muted">Saved.</p>
      {/if}
    </section>

    <section class="card">
      <h2>PT Notes</h2>
      <p class="muted card-hint">
        The AI's own persistent memory across sessions — it reads this at the start of every conversation and can
        overwrite it via a tool call (always with your confirmation first). Edit or clear it here any time; capped
        at {referenceNotesInput.length}/1500 characters.
      </p>
      <label class="field">
        <span class="field-label">Reference notes</span>
        <textarea rows="6" maxlength="1500" placeholder="Nothing saved yet." bind:value={referenceNotesInput}></textarea>
      </label>
      <div class="form-actions">
        <button class="save-btn" onclick={handleSaveReferenceNotes} disabled={savingReferenceNotes}>
          {savingReferenceNotes ? 'Saving…' : 'Save'}
        </button>
      </div>
      {#if referenceNotesSaved}
        <p class="muted">Saved.</p>
      {/if}
    </section>

    <section class="card">
      <h2>Units</h2>
      <p class="muted card-hint">Only affects how body metrics are entered and displayed — everything is still stored in kg/cm.</p>
      <label class="field">
        <span class="field-label">Weight</span>
        <select value={profile.weightUnit} onchange={handleWeightUnitChange}>
          {#each Object.entries(WEIGHT_UNIT_LABELS) as [value, label] (value)}
            <option {value}>{label}</option>
          {/each}
        </select>
      </label>
      <label class="field">
        <span class="field-label">Height</span>
        <select value={profile.heightUnit} onchange={handleHeightUnitChange}>
          {#each Object.entries(HEIGHT_UNIT_LABELS) as [value, label] (value)}
            <option {value}>{label}</option>
          {/each}
        </select>
      </label>
    </section>

    <section class="card">
      <h2>Nutrition</h2>
      <p class="muted card-hint">
        Date of birth/sex/activity level drive the Mifflin-St Jeor BMR estimate; TDEE = BMR × activity multiplier. Used for the
        deficit/surplus shown on Home and Progress.
      </p>
      <HealthDisclaimer />
      <div class="field-pair">
        <label class="field">
          <span class="field-label">Date of birth</span>
          <input
            type="date"
            value={birthDateInput}
            min={dateStr(new Date(new Date().getFullYear() - BOUNDS.age.max - 1, 0, 1))}
            max={todayStr()}
            onchange={handleBirthDateChange}
          />
        </label>
        <label class="field">
          <span class="field-label">Sex</span>
          <select value={sexInput ?? ''} onchange={handleSexChange}>
            <option value="">–</option>
            <option value="male">Male</option>
            <option value="female">Female</option>
          </select>
        </label>
      </div>
      {#if birthDateError}
        <p class="error">{birthDateError}</p>
      {:else if shownAge != null}
        <p class="muted card-hint">
          Age: {shownAge}{birthDateInput
            ? ', worked out from your date of birth, so it stays current.'
            : '. Entered earlier; add your date of birth and it will update itself.'}
        </p>
      {/if}

      <label class="field">
        <span class="field-label">Activity level</span>
        <select bind:value={activityLevelInput}>
          {#each Object.entries(ACTIVITY_LEVEL_LABELS) as [value, label] (value)}
            <option {value}>{label}</option>
          {/each}
        </select>
      </label>

      <label class="field">
        <span class="field-label">TDEE source</span>
        <select bind:value={tdeeSourceInput}>
          <option value="estimated">Estimated (BMR × activity)</option>
          <option value="calculated">I have my own number (DEXA/metabolic test)</option>
        </select>
      </label>

      {#if tdeeSourceInput === 'calculated'}
        <label class="field">
          <span class="field-label">Your TDEE (kcal/day)</span>
          <input
            type="number"
            inputmode="numeric"
            min={BOUNDS.tdeeKcal.min}
            max={BOUNDS.tdeeKcal.max}
            placeholder="e.g. 2600"
            value={manualTdeeInput ?? ''}
            onchange={(e) => updateNullableNum((v) => (manualTdeeInput = v), (e.target as HTMLInputElement).value, BOUNDS.tdeeKcal)}
          />
        </label>
      {/if}

      <label class="field">
        <span class="field-label">Calorie target override (optional)</span>
        <input
          type="number"
          inputmode="numeric"
          min={BOUNDS.tdeeKcal.min}
          max={BOUNDS.tdeeKcal.max}
          placeholder="e.g. TDEE minus 500 for a cut"
          value={calorieTargetInput ?? ''}
          onchange={(e) => updateNullableNum((v) => (calorieTargetInput = v), (e.target as HTMLInputElement).value, BOUNDS.tdeeKcal)}
        />
      </label>

      <div class="form-actions">
        <button class="save-btn" onclick={handleSaveNutrition} disabled={savingNutrition}>
          {savingNutrition ? 'Saving…' : 'Save'}
        </button>
      </div>
      {#if nutritionSaved}
        <p class="muted">Saved.</p>
      {/if}

      {#if tdeeMissing.length > 0}
        <p class="muted card-hint tdee-missing">Add {tdeeMissing.join(', ')} to see your BMR/TDEE.</p>
      {:else}
        <p class="tdee-display">
          {#if tdeePreview.bmr != null}BMR {tdeePreview.bmr} kcal · {/if}TDEE {tdeePreview.tdee} kcal
          <span class="muted">({tdeeSourceInput === 'calculated' ? 'entered manually' : 'estimated'})</span>
        </p>
      {/if}
    </section>

    <section class="card">
      <h2>Rest Timer</h2>
      <label class="field-row">
        <span class="muted">Default duration (seconds)</span>
        <input
          type="number"
          inputmode="numeric"
          min={BOUNDS.restTimerSeconds.min}
          max={BOUNDS.restTimerSeconds.max}
          bind:value={restTimerInput}
          onchange={saveRestTimerDefault}
        />
      </label>
      {#if notificationPermission === 'default'}
        <button class="save-btn" onclick={allowNotifications}>Allow notifications</button>
      {:else if notificationPermission === 'denied'}
        <p class="muted card-hint">Notifications are blocked for this app. Allow them in your browser's or phone's site settings.</p>
      {/if}
      <p class="muted card-hint">
        When a rest ends, the app alerts you on screen and buzzes until you dismiss it. If you've left the app, it sends a
        notification instead. Phones pause web apps in the background, though (an installed app almost straight away),
        so that notification can arrive late or only when you reopen it. Keeping the app on screen is the only reliable
        way. In the background, vibration follows your phone's notification settings: on Android, long-press a
        GymNassa notification (or open the app's notification settings) and turn on vibration.
      </p>
    </section>

    <section class="card" id="templates-card">
      <div class="card-header">
        <h2>Templates</h2>
        {#if !templateFormOpen}
          <button class="link-btn" onclick={openNewTemplateForm}>+ New</button>
        {/if}
      </div>

      {#if !templateFormOpen}
        {#if templates.length === 0}
          <p class="muted">No templates yet. Create one to quick-start a routine from Home.</p>
        {:else}
          <ul class="item-list">
            {#each templates as t (t._id)}
              <li>
                <button class="item-main" onclick={() => openEditTemplateForm(t)}>
                  <span class="item-name">{t.name}</span>
                  <span class="muted">{t.exerciseIds.length} exercises</span>
                </button>
                <button class="delete-btn" onclick={() => handleDeleteTemplate(slugOf(t._id))} aria-label="Delete {t.name}">
                  ×
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      {:else}
        <div class="form">
          <label class="field">
            <span class="field-label">Name</span>
            <input type="text" maxlength="60" bind:value={templateNameInput} placeholder="e.g. Push Day A" />
          </label>

          {#if orderedTemplateExercises.length > 0}
            <ol class="chosen-list">
              {#each orderedTemplateExercises as ex, i (ex._id)}
                <li>
                  <span class="chosen-name">{ex.name}</span>
                  <span class="chosen-actions">
                    <button onclick={() => moveTemplateExercise(i, -1)} disabled={i === 0} aria-label="Move up">▲</button>
                    <button
                      onclick={() => moveTemplateExercise(i, 1)}
                      disabled={i === orderedTemplateExercises.length - 1}
                      aria-label="Move down"
                    >
                      ▼
                    </button>
                    <button onclick={() => toggleTemplateExercise(ex._id)} aria-label="Remove {ex.name}">×</button>
                  </span>
                </li>
              {/each}
            </ol>
          {/if}

          <label class="field">
            <span class="field-label">Add exercises</span>
            <input type="text" placeholder="Filter…" bind:value={exerciseFilter} />
          </label>
          <ul class="picker-list">
            {#each filteredExercises as ex (ex._id)}
              <li>
                <label class="picker-row">
                  <input
                    type="checkbox"
                    checked={templateExerciseIds.includes(ex._id)}
                    onchange={() => toggleTemplateExercise(ex._id)}
                  />
                  {ex.name}
                </label>
              </li>
            {/each}
          </ul>

          <div class="form-actions">
            <button class="cancel-btn" onclick={closeTemplateForm}>Cancel</button>
            <button
              class="save-btn"
              onclick={saveTemplateForm}
              disabled={savingTemplate || !templateNameInput.trim() || templateExerciseIds.length === 0}
            >
              Save template
            </button>
          </div>
        </div>
      {/if}
    </section>

    <section class="card">
      <div class="card-header">
        <h2>Saved Meals</h2>
        {#if !savedMealFormOpen}
          <button class="link-btn" onclick={openNewSavedMealForm}>+ New</button>
        {/if}
      </div>

      {#if !savedMealFormOpen}
        {#if savedMeals.length === 0}
          <p class="muted">No favourites yet. Save one from the meal logger, or add one here.</p>
        {:else}
          <ul class="item-list">
            {#each savedMeals as m (m._id)}
              <li>
                <button class="item-main" onclick={() => openEditSavedMealForm(m)}>
                  <span class="item-name">{m.name}</span>
                  <span class="muted">{formatMealSummary(m)}</span>
                </button>
                <button class="delete-btn" onclick={() => handleDeleteSavedMeal(slugOf(m._id))} aria-label="Delete {m.name}">
                  ×
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      {:else}
        <div class="form">
          {#if savedMealError}
            <p class="error">{savedMealError}</p>
          {/if}
          <div class="field">
            <span class="field-label">Type</span>
            <div class="label-chip-row">
              <button class="label-chip" class:active={savedMealKindInput === 'food'} onclick={() => (savedMealKindInput = 'food')}>Food</button>
              <button class="label-chip" class:active={savedMealKindInput === 'drink'} onclick={() => (savedMealKindInput = 'drink')}>Drink</button>
            </div>
          </div>
          {#if savedMealKindInput === 'drink'}
            <div class="field">
              <span class="field-label">Volume</span>
              <div class="label-chip-row">
                {#each VOLUME_PRESETS_ML as v (v)}
                  <button class="label-chip" class:active={savedMealVolumeMlInput === v} onclick={() => (savedMealVolumeMlInput = v)}>{v}ml</button>
                {/each}
              </div>
              <input
                type="number"
                inputmode="numeric"
                min={BOUNDS.volumeMl.min}
                max={BOUNDS.volumeMl.max}
                placeholder="Other (ml)"
                value={savedMealVolumeMlInput ?? ''}
                onchange={(e) => updateNullableNum((v) => (savedMealVolumeMlInput = v), (e.target as HTMLInputElement).value, BOUNDS.volumeMl)}
              />
            </div>
          {/if}
          <label class="field">
            <span class="field-label">Name</span>
            <input type="text" maxlength="40" placeholder="e.g. Chicken &amp; rice" bind:value={savedMealNameInput} />
          </label>
          <label class="field">
            <span class="field-label">Calories (kcal)</span>
            <input
              type="number"
              inputmode="numeric"
              min={BOUNDS.calories.min}
              max={BOUNDS.calories.max}
              value={savedMealCaloriesInput ?? ''}
              onchange={(e) => updateNullableNum((v) => (savedMealCaloriesInput = v), (e.target as HTMLInputElement).value, BOUNDS.calories)}
            />
          </label>
          <div class="field-pair">
            <label class="field">
              <span class="field-label">Protein (g)</span>
              <input
                type="number"
                inputmode="numeric"
                min={BOUNDS.proteinG.min}
                max={BOUNDS.proteinG.max}
                placeholder="–"
                value={savedMealProteinInput ?? ''}
                onchange={(e) => updateNullableNum((v) => (savedMealProteinInput = v), (e.target as HTMLInputElement).value, BOUNDS.proteinG)}
              />
            </label>
            <label class="field">
              <span class="field-label">Carbs (g)</span>
              <input
                type="number"
                inputmode="numeric"
                min={BOUNDS.carbsG.min}
                max={BOUNDS.carbsG.max}
                placeholder="–"
                value={savedMealCarbsInput ?? ''}
                onchange={(e) => updateNullableNum((v) => (savedMealCarbsInput = v), (e.target as HTMLInputElement).value, BOUNDS.carbsG)}
              />
            </label>
            <label class="field">
              <span class="field-label">Fat (g)</span>
              <input
                type="number"
                inputmode="numeric"
                min={BOUNDS.fatG.min}
                max={BOUNDS.fatG.max}
                placeholder="–"
                value={savedMealFatInput ?? ''}
                onchange={(e) => updateNullableNum((v) => (savedMealFatInput = v), (e.target as HTMLInputElement).value, BOUNDS.fatG)}
              />
            </label>
          </div>

          <label class="quick-toggle">
            <input type="checkbox" bind:checked={savedMealShowAdvanced} />
            <span>Advanced (sugar, saturated fat, salt, fibre)</span>
          </label>

          {#if savedMealShowAdvanced}
            <div class="field-pair">
              <label class="field">
                <span class="field-label">Sugar (g)</span>
                <input
                  type="number"
                  inputmode="numeric"
                  min={BOUNDS.sugarG.min}
                  max={BOUNDS.sugarG.max}
                  placeholder="–"
                  value={savedMealSugarInput ?? ''}
                  onchange={(e) => updateNullableNum((v) => (savedMealSugarInput = v), (e.target as HTMLInputElement).value, BOUNDS.sugarG)}
                />
              </label>
              <label class="field">
                <span class="field-label">Saturated fat (g)</span>
                <input
                  type="number"
                  inputmode="numeric"
                  min={BOUNDS.fatG.min}
                  max={BOUNDS.fatG.max}
                  placeholder="–"
                  value={savedMealSaturatedFatInput ?? ''}
                  onchange={(e) => updateNullableNum((v) => (savedMealSaturatedFatInput = v), (e.target as HTMLInputElement).value, BOUNDS.fatG)}
                />
              </label>
            </div>
            <div class="field-pair">
              <label class="field">
                <span class="field-label">Salt / sodium (mg)</span>
                <input
                  type="number"
                  inputmode="numeric"
                  min={BOUNDS.sodiumMg.min}
                  max={BOUNDS.sodiumMg.max}
                  placeholder="–"
                  value={savedMealSodiumInput ?? ''}
                  onchange={(e) => updateNullableNum((v) => (savedMealSodiumInput = v), (e.target as HTMLInputElement).value, BOUNDS.sodiumMg)}
                />
              </label>
              <label class="field">
                <span class="field-label">Fibre (g)</span>
                <input
                  type="number"
                  inputmode="numeric"
                  min={BOUNDS.fibreG.min}
                  max={BOUNDS.fibreG.max}
                  placeholder="–"
                  value={savedMealFibreInput ?? ''}
                  onchange={(e) => updateNullableNum((v) => (savedMealFibreInput = v), (e.target as HTMLInputElement).value, BOUNDS.fibreG)}
                />
              </label>
            </div>
          {/if}

          <div class="form-actions">
            <button class="cancel-btn" onclick={closeSavedMealForm}>Cancel</button>
            <button
              class="save-btn"
              onclick={saveSavedMealForm}
              disabled={savingSavedMeal || !savedMealNameInput.trim() || savedMealCaloriesInput == null}
            >
              Save favourite
            </button>
          </div>
        </div>
      {/if}
    </section>

    <section class="card" id="markers-card">
      <h2>Progress Markers</h2>

      {#if profile.markers.length > 0}
        <ul class="item-list">
          {#each profile.markers as m (m.id)}
            <li>
              <span class="item-main marker-row">
                <span class="item-name">
                  {#if m.kind === 'goal'}
                    Goal: {(m as GoalMarker).label}
                    {#if m.metric === 'est1rm'}
                      <span class="muted">({exerciseName((m as GoalMarker).exerciseId ?? '')})</span>
                    {/if}
                  {:else}
                    Event: {(m as EventMarker).label} — {(m as EventMarker).date}
                  {/if}
                </span>
              </span>
              <button class="delete-btn" onclick={() => handleRemoveMarker(m.id)} aria-label="Remove marker">×</button>
            </li>
          {/each}
        </ul>
      {:else}
        <p class="muted">No markers yet.</p>
      {/if}

      {#if markerFormOpen === null}
        <div class="marker-actions">
          <button class="link-btn" onclick={openGoalForm}>+ Goal line</button>
          <button class="link-btn" onclick={openEventForm}>+ Event marker</button>
        </div>
      {:else if markerFormOpen === 'goal'}
        <div class="form">
          <label class="field">
            <span class="field-label">Metric</span>
            <select bind:value={goalMetric}>
              <option value="bodyweight">Bodyweight</option>
              <option value="est1rm">Est. 1RM</option>
            </select>
          </label>
          {#if goalMetric === 'est1rm'}
            <label class="field">
              <span class="field-label">Exercise</span>
              <select bind:value={goalExerciseSlug}>
                {#each exercisesWithHistory as ex (ex._id)}
                  <option value={slugOf(ex._id)}>{ex.name}</option>
                {/each}
              </select>
            </label>
          {/if}
          <label class="field">
            <span class="field-label">Target ({goalMetric === 'bodyweight' ? 'kg' : 'kg 1RM'})</span>
            <input type="number" inputmode="decimal" step="0.5" bind:value={goalTargetInput} />
          </label>
          <label class="field">
            <span class="field-label">Label</span>
            <input type="text" maxlength="40" placeholder="e.g. Target weight" bind:value={goalLabelInput} />
          </label>
          <div class="form-actions">
            <button class="cancel-btn" onclick={() => (markerFormOpen = null)}>Cancel</button>
            <button class="save-btn" onclick={saveGoalMarker}>Add goal line</button>
          </div>
        </div>
      {:else}
        <div class="form">
          <label class="field">
            <span class="field-label">Date</span>
            <input type="date" bind:value={eventDateInput} />
          </label>
          <label class="field">
            <span class="field-label">Label</span>
            <input type="text" maxlength="40" placeholder="e.g. Cut started" bind:value={eventLabelInput} />
          </label>
          <div class="form-actions">
            <button class="cancel-btn" onclick={() => (markerFormOpen = null)}>Cancel</button>
            <button class="save-btn" onclick={saveEventMarker}>Add event marker</button>
          </div>
        </div>
      {/if}
    </section>

    <section class="card">
      <h2>Gym Code</h2>
      <p class="muted card-hint">Shown with a QR code from the key icon on Home.</p>
      <label class="field">
        <span class="field-label">Entry code</span>
        <input type="text" placeholder="e.g. 4471#" bind:value={gymCodeInput} />
      </label>
      <div class="form-actions">
        <button class="save-btn" onclick={handleSaveGymCode} disabled={savingGymCode}>
          {savingGymCode ? 'Saving…' : 'Save'}
        </button>
      </div>
      {#if gymCodeSaved}
        <p class="muted">Saved.</p>
      {/if}
    </section>

    <section class="card">
      <h2>Data</h2>
      <p class="muted card-hint">
        Export everything as a single JSON file (full backup) or as separate CSV files per collection for
        spreadsheets.
      </p>
      {#if exportReminderDue(device)}
        <p class="export-reminder" role="status">
          {device.lastExportAt
            ? `No backup for ${daysSinceBackup(device)} days. Your data is only on this device: export a JSON backup.`
            : `You haven't exported a backup yet. Your data is only on this device: export a JSON backup.`}
        </p>
      {:else if device.lastExportAt}
        <p class="muted card-hint">Last JSON backup: {new Date(device.lastExportAt).toLocaleDateString()}</p>
      {/if}
      <div class="form-actions">
        <button class="cancel-btn" onclick={handleExportJson} disabled={exportingJson}>
          {exportingJson ? 'Exporting…' : 'Export JSON'}
        </button>
        <button class="cancel-btn" onclick={handleExportCsv} disabled={exportingCsv}>
          {exportingCsv ? 'Exporting…' : 'Export CSV'}
        </button>
      </div>

      <label class="field import-field">
        <span class="field-label">Import from JSON</span>
        <input
          type="file"
          accept="application/json"
          bind:this={importFileInput}
          onchange={handleImportFileChosen}
        />
      </label>

      {#if pendingImportFile}
        <div class="import-confirm">
          <p class="error">
            This will overwrite any existing data with the same IDs (exercises, logs, cardio, metrics, meals,
            templates, settings, chat history). Import "{pendingImportFile.name}"?
          </p>
          <div class="form-actions">
            <button class="cancel-btn" onclick={cancelImport} disabled={importing}>Cancel</button>
            <button class="save-btn" onclick={confirmImport} disabled={importing}>
              {importing ? 'Importing…' : 'Overwrite and import'}
            </button>
          </div>
        </div>
      {/if}

      {#if importMessage}
        <p class:muted={importMessage.ok} class:error={!importMessage.ok}>{importMessage.text}</p>
      {/if}
    </section>

    <button class="credits-link" onclick={() => router.navigate('/credits')}>Credits</button>
  {/if}
</main>

<style>
  .card {
    background: var(--color-surface);
    border-radius: var(--radius-lg);
    padding: 1.1rem 1.1rem 1.25rem;
    margin-top: 1.1rem;
  }

  .card h2 {
    font-size: 1.05rem;
    margin: 0 0 0.75rem;
  }

  .card-hint {
    font-size: 0.85rem;
    margin: -0.4rem 0 0.85rem;
  }

  .card-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 0.5rem;
  }

  .card-header h2 {
    margin: 0;
  }

  .tdee-display {
    margin: 0.5rem 0 0;
    font-weight: 700;
  }

  .tdee-missing {
    margin: 0.5rem 0 0;
  }

  .field-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
  }

  .field-row input {
    width: 5rem;
    background: var(--color-surface-raised);
    border: none;
    border-radius: var(--radius-md);
    color: var(--color-text);
    padding: 0.5rem 0.6rem;
    text-align: right;
  }

  .link-btn {
    background: none;
    border: none;
    color: var(--color-legs);
    font-weight: 700;
  }

  .item-list {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .item-list li {
    display: flex;
    align-items: stretch;
    gap: 0.5rem;
  }

  .item-main {
    flex: 1;
    text-align: left;
    background: var(--color-surface-raised);
    border: none;
    border-radius: var(--radius-md);
    padding: 0.75rem 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    cursor: default;
  }

  .marker-row {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
  }

  .item-name {
    font-weight: 600;
  }

  .delete-btn {
    background: var(--color-surface-raised);
    border: none;
    border-radius: var(--radius-md);
    color: var(--color-push);
    font-size: 1.2rem;
    width: 2.75rem;
    flex-shrink: 0;
  }

  .form {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .quick-toggle {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    font-size: 0.88rem;
    color: var(--color-text-muted);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    margin-bottom: 0.85rem;
  }

  .field-label {
    color: var(--color-text-muted);
    font-size: 0.8rem;
  }

  .label-chip-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .label-chip {
    flex-shrink: 0;
    background: var(--color-surface-raised);
    color: var(--color-text-muted);
    border: none;
    border-radius: 999px;
    padding: 0.5rem 0.9rem;
    font-size: 0.85rem;
    font-weight: 600;
  }

  .label-chip.active {
    background: var(--color-other);
    color: var(--color-bg);
  }

  .field input,
  .field select,
  .field textarea {
    width: 100%;
    background: var(--color-surface-raised);
    border: none;
    border-radius: var(--radius-md);
    color: var(--color-text);
    padding: 0.7rem;
    font-size: 1rem;
    font-family: inherit;
    resize: vertical;
  }

  .chosen-list {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .chosen-list li {
    background: var(--color-surface-raised);
    border-radius: var(--radius-md);
    padding: 0.5rem 0.6rem 0.5rem 0.9rem;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }

  .chosen-name {
    font-size: 0.95rem;
  }

  .chosen-actions {
    display: flex;
    gap: 0.25rem;
    flex-shrink: 0;
  }

  .chosen-actions button {
    background: none;
    border: none;
    color: var(--color-text-muted);
    width: 2.75rem;
    height: 2.75rem;
  }

  .chosen-actions button:disabled {
    opacity: 0.3;
  }

  .picker-list {
    list-style: none;
    padding: 0;
    margin: 0;
    max-height: 12rem;
    overflow-y: auto;
    background: var(--color-surface-raised);
    border-radius: var(--radius-md);
  }

  .picker-row {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.6rem 0.8rem;
    font-size: 0.9rem;
  }

  .form-actions {
    display: flex;
    gap: 0.6rem;
  }

  .form-actions button {
    flex: 1;
    border: none;
    border-radius: var(--radius-md);
    padding: 0.75rem;
    font-weight: 700;
  }

  .saved-title {
    margin: 0;
    font-weight: 700;
    color: var(--color-legs);
  }

  /* Local-only warning and the overdue-backup reminder: amber, not an error. */
  .local-only,
  .export-reminder {
    border-left: 3px solid var(--color-cardio);
    background: var(--color-surface-raised);
    border-radius: var(--radius-md);
    padding: 0.6rem 0.8rem;
    margin: 0 0 0.6rem;
  }

  .local-only p {
    margin: 0;
  }

  .local-only .saved-title {
    color: var(--color-cardio);
    margin-bottom: 0.2rem;
  }

  .export-reminder {
    font-size: 0.9rem;
  }

  .saved-detail {
    margin: 0.25rem 0 0;
    font-size: 0.85rem;
    word-break: break-all;
  }

  .unlock-hint {
    margin: 0.5rem 0 0;
    font-size: 0.85rem;
  }

  /* .card-hint pulls itself up toward a heading; under a checkbox it needs a gap. */
  .unlock-toggle + .card-hint {
    margin-top: 0.75rem;
  }

  .unlock-toggle {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }

  .cancel-btn {
    background: var(--color-surface-raised);
    color: var(--color-text);
  }

  .save-btn {
    background: var(--color-text);
    color: var(--color-bg);
  }

  .save-btn:disabled {
    opacity: 0.5;
  }

  .marker-actions {
    display: flex;
    gap: 1rem;
    margin-top: 0.5rem;
  }

  .logout-btn {
    width: 100%;
    background: var(--color-surface-raised);
    color: var(--color-push);
    border: none;
    border-radius: var(--radius-md);
    padding: 0.85rem;
    font-weight: 700;
    margin-top: 0.5rem;
  }

  .import-field {
    margin-top: 0.9rem;
  }

  .import-field input[type='file'] {
    background: var(--color-surface-raised);
    border-radius: var(--radius-md);
    padding: 0.6rem;
    font-size: 0.85rem;
  }

  .import-confirm {
    margin-top: 0.75rem;
  }

  .import-confirm p {
    margin: 0 0 0.6rem;
    font-size: 0.85rem;
  }

  .credits-link {
    width: 100%;
    margin-top: 1.1rem;
    background: none;
    border: none;
    color: var(--color-text-muted);
    text-decoration: underline;
    font-size: 0.85rem;
    min-height: 2.75rem;
  }
</style>

import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { lastExercisePerformance, lastWorkoutDate, prescriptionLine, prescriptionPill, sessionPill } from '../lib/insights';
import { applyCommand, createData, sessionKey, type SetLog } from '../lib/model';
import { plans } from '../lib/programme';
import {
  applyProgramme, baselineDays, contentBefore, duplicateDay, emptyProgramme, fromDraft, programmeChanges,
  staticHabits, toDraft, type ProgrammeDay, type ProgrammeHabits,
} from '../lib/prescription';
import { programmeSchema, programmeStore, schema, trainingStore } from '../lib/storage';
import { workoutPlan } from '../lib/weeks';

const now = '2026-11-26T00:00:00Z';
const saveId = '6f1c3e8a-1c2b-4d5e-8f90-123456789abc';

function saved(days: ProgrammeDay[] = baselineDays(), effectiveFrom = '2026-11-26', habits: ProgrammeHabits = staticHabits()) {
  return { type: 'save' as const, id: saveId, effectiveFrom, deload: false, weekNote: '', days, habits };
}

test('Brenna’s latest programme replaces calf raises and keeps the split-squat form video', () => {
  const lower = plans.find((plan) => plan.id === 'lower-2');
  assert.deepEqual(lower?.exercises.map((exercise) => exercise.id), ['squat', 'hamstring-curl', 'split-squat', 'cable-crunch', 'leg-raise']);
  const crunch = lower?.exercises.find((exercise) => exercise.id === 'cable-crunch');
  assert.equal(crunch?.sets, 3);
  assert.equal(crunch?.target, '10 reps');
  assert.equal(crunch?.rest, 90);
  assert.equal(lower?.exercises.find((exercise) => exercise.id === 'split-squat')?.video, 'https://youtube.com/shorts/uBSoEWZu07k');
  const days = baselineDays();
  assert.equal(days.find((day) => day.day === 3)?.type, 'cardio');
  assert.deepEqual(days.find((day) => day.day === 3)?.options?.slice(0, 2), ['20-30 min run', 'BFT class']);
  assert.equal(days.find((day) => day.day === 6)?.type, 'active-rest');
  assert.equal(days.find((day) => day.day === 6)?.guidance?.[0], 'BFT class or 20 min run');
  assert.equal(days.find((day) => day.day === 7)?.guidance?.[0], 'BFT class or 20 min run');
});

test('day 4 overview uses the prescribed sets, reps and rest', () => {
  const lower = plans.find((plan) => plan.id === 'lower-2');
  assert.ok(lower);
  assert.deepEqual(lower.exercises.map((exercise) => prescriptionLine(exercise, exercise.sets)), [
    '4 sets × 8 reps · rest 2:00',
    '3 sets × 10 reps · rest 1:30',
    '3 sets × 8 reps per leg · rest 1:30',
    '3 sets × 10 reps · rest 1:30',
    '3 sets × 12–15 reps · rest 1:00',
  ]);
  assert.deepEqual(lower.exercises.map((exercise) => prescriptionPill(exercise, exercise.sets)), [
    '4 sets · 8 reps', '3 sets · 10 reps', '3 sets · 8 reps per leg', '3 sets · 10 reps', '3 sets · 12–15 reps',
  ]);
  assert.deepEqual(lower.exercises.map((exercise) => exercise.metric === 'seconds' ? 'seconds' : exercise.metric === 'bodyweight' ? 'bodyweight' : 'weight'), [
    'weight', 'weight', 'weight', 'weight', 'bodyweight',
  ]);
  const logged = (weight: number | null, reps: number | null, extra: Partial<SetLog> = {}): SetLog => ({
    exerciseId: 'squat', variant: 'Barbell', weight, reps, seconds: null, effort: null, ...extra,
  });
  assert.equal(sessionPill(logged(40, 8)), '40 kg · 8 reps');
  assert.equal(sessionPill(logged(25, 10)), '25 kg · 10 reps');
  assert.equal(sessionPill(logged(2, 8)), '2 kg · 8 reps');
  assert.equal(sessionPill(logged(62.5, 7)), '62.5 kg · 7 reps');
  assert.equal(sessionPill(logged(null, null, { seconds: 45 })), '45 s');
  assert.equal(sessionPill(logged(null, 12), 'bodyweight'), '12 reps');
  const data = createData();
  data.sessions['2026-11-19:lower-2'] = {
    date: '2026-11-19', planId: 'lower-2', startedAt: '2026-11-19T01:00:00Z', finishedAt: '2026-11-19T02:00:00Z',
    slots: { squat: { exerciseId: 'squat', variant: '', note: '', sets: { 0: logged(40, 8), 3: logged(42.5, 8) } } },
  };
  const found = lastExercisePerformance(data, '2026-11-27', 'squat');
  assert.equal(found?.variant, 'Barbell');
  assert.equal(found?.sets.at(-1)?.reps, 8);
  assert.equal(sessionPill(found!.sets.at(-1)!), '42.5 kg · 8 reps');
  assert.equal(lastWorkoutDate(data, { id: 'lower-2', day: 4 }, '2026-11-27'), '2026-11-19');
  const plank = plans.flatMap((plan) => plan.exercises).find((exercise) => exercise.id === 'plank');
  assert.equal(plank && prescriptionLine(plank, plank.sets), '3 sets × 30 s–1 min · rest 1:00');
});

test('older logs still count as the same exercise after ids were shortened', () => {
  const data = createData();
  const set = (exerciseId: string, extra: Partial<SetLog>): SetLog => ({
    exerciseId, variant: '', weight: null, reps: null, seconds: null, effort: null, ...extra,
  });
  data.sessions['2026-11-19:lower-1'] = {
    date: '2026-11-19', planId: 'lower-1', startedAt: '2026-11-19T01:00:00Z', finishedAt: '2026-11-19T02:00:00Z',
    slots: {
      'leg-extensions': { exerciseId: 'leg-extensions', variant: '', note: '', sets: { 1: set('leg-extensions', { weight: 25, reps: 12 }) } },
      'walking-lunges': { exerciseId: 'walking-lunges', variant: '', note: '', sets: { 2: set('walking-lunges', { weight: 2, reps: 8 }) } },
      'forearm-plank': { exerciseId: 'forearm-plank', variant: '', note: '', sets: { 0: set('forearm-plank', { seconds: 45 }) } },
    },
  };
  assert.equal(sessionPill(lastExercisePerformance(data, '2026-11-27', 'leg-extension')!.sets.at(-1)!), '25 kg · 12 reps');
  assert.equal(sessionPill(lastExercisePerformance(data, '2026-11-27', 'walking-lunge')!.sets.at(-1)!), '2 kg · 8 reps');
  assert.equal(sessionPill(lastExercisePerformance(data, '2026-11-27', 'plank')!.sets.at(-1)!, 'seconds'), '45 s');
});

test('the editor round-trips the current programme without inventing changes', () => {
  const days = baselineDays();
  const draft = fromDraft(toDraft(days), '8000', '10000', staticHabits());
  assert.equal(draft.ok, true);
  if (!draft.ok) return;
  assert.deepEqual(draft.days, days);
  assert.deepEqual(programmeChanges(contentBefore(emptyProgramme(), '2026-11-26'), { deload: false, weekNote: '', days: draft.days, habits: draft.habits }), []);
});

test('a saved programme never rewrites a logged workout', () => {
  const data = createData();
  const date = '2026-11-25';
  const slot = { date, planId: 'lower-1', slotId: 'leg-press' };
  const set: SetLog = { exerciseId: 'leg-press', variant: '', weight: 80, reps: 8, seconds: null, effort: 8 };
  applyCommand(data, { type: 'putSet', ...slot, index: 0, set }, now);
  applyCommand(data, { type: 'finish', ...slot }, now);
  const logged = data.sessions[sessionKey(date, 'lower-1')];
  const originalName = logged.slots['leg-press'].sets[0].exerciseName;
  const originalTarget = logged.plan?.exercises[0].target;
  const days = baselineDays().map((day) => day.id === 'lower-1' ? {
    ...day,
    exercises: day.exercises.map((exercise) => exercise.id === 'leg-press' ? { ...exercise, name: 'Hack squat', target: '12 reps', sets: 5 } : exercise),
  } : day);
  const state = applyProgramme(emptyProgramme(), { ...saved(days), effectiveFrom: '2026-11-01' }, now);
  assert.equal(logged.plan?.exercises[0].target, originalTarget);
  assert.equal(logged.plan?.exercises[0].name, 'Leg Press');
  assert.equal(logged.slots['leg-press'].sets[0].exerciseName, originalName);
  assert.equal(logged.slots['leg-press'].sets[0].weight, 80);
  assert.equal(state.revisions[0].days.find((day) => day.id === 'lower-1')?.exercises[0].name, 'Hack squat');
  assert.equal(workoutPlan(data, date, 'lower-1', { revision: 1, state })?.exercises[0].name, 'Leg Press');
  assert.equal(workoutPlan(data, '2026-11-30', 'lower-1', { revision: 1, state })?.exercises[0].target, '12 reps');
  assert.equal(workoutPlan(data, '2026-10-01', 'lower-1', { revision: 1, state })?.exercises[0].target, plans[0].exercises[0].target);
});

test('a workout started after a revision keeps that copy when the programme changes again', () => {
  const data = createData();
  const firstDays = baselineDays().map((day) => day.id === 'lower-1' ? {
    ...day, exercises: day.exercises.map((exercise, index) => index === 0 ? { ...exercise, target: '6 reps' } : exercise),
  } : day);
  const first = applyProgramme(emptyProgramme(), saved(firstDays, '2026-11-20'), now);
  applyCommand(data, { type: 'start', date: '2026-11-25', planId: 'lower-1' }, now, { revision: 1, state: first });
  const secondDays = firstDays.map((day) => day.id === 'lower-1' ? {
    ...day, exercises: day.exercises.map((exercise, index) => index === 0 ? { ...exercise, target: '4 reps', coachKg: 100 } : exercise),
  } : day);
  const second = applyProgramme(first, { ...saved(secondDays, '2026-11-25'), id: '6f1c3e8a-1c2b-4d5e-8f90-123456789abd' }, now);
  assert.equal(data.sessions[sessionKey('2026-11-25', 'lower-1')].plan?.exercises[0].target, '6 reps');
  assert.equal(data.sessions[sessionKey('2026-11-25', 'lower-1')].plan?.exercises[0].coachKg, undefined);
  assert.equal(workoutPlan(data, '2026-11-26', 'lower-1', { revision: 2, state: second })?.exercises[0].target, '4 reps');
  assert.match(second.revisions[1].summary.join('\n'), /6 reps → 4 reps/);
});

test('day copies, step targets, deload weeks and coaching notes are saved in order', () => {
  const days = duplicateDay(toDraft(baselineDays()), 2);
  const draft = fromDraft(days, '9000', '12000', staticHabits());
  assert.equal(draft.ok, true);
  if (!draft.ok) return;
  const state = applyProgramme(emptyProgramme(), {
    ...saved(draft.days), deload: true, weekNote: 'Keep the effort easy.', habits: draft.habits,
  }, now);
  const summary = state.revisions[0].summary.join('\n');
  assert.match(summary, /Steps: 8000–10000 → 9000–12000/);
  assert.match(summary, /deload week/i);
  assert.match(summary, /Week note/);
  const noted = applyProgramme(state, { type: 'message', id: '6f1c3e8a-1c2b-4d5e-8f90-123456789abe', author: 'jessie', text: 'Knee felt fine.' }, now);
  const replied = applyProgramme(noted, { type: 'message', id: '6f1c3e8a-1c2b-4d5e-8f90-123456789abf', author: 'brenna', text: 'Keep the next week as written.' }, now);
  assert.deepEqual(replied.messages.map((message) => message.author), ['jessie', 'brenna']);
  assert.equal(applyProgramme(replied, { type: 'message', id: '6f1c3e8a-1c2b-4d5e-8f90-123456789abf', author: 'brenna', text: 'A duplicate send.' }, now).messages.length, 2);
});

test('programme versions live beside the workout log and do not share its revision', async () => {
  const database = new PGlite();
  await database.exec(`${schema}\n${programmeSchema}`);
  const query = async (sql: string, values?: unknown[]) => (await database.query<Record<string, unknown>>(sql, values)).rows;
  const training = trainingStore(query);
  const programmes = programmeStore(query);
  const date = '2026-11-25';
  await training.mutate('rise-owner', { type: 'start', date, planId: 'lower-1' });
  const before = await training.load('rise-owner');
  const days = baselineDays().map((day) => day.id === 'upper-1' ? { ...day, title: 'Pull day' } : day);
  const savedProgramme = await programmes.mutate('rise-owner', saved(days));
  const after = await training.load('rise-owner');
  assert.equal(after.revision, before.revision);
  assert.equal(after.data.sessions[sessionKey(date, 'lower-1')].plan?.exercises[0].name, 'Leg Press');
  assert.equal(savedProgramme.state.revisions[0].days.find((day) => day.id === 'upper-1')?.title, 'Pull day');
  const again = programmeStore(query);
  assert.equal((await again.load('rise-owner')).state.revisions.length, 1);
  await database.close();
});

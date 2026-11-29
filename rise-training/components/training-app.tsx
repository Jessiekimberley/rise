'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { CheckIns } from './check-ins';
import { Habits } from './habits';
import { ProgrammeEditor } from './programme';
import { Today } from './today';
import { Workout } from './workout';
import { scheduledProgrammeDay, sessionForDate, todayKey } from '@/lib/insights';
import { habitGoals, type ProgrammeSnapshot } from '@/lib/prescription';
import { type Command, type TrainingData, type TrainingSnapshot } from '@/lib/model';
import { weekPlans } from '@/lib/weeks';
import { docUrl, type DocTarget } from '@/lib/coach-doc';
import type { ProgrammeReview } from '@/lib/programme-review';
import { WeeklyCheckInReminder } from './weekly-check-in';
import { FloatingNav, PageGradient, tabs, type Tab } from './ui';

export type Mutate = (command: Command) => Promise<TrainingSnapshot>;
type WorkoutSelection = { planId: string; date?: string };

function tabFromHash(): Tab {
  const id = window.location.hash.slice(1);
  if (id === 'programme' || tabs.some((tab) => tab.id === id)) return id as Tab;
  return 'today';
}

function workoutFor(date: string, data: TrainingData, programme: ProgrammeSnapshot) {
  const scheduled = weekPlans(data, date, undefined, programme).find((plan) => plan.day === scheduledProgrammeDay(date, data))?.id ?? '';
  return sessionForDate(data, date, scheduled)?.planId ?? scheduled;
}

async function post(path: string, body: unknown) {
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error ?? 'Could not save. Try again.');
  return result;
}

export function TrainingApp({ initial, programme: initialProgramme, today: initialToday, configuredDoc, docsReady, initials, firstName }: {
  initial: TrainingSnapshot; programme: ProgrammeSnapshot; today: string; configuredDoc?: DocTarget; docsReady: boolean;
  initials: string; firstName: string;
}) {
  const router = useRouter();
  const [savedSnapshot, setSavedSnapshot] = useState<TrainingSnapshot>();
  const [savedProgramme, setSavedProgramme] = useState<ProgrammeSnapshot>();
  const snapshot = savedSnapshot && savedSnapshot.revision > initial.revision ? savedSnapshot : initial;
  const programme = savedProgramme && savedProgramme.revision > initialProgramme.revision ? savedProgramme : initialProgramme;
  const [tab, setTab] = useState<Tab>('today');
  const [today, setToday] = useState(initialToday);
  const [workout, setWorkout] = useState<WorkoutSelection>();
  const [focused, setFocused] = useState(false);
  const leaveGuard = useRef<() => boolean>(() => true);
  const tabRef = useRef(tab);
  tabRef.current = tab;

  const data = snapshot.data;
  const fixedWorkoutDate = workout?.date;
  const workoutDate = fixedWorkoutDate ?? today;
  const planId = workout?.planId ?? workoutFor(workoutDate, data, programme);
  const source = data.docs?.programme ?? configuredDoc;
  const sourceKey = source ? docUrl(source) : '';

  useEffect(() => {
    function sync() {
      const current = tabFromHash();
      if (tabRef.current === 'programme' && current !== 'programme' && !leaveGuard.current()) {
        window.history.pushState(window.history.state, '', '#programme');
        return;
      }
      setTab(current);
      setWorkout(current === 'train' ? window.history.state?.riseWorkout : undefined);
      setFocused(false);
    }
    sync();
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('hashchange', sync);
    };
  }, []);

  useEffect(() => {
    function refreshLog() {
      if (document.visibilityState === 'visible') router.refresh();
    }
    document.addEventListener('visibilitychange', refreshLog);
    return () => document.removeEventListener('visibilitychange', refreshLog);
  }, [router]);

  useEffect(() => {
    let timer: number;
    function refreshDate() {
      window.clearTimeout(timer);
      setToday(todayKey());
      timer = window.setTimeout(refreshDate, 60_000 - Date.now() % 60_000);
    }
    refreshDate();
    window.addEventListener('focus', refreshDate);
    document.addEventListener('visibilitychange', refreshDate);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', refreshDate);
      document.removeEventListener('visibilitychange', refreshDate);
    };
  }, []);

  useEffect(() => {
    if (!docsReady || !sourceKey) return;
    let cancelled = false;
    void (async () => {
      try {
        const result: ProgrammeReview = await post('/api/programme/refresh', {});
        if (cancelled || !result.changes.length) return;
        await post('/api/programme/refresh', { approve: result.fingerprint });
        if (!cancelled) router.refresh();
      } catch {
        // The saved programme stays available.
      }
    })();
    return () => { cancelled = true; };
  }, [docsReady, sourceKey, router]);

  async function request(path: string, body: unknown) {
    const saved: TrainingSnapshot = await post(path, body);
    setSavedSnapshot((current) => !current || saved.revision >= current.revision ? saved : current);
    return saved;
  }

  const mutate: Mutate = (command) => request('/api/training', command);
  const saveProgramme = async (body: unknown) => {
    const saved: ProgrammeSnapshot = await post('/api/programme', body);
    setSavedProgramme((current) => !current || saved.revision >= current.revision ? saved : current);
  };

  function navigate(to: Tab, selected?: WorkoutSelection) {
    if (tab === 'programme' && to !== 'programme' && !leaveGuard.current()) return;
    setTab(to);
    setWorkout(selected);
    setFocused(false);
    const state = { ...window.history.state, riseWorkout: selected };
    if (window.location.hash !== `#${to}`) window.history.pushState(state, '', `#${to}`);
    else window.history.replaceState(state, '');
    window.scrollTo(0, 0);
  }

  function selectWorkout(selected: WorkoutSelection) {
    setWorkout(selected);
    window.history.replaceState({ ...window.history.state, riseWorkout: selected }, '');
  }

  function openWorkout(id: string, selected: string) {
    const current = todayKey();
    setToday(current);
    navigate('train', { planId: id, date: selected });
  }

  function pinWorkout(id: string) {
    const current = todayKey();
    setToday(current);
    if (workoutDate > current) return false;
    selectWorkout({ planId: id, date: workoutDate });
    return true;
  }

  return <PageGradient className={[tab === 'today' && 'page-today', tab === 'programme' && 'page-wide'].filter(Boolean).join(' ')}>
    <main id="main-content">
      {tab === 'today' && <Today key={`${today}:${data.startedOn}`} today={today} data={data} programme={programme} initials={initials} firstName={firstName} openWorkout={openWorkout}
        openHabits={() => navigate('habits')} openProgramme={() => navigate('programme')} mutate={mutate} />}
      {tab === 'train' && <Workout key={`${workoutDate}:${planId}`} date={workoutDate} today={today} planId={planId} data={data} programme={programme}
        onOpen={pinWorkout} onLogToday={(id) => openWorkout(id, today)}
        onPlan={(id) => selectWorkout({ ...workout, planId: id, date: fixedWorkoutDate })}
        mutate={mutate} onBack={() => navigate('today')} onPreview={openWorkout} setFocused={setFocused} />}
      {tab === 'habits' && <Habits key={today} date={today} log={data.habits[today]} goals={habitGoals(programme.state, today)} mutate={mutate} />}
      {tab === 'check-ins' && <CheckIns key={today} date={today} data={data} mutate={mutate} goalsFor={(day) => habitGoals(programme.state, day)}
        destination={data.docs?.checkIns ?? configuredDoc} setFocused={setFocused} />}
      {tab === 'programme' && <ProgrammeEditor today={today} data={data} programme={programme} onSave={saveProgramme} leaveGuard={leaveGuard} />}
    </main>
    <WeeklyCheckInReminder today={today} paused={focused} />
    {!focused && <FloatingNav tab={tab} onNavigate={(to) => {
      if (to === tab) { window.scrollTo(0, 0); return; }
      if (to === 'train') setToday(todayKey());
      navigate(to);
    }} />}
  </PageGradient>;
}

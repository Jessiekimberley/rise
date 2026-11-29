'use client';

import { ExternalLink } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { checkInReminderWeek } from '@/lib/insights';
import { BottomSheet, HeadingSentence, PrimaryButton } from './ui';

export const WEEKLY_CHECK_IN_FORM =
  'https://docs.google.com/forms/d/e/1FAIpQLSfzcPc2bXNiWx1JJUmlrJhLPre4cYgqmi2XRLZCekctKDuckg/viewform?pli=1';

const openedKey = 'rise-weekly-check-in';
const laterKey = 'rise-weekly-check-in-later';

function readStore(storage: Storage, key: string) {
  try { return storage.getItem(key) ?? ''; } catch { return ''; }
}

function writeStore(storage: Storage, key: string, value: string) {
  try { storage.setItem(key, value); } catch { /* The reminder still closes for this visit. */ }
}

function rememberWeeklyCheckIn(week: string) {
  writeStore(localStorage, openedKey, week);
}

export function WeeklyCheckInLink({ quiet = true, onOpen }: { quiet?: boolean; onOpen?: () => void }) {
  return <a className={`primary-button${quiet ? ' button-quiet' : ''}`} href={WEEKLY_CHECK_IN_FORM} target="_blank" rel="noopener noreferrer" onClick={onOpen}>
    Weekly check-in <ExternalLink size={16} aria-hidden="true" />
  </a>;
}

export function WeeklyCheckInReminder({ today, paused }: { today: string; paused?: boolean }) {
  const titleId = useId();
  const [week, setWeek] = useState('');
  useEffect(() => {
    if (paused) return;
    const due = checkInReminderWeek(today, readStore(localStorage, openedKey));
    setWeek(due && readStore(sessionStorage, laterKey) !== due ? due : '');
  }, [today, paused]);
  if (!week) return null;
  function closeLater() {
    writeStore(sessionStorage, laterKey, week);
    setWeek('');
  }
  function opened() {
    rememberWeeklyCheckIn(week);
    setWeek('');
  }
  return <BottomSheet className="again-sheet" labelId={titleId} onClose={closeLater}>
    <HeadingSentence id={titleId} className="heading-small" lead="Weekly check-in." follow="It's Friday." />
    <p className="again-note">Fill it out for Brenna. This comes back next Friday.</p>
    <WeeklyCheckInLink quiet={false} onOpen={opened} />
    <PrimaryButton className="button-muted" onClick={closeLater}>Later</PrimaryButton>
  </BottomSheet>;
}

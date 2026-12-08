/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { formatWorkingDuration, getUserPortalStats, incrementUserWorkingSeconds } from '../lib/firebase';

type WorkingListener = (seconds: number) => void;
const listeners = new Set<WorkingListener>();
let activeUid: string | null = null;
let cachedSeconds = 0;
let tickerId: ReturnType<typeof setInterval> | null = null;

function notifyListeners(seconds: number) {
  cachedSeconds = seconds;
  listeners.forEach(fn => fn(seconds));
}

export function setWorkingDurationUid(uid: string | null | undefined) {
  const normalized = uid || null;
  if (activeUid === normalized && (normalized === null || tickerId !== null)) {
    return;
  }

  activeUid = normalized;
  if (tickerId !== null) {
    clearInterval(tickerId);
    tickerId = null;
  }

  if (!normalized) {
    notifyListeners(0);
    return;
  }

  const initial = getUserPortalStats(normalized).workingSeconds;
  notifyListeners(initial);

  tickerId = setInterval(() => {
    if (!activeUid) return;
    const updated = incrementUserWorkingSeconds(activeUid, 1);
    notifyListeners(updated.workingSeconds);
  }, 1000);
}

interface WorkingDurationLabelProps {
  uid?: string | null;
  className?: string;
}

const WorkingDurationLabel = React.memo(function WorkingDurationLabel({
  uid,
  className = ''
}: WorkingDurationLabelProps) {
  const [seconds, setSeconds] = useState<number>(() => {
    if (!uid) return 0;
    return activeUid === uid ? cachedSeconds : getUserPortalStats(uid).workingSeconds;
  });

  useEffect(() => {
    if (!uid) {
      setSeconds(0);
      return;
    }
    setSeconds(activeUid === uid ? cachedSeconds : getUserPortalStats(uid).workingSeconds);
    const listener: WorkingListener = (next) => {
      setSeconds(next);
    };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, [uid]);

  return <span className={className}>{formatWorkingDuration(seconds)}</span>;
});

export default WorkingDurationLabel;

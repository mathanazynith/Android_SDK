import { describe, expect, it } from 'vitest';
import {
  formatActivityDuration,
  formatDurationMmSs,
  formatPace,
  formatSplitDistance,
  formatSplitTime,
} from './splitFormatters';

describe('split formatters', () => {
  it('shows full split intervals as 1000m and other distances to two decimals', () => {
    expect(formatSplitDistance(1000)).toBe('1000m');
    expect(formatSplitDistance(54.45)).toBe('54.45m');
    expect(formatSplitDistance(499.876)).toBe('499.88m');
    expect(formatSplitDistance(1010.41)).toBe('1010.41m');
  });

  it('formats all split durations as mm:ss', () => {
    expect(formatSplitTime(11.7)).toBe('00:12');
    expect(formatSplitTime(221.6)).toBe('03:42');
    expect(formatDurationMmSs(3665)).toBe('61:05');
  });

  it('formats activity durations as mm:ss below an hour and hh:mm:ss from an hour', () => {
    expect(formatActivityDuration(0)).toBe('00:00');
    expect(formatActivityDuration(249)).toBe('04:09');
    expect(formatActivityDuration(1725)).toBe('28:45');
    expect(formatActivityDuration(3600)).toBe('01:00:00');
    expect(formatActivityDuration(4530)).toBe('01:15:30');
    expect(formatActivityDuration(3599.6)).toBe('01:00:00');
  });

  it('rejects invalid activity durations', () => {
    expect(formatActivityDuration(Number.NaN)).toBe('--');
    expect(formatActivityDuration(-1)).toBe('--');
  });

  it('formats pace as mm:ss/km', () => {
    expect(formatPace(884)).toBe('14:44/km');
  });
});
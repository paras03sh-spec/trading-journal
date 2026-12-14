import { groupStats, EXIT_DIMS } from './exitStudy';

const row = (o) => ({ setup: 'BPB', direction: 'short', status: 'taken', context: {}, path: {}, counterfactual: {}, ...o });

test('groupStats counts winners, reach and averages', () => {
  const rows = [
    row({ path: { mfe_R: 8.5, min_to_R: { 1: 4, 2: 50, 4: 99, 6: 113, 8: 117 } }, counterfactual: { '3/4/6': 4, '4/6/8': 5.5 } }),
    row({ path: { mfe_R: 0, min_to_R: {} }, counterfactual: { '3/4/6': -1, '4/6/8': -1 } }),
  ];
  const s = groupStats(rows);
  expect(s.n).toBe(2);
  expect(s.winners).toBe(1);
  expect(s.reach[1]).toBe(1);
  expect(s.reach[8]).toBe(1);
  expect(s.avg346).toBeCloseTo(1.5);
  expect(s.avg468).toBeCloseTo(2.25);
  expect(s.medBest).toBeCloseTo(4.25);
});

test('dimension labels', () => {
  expect(EXIT_DIMS.speed[1](row({ path: { min_to_R: { 1: 4 } } }))).toBe('10 min or less');
  expect(EXIT_DIMS.speed[1](row({ path: { min_to_R: {} } }))).toBe('never reached 1R');
  expect(EXIT_DIMS.adr[1](row({ context: { rth_adr_used_pct: 52 } }))).toBe('50-80%');
  expect(EXIT_DIMS.nextZone[1](row({ next_zone: { dist_R: 5.6 } }))).toBe('over 4R');
  expect(EXIT_DIMS.status[1](row({ status: 'missed' }))).toBe('Not taken (missed / skipped)');
  expect(EXIT_DIMS.setupSide[1](row({}))).toBe('BPB short');
});

test('new context dimensions', () => {
  expect(EXIT_DIMS.tradeNo[1](row({ context: { trade_no_of_day: 3 } }))).toBe('3rd or later');
  expect(EXIT_DIMS.model[1](row({ context: { day_type_at_entry: { Normal: 5, NormVar: 60, Trend: 20, Neutral: 5, NeutralX: 10 } } }))).toBe('most likely NormVar');
  expect(EXIT_DIMS.model[1](row({}))).toBe('before 10:30 (no model)');
  expect(EXIT_DIMS.dayBefore[1](row({ context: { day_R_before: -2 } }))).toBe('down on the day');
});

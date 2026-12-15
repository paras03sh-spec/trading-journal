import { groupStats, EXIT_DIMS, exitKindStats } from './exitStudy';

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

test('exitKindStats groups closed parts by reason, weighted by contracts, stops left out', () => {
  const rows = [
    { exits: { parts: [{ qty: 2, R: 2, kind: 'stress' }, { qty: 1, R: 4, kind: 'plan_target' }, { qty: 1, R: -1, kind: 'stop' }] }, counterfactual: { '3/4/6': 4, '4/6/8': 5 } },
    { exits: { parts: [{ qty: 1, R: 3, kind: 'stress' }] }, counterfactual: { '3/4/6': 3, '4/6/8': 2 } },
  ];
  const s = exitKindStats(rows);
  const st = s.find(k => k.kind === 'stress');
  expect(st.parts).toBe(2);
  expect(st.contracts).toBe(3);
  expect(st.avgR).toBeCloseTo(7 / 3);
  expect(st.plan346).toBeCloseTo(3.5);
  expect(s.find(k => k.kind === 'stop')).toBeUndefined();
  expect(EXIT_DIMS.deviation[1]({ deviations: [{ type: 'size' }] })).toBe('with a deviation');
});

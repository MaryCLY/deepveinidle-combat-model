import { readFileSync } from 'node:fs';

const files = process.argv.slice(2);
if (!files.length) throw Error('Expected one or more local comparison JSON files');

const percent = x => (100 * x).toFixed(4) + '%';
const relative = (a, b) => b ? percent((a - b) / b) : '—';
function describe(row) {
  const preset = row.style ?? row.spec?.style ?? (row.build ? 'weapon ' + row.build.weapon : 'level ' + row.level);
  return preset + ' / ' + (row.monsterId ?? row.task.monsterId);
}

function errors(label, rows, select = row => row.comparison) {
  if (!rows.length) return;
  console.log(label, rows.length);
  const fields = Object.keys(select(rows[0])).filter(key => !key.startsWith('bySkill.'));
  console.table(fields.map(field => {
    let total = 0, error = 0, maximum = -1, ratio = -1, worst = '', largest = '';
    for (const row of rows) {
      const { mean, difference } = select(row)[field];
      if (!Number.isFinite(mean) || !Number.isFinite(difference)) throw Error('Invalid metric ' + field);
      total += mean;
      const absolute = Math.abs(difference);
      error += absolute;
      if (absolute > maximum) {
        maximum = absolute;
        largest = describe(row);
      }
      if (mean > 0 && absolute / mean > ratio) {
        ratio = absolute / mean;
        worst = describe(row);
      }
    }
    if (field === 'deaths') return { field, maxAbs: (maximum * 100).toFixed(4) + ' pp', largest };
    return {
      field, weighted: total ? percent(error / total) : '—',
      maxRelative: ratio >= 0 ? percent(ratio) : '—', worst,
      maxAbs: maximum.toFixed(5), largest,
    };
  }));
}

function mastery(results) {
  console.table(results.flatMap(({ style, comparisons }) =>
    comparisons.map(({ objective, predicted, sampled, same, review, trials }) => {
      const delta = review.predicted - review.sampled;
      const ss = trials.reduce((sum, t) => sum + (t.predicted - t.sampled - delta) ** 2, 0);
      const n = trials.length;
      return {
        style, objective, candidates: predicted.screened + ' / ' + sampled.screened, same,
        gain: relative(review.predicted, review.baseline), vsNativePlan: relative(review.predicted, review.sampled),
        delta: delta.toFixed(4), pairedSE: n > 1 ? Math.sqrt(ss / (n - 1) / n).toFixed(4) : '—',
      };
    })));
}

for (const file of files) {
  const report = JSON.parse(readFileSync(file, 'utf8'));
  console.log(file, report.source.sourceVersion);
  if (report.rows) {
    const { rows, variants, levels } = report;
    errors('All cases', rows);
    if (levels) {
      errors('No deaths observed', rows.filter(row => !row.comparison.deaths.mean));
      errors('Deaths observed', rows.filter(row => row.comparison.deaths.mean));
      errors('Variants', variants);
      console.table(levels.comparison);
    }
  } else if (report.results[0]?.continuous) {
    errors('Continuous combat', report.results, row => row.continuous.comparison);
    errors('One hour', report.results);
  } else mastery(report.results);
}

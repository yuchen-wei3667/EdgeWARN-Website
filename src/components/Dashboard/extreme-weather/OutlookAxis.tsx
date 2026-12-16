import { useId, type CSSProperties } from 'react';
import type { AxisBlock, AxisRow, WeekModel } from './severe';
import styles from './severe.module.css';

/** One day (or a run of quiet days): a bar rising to its level, its day label underneath. */
function Column({ row }: { row: AxisRow }) {
  if (row.kind === 'quiet') {
    return <li className={styles.column} data-span={row.span}>
      <span className={styles.day}>{row.day}</span>
      {row.notes.map(note => <span key={note} className={styles.note}>{note}</span>)}
    </li>;
  }
  const ratio = row.kind === 'level' ? row.ratio : 0;
  return <li className={styles.column}>
    <span className={styles.bar} data-category={row.category} aria-hidden="true" style={{ '--sv-ratio': ratio } as CSSProperties} />
    <span className={styles.day}>{row.day}</span>
    {row.notes.map(note => <span key={note} className={styles.note}>{note}</span>)}
  </li>;
}

/** One hazard on its official scale: SPC's five named levels or WPC's four, stacked bottom to top. */
function OutlookAxis({ block }: { block: AxisBlock }) {
  if (block.empty) {
    return <div className={styles.line}>
      <h3 className={styles.lineLabel}>{block.title}</h3>
      <p className={styles.lineText}>{block.empty}</p>
    </div>;
  }
  // The chart is for days with risk. When no day reaches Marginal, each day (or quiet run) is one line.
  if (!block.rows.some(row => row.kind === 'level')) {
    return <div className={styles.block}>
      <h3 className={styles.subheading}>{block.title}</h3>
      <ul className={styles.daylines}>{block.rows.map(row => <li key={row.key}>
        <span className={styles.daylineDay}>{row.day}</span>
        <span className={styles.daylineText}>{row.kind === 'quiet' ? row.text : row.verdict}{row.notes.length ? `. ${row.notes.join('. ')}` : ''}</span>
      </li>)}</ul>
    </div>;
  }
  return <div className={styles.block}>
    <h3 className={styles.subheading}>{block.title}</h3>
    <div className={styles.chart}>
      <div className={styles.scale} aria-hidden="true">
        {block.ticks.map(tick => <span key={tick.name} className={styles.tick}><span className={styles.tickLong}>{tick.name}</span><span className={styles.tickShort}>{tick.short}</span></span>)}
      </div>
      <ol className={styles.columns}>{block.rows.map(row => <Column key={row.key} row={row} />)}</ol>
    </div>
  </div>;
}

export function WeekAhead({ week }: { week: WeekModel }) {
  const titleId = useId();
  return <section className={styles.section} aria-labelledby={titleId}>
    <h2 id={titleId} className={styles.heading}>The week ahead</h2>
    <div className={styles.charts}>
      <OutlookAxis block={week.storms} />
      <OutlookAxis block={week.flood} />
    </div>
    <p className={styles.line}>
      <strong className={styles.lineLabel}>{week.beyond.days}</strong>
      <span className={styles.lineText}>{[week.beyond.text, ...week.beyond.notes].join(' ')}</span>
    </p>
  </section>;
}

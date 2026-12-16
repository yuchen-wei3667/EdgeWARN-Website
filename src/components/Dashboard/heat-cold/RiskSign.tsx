'use client';

import { useId, useState } from 'react';
import { dayAndHour, type SignModel } from './heatCold';
import styles from './heatCold.module.css';
import { alertMapHref } from '../utils/timeLabels';


/** The page's one bold element: a full-width sign that grows with severity. */
export function RiskSign({ sign, zone }: { sign: SignModel; zone: string }) {
  const titleId = useId();
  const [enter] = useState(true);
  const { official } = sign;
  const until = official?.until && !Number.isNaN(Date.parse(official.until)) ? dayAndHour(official.until, zone) : null;
  return <section
    className={`${styles.sign} ${styles.tone} ${enter ? styles.enter : ''}`}
    data-season={sign.season}
    data-level={sign.level}
    aria-labelledby={titleId}
  >
    <div className={styles.signTop}>
      <h2 id={titleId} className={styles.signLevel}>{official ? official.primary.event : `${sign.level} ${sign.season} risk`}</h2>
      <p className={styles.signSource}>{official ? 'National Weather Service' : 'EdgeWARN forecast'}</p>
    </div>
    {official && <p className={styles.signWindow}>{until ? `Until ${until}.` : 'End time unavailable.'}</p>}
    {official && official.primary.id && <a className={styles.signLink} href={alertMapHref(official.primary.id)}>Read alert</a>}
    {official?.others.map(alert => <p key={alert.id || alert.event} className={styles.signWindow}>
      Also in effect: {alert.id ? <a className={styles.signInline} href={alertMapHref(alert.id)}>{alert.event}</a> : alert.event}.
    </p>)}
    <p className={official ? styles.signAdvisory : styles.signCommand}>{official && 'EdgeWARN forecast: '}{sign.command}</p>
    {sign.windowLine && <p className={styles.signWindow}>{sign.windowLine}</p>}
    {sign.extras.length > 0 && <ul className={styles.signExtras}>{sign.extras.map(line => <li key={line}>{line}</li>)}</ul>}
    {sign.also && <p className={styles.signAdvisory}>{sign.also}</p>}
  </section>;
}

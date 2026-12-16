import Link from 'next/link';
import styles from './dashboard.module.css';

export function DashboardFooter() {
  return <footer className={styles.footer}><p>EdgeWARN interpretations support awareness and are not official warnings. Follow NWS and local-authority instructions.<br />Background map: OpenFreeMap / © OpenStreetMap contributors; surface analysis: NOAA WPC.</p><nav><Link href="/documentation">Data sources & documentation</Link><Link href="/">About EdgeWARN</Link></nav></footer>;
}

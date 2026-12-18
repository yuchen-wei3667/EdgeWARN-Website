'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { X } from 'lucide-react';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { MAP_COMPACT_QUERY, MAP_PHONE_QUERY } from '@/components/Map/breakpoints';
import { PHONE_QUERY } from '@/components/Dashboard/breakpoints';
import { setModalOpen } from '@/components/Map/keyboard/modalState';
import { MAP_TOUR_DONE_EVENT, mapTourWillRun } from '@/components/Map/ui/tour/tourSeen';
import { lookedAfterDismiss, unseenReleases, type ChangeKind, type ReleaseNote, type ReleaseRoute } from '@/utils/releases/releaseNotes';
import { readVersionsLooked, writeVersionsLooked } from './versionsLooked';
import styles from './whatsNew.module.css';

interface WhatsNewProps {
  route: ReleaseRoute;
  /** The route's releases, newest first (`routeReleaseNotes` on the server). */
  releases: ReleaseNote[];
}

const TITLE: Record<ReleaseRoute, string> = {
  map: "What's new on the map",
  models: "What's new in models",
  dashboard: "What's new on your dashboard",
};
/** The phone layout follows each page's own phone split. */
const PHONE: Record<ReleaseRoute, string> = { map: MAP_COMPACT_QUERY, models: MAP_PHONE_QUERY, dashboard: PHONE_QUERY };
/** Let the page paint (and the map's launch settle) before the modal comes up. */
const OPEN_DELAY_MS: Record<ReleaseRoute, number> = { map: 1200, models: 600, dashboard: 600 };
const KIND_LABEL: Record<ChangeKind, string> = { new: 'New', improved: 'Improved', fixed: 'Fixed' };
/** Matches --wn-exit, so the dialog closes once its fade has run. */
const EXIT_MS = 160;
/** Wheel travel that steps one version, and the pause before the next step, so a flick moves a version or two. */
const WHEEL_STEP_PX = 40;
const WHEEL_LOCK_MS = 360;
const WHEEL_IDLE_MS = 200;
const LINE_PX = 16;
/** A phone swipe on the version strip shorter than this is a tap. */
const SWIPE_PX = 24;

const dateLabel = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const formatDate = (date: string) => dateLabel.format(new Date(`${date}T00:00:00Z`));

/** One group per kind, in the order the notes list them; `start` is the group's first line among all of them. */
const groupByKind = (changes: ReleaseNote['changes']) => {
  const groups: Array<{ kind: ChangeKind; start: number; texts: string[] }> = [];
  changes.forEach(({ kind, text }, index) => {
    const last = groups.at(-1);
    if (last?.kind === kind) last.texts.push(text);
    else groups.push({ kind, start: index, texts: [text] });
  });
  return groups;
};

/** Whether `el` can still scroll by `delta` on the axis it scrolls. */
const canScroll = (el: HTMLElement, delta: number, horizontal: boolean): boolean => {
  if (horizontal) return false;
  return delta > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 0;
};

/**
 * "What's new": on the first load after a release, the versions this page has not shown yet, newest first. The
 * notes show one version at a time; the version list slides under a fixed playhead as you scroll, swipe, use the
 * arrow keys or pick one. Dismissing it records every version it showed in the page's `versionsLooked`.
 */
export default function WhatsNew({ route, releases }: WhatsNewProps) {
  const phone = useMediaQuery(PHONE[route]);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const windowRef = useRef<HTMLDivElement>(null);
  const notesRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [shown, setShown] = useState<ReleaseNote[]>([]);
  const lookedAtOpen = useRef<string[] | null>(null);
  const [selected, setSelected] = useState(0);
  const [dir, setDir] = useState<'none' | 'older' | 'newer'>('none');

  /* ─── decide once per load, then wait for the page (and on the map, the first-visit tour) ─── */
  useEffect(() => {
    const looked = readVersionsLooked(route);
    if (looked === undefined) return;
    const unseen = unseenReleases(releases, looked);
    if (!unseen.length) return;
    let timer = 0;
    const open = () => {
      timer = window.setTimeout(() => {
        lookedAtOpen.current = looked;
        setShown(unseen);
      }, OPEN_DELAY_MS[route]);
    };
    if (route === 'map' && mapTourWillRun()) {
      window.addEventListener(MAP_TOUR_DONE_EVENT, open, { once: true });
    } else {
      open();
    }
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(MAP_TOUR_DONE_EVENT, open);
    };
  }, [route, releases]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!shown.length || !dialog || dialog.open) return;
    dialog.showModal();
    setModalOpen(true);
    // Start on the window itself, so no control opens with a focus ring; arrow keys there move through versions.
    windowRef.current?.focus({ preventScroll: true });
    // One frame closed, then open, so the entrance transition runs.
    const raf = requestAnimationFrame(() => { dialog.dataset.open = 'true'; });
    return () => cancelAnimationFrame(raf);
  }, [shown]);

  useEffect(() => () => setModalOpen(false), []);

  const dismiss = useCallback(() => {
    const dialog = dialogRef.current;
    if (!dialog?.open || dialog.dataset.open === 'false') return;
    writeVersionsLooked(route, lookedAfterDismiss(releases, lookedAtOpen.current));
    dialog.dataset.open = 'false';
    window.setTimeout(() => {
      dialog.close();
      setModalOpen(false);
      setShown([]);
    }, EXIT_MS);
  }, [route, releases]);

  /* ─── moving between versions ─── */
  const count = shown.length;
  const selectedRef = useRef(selected);
  useEffect(() => { selectedRef.current = selected; }, [selected]);
  const select = useCallback((next: number, focus = false) => {
    const current = selectedRef.current;
    const target = Math.max(0, Math.min(count - 1, next));
    if (focus) tabRefs.current[target]?.focus({ preventScroll: true });
    if (target === current) return;
    selectedRef.current = target;
    setDir(target > current ? 'older' : 'newer');
    setSelected(target);
    notesRef.current?.scrollTo({ top: 0 });
  }, [count]);

  // The wheel steps through versions unless the notes themselves still have room to scroll that way.
  useEffect(() => {
    const win = windowRef.current;
    if (!win || count < 2) return;
    let travel = 0;
    let lockedUntil = 0;
    let lastAt = 0;
    const onWheel = (event: WheelEvent) => {
      const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
      const delta = (horizontal ? event.deltaX : event.deltaY) * (event.deltaMode === 1 ? LINE_PX : 1);
      const notes = notesRef.current;
      if (notes && notes.contains(event.target as Node) && canScroll(notes, delta, horizontal)) return;
      event.preventDefault();
      const now = performance.now();
      if (now - lastAt > WHEEL_IDLE_MS) travel = 0;
      lastAt = now;
      if (now < lockedUntil) return;
      travel += delta;
      if (Math.abs(travel) < WHEEL_STEP_PX) return;
      select(selectedRef.current + Math.sign(travel));
      travel = 0;
      lockedUntil = now + WHEEL_LOCK_MS;
    };
    win.addEventListener('wheel', onWheel, { passive: false });
    return () => win.removeEventListener('wheel', onWheel);
  }, [count, select]);

  const onTabsKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const back = phone ? 'ArrowLeft' : 'ArrowUp';
    const forward = phone ? 'ArrowRight' : 'ArrowDown';
    const moves: Record<string, number> = { [back]: selected - 1, [forward]: selected + 1, Home: 0, End: count - 1 };
    if (!(event.key in moves)) return;
    event.preventDefault();
    select(moves[event.key], true);
  };

  const swipe = useRef<{ x: number; id: number } | null>(null);
  const onStripDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (phone) swipe.current = { x: event.clientX, id: event.pointerId };
  };
  const onStripUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = swipe.current;
    swipe.current = null;
    if (!start || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x;
    if (Math.abs(dx) < SWIPE_PX) return;
    const chip = tabRefs.current[0]?.offsetWidth || 1;
    select(selectedRef.current - Math.sign(dx) * Math.max(1, Math.round(Math.abs(dx) / chip)));
  };

  // Esc runs the same exit; handled here so the map's floating windows never see it.
  const onDialogKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    dismiss();
  };

  if (!shown.length) return null;
  const release = shown[selected];
  const many = count > 1;
  const groups = groupByKind(release.changes);

  return (
    <dialog
      ref={dialogRef}
      className={styles.root}
      data-family={route === 'dashboard' ? 'briefing' : 'instrument'}
      data-phone={phone}
      data-open="false"
      aria-labelledby="whats-new-title"
      onCancel={(event) => { event.preventDefault(); dismiss(); }}
      onKeyDown={onDialogKeyDown}
    >
      <div className={styles.scrim} onClick={dismiss} aria-hidden="true" />
      <div
        ref={windowRef}
        className={styles.window}
        data-many={many}
        tabIndex={-1}
        onKeyDown={(event) => { if (many && event.target === event.currentTarget) onTabsKeyDown(event); }}
      >
        <header className={styles.header}>
          <div>
            <h2 id="whats-new-title" className={styles.title}>{TITLE[route]}</h2>
            {many && <p className={styles.subtitle}>{count} updates since your last visit</p>}
          </div>
          <button type="button" className={styles.close} onClick={dismiss} aria-label="Close">
            <X aria-hidden="true" />
          </button>
        </header>

        <div className={styles.body}>
          {many && (
            <div
              className={styles.rail}
              style={{ '--wn-sel': selected } as CSSProperties}
              onPointerDown={onStripDown}
              onPointerUp={onStripUp}
              onPointerCancel={() => { swipe.current = null; }}
            >
              <span className={styles.band} aria-hidden="true" />
              <span className={styles.spine} aria-hidden="true" />
              <span className={styles.playhead} aria-hidden="true" />
              <div
                className={styles.list}
                role="tablist"
                aria-label="Versions"
                aria-orientation={phone ? 'horizontal' : 'vertical'}
                onKeyDown={onTabsKeyDown}
              >
                {shown.map((item, index) => (
                  <button
                    key={item.version}
                    ref={(el) => { tabRefs.current[index] = el; }}
                    type="button"
                    role="tab"
                    id={`whats-new-tab-${item.version}`}
                    aria-selected={index === selected}
                    aria-controls="whats-new-notes"
                    tabIndex={index === selected ? 0 : -1}
                    className={styles.tab}
                    data-distance={Math.min(3, Math.abs(index - selected))}
                    onClick={() => select(index)}
                  >
                    <span className={styles.tabVersion}>{item.version}</span>
                    <span className={styles.tabDate}>{formatDate(item.date)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div
            ref={notesRef}
            id="whats-new-notes"
            className={styles.notes}
            role={many ? 'tabpanel' : undefined}
            aria-labelledby={many ? `whats-new-tab-${release.version}` : undefined}
            tabIndex={0}
          >
            <article key={release.version} className={styles.release} data-dir={dir}>
              <h3 className={styles.headline}>{release.headline}</h3>
              <p className={styles.meta}>
                <span>Version {release.version}, {formatDate(release.date)}</span>
                {many && release.version === releases[0]?.version && <span className={styles.latest}>Latest</span>}
              </p>
              {groups.map((group) => (
                <section key={group.kind} className={styles.group} data-kind={group.kind}>
                  {/* Under "What's new", a list of only new things needs no label. */}
                  {(groups.length > 1 || group.kind !== 'new') && (
                    <h4 className={styles.kind} style={{ '--wn-i': group.start + 1 } as CSSProperties}>{KIND_LABEL[group.kind]}</h4>
                  )}
                  <ul className={styles.changes}>
                    {group.texts.map((text, index) => (
                      <li key={index} className={styles.change} style={{ '--wn-i': group.start + index + 1 } as CSSProperties}>{text}</li>
                    ))}
                  </ul>
                </section>
              ))}
            </article>
          </div>
        </div>

        <footer className={styles.footer}>
          {many && (
            <span className={styles.position}>
              {`${selected + 1} of ${count}${phone || selected === count - 1 ? '' : ', scroll for earlier versions'}`}
            </span>
          )}
          <button type="button" className={styles.done} onClick={dismiss}>Got it</button>
        </footer>
      </div>
    </dialog>
  );
}

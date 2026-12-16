import { getEventColors, hazardLine, warningCopy } from '@edgewarn/web-utils/alerts';
import type { NWSAlertFeature, NWSAlertProperties } from '@/types';
import { ALERT_CARD_COLORS } from './cardLayout';

/**
 * What the `/automation/alerts` card says about one NWS alert. Pure: no canvas, no network. The wording
 * comes from the code the Severe page uses (`warningCopy`, `hazardLine`, `getEventColors`), so the card
 * and the sign never disagree.
 */
export interface AlertCardModel {
  title: string;
  /** The inverted band over the title ("Take cover now"), for an emergency or a confirmed tornado. */
  band: string | null;
  /** The line under the title, emergencies only. */
  lead: string | null;
  /** "Until 4:45 PM", "Until Wed 1 PM", "Tue 7 PM to Wed 1 PM". The card adds the full stop. */
  when: string;
  action: string;
  hazard: string | null;
  areas: string;
  /** "NWS Upton NY at 4:12 PM". */
  issued: string;
  /** The alert's official colour, the ink that reads on it, and the hairline round the card. */
  field: string;
  ink: string;
  edge: string;
}

/** What `warningCopy` says for an event it has no words of its own for. */
const GENERIC_COMMAND = 'Move indoors and keep alerts on.';
const INSTRUCTION_SENTENCES = 2;

interface WallClock {
  /** Short weekday, "Tue". */
  day: string;
  /** The local calendar date, `YYYY-MM-DD`, for comparing days. */
  dayKey: string;
  /** "4:45 PM", or "7 PM" on the hour. */
  time: string;
}

const ISO_OFFSET = /(Z|([+-])(\d{2}):?(\d{2}))$/;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Minutes east of UTC that an ISO time was written in ("-04:00" is -240), or null without an offset. */
export function offsetOf(iso: string | null | undefined): number | null {
  const match = iso?.trim().match(ISO_OFFSET);
  if (!match) return null;
  if (match[1] === 'Z') return 0;
  const minutes = Number(match[3]) * 60 + Number(match[4]);
  return match[2] === '-' ? -minutes : minutes;
}

/** The wall clock at `ms` in a fixed offset from UTC. */
export function clockAt(ms: number, offsetMinutes: number): WallClock {
  const local = new Date(ms + offsetMinutes * 60_000);
  const hours = local.getUTCHours();
  const minutes = local.getUTCMinutes();
  const hour12 = hours % 12 || 12;
  const time = `${hour12}${minutes ? `:${String(minutes).padStart(2, '0')}` : ''} ${hours < 12 ? 'AM' : 'PM'}`;
  return { day: WEEKDAYS[local.getUTCDay()], dayKey: local.toISOString().slice(0, 10), time };
}

/** The wall clock in the offset the NWS wrote the time in, so the card reads in the office's local time. */
export function wallClock(iso: string | null | undefined): WallClock | null {
  const offset = offsetOf(iso);
  const ms = iso ? Date.parse(iso) : NaN;
  return offset === null || Number.isNaN(ms) ? null : clockAt(ms, offset);
}

const dayTime = (clock: WallClock, sameDayAs: string) => (clock.dayKey === sameDayAs ? clock.time : `${clock.day} ${clock.time}`);

/**
 * When the alert is in force: "Until 4:45 PM", with a weekday when it ends on another day than it was
 * issued; "Tue 7 PM to Wed 1 PM" when it starts later than `now`.
 */
export function whenLine(props: NWSAlertProperties, now: number): string {
  const end = wallClock(props.ends || props.expires);
  const startIso = props.onset || props.effective;
  const start = wallClock(startIso);
  if (start && Date.parse(startIso) > now) {
    const today = clockAt(now, offsetOf(startIso) ?? 0).dayKey;
    const from = dayTime(start, today);
    return end ? `${from} to ${dayTime(end, start.dayKey)}` : `From ${from}`;
  }
  if (!end) return 'Until further notice';
  const issued = wallClock(props.sent) ?? clockAt(now, offsetOf(props.ends || props.expires) ?? 0);
  return `Until ${dayTime(end, issued.dayKey)}`;
}

/** Black or white, whichever has the higher WCAG contrast on `field` (a `#rrggbb` colour). */
export function inkFor(field: string): string {
  const channels = [1, 3, 5].map(index => parseInt(field.slice(index, index + 2), 16) / 255)
    .map(value => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  const luminance = 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  const onBlack = (luminance + 0.05) / 0.05;
  const onWhite = 1.05 / (luminance + 0.05);
  return onBlack >= onWhite ? ALERT_CARD_COLORS.black : ALERT_CARD_COLORS.white;
}

/** "PRECAUTIONARY ACTIONS..." sent in capitals reads as shouting on the card: lower it, then capitalise each sentence. */
function sentenceCase(text: string): string {
  if (/[a-z]/.test(text)) return text;
  return text.toLowerCase().replace(/(^|[.!?]\s+)([a-z])/g, (_, lead: string, letter: string) => `${lead}${letter.toUpperCase()}`);
}

/** The first sentences of the NWS instruction, for events `warningCopy` has only its generic line for. */
function instructionAction(instruction: string | null | undefined): string | null {
  const text = (instruction ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const sentences = text.match(/[^.!?]+[.!?]+(?=\s|$)|[^.!?]+$/g) ?? [text];
  return sentenceCase(sentences.slice(0, INSTRUCTION_SENTENCES).map(sentence => sentence.trim()).join(' '));
}

function issuedLine(props: NWSAlertProperties, now: number): string {
  const sender = props.senderName?.trim() || 'NWS';
  const sent = wallClock(props.sent);
  if (!sent) return sender;
  const today = clockAt(now, offsetOf(props.sent) ?? 0).dayKey;
  return sent.dayKey === today ? `${sender} at ${sent.time}` : `${sender} on ${sent.day} at ${sent.time}`;
}

export function buildAlertCard(feature: NWSAlertFeature, now: number): AlertCardModel {
  const props = feature.properties;
  const copy = warningCopy(feature);
  const action = copy.command === GENERIC_COMMAND ? instructionAction(props.instruction) ?? copy.command : copy.command;
  const field = getEventColors(props.event, props.severity).border.toLowerCase();
  const flashFlood = props.event.trim().toLowerCase() === 'flash flood warning';
  return {
    title: copy.title,
    band: copy.band,
    lead: copy.lead,
    when: whenLine(props, now),
    action,
    hazard: hazardLine(feature),
    areas: props.areaDesc?.trim() ?? '',
    issued: issuedLine(props, now),
    field,
    ink: inkFor(field),
    edge: flashFlood ? ALERT_CARD_COLORS.flashFloodEdge : field,
  };
}

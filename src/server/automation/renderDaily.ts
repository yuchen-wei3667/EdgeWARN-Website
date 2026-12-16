import { createCanvas } from '@napi-rs/canvas';
import { drawDailyStory } from '@/components/Automation/daily/drawCard';
import { drawDailyCard } from '@/components/Automation/daily/drawCover';
import { drawHourlySlide } from '@/components/Automation/daily/drawHourly';
import { drawWeekSlide } from '@/components/Automation/daily/drawWeek';
import { CARD_LAYOUT } from '@/components/Automation/daily/cardLayout';
import type { DailyCardModel } from '@/components/Automation/daily/model';
import type { CardEnv } from '@/components/Automation/daily/painter';
import { DAILY_JPEG_QUALITY, type DailySlide } from '@/config/automation';
import { env, loadLogo } from './canvasEnv';

/** The 1080×1350 feed post or the 1080×1920 story. */
export type DailyFormat = 'feed' | 'story';

const FEED_SLIDES: Record<DailySlide, (ctx: CanvasRenderingContext2D, model: DailyCardModel, env: CardEnv) => unknown> = {
  cover: drawDailyCard,
  hourly: drawHourlySlide,
  week: drawWeekSlide,
};

/** The card as a JPEG: the story, or one of the feed post's carousel slides. */
export async function renderDailyJpeg(model: DailyCardModel, format: DailyFormat = 'feed', slide: DailySlide = 'cover'): Promise<Buffer> {
  const cardEnv = { ...env, logo: await loadLogo() };
  const story = format === 'story';
  const canvas = createCanvas(CARD_LAYOUT.width, story ? CARD_LAYOUT.story.height : CARD_LAYOUT.height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  if (story) drawDailyStory(ctx, model, cardEnv);
  else FEED_SLIDES[slide](ctx, model, cardEnv);
  return canvas.encode('jpeg', DAILY_JPEG_QUALITY);
}

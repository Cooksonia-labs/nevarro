import { type PrismaClient, UserIssueEventType } from '@prisma/client';

export type HeatmapRange = '7d' | '30d' | '90d' | '12mo';

// OPENED and READ both mark an issue as read (see issues-service EVENT_TO_STATE);
// the web reader only emits OPENED. OPENED rows carry no readingSeconds, so they
// only contribute to uniqueDaysWithReading here.
const READ_EVENT_TYPES = [UserIssueEventType.READ, UserIssueEventType.OPENED];

const RANGE_DAYS: Record<HeatmapRange, number> = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
  '12mo': 365,
};

export interface ReadingHeatmapDependencies {
  prisma: PrismaClient;
  now?: () => Date;
}

export interface ReadingHeatmapResponse {
  range: HeatmapRange;
  // cells[dayOfWeek 0=Sun..6=Sat][hour 0..23] = total reading seconds in cell
  cells: number[][];
  totalReadingSeconds: number;
  hottest: { dayOfWeek: number; hour: number; seconds: number } | null;
  uniqueDaysWithReading: number;
}

/**
 * 7×24 reading-time heatmap. Day of week + hour are derived from the
 * `occurredAt` timestamp in UTC — clients render it as-is; we don't
 * try to project into the user's timezone here because the UI does
 * not yet expose the user's zone for stats. A follow-up can add a
 * `tz` query param once it does.
 */
export async function getReadingHeatmap(
  deps: ReadingHeatmapDependencies,
  userId: string,
  range: HeatmapRange,
): Promise<ReadingHeatmapResponse> {
  const now = (deps.now ?? (() => new Date()))();
  const days = RANGE_DAYS[range];
  const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

  const events = await deps.prisma.userIssueEvent.findMany({
    where: {
      userId,
      eventType: { in: READ_EVENT_TYPES },
      occurredAt: { gte: since },
    },
    select: { occurredAt: true, readingSeconds: true },
  });

  const cells: number[][] = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
  const dayKeys = new Set<string>();
  let total = 0;
  for (const ev of events) {
    const day = ev.occurredAt.getUTCDay();
    const hour = ev.occurredAt.getUTCHours();
    const seconds = ev.readingSeconds ?? 0;
    cells[day]![hour]! += seconds;
    total += seconds;
    dayKeys.add(
      `${ev.occurredAt.getUTCFullYear()}-${ev.occurredAt.getUTCMonth()}-${ev.occurredAt.getUTCDate()}`,
    );
  }

  let hottest: ReadingHeatmapResponse['hottest'] = null;
  for (let d = 0; d < 7; d += 1) {
    for (let h = 0; h < 24; h += 1) {
      const v = cells[d]![h]!;
      if (v > 0 && (hottest === null || v > hottest.seconds)) {
        hottest = { dayOfWeek: d, hour: h, seconds: v };
      }
    }
  }

  return {
    range,
    cells,
    totalReadingSeconds: total,
    hottest,
    uniqueDaysWithReading: dayKeys.size,
  };
}

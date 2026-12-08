import { z } from 'zod';

export const TopSenderQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

export interface SpendOverview {
  totalMonthlyCostCents: number;
  paidCount: number;
  freeCount: number;
  paidMonthlyCostCents: number;
  breakdown: Array<{
    senderId: string;
    senderName: string;
    monthlyCostCents: number;
  }>;
}

export interface ReadingHabits {
  issuesReadThisMonth: number;
  averageReadTimeSeconds: number | null;
  longestStreakDays: number;
  currentStreakDays: number;
}

export interface TopSender {
  senderId: string;
  senderName: string;
  fromEmail: string;
  totalReadingSeconds: number;
  issuesRead: number;
  sparkline: number[];
}

export interface StatsResponse {
  spend: SpendOverview;
  reading: ReadingHabits;
  topSenders: TopSender[];
  hasAnyData: boolean;
}

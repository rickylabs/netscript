/** The dates on the note page and the task times below them use one calendar. */
import { assertEquals } from '@std/assert';
import { renderAssistant } from './rendered-assistant.ts';

interface Run {
  nextRunAt: string | null;
  paused: boolean;
  schedule: { timezone: string };
}

interface Calendar {
  taskWeek(tasks: Run[], now: Date): {
    timeZone: string;
    days: { day: string; scheduled: boolean }[];
  };
  nextRunText(task: Run, locale: string, timeZone: string): string;
}

Deno.test('the task week follows local midnight and the end of daylight saving', async () => {
  await using assistant = await renderAssistant();
  const { taskWeek, nextRunText } = await assistant.load<Calendar>('apps/web/lib/chat-texts.ts');
  const now = new Date('2026-10-24T22:10:00Z');
  const zurich = {
    schedule: { timezone: 'Europe/Zurich' },
    nextRunAt: '2026-10-25T23:30:00Z',
    paused: false,
  };
  const london = {
    schedule: { timezone: 'Europe/London' },
    nextRunAt: '2026-10-26T20:00:00Z',
    paused: true,
  };
  const local = taskWeek([zurich, london], now);
  assertEquals(local.timeZone, 'Europe/Zurich');
  assertEquals(local.days.map(({ day }) => day), [
    '2026-10-25',
    '2026-10-26',
    '2026-10-27',
    '2026-10-28',
    '2026-10-29',
    '2026-10-30',
    '2026-10-31',
  ]);
  assertEquals(local.days.filter((day) => day.scheduled).map((day) => day.day), ['2026-10-26']);
  assertEquals(nextRunText(zurich, 'en-US', local.timeZone).includes('Oct 26'), true);

  const mixed = taskWeek([zurich, { ...london, paused: false }], now);
  assertEquals(mixed.timeZone, 'UTC');
  assertEquals(mixed.days.filter((day) => day.scheduled).map((day) => day.day), [
    '2026-10-25',
    '2026-10-26',
  ]);
  assertEquals(nextRunText(zurich, 'en-US', mixed.timeZone).includes('Oct 25'), true);
  assertEquals(
    taskWeek([{ ...zurich, nextRunAt: null }], now).days.some((d) => d.scheduled),
    false,
  );
});

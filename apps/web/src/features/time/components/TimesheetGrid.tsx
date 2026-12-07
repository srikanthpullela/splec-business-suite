import type { TimesheetDto } from '@splec/shared';
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn, formatDate } from '@/lib/utils';
import { hoursLabel } from '../utils';

const cell = (minutes: number) =>
  minutes ? hoursLabel(minutes) : <span className="text-muted-foreground/50">—</span>;

/** Days × projects grid with daily and weekly totals and the billable split. */
export function TimesheetGrid({ sheet, today }: { sheet: TimesheetDto; today?: string }) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="min-w-44">Project</TableHead>
            {sheet.days.map((d) => (
              <TableHead key={d.date} className={cn('text-right', d.date === today && 'text-primary')}>
                <span className="block">{formatDate(d.date, 'EEE')}</span>
                <span className="block text-[11px] font-normal text-muted-foreground">
                  {formatDate(d.date, 'd MMM')}
                </span>
              </TableHead>
            ))}
            <TableHead className="text-right">Total</TableHead>
            <TableHead className="text-right">Billable</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sheet.rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={10} className="py-8 text-center text-sm text-muted-foreground">
                No time logged in this week.
              </TableCell>
            </TableRow>
          ) : (
            sheet.rows.map((r) => (
              <TableRow key={r.project?.id ?? 'none'}>
                <TableCell className="max-w-64 truncate font-medium">
                  {r.project ? (
                    <>
                      <span className="text-muted-foreground">{r.project.code}</span> · {r.project.name}
                    </>
                  ) : (
                    <span className="italic text-muted-foreground">No project</span>
                  )}
                </TableCell>
                {r.minutes.map((m, i) => (
                  <TableCell
                    key={i}
                    className={cn('text-right tabular-nums', sheet.days[i]?.date === today && 'bg-primary/5')}
                  >
                    {cell(m)}
                  </TableCell>
                ))}
                <TableCell className="text-right font-semibold tabular-nums">
                  {hoursLabel(r.totalMinutes)}
                </TableCell>
                <TableCell className="text-right tabular-nums text-muted-foreground">
                  {hoursLabel(r.billableMinutes)}
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
        {sheet.rows.length > 0 && (
          <TableFooter>
            <TableRow>
              <TableCell className="font-semibold">Total</TableCell>
              {sheet.days.map((d) => (
                <TableCell
                  key={d.date}
                  className={cn('text-right font-semibold tabular-nums', d.date === today && 'bg-primary/5')}
                >
                  {cell(d.minutes)}
                </TableCell>
              ))}
              <TableCell className="text-right font-semibold tabular-nums">
                {hoursLabel(sheet.totalMinutes)}
              </TableCell>
              <TableCell className="text-right font-semibold tabular-nums">
                {hoursLabel(sheet.billableMinutes)}
              </TableCell>
            </TableRow>
            <TableRow>
              <TableCell className="text-muted-foreground">Billable</TableCell>
              {sheet.days.map((d) => (
                <TableCell key={d.date} className="text-right tabular-nums text-muted-foreground">
                  {cell(d.billableMinutes)}
                </TableCell>
              ))}
              <TableCell className="text-right tabular-nums text-muted-foreground">
                {hoursLabel(sheet.billableMinutes)}
              </TableCell>
              <TableCell />
            </TableRow>
          </TableFooter>
        )}
      </Table>
    </div>
  );
}

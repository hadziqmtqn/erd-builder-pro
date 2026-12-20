"use client"

import * as React from "react"
import { Clock2Icon, Trash2 } from "lucide-react"

import { Button, buttonVariants } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { cn } from "@/lib/utils"
import { Card, CardContent, CardFooter } from "@/components/ui/card"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"

// The month and year pickers are react-day-picker's native selects, as in the shadcn Date of Birth example: the browser
// draws their lists above every layer, so they can never open behind the popover that holds the calendar (BUG-131).
const thisYear = new Date().getFullYear()
const startMonth = new Date(thisYear - 50, 0)
const endMonth = new Date(thisYear + 49, 11)

const dropdownCaptionClassNames = {
  months: "relative flex flex-col gap-4",
  month_caption: "flex h-8 w-full items-center justify-center px-8",
  caption_label: "flex items-center gap-1 rounded-md px-2 text-sm font-semibold [&>svg]:size-3.5 [&>svg]:text-muted-foreground",
  dropdowns: "flex h-8 items-center justify-center gap-1 text-sm",
  dropdown_root: "relative rounded-md hover:bg-accent has-focus-visible:ring-2 has-focus-visible:ring-ring/50",
  dropdown: "absolute inset-0 cursor-pointer bg-popover opacity-0",
  // Same height as the caption row, and the buttons sit in the nav's flow instead of the calendar's absolute corners,
  // so the arrows line up with the month and year.
  nav: "absolute inset-x-0 top-0 flex h-8 items-center justify-between",
  button_previous: cn(buttonVariants({ variant: "ghost" }), "size-8 p-0 aria-disabled:opacity-50"),
  button_next: cn(buttonVariants({ variant: "ghost" }), "size-8 p-0 aria-disabled:opacity-50"),
}

interface CalendarPickerProps {
  date?: string;
  allDay?: boolean;
  timeFrom?: string | null;
  timeTo?: string | null;
  onSelect: (attrs: any) => void;
  onDelete: () => void;
}

export function CalendarPicker({ 
  date, 
  allDay = true,
  timeFrom,
  timeTo,
  onSelect, 
  onDelete 
}: CalendarPickerProps) {
  const selectedDate = React.useMemo(() => {
    if (date) return new Date(date)
    return undefined
  }, [date])

  const [currentMonth, setCurrentMonth] = React.useState<Date>(
    selectedDate || new Date()
  )

  const handleSelect = (val: Date | undefined) => {
    if (val) {
      onSelect({
        date: val.toISOString()
      })
    }
  }

  return (
    <Card size="sm" className="mx-auto w-fit">
      <CardContent className="p-0">
        <Calendar
          mode="single"
          selected={selectedDate}
          onSelect={handleSelect}
          month={currentMonth}
          onMonthChange={setCurrentMonth}
          captionLayout="dropdown"
          startMonth={startMonth}
          endMonth={endMonth}
          className="p-3"
          classNames={dropdownCaptionClassNames}
        />
      </CardContent>
      {!allDay && (
        <CardFooter className="border-t bg-card p-4 pb-2">
          <FieldGroup className="w-full">
            <Field className="w-full">
              <FieldLabel htmlFor="time-picker">Time</FieldLabel>
              <InputGroup className="w-full">
                <InputGroupInput
                  id="time-picker"
                  type="time"
                  step="1"
                  value={timeFrom || "10:30:00"}
                  onChange={(e) => onSelect({ timeFrom: e.target.value })}
                  className="appearance-none w-full [&::-webkit-calendar-picker-indicator]:hidden [&::-webkit-calendar-picker-indicator]:appearance-none"
                />
                <InputGroupAddon>
                  <Clock2Icon className="text-muted-foreground" />
                </InputGroupAddon>
              </InputGroup>
            </Field>
          </FieldGroup>
        </CardFooter>
      )}

      <CardFooter className="flex items-center justify-between border-t p-4">
        <button 
          onClick={() => {
            if (allDay) {
              onSelect({ 
                allDay: false, 
                timeFrom: timeFrom || "10:30:00" 
              });
            } else {
              onSelect({ allDay: true });
            }
          }}
          className="flex items-center gap-2 group"
        >
          <div className={`w-7 h-4 rounded-full p-0.5 transition-colors relative ${allDay ? 'bg-primary' : 'bg-muted-foreground/30'}`}>
            <div className={`w-3 h-3 bg-white rounded-full transition-all ${allDay ? 'translate-x-3' : 'translate-x-0'}`} />
          </div>
          <span className="text-sm font-medium text-muted-foreground group-hover:text-foreground transition-colors">All-day</span>
        </button>

        <Button 
          variant="ghost" 
          size="icon-xs" 
          className="text-destructive hover:text-destructive hover:bg-destructive/10"
          onClick={() => onDelete()}
        >
          <Trash2 className="size-3.5" />
        </Button>
      </CardFooter>
    </Card>
  )
}
